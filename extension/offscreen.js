/**
 * Poki to Pro — Persistent MV3 Offscreen Document (offscreen.js)
 * Holds the Socket.IO connection and WebRTC RTCPeerConnection + unordered,
 * zero-retransmit RTCDataChannel ({ ordered: false, maxRetransmits: 0 })
 * so navigating between poki.com Lobby and poki.com/en/g/* never drops the phone.
 */
(function () {
  const SERVER_URL =
    (globalThis.POKI_PRO_CONFIG && globalThis.POKI_PRO_CONFIG.SERVER_URL) ||
    'http://localhost:3000';

  const STUN_CONFIG = {
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    iceCandidatePoolSize: 4
  };
  const P2P_FALLBACK_TIMEOUT_MS = 2500;

  let socket = null;
  let roomCode = '';
  let controllerConnected = false;
  let transportMode = 'waking'; // 'waking' | 'ready' | 'p2p' | 'relay'
  let rttMs = null;

  function recordRttSample(sampleMs) {
    const clamped = Math.max(1, Math.round(sampleMs));
    if (typeof rttMs === 'number') {
      rttMs = Math.max(1, Math.round(rttMs * 0.6 + clamped * 0.4));
    } else {
      rttMs = clamped;
    }
    return rttMs;
  }

  let pc = null;
  let dataChannel = null;
  let pendingIceCandidates = [];
  let fallbackTimer = null;

  let currentHostState = {
    mode: 'lobby',
    muted: false,
    game: null
  };

  function isP2PDataChannelOpen() {
    return Boolean(dataChannel && dataChannel.readyState === 'open');
  }

  function broadcastTelemetry() {
    if (isP2PDataChannelOpen()) {
      transportMode = 'p2p';
    }
    chrome.runtime
      .sendMessage({
        type: 'OFFSCREEN_TELEMETRY',
        roomCode: roomCode || '----',
        controllerConnected,
        transportMode,
        rttMs
      })
      .catch(() => {});
  }

  function forwardInputToBackground(packet) {
    if (!packet || typeof packet !== 'object') return;
    chrome.runtime
      .sendMessage({
        type: 'CONTROLLER_INPUT',
        packet
      })
      .catch(() => {});
  }

  function syncStateToController() {
    // 1. Send over WebRTC DataChannel if open
    if (isP2PDataChannelOpen()) {
      try {
        dataChannel.send(
          JSON.stringify({
            type: 'state',
            state: currentHostState
          })
        );
      } catch (_e) {}
    }

    // 2. Also sync to signaling server room state so reconnecting phones get the latest mode
    if (socket && socket.connected && roomCode) {
      socket.emit('relay:state', {
        roomCode,
        ...currentHostState
      });
    }
  }

  // Listen for state updates & telemetry requests from background.js
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.target !== 'offscreen') return;

    if (msg.type === 'REQUEST_OFFSCREEN_TELEMETRY') {
      broadcastTelemetry();
      return;
    }

    if (msg.type === 'HOST_STATE_SYNC' && msg.state) {
      // Bug #12 fix: allow game to be explicitly cleared to null
      const nextGame =
        'game' in msg.state ? msg.state.game : currentHostState.game;
      currentHostState = {
        ...currentHostState,
        ...msg.state,
        game: nextGame
      };
      syncStateToController();
      broadcastTelemetry();
    }
  });

  // --------------------------------------------------------------------------
  // 1. Socket.IO Signaling & Relay Connection
  // --------------------------------------------------------------------------
  function connectSignaling() {
    if (typeof globalThis.io !== 'function') {
      console.error('[Offscreen] Socket.IO client library missing.');
      return;
    }

    socket = globalThis.io(SERVER_URL, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 600,
      reconnectionAttempts: Infinity
    });

    socket.on('connect', () => {
      if (!controllerConnected && !isP2PDataChannelOpen()) {
        transportMode = 'ready';
      }
      // Request or reclaim our 4-letter Room Code
      socket.emit(
        'host:create-room',
        {
          roomCode: roomCode || undefined,
          state: currentHostState
        },
        (res = {}) => {
          if (res && res.roomCode) {
            roomCode = res.roomCode;
            const p2pOpen = isP2PDataChannelOpen();
            controllerConnected = p2pOpen || Boolean(res.controllerConnected);
            // Bug #10 fix: Preserve 'p2p' if WebRTC DataChannel is already open
            transportMode = p2pOpen
              ? 'p2p'
              : controllerConnected
              ? 'relay'
              : 'ready';
            broadcastTelemetry();
          }
        }
      );
    });

    socket.on('room:created', (res = {}) => {
      if (res.roomCode) {
        roomCode = res.roomCode;
        const p2pOpen = isP2PDataChannelOpen();
        controllerConnected = p2pOpen || Boolean(res.controllerConnected);
        if (p2pOpen) {
          transportMode = 'p2p';
        } else if (!controllerConnected) {
          transportMode = 'ready';
        }
        broadcastTelemetry();
      }
    });

    socket.on('disconnect', () => {
      if (!isP2PDataChannelOpen()) {
        transportMode = 'waking';
        broadcastTelemetry();
      }
    });

    // When a Smartphone PWA Controller joins our 4-letter room, initiate WebRTC Offer
    socket.on('controller:connected', async () => {
      controllerConnected = true;
      syncStateToController();

      // Bug #22 fix: Do not tear down an active, open WebRTC P2P connection on Socket.IO reconnect
      if (
        isP2PDataChannelOpen() &&
        pc &&
        (pc.connectionState === 'connected' || pc.iceConnectionState === 'connected')
      ) {
        transportMode = 'p2p';
        broadcastTelemetry();
        return;
      }

      await startWebRTCOffer();
    });

    socket.on('controller:disconnected', () => {
      controllerConnected = false;
      rttMs = null;
      cleanupPeerConnection();
      transportMode = socket && socket.connected ? 'ready' : 'waking';
      broadcastTelemetry();
    });

    // WebRTC Answer from Controller
    socket.on('webrtc:answer', async (payload = {}) => {
      if (!pc) return;
      try {
        const rawAnswer = payload.answer || payload.sdp || payload;
        const answerDesc = rawAnswer.type ? rawAnswer : { type: 'answer', sdp: rawAnswer };
        await pc.setRemoteDescription(new RTCSessionDescription(answerDesc));

        while (pendingIceCandidates.length > 0) {
          const cand = pendingIceCandidates.shift();
          try {
            await pc.addIceCandidate(new RTCIceCandidate(cand));
          } catch (_e) {}
        }
      } catch (err) {
        console.warn('[Offscreen] Failed to set remote answer:', err);
      }
    });

    // WebRTC ICE Candidate from Controller
    socket.on('webrtc:ice', async (payload = {}) => {
      const candidate = payload.candidate || payload.ice;
      if (!candidate) return;
      if (pc && pc.remoteDescription && pc.remoteDescription.type) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (_e) {}
      } else {
        pendingIceCandidates.push(candidate);
      }
    });

    // WebSocket Fallback Input Relay
    socket.on('relay:input', (packet = {}) => {
      controllerConnected = true;
      if (!isP2PDataChannelOpen()) {
        transportMode = 'relay';
        broadcastTelemetry();
      }
      forwardInputToBackground(packet);
    });

    // Relay Ping/Pong RTT (Bug #11 fix: always measure fresh relay RTT when not on P2P)
    socket.on('relay:ping', (payload = {}) => {
      socket.emit('relay:pong', payload);
      if (!isP2PDataChannelOpen() && roomCode) {
        socket.emit('relay:ping', { roomCode, t0: performance.now() });
      }
    });

    socket.on('relay:pong', (payload = {}) => {
      if (payload && typeof payload.t0 === 'number') {
        recordRttSample(performance.now() - payload.t0);
        broadcastTelemetry();
      }
    });
  }

  // --------------------------------------------------------------------------
  // 2. WebRTC P2P Offerer with Unordered Zero-Retransmit RTCDataChannel
  // --------------------------------------------------------------------------
  function armFallbackTimer() {
    if (fallbackTimer) clearTimeout(fallbackTimer);
    fallbackTimer = setTimeout(() => {
      if (!isP2PDataChannelOpen()) {
        transportMode = 'relay';
        if (socket && socket.connected && roomCode) {
          socket.emit('relay:ping', { roomCode, t0: performance.now() });
        }
        broadcastTelemetry();
      }
    }, P2P_FALLBACK_TIMEOUT_MS);
  }

  async function startWebRTCOffer() {
    try {
      cleanupPeerConnection();
      armFallbackTimer();

      pc = new RTCPeerConnection(STUN_CONFIG);
      pendingIceCandidates = [];

      // Create unordered, zero-retransmit RTCDataChannel for ~2-5ms gaming latency
      dataChannel = pc.createDataChannel('poki-input', {
        ordered: false,
        maxRetransmits: 0
      });

      dataChannel.onopen = () => {
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        controllerConnected = true;
        transportMode = 'p2p';
        broadcastTelemetry();
        syncStateToController();
        sendDataChannelPing();
      };

      dataChannel.onmessage = (event) => {
        handleDataChannelMessage(event.data);
      };

      dataChannel.onclose = () => {
        if (controllerConnected) {
          transportMode = 'relay';
          if (socket && socket.connected && roomCode) {
            socket.emit('relay:ping', { roomCode, t0: performance.now() });
          }
          broadcastTelemetry();
        }
      };

      dataChannel.onerror = () => {
        if (controllerConnected) {
          transportMode = 'relay';
          broadcastTelemetry();
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate && socket && roomCode) {
          socket.emit('webrtc:ice', {
            roomCode,
            candidate: event.candidate
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (!pc) return;
        const st = pc.connectionState;
        if (st === 'failed' || st === 'disconnected' || st === 'closed') {
          if (controllerConnected && !isP2PDataChannelOpen()) {
            transportMode = 'relay';
            broadcastTelemetry();
          }
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      if (socket && roomCode) {
        socket.emit('webrtc:offer', {
          roomCode,
          offer: pc.localDescription,
          sdp: pc.localDescription
        });
      }
    } catch (err) {
      console.warn('[Offscreen] WebRTC offer creation failed, using Relay:', err);
      transportMode = 'relay';
      broadcastTelemetry();
    }
  }

  function handleDataChannelMessage(raw) {
    try {
      const packet = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!packet || typeof packet !== 'object') return;

      if (packet.type === 'ping') {
        if (isP2PDataChannelOpen()) {
          dataChannel.send(JSON.stringify({ type: 'pong', t0: packet.t0 }));
        }
        sendDataChannelPing();
        return;
      }

      if (packet.type === 'pong' && typeof packet.t0 === 'number') {
        recordRttSample(performance.now() - packet.t0);
        transportMode = 'p2p';
        broadcastTelemetry();
        return;
      }

      forwardInputToBackground(packet);
    } catch (_e) {}
  }

  function sendDataChannelPing() {
    if (isP2PDataChannelOpen()) {
      try {
        dataChannel.send(JSON.stringify({ type: 'ping', t0: performance.now() }));
      } catch (_e) {}
    }
  }

  function cleanupPeerConnection() {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (dataChannel) {
      try {
        dataChannel.close();
      } catch (_e) {}
      dataChannel = null;
    }
    if (pc) {
      try {
        pc.close();
      } catch (_e) {}
      pc = null;
    }
    pendingIceCandidates = [];
  }

  // 20-second keepalive heartbeat to prevent Service Worker or Offscreen idle suspension
  setInterval(() => {
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_KEEPALIVE' }).catch(() => {});
  }, 20000);

  // Boot handshake with background.js
  chrome.runtime
    .sendMessage({ type: 'OFFSCREEN_READY' })
    .then((res) => {
      if (res && typeof res.roomCode === 'string' && res.roomCode.length === 4 && res.roomCode !== '----') {
        roomCode = res.roomCode;
      }
      if (res && res.state) {
        const nextGame =
          'game' in res.state ? res.state.game : currentHostState.game;
        currentHostState = {
          ...currentHostState,
          ...res.state,
          game: nextGame
        };
      }
    })
    .catch(() => {})
    .finally(() => {
      connectSignaling();
    });
})();
