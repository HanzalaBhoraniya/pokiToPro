/**
 * Poki to Pro — Persistent MV3 Offscreen Document (offscreen.js — Ultra-Low-Latency Fast Lane)
 * - Holds the Socket.IO connection and WebRTC RTCPeerConnection + unordered,
 *   zero-retransmit RTCDataChannel ({ ordered: false, maxRetransmits: 0, binaryType: 'arraybuffer' })
 * - Decodes 1–3 byte Uint8Array binary frames (0x01..0x16) with zero JSON parse overhead
 * - Stamps pcRecvTs = Date.now() on arrival for the 25ms stale-packet guard
 * - Pipes inputs over a persistent chrome.runtime.Port ('poki-offscreen-fast')
 * - Uses a 7-sample Rolling Median (P50) RTT filter and filters out 169.254.x.x link-local ICE candidates
 */
(function () {
  const SERVER_URL =
    (globalThis.POKI_PRO_CONFIG && globalThis.POKI_PRO_CONFIG.SERVER_URL) ||
    'http://localhost:3000';

  const STUN_CONFIG = {
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    iceCandidatePoolSize: 4,
    bundlePolicy: 'max-bundle'
  };
  const P2P_FALLBACK_TIMEOUT_MS = 2500;
  const RTT_WINDOW_SIZE = 7;
  const HOST_PING_THROTTLE_MS = 400;

  // Binary Wire Protocol Opcodes
  const OP_PING = 0x01;
  const OP_PONG = 0x02;
  const OP_KEY_PULSE = 0x10;
  const OP_KEY_DOWN = 0x11;
  const OP_KEY_UP = 0x12;
  const OP_RELEASE_ALL = 0x13;
  const OP_START_TAP = 0x14;
  const OP_LOBBY_NAV = 0x15;
  const OP_COMMAND = 0x16;
  const OP_MOUSE_DELTA = 0x20;
  const OP_MOUSE_ACTION = 0x21;

  // Shared Key ID Table (1..14)
  const ID_TO_KEY = {
    1: 'ArrowUp',
    2: 'ArrowDown',
    3: 'ArrowLeft',
    4: 'ArrowRight',
    5: 'Space',
    6: 'Escape',
    7: 'Enter',
    8: 'h',
    9: 'c',
    10: 'w',
    11: 'a',
    12: 's',
    13: 'd',
    14: 'r'
  };

  // Mouse Action ID Table (1..7)
  const ID_TO_MOUSE_ACTION = {
    1: 'leftDown',
    2: 'leftUp',
    3: 'leftClick',
    4: 'rightDown',
    5: 'rightUp',
    6: 'rightClick',
    7: 'scrollY'
  };

  // Lobby Nav ID Table (1..5)
  const ID_TO_NAV = {
    1: 'UP',
    2: 'DOWN',
    3: 'LEFT',
    4: 'RIGHT',
    5: 'OK'
  };

  // Command ID Table (1..3)
  const ID_TO_CMD = {
    1: 'PAUSE',
    2: 'MUTE',
    3: 'HOME'
  };

  function isLinkLocalCandidate(candidateObjOrStr) {
    if (!candidateObjOrStr) return false;
    const str =
      typeof candidateObjOrStr === 'string'
        ? candidateObjOrStr
        : candidateObjOrStr.candidate || '';
    return /\b169\.254\.\d+\.\d+\b/.test(str);
  }

  let socket = null;
  let roomCode = '';
  let controllerConnected = false;
  let transportMode = 'waking'; // 'waking' | 'ready' | 'p2p' | 'relay'
  let rttMs = null;
  const rttSamples = [];
  let offscreenSeqCounter = 0;

  // Pre-allocated binary ping/pong ring buffer & scratch frames (zero allocation)
  let pingSeqByte = 0;
  const pingTimestamps = new Float64Array(256);
  const pingFrame = new Uint8Array([OP_PING, 0]);
  const pongFrame = new Uint8Array([OP_PONG, 0]);
  let lastHostPingTs = 0;
  let lastBroadcastTelemetryTs = 0;

  /**
   * Rolling Median (P50) over the last 7 RTT samples so single-frame WebGL
   * or GC pauses never cause erratic HUD spikes.
   */
  function recordRttSample(sampleMs) {
    const clamped = Math.max(1, Math.round(sampleMs));
    rttSamples.push(clamped);
    if (rttSamples.length > RTT_WINDOW_SIZE) {
      rttSamples.shift();
    }
    const sorted = rttSamples.slice().sort((a, b) => a - b);
    rttMs = sorted[Math.floor(sorted.length / 2)];
    return rttMs;
  }

  let pc = null;
  let dataChannel = null;
  let pendingIceCandidates = [];
  let fallbackTimer = null;
  let p2pDisconnectProbeTimer = null;
  let relayControllerPresent = false;
  let lastP2PActivityTs = 0;
  let lastNotifiedConnectionState = null;

  let currentHostState = {
    mode: 'lobby',
    muted: false,
    game: null
  };

  // --------------------------------------------------------------------------
  // Persistent chrome.runtime.Port Fast Lane ('poki-offscreen-fast')
  // --------------------------------------------------------------------------
  let offscreenPort = null;

  function connectFastPort() {
    try {
      offscreenPort = chrome.runtime.connect({ name: 'poki-offscreen-fast' });
      offscreenPort.onDisconnect.addListener(() => {
        offscreenPort = null;
        setTimeout(connectFastPort, 250);
      });
    } catch (_e) {
      offscreenPort = null;
    }
  }

  connectFastPort();

  function isP2PDataChannelOpen() {
    return Boolean(dataChannel && dataChannel.readyState === 'open');
  }

  /**
   * Notifies background.js immediately whenever the controller connects or
   * completely disconnects (both WebRTC DataChannel and Socket.IO relay).
   */
  function notifyControllerConnectionChanged(connected) {
    const nextState = Boolean(connected);
    controllerConnected = nextState;
    if (lastNotifiedConnectionState === nextState) {
      return;
    }
    lastNotifiedConnectionState = nextState;

    const payload = {
      type: 'CONTROLLER_CONNECTION_CHANGED',
      connected: nextState
    };

    if (offscreenPort) {
      try {
        offscreenPort.postMessage(payload);
      } catch (_e) {}
    }
    chrome.runtime.sendMessage(payload).catch(() => {});
  }

  function evaluateControllerDisconnect() {
    if (relayControllerPresent || isP2PDataChannelOpen()) {
      return;
    }
    if (p2pDisconnectProbeTimer) {
      clearTimeout(p2pDisconnectProbeTimer);
      p2pDisconnectProbeTimer = null;
    }
    rttSamples.length = 0;
    rttMs = null;
    cleanupPeerConnection();
    transportMode = socket && socket.connected ? 'ready' : 'waking';
    notifyControllerConnectionChanged(false);
    broadcastTelemetry(true);
  }

  function broadcastTelemetry(force = true) {
    if (isP2PDataChannelOpen()) {
      transportMode = 'p2p';
    }
    const now = performance.now();
    if (!force && now - lastBroadcastTelemetryTs < 450) {
      return;
    }
    lastBroadcastTelemetryTs = now;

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
    if (typeof packet.pcRecvTs !== 'number') {
      packet.pcRecvTs = Date.now();
    }
    if (!packet.seq) {
      packet.seq = ++offscreenSeqCounter;
    }

    if (offscreenPort) {
      try {
        offscreenPort.postMessage({
          type: 'CONTROLLER_INPUT',
          packet
        });
        return;
      } catch (_e) {
        offscreenPort = null;
        connectFastPort();
      }
    }

    chrome.runtime
      .sendMessage({
        type: 'CONTROLLER_INPUT',
        packet
      })
      .catch(() => {});
  }

  function syncStateToController() {
    // 1. Send JSON state sync over WebRTC DataChannel if open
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
      broadcastTelemetry(true);
      return;
    }

    if (msg.type === 'HOST_STATE_SYNC' && msg.state) {
      const nextGame =
        'game' in msg.state ? msg.state.game : currentHostState.game;
      currentHostState = {
        ...currentHostState,
        ...msg.state,
        game: nextGame
      };
      syncStateToController();
      broadcastTelemetry(true);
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
      socket.emit(
        'host:create-room',
        {
          roomCode: roomCode || undefined,
          state: currentHostState
        },
        (res = {}) => {
          if (res && res.roomCode) {
            roomCode = res.roomCode;
            relayControllerPresent = Boolean(res.controllerConnected);
            const p2pOpen = isP2PDataChannelOpen();
            const isConnected = p2pOpen || relayControllerPresent;
            controllerConnected = isConnected;
            if (isConnected) {
              notifyControllerConnectionChanged(true);
            }
            transportMode = p2pOpen
              ? 'p2p'
              : controllerConnected
                ? 'relay'
                : 'ready';
            broadcastTelemetry(true);
          }
        }
      );
    });

    socket.on('room:created', (res = {}) => {
      if (res.roomCode) {
        roomCode = res.roomCode;
        relayControllerPresent = Boolean(res.controllerConnected);
        const p2pOpen = isP2PDataChannelOpen();
        const isConnected = p2pOpen || relayControllerPresent;
        controllerConnected = isConnected;
        if (isConnected) {
          notifyControllerConnectionChanged(true);
        }
        if (p2pOpen) {
          transportMode = 'p2p';
        } else if (!controllerConnected) {
          transportMode = 'ready';
        }
        broadcastTelemetry(true);
      }
    });

    socket.on('disconnect', () => {
      relayControllerPresent = false;
      if (!isP2PDataChannelOpen()) {
        transportMode = 'waking';
        broadcastTelemetry(true);
      }
    });

    socket.on('controller:connected', async (payload = {}) => {
      if (p2pDisconnectProbeTimer) {
        clearTimeout(p2pDisconnectProbeTimer);
        p2pDisconnectProbeTimer = null;
      }
      relayControllerPresent = true;
      notifyControllerConnectionChanged(true);
      syncStateToController();

      // Only reuse the existing DataChannel if BOTH the joining phone and the host report an open P2P channel
      if (Boolean(payload && payload.hasOpenP2P) && isP2PDataChannelOpen()) {
        transportMode = 'p2p';
        broadcastTelemetry(true);
        return;
      }

      await startWebRTCOffer();
    });

    socket.on('controller:disconnected', () => {
      relayControllerPresent = false;
      if (p2pDisconnectProbeTimer) {
        clearTimeout(p2pDisconnectProbeTimer);
        p2pDisconnectProbeTimer = null;
      }

      // If WebRTC DataChannel is already closed/absent, notify background.js immediately
      if (!isP2PDataChannelOpen()) {
        evaluateControllerDisconnect();
        return;
      }

      // If DataChannel still reports 'open', send an immediate binary ping probe to verify
      // whether the phone's WebRTC peer is still alive or also disconnected.
      const probeStartTs = Date.now();
      sendDataChannelPing(true);
      p2pDisconnectProbeTimer = setTimeout(() => {
        p2pDisconnectProbeTimer = null;
        if (relayControllerPresent) return;
        // If no P2P frame arrived after the probe was sent, the WebRTC peer is also gone
        if (!isP2PDataChannelOpen() || lastP2PActivityTs < probeStartTs) {
          cleanupPeerConnection();
          evaluateControllerDisconnect();
        }
      }, 900);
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
          if (isLinkLocalCandidate(cand)) continue;
          try {
            await pc.addIceCandidate(new RTCIceCandidate(cand));
          } catch (_e) {}
        }
      } catch (err) {
        console.warn('[Offscreen] Failed to set remote answer:', err);
      }
    });

    // WebRTC ICE Candidate from Controller (filtering out 169.254.x.x link-local)
    socket.on('webrtc:ice', async (payload = {}) => {
      const candidate = payload.candidate || payload.ice;
      if (!candidate || isLinkLocalCandidate(candidate)) return;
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
      const pcRecvTs = Date.now();
      relayControllerPresent = true;
      if (!controllerConnected) {
        notifyControllerConnectionChanged(true);
      }
      if (!isP2PDataChannelOpen()) {
        transportMode = 'relay';
        broadcastTelemetry(false);
      }
      if (typeof packet.seqByte !== 'number' && typeof packet.seq === 'number') {
        packet.seqByte = packet.seq & 0xff;
      }
      packet.pcRecvTs = pcRecvTs;
      forwardInputToBackground(packet);
    });

    // Relay Ping/Pong RTT
    socket.on('relay:ping', (payload = {}) => {
      relayControllerPresent = true;
      if (!controllerConnected) {
        notifyControllerConnectionChanged(true);
      }
      socket.emit('relay:pong', payload);
      if (!isP2PDataChannelOpen() && roomCode) {
        socket.emit('relay:ping', { roomCode, t0: performance.now() });
      }
    });

    socket.on('relay:pong', (payload = {}) => {
      if (payload && typeof payload.t0 === 'number') {
        recordRttSample(performance.now() - payload.t0);
        broadcastTelemetry(false);
      }
    });
  }

  // --------------------------------------------------------------------------
  // 2. WebRTC P2P Offerer with Unordered Zero-Retransmit Binary RTCDataChannel
  // --------------------------------------------------------------------------
  function armFallbackTimer() {
    if (fallbackTimer) clearTimeout(fallbackTimer);
    fallbackTimer = setTimeout(() => {
      if (!isP2PDataChannelOpen()) {
        transportMode = 'relay';
        if (socket && socket.connected && roomCode) {
          socket.emit('relay:ping', { roomCode, t0: performance.now() });
        }
        broadcastTelemetry(true);
      }
    }, P2P_FALLBACK_TIMEOUT_MS);
  }

  async function startWebRTCOffer() {
    try {
      cleanupPeerConnection();
      armFallbackTimer();

      pc = new RTCPeerConnection(STUN_CONFIG);
      pendingIceCandidates = [];

      // Create unordered, zero-retransmit RTCDataChannel with binaryType = 'arraybuffer'
      dataChannel = pc.createDataChannel('poki-input', {
        ordered: false,
        maxRetransmits: 0
      });
      dataChannel.binaryType = 'arraybuffer';

      dataChannel.onopen = () => {
        dataChannel.binaryType = 'arraybuffer';
        lastP2PActivityTs = Date.now();
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        if (p2pDisconnectProbeTimer) {
          clearTimeout(p2pDisconnectProbeTimer);
          p2pDisconnectProbeTimer = null;
        }
        transportMode = 'p2p';
        notifyControllerConnectionChanged(true);
        broadcastTelemetry(true);
        syncStateToController();
        sendDataChannelPing(true);
      };

      dataChannel.onmessage = (event) => {
        handleDataChannelMessage(event.data);
      };

      dataChannel.onclose = () => {
        if (relayControllerPresent) {
          transportMode = 'relay';
          if (socket && socket.connected && roomCode) {
            socket.emit('relay:ping', { roomCode, t0: performance.now() });
          }
          broadcastTelemetry(true);
        } else {
          evaluateControllerDisconnect();
        }
      };

      dataChannel.onerror = () => {
        if (relayControllerPresent) {
          transportMode = 'relay';
          broadcastTelemetry(true);
        } else if (!isP2PDataChannelOpen()) {
          evaluateControllerDisconnect();
        }
      };

      pc.onicecandidate = (event) => {
        if (
          event.candidate &&
          !isLinkLocalCandidate(event.candidate) &&
          socket &&
          roomCode
        ) {
          socket.emit('webrtc:ice', {
            roomCode,
            candidate: event.candidate
          });
        }
      };

      const handlePeerStateChange = () => {
        if (!pc) return;
        const st = pc.connectionState;
        const iceSt = pc.iceConnectionState;
        if (
          st === 'failed' ||
          st === 'disconnected' ||
          st === 'closed' ||
          iceSt === 'failed' ||
          iceSt === 'disconnected' ||
          iceSt === 'closed'
        ) {
          if (relayControllerPresent) {
            if (!isP2PDataChannelOpen()) {
              transportMode = 'relay';
              broadcastTelemetry(true);
            }
          } else {
            cleanupPeerConnection();
            evaluateControllerDisconnect();
          }
        }
      };

      pc.onconnectionstatechange = handlePeerStateChange;
      pc.oniceconnectionstatechange = handlePeerStateChange;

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
      broadcastTelemetry(true);
    }
  }

  function handleDataChannelMessage(raw) {
    const pcRecvTs = Date.now();
    lastP2PActivityTs = pcRecvTs;
    if (!controllerConnected) {
      notifyControllerConnectionChanged(true);
    }
    try {
      if (typeof Blob !== 'undefined' && raw instanceof Blob) {
        raw
          .arrayBuffer()
          .then((buf) => handleDataChannelMessage(buf))
          .catch(() => {});
        return;
      }

      // 1. Fast-Path Binary Frame (ArrayBuffer or TypedArray)
      const isArrayBuf =
        raw instanceof ArrayBuffer ||
        Object.prototype.toString.call(raw) === '[object ArrayBuffer]';
      if (isArrayBuf || ArrayBuffer.isView(raw)) {
        const bytes = isArrayBuf
          ? new Uint8Array(raw)
          : new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
        if (bytes.length === 0) return;

        const opcode = bytes[0];

        // 0x01 Ping (2 bytes): immediately echo [0x02, seqByte] with zero allocation
        if (opcode === OP_PING && bytes.length >= 2) {
          if (isP2PDataChannelOpen()) {
            pongFrame[1] = bytes[1];
            dataChannel.send(pongFrame);
          }
          sendDataChannelPing(false);
          return;
        }

        // 0x02 Pong (2 bytes): compute P50 median RTT from pre-allocated Float64Array(256)
        if (opcode === OP_PONG && bytes.length >= 2) {
          const seqByte = bytes[1];
          const t0 = pingTimestamps[seqByte];
          if (t0 > 0) {
            recordRttSample(performance.now() - t0);
            transportMode = 'p2p';
            broadcastTelemetry(false);
          }
          return;
        }

        // 0x10 Key Pulse (2 or 3 bytes: [0x10, keyId, seqByte?])
        if (opcode === OP_KEY_PULSE && bytes.length >= 2) {
          const key = ID_TO_KEY[bytes[1]];
          if (key) {
            forwardInputToBackground({
              type: 'key',
              key,
              seq: ++offscreenSeqCounter,
              seqByte: bytes.length >= 3 ? bytes[2] : undefined,
              pcRecvTs
            });
          }
          return;
        }

        // 0x11 Key Down (2 or 3 bytes: [0x11, keyId, seqByte?])
        if (opcode === OP_KEY_DOWN && bytes.length >= 2) {
          const key = ID_TO_KEY[bytes[1]];
          if (key) {
            forwardInputToBackground({
              type: 'keyDown',
              key,
              seq: ++offscreenSeqCounter,
              seqByte: bytes.length >= 3 ? bytes[2] : undefined,
              pcRecvTs
            });
          }
          return;
        }

        // 0x12 Key Up (2 or 3 bytes: [0x12, keyId, seqByte?])
        if (opcode === OP_KEY_UP && bytes.length >= 2) {
          const key = ID_TO_KEY[bytes[1]];
          if (key) {
            forwardInputToBackground({
              type: 'keyUp',
              key,
              seq: ++offscreenSeqCounter,
              seqByte: bytes.length >= 3 ? bytes[2] : undefined,
              pcRecvTs
            });
          }
          return;
        }

        // 0x13 Release All (1 or 2 bytes: [0x13, seqByte?])
        if (opcode === OP_RELEASE_ALL) {
          forwardInputToBackground({
            type: 'releaseAll',
            seq: ++offscreenSeqCounter,
            seqByte: bytes.length >= 2 ? bytes[1] : undefined,
            pcRecvTs
          });
          return;
        }

        // 0x14 Start Tap (3 or 4 bytes: [0x14, xByte, yByte, seqByte?])
        if (opcode === OP_START_TAP && bytes.length >= 3) {
          forwardInputToBackground({
            type: 'startTap',
            startTap: {
              x: bytes[1] / 255,
              y: bytes[2] / 255
            },
            seq: ++offscreenSeqCounter,
            seqByte: bytes.length >= 4 ? bytes[3] : undefined,
            pcRecvTs
          });
          return;
        }

        // 0x15 Lobby Nav (2 or 3 bytes: [0x15, navId, seqByte?])
        if (opcode === OP_LOBBY_NAV && bytes.length >= 2) {
          const action = ID_TO_NAV[bytes[1]];
          if (action) {
            forwardInputToBackground({
              type: 'nav',
              action,
              seq: ++offscreenSeqCounter,
              seqByte: bytes.length >= 3 ? bytes[2] : undefined,
              pcRecvTs
            });
          }
          return;
        }

        // 0x16 Command (3 or 4 bytes: [0x16, cmdId, argByte, seqByte?])
        if (opcode === OP_COMMAND && bytes.length >= 3) {
          const action = ID_TO_CMD[bytes[1]];
          if (action) {
            const cmdPacket = {
              type: 'command',
              action,
              seq: ++offscreenSeqCounter,
              seqByte: bytes.length >= 4 ? bytes[3] : undefined,
              pcRecvTs
            };
            if (bytes[2] === 0 || bytes[2] === 1) {
              cmdPacket.muted = bytes[2] === 1;
            }
            forwardInputToBackground(cmdPacket);
          }
          return;
        }

        // 0x20 Mouse Delta (3 or 4 bytes: [0x20, dxUint8, dyUint8, seqByte?])
        if (opcode === OP_MOUSE_DELTA && bytes.length >= 3) {
          const dx = bytes[1] > 127 ? bytes[1] - 256 : bytes[1];
          const dy = bytes[2] > 127 ? bytes[2] - 256 : bytes[2];
          forwardInputToBackground({
            type: 'mouseDelta',
            dx,
            dy,
            seq: ++offscreenSeqCounter,
            seqByte: bytes.length >= 4 ? bytes[3] : undefined,
            pcRecvTs
          });
          return;
        }

        // 0x21 Mouse Action (3 or 4 bytes: [0x21, actionId, paramUint8, seqByte?])
        if (opcode === OP_MOUSE_ACTION && bytes.length >= 3) {
          const action = ID_TO_MOUSE_ACTION[bytes[1]];
          if (action) {
            const deltaY = bytes[2] > 127 ? bytes[2] - 256 : bytes[2];
            forwardInputToBackground({
              type: 'mouseAction',
              action,
              deltaY,
              seq: ++offscreenSeqCounter,
              seqByte: bytes.length >= 4 ? bytes[3] : undefined,
              pcRecvTs
            });
          }
          return;
        }

        return;
      }

      // 2. JSON Fallback Path
      const packet = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!packet || typeof packet !== 'object') return;

      if (packet.type === 'ping') {
        if (isP2PDataChannelOpen()) {
          dataChannel.send(JSON.stringify({ type: 'pong', t0: packet.t0 }));
        }
        sendDataChannelPing(false);
        return;
      }

      if (packet.type === 'pong' && typeof packet.t0 === 'number') {
        recordRttSample(performance.now() - packet.t0);
        transportMode = 'p2p';
        broadcastTelemetry(false);
        return;
      }

      packet.pcRecvTs = pcRecvTs;
      forwardInputToBackground(packet);
    } catch (_e) {}
  }

  function sendDataChannelPing(force = false) {
    if (!isP2PDataChannelOpen()) return;
    const now = performance.now();
    if (!force && now - lastHostPingTs < HOST_PING_THROTTLE_MS) {
      return;
    }
    lastHostPingTs = now;
    try {
      const seqByte = (pingSeqByte = (pingSeqByte + 1) & 0xff);
      pingTimestamps[seqByte] = now;
      pingFrame[1] = seqByte;
      dataChannel.send(pingFrame);
    } catch (_e) {}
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
      if (
        res &&
        typeof res.roomCode === 'string' &&
        res.roomCode.length === 4 &&
        res.roomCode !== '----'
      ) {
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
