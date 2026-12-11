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
  const extApi = globalThis.chrome || globalThis.browser;
  const SERVER_URL =
    (globalThis.POKI_PRO_CONFIG &&
      (globalThis.POKI_PRO_CONFIG.SERVER_URL || globalThis.POKI_PRO_CONFIG.DEFAULT_SERVER_URL)) ||
    'https://pokitopro.onrender.com';

  const STUN_CONFIG = {
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    iceCandidatePoolSize: 6,
    bundlePolicy: 'max-bundle'
  };
  const P2P_FALLBACK_TIMEOUT_MS = 2500;
  const RTT_WINDOW_SIZE = 5;
  const HOST_PING_THROTTLE_MS = 80;
  const HOST_PING_INTERVAL_MS = 120;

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

  function isLanHostIpv4Candidate(candidateObjOrStr) {
    if (!candidateObjOrStr) return false;
    const str =
      typeof candidateObjOrStr === 'string'
        ? candidateObjOrStr
        : candidateObjOrStr.candidate || '';
    return (
      /\btyp host\b/i.test(str) &&
      /\b(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)\b/.test(str)
    );
  }

  let socket = null;
  let roomCode = '';
  let controllerConnected = false;
  let transportMode = 'waking'; // 'waking' | 'ready' | 'p2p' | 'relay'
  let rttMs = null;
  const rttSamples = [];
  let offscreenSeqCounter = 0;

  // Binary ping/pong ring buffer (fresh 2-byte frames allocated per send to prevent Bug #13)
  let pingSeqByte = 0;
  const pingTimestamps = new Float64Array(256);
  let lastHostPingTs = 0;
  let lastRelayPingTs = 0;
  let lastBroadcastTelemetryTs = 0;
  let lastBroadcastRtt = null;
  let lastBroadcastMode = '';
  let lastBroadcastConnected = null;

  /**
   * Bug #12 fix: Clear rttSamples whenever transportMode transitions between 'p2p' and 'relay'
   */
  function setHostTransportMode(nextMode) {
    if (transportMode !== nextMode) {
      rttSamples.length = 0;
      rttMs = null;
      transportMode = nextMode;
    }
  }

  /**
   * Live responsive one-way latency estimator:
   * - Updates immediately on every ping sample (`0.8 * latestOneWay + 0.2 * prev`)
   *   without a multi-sample P25 minimum latch that freezes the display at a static integer.
   * - Preserves 0.1ms precision for single-digit latencies (<10ms) so the TV HUD
   *   shows real-time live network breathing (e.g. 1.4ms -> 1.8ms -> 1.5ms).
   */
  function recordRttSample(rawRttMs) {
    const cleanRtt = Math.max(0.6, Number(rawRttMs) || 1);
    const liveOneWay = Math.max(0.4, cleanRtt * 0.5);
    rttSamples.push(liveOneWay);
    if (rttSamples.length > RTT_WINDOW_SIZE) {
      rttSamples.shift();
    }
    const prev = typeof rttMs === 'number' && Number.isFinite(rttMs) ? rttMs : liveOneWay;
    let blended = liveOneWay * 0.8 + prev * 0.2;
    let nextVal =
      blended < 10 ? Math.max(0.5, Math.round(blended * 10) / 10) : Math.round(blended);
    // Ensure consecutive samples reflect micro-jitter when sub-millisecond RTT is steady
    if (nextVal === rttMs && nextVal < 10) {
      const rawTenth = Math.round(liveOneWay * 10) / 10;
      if (rawTenth !== nextVal && rawTenth >= 0.5) {
        nextVal = rawTenth;
      }
    }
    rttMs = nextVal;
    return rttMs;
  }

  let pc = null;
  let dataChannel = null;
  let pendingIceCandidates = [];
  let fallbackTimer = null;
  let p2pDisconnectProbeTimer = null;
  let relayControllerPresent = false;
  let lastP2PActivityTs = 0;
  let lastP2PReofferTs = 0;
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
      offscreenPort = extApi.runtime.connect({ name: 'poki-offscreen-fast' });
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

  function isP2PHealthy() {
    return isP2PDataChannelOpen() && Date.now() - lastP2PActivityTs < 1800;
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
    extApi.runtime.sendMessage(payload).catch(() => {});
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
    cleanupPeerConnection(true);
    setHostTransportMode(socket && socket.connected ? 'ready' : 'waking');
    notifyControllerConnectionChanged(false);
    broadcastTelemetry(true);
  }

  function broadcastTelemetry(force = true) {
    if (isP2PHealthy()) {
      setHostTransportMode('p2p');
    }
    lastBroadcastTelemetryTs = performance.now();
    lastBroadcastRtt = rttMs;
    lastBroadcastMode = transportMode;
    lastBroadcastConnected = controllerConnected;

    const telemetryPayload = {
      type: 'OFFSCREEN_TELEMETRY',
      roomCode: roomCode || '----',
      controllerConnected,
      transportMode,
      rttMs
    };

    if (offscreenPort) {
      try {
        offscreenPort.postMessage(telemetryPayload);
      } catch (_e) {}
    }

    extApi.runtime.sendMessage(telemetryPayload).catch(() => {});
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

    extApi.runtime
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
  extApi.runtime.onMessage.addListener((msg) => {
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
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 20000,
      reconnectionAttempts: Infinity
    });

    socket.on('connect', () => {
      if (!controllerConnected && !isP2PDataChannelOpen()) {
        setHostTransportMode('ready');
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
            setHostTransportMode(
              p2pOpen ? 'p2p' : controllerConnected ? 'relay' : 'ready'
            );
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
          setHostTransportMode('p2p');
        } else if (!controllerConnected) {
          setHostTransportMode('ready');
        }
        broadcastTelemetry(true);
      }
    });

    socket.on('disconnect', () => {
      relayControllerPresent = false;
      if (!isP2PDataChannelOpen()) {
        setHostTransportMode('waking');
        broadcastTelemetry(true);
      }
    });

    socket.on('connect_error', () => {
      if (!isP2PDataChannelOpen()) {
        setHostTransportMode('waking');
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

      // Only reuse the existing DataChannel if BOTH the joining phone and the host have a healthy active P2P channel
      if (Boolean(payload && payload.hasOpenP2P) && isP2PHealthy()) {
        setHostTransportMode('p2p');
        sendDataChannelPing(true);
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
        if (!isP2PDataChannelOpen() || lastP2PActivityTs < probeStartTs) {
          cleanupPeerConnection(true);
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

        // Prefer direct local LAN IPv4 host ICE candidates first for sub-5ms home Wi-Fi pairing
        pendingIceCandidates.sort(
          (a, b) => (isLanHostIpv4Candidate(b) ? 1 : 0) - (isLanHostIpv4Candidate(a) ? 1 : 0)
        );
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
      if (!isP2PHealthy()) {
        setHostTransportMode('relay');
        if (roomCode && performance.now() - lastRelayPingTs >= 350) {
          lastRelayPingTs = performance.now();
          socket.emit('relay:ping', { roomCode, t0: lastRelayPingTs });
        }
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
      if (!isP2PHealthy() && roomCode) {
        lastRelayPingTs = performance.now();
        socket.emit('relay:ping', { roomCode, t0: lastRelayPingTs });
      }
    });

    socket.on('relay:pong', (payload = {}) => {
      if (payload && typeof payload.t0 === 'number') {
        relayControllerPresent = true;
        if (!controllerConnected) {
          notifyControllerConnectionChanged(true);
        }
        if (!isP2PHealthy()) {
          setHostTransportMode('relay');
        }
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
        setHostTransportMode('relay');
        if (socket && socket.connected && roomCode) {
          socket.emit('relay:ping', { roomCode, t0: performance.now() });
        }
        broadcastTelemetry(true);
      }
    }, P2P_FALLBACK_TIMEOUT_MS);
  }

  async function startWebRTCOffer() {
    try {
      // Bug #15 & #16 fix: clean up old peer connection without wiping early ICE candidates
      cleanupPeerConnection(false);
      armFallbackTimer();

      const activePc = new RTCPeerConnection(STUN_CONFIG);
      pc = activePc;

      // Create unordered, zero-retransmit RTCDataChannel with binaryType = 'arraybuffer'
      const activeDc = activePc.createDataChannel('poki-input', {
        ordered: false,
        maxRetransmits: 0
      });
      activeDc.binaryType = 'arraybuffer';
      dataChannel = activeDc;

      activeDc.onopen = () => {
        if (dataChannel !== activeDc) return;
        activeDc.binaryType = 'arraybuffer';
        lastP2PActivityTs = Date.now();
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        if (p2pDisconnectProbeTimer) {
          clearTimeout(p2pDisconnectProbeTimer);
          p2pDisconnectProbeTimer = null;
        }
        setHostTransportMode('p2p');
        notifyControllerConnectionChanged(true);
        broadcastTelemetry(true);
        syncStateToController();
        sendDataChannelPing(true);
      };

      activeDc.onmessage = (event) => {
        if (dataChannel !== activeDc) return;
        handleDataChannelMessage(event.data);
      };

      activeDc.onclose = () => {
        if (dataChannel !== activeDc) return;
        if (relayControllerPresent) {
          setHostTransportMode('relay');
          if (socket && socket.connected && roomCode) {
            socket.emit('relay:ping', { roomCode, t0: performance.now() });
          }
          broadcastTelemetry(true);
        } else {
          evaluateControllerDisconnect();
        }
      };

      activeDc.onerror = () => {
        if (dataChannel !== activeDc) return;
        if (relayControllerPresent) {
          setHostTransportMode('relay');
          broadcastTelemetry(true);
        } else if (!isP2PDataChannelOpen()) {
          evaluateControllerDisconnect();
        }
      };

      activePc.onicecandidate = (event) => {
        if (pc !== activePc) return;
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
        if (pc !== activePc) return;
        const st = activePc.connectionState;
        const iceSt = activePc.iceConnectionState;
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
              setHostTransportMode('relay');
              broadcastTelemetry(true);
            }
          } else {
            cleanupPeerConnection(true);
            evaluateControllerDisconnect();
          }
        }
      };

      activePc.onconnectionstatechange = handlePeerStateChange;
      activePc.oniceconnectionstatechange = handlePeerStateChange;

      const offer = await activePc.createOffer();
      await activePc.setLocalDescription(offer);

      if (socket && roomCode) {
        socket.emit('webrtc:offer', {
          roomCode,
          offer: activePc.localDescription,
          sdp: activePc.localDescription
        });
      }
    } catch (err) {
      console.warn('[Offscreen] WebRTC offer creation failed, using Relay:', err);
      setHostTransportMode('relay');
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

        // 0x01 Ping (2 bytes): immediately echo fresh [0x02, seqByte] (Bug #13 fix)
        if (opcode === OP_PING && bytes.length >= 2) {
          if (isP2PDataChannelOpen()) {
            dataChannel.send(new Uint8Array([OP_PONG, bytes[1]]));
          }
          sendDataChannelPing(false);
          return;
        }

        // 0x02 Pong (2 bytes): compute filtered one-way latency and clear pingTimestamps[seqByte] (Bug #14 fix)
        if (opcode === OP_PONG && bytes.length >= 2) {
          const seqByte = bytes[1];
          const t0 = pingTimestamps[seqByte];
          pingTimestamps[seqByte] = 0;
          if (t0 > 0) {
            setHostTransportMode('p2p');
            recordRttSample(performance.now() - t0);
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
        setHostTransportMode('p2p');
        recordRttSample(performance.now() - packet.t0);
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
      // Bug #13 fix: allocate fresh 2-byte Uint8Array([OP_PING, seqByte])
      const seqByte = (pingSeqByte = (pingSeqByte + 1) & 0xff);
      pingTimestamps[seqByte] = now;
      dataChannel.send(new Uint8Array([OP_PING, seqByte]));
    } catch (_e) {}
  }

  function cleanupPeerConnection(clearIceCandidates = true) {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    // Bug #16 fix: detach event listeners before closing to prevent stale close events
    if (dataChannel) {
      const oldDc = dataChannel;
      dataChannel = null;
      oldDc.onopen = null;
      oldDc.onmessage = null;
      oldDc.onclose = null;
      oldDc.onerror = null;
      try {
        oldDc.close();
      } catch (_e) {}
    }
    if (pc) {
      const oldPc = pc;
      pc = null;
      oldPc.onicecandidate = null;
      oldPc.onconnectionstatechange = null;
      oldPc.oniceconnectionstatechange = null;
      try {
        oldPc.close();
      } catch (_e) {}
    }
    if (clearIceCandidates) {
      pendingIceCandidates = [];
    }
  }

  // Active 120ms periodic host-side ping loop so TV HUD latency updates continuously
  setInterval(() => {
    if (isP2PDataChannelOpen()) {
      sendDataChannelPing(false);
    }
    if (
      !isP2PHealthy() &&
      (controllerConnected || relayControllerPresent) &&
      socket &&
      socket.connected &&
      roomCode
    ) {
      const nowPerf = performance.now();
      if (nowPerf - lastRelayPingTs >= 450) {
        lastRelayPingTs = nowPerf;
        socket.emit('relay:ping', { roomCode, t0: nowPerf });
      }
      const nowWall = Date.now();
      if (
        isP2PDataChannelOpen() &&
        nowWall - lastP2PActivityTs > 3500 &&
        nowWall - lastP2PReofferTs > 4500
      ) {
        lastP2PReofferTs = nowWall;
        startWebRTCOffer();
      }
    }
  }, HOST_PING_INTERVAL_MS);

  // 20-second keepalive heartbeat to prevent Service Worker or Offscreen idle suspension
  setInterval(() => {
    extApi.runtime.sendMessage({ type: 'OFFSCREEN_KEEPALIVE' }).catch(() => {});
  }, 20000);

  // Boot handshake with background.js
  extApi.runtime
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
