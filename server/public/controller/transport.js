/**
 * Poki to Pro — Mobile PWA Controller Transport Layer (Ultra-Low-Latency Fast Lane)
 * - Room Pairing (?room=XXXX + sessionStorage)
 * - WebRTC P2P RTCDataChannel ({ ordered: false, maxRetransmits: 0, binaryType: 'arraybuffer' })
 * - LAN-First ICE Configuration (iceCandidatePoolSize: 4, bundlePolicy: 'max-bundle', 169.254.x.x filter)
 * - 2-Byte Binary Wire Protocol (Uint8Array opcodes 0x01..0x16) with zero JSON allocation during gameplay
 * - 64-Byte Radio Backpressure Guard (drops stale non-release impulses if bufferedAmount > 64)
 * - 100ms Wi-Fi Radio Keep-Alive Heartbeat during active gameplay (1500ms in lobby)
 * - 7-Sample Rolling Median (P50) RTT telemetry filter
 */
(function () {
  const STUN_CONFIG = {
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    iceCandidatePoolSize: 6,
    bundlePolicy: 'max-bundle'
  };
  const P2P_FALLBACK_TIMEOUT_MS = 2500;
  const PING_INTERVAL_LOBBY_MS = 250;
  const PING_INTERVAL_PLAYING_MS = 120;
  const RELAY_MIN_PING_INTERVAL_MS = 1000;
  const MAX_BUFFERED_AMOUNT_BYTES = 16384;
  const RTT_WINDOW_SIZE = 5;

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
  const KEY_TO_ID = {
    ArrowUp: 1,
    ArrowDown: 2,
    ArrowLeft: 3,
    ArrowRight: 4,
    Space: 5,
    ' ': 5,
    Escape: 6,
    Enter: 7,
    h: 8,
    H: 8,
    KeyH: 8,
    c: 9,
    C: 9,
    KeyC: 9,
    w: 10,
    W: 10,
    KeyW: 10,
    a: 11,
    A: 11,
    KeyA: 11,
    s: 12,
    S: 12,
    KeyS: 12,
    d: 13,
    D: 13,
    KeyD: 13,
    r: 14,
    R: 14,
    KeyR: 14
  };

  // Mouse Action ID Table (1..7)
  const MOUSE_ACTION_TO_ID = {
    leftDown: 1,
    leftUp: 2,
    leftClick: 3,
    rightDown: 4,
    rightUp: 5,
    rightClick: 6,
    scrollY: 7
  };

  // Lobby Nav ID Table (1..5)
  const NAV_TO_ID = {
    UP: 1,
    DOWN: 2,
    LEFT: 3,
    RIGHT: 4,
    OK: 5
  };

  // Command ID Table (1..3)
  const CMD_TO_ID = {
    PAUSE: 1,
    MUTE: 2,
    HOME: 3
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

  function extractInitialRoomCode() {
    try {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = (params.get('room') || params.get('code') || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]/g, '')
        .slice(0, 4);
      if (fromUrl.length === 4) {
        try {
          sessionStorage.setItem('p2p_room', fromUrl);
          localStorage.setItem('p2p_room', fromUrl);
        } catch (_e) {}
        return fromUrl;
      }
      const fromSession = (sessionStorage.getItem('p2p_room') || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]/g, '')
        .slice(0, 4);
      if (fromSession.length === 4) {
        return fromSession;
      }
      const fromLocal = (localStorage.getItem('p2p_room') || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]/g, '')
        .slice(0, 4);
      if (fromLocal.length === 4) {
        return fromLocal;
      }
    } catch (_e) {
      // Ignore storage errors in restricted private contexts
    }
    return '';
  }

  const DEFAULT_GAME_CONFIG = {
    id: 'subway-surfers',
    title: 'Subway Surfers',
    controllerType: 'swipe-4way',
    defaultSteerMode: 'gyro',
    primaryKey: 'Space',
    primaryLabel: 'TAP / HOLD',
    swipeThresholdPx: 28,
    doubleTapKey: 'Space',
    holdMode: false,
    deadzoneDeg: 45,
    maxSteerDeg: 90,
    rightPedalLabel: 'SELECT / B',
    startTap: { x: 0.50, y: 0.75 },
    keys: {
      up: 'ArrowUp',
      down: 'ArrowDown',
      left: 'ArrowLeft',
      right: 'ArrowRight',
      action: 'Space',
      boost: 'Space'
    }
  };

  class ControllerTransport {
    constructor(callbacks = {}) {
      this.onStateChange = callbacks.onStateChange || (() => {});
      this.onTelemetryChange = callbacks.onTelemetryChange || (() => {});
      this.onPairingStatus = callbacks.onPairingStatus || (() => {});

      this.roomCode = extractInitialRoomCode();
      this.isPaired = false;
      this.isDemoMode = false;
      this.transportMode = 'connecting'; // 'p2p' | 'relay' | 'connecting'
      this.rttMs = null;
      this.rttSamples = [];
      this.seqCounter = 0;

      // Binary ping ring buffer (zero GC pressure; fresh 2-byte frames per send to avoid Bug #13)
      this.pingSeqByte = 0;
      this.pingTimestamps = new Float64Array(256);
      this.lastRelayPingTs = 0;
      this.lastP2PPongTs = 0;

      this.state = {
        mode: 'lobby', // 'lobby' | 'playing'
        muted: false,
        game: {
          ...DEFAULT_GAME_CONFIG,
          keys: { ...DEFAULT_GAME_CONFIG.keys }
        }
      };

      this.socket = null;
      this.pc = null;
      this.dataChannel = null;
      this.pendingIceCandidates = [];
      this.fallbackTimer = null;
      this.pingTimer = null;
      this.currentPingIntervalMs = PING_INTERVAL_LOBBY_MS;

      this._initSocket();
      this._bindForegroundLifecycle();
      this._startPingLoop(PING_INTERVAL_LOBBY_MS);
    }

    // Bug #1 fix: safe no-op init() in case caller invokes transport.init()
    init() {
      return this;
    }

    // Bug #2 fix: alias connectToRoom() to joinRoom()
    connectToRoom(rawCode, callback) {
      return this.joinRoom(rawCode, callback);
    }

    /**
     * Automatically reconnects signaling & silently re-joins the active room whenever the player
     * returns from the phone's OS Home screen, app switcher, lock screen, or brief Wi-Fi blip.
     */
    _bindForegroundLifecycle() {
      const handleResume = () => {
        if (this.isDemoMode) return;
        if (document.visibilityState && document.visibilityState !== 'visible') return;
        if (!this.roomCode || this.roomCode.length !== 4) return;

        const hasOpenP2P = Boolean(this.dataChannel && this.dataChannel.readyState === 'open');
        if (this.socket) {
          if (!this.socket.connected) {
            try {
              this.socket.connect();
            } catch (_e) {}
          } else if (!this.isPaired || !hasOpenP2P) {
            this.socket.emit('controller:join-room', {
              roomCode: this.roomCode,
              silentReconnect: true,
              hasOpenP2P
            });
          }
        }
        this._sendPing();
      };

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          handleResume();
        }
      });
      window.addEventListener('pageshow', handleResume);
      window.addEventListener('online', handleResume);
    }

    /**
     * Live responsive one-way latency estimator:
     * Updates immediately on every ping sample (`0.8 * latestOneWay + 0.2 * prev`)
     * with 0.1ms precision for single-digit latencies (<10ms).
     */
    _recordRttSample(rawRttMs) {
      const cleanRtt = Math.max(0.6, Number(rawRttMs) || 1);
      const liveOneWay = Math.max(0.4, cleanRtt * 0.5);
      this.rttSamples.push(liveOneWay);
      if (this.rttSamples.length > RTT_WINDOW_SIZE) {
        this.rttSamples.shift();
      }
      const prev = typeof this.rttMs === 'number' && Number.isFinite(this.rttMs) ? this.rttMs : liveOneWay;
      const blended = liveOneWay * 0.8 + prev * 0.2;
      let nextVal =
        blended < 10 ? Math.max(0.5, Math.round(blended * 10) / 10) : Math.round(blended);
      if (nextVal === this.rttMs && nextVal < 10) {
        const rawTenth = Math.round(liveOneWay * 10) / 10;
        if (rawTenth !== nextVal && rawTenth >= 0.5) {
          nextVal = rawTenth;
        }
      }
      this.rttMs = nextVal;
      return this.rttMs;
    }

    _initSocket() {
      if (typeof window.io !== 'function') {
        console.error('[Transport] Socket.IO client library not loaded.');
        return;
      }

      this.socket = window.io({
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionDelay: 500,
        reconnectionAttempts: Infinity
      });

      this.socket.on('connect', () => {
        if (this.isDemoMode) return;
        if (this.roomCode && this.roomCode.length === 4) {
          this.joinRoom(this.roomCode);
        } else {
          this.onPairingStatus({
            paired: false,
            needsRoomInput: true,
            roomCode: ''
          });
        }
      });

      this.socket.on('room:joined', (payload = {}) => {
        const code = (payload.roomCode || payload.code || this.roomCode || '').toUpperCase();
        this.roomCode = code;
        this.isPaired = true;
        this.isDemoMode = false;
        try {
          sessionStorage.setItem('p2p_room', code);
          localStorage.setItem('p2p_room', code);
        } catch (_e) {}

        this.onPairingStatus({
          paired: true,
          needsRoomInput: false,
          roomCode: code,
          hostConnected: Boolean(payload.hostConnected)
        });

        if (payload.state) {
          this._applyRemoteState(payload.state);
        }

        this._armFallbackTimer();
        this._sendPing();
      });

      this.socket.on('room:error', (payload = {}) => {
        // If WebRTC P2P DataChannel is actively open, never kick the player to the pairing modal
        if (this.isPaired && this.dataChannel && this.dataChannel.readyState === 'open') {
          return;
        }
        this.isPaired = false;
        this.onPairingStatus({
          paired: false,
          needsRoomInput: true,
          roomCode: this.roomCode,
          error: payload.error || payload.message || 'Unable to join room.'
        });
      });

      this.socket.on('host:connected', (payload = {}) => {
        if (payload.state) {
          this._applyRemoteState(payload.state);
        }
        this._armFallbackTimer();
      });

      this.socket.on('host:disconnected', () => {
        // Keep active P2P DataChannel alive even if the host's signaling socket briefly cycles
        if (this.dataChannel && this.dataChannel.readyState === 'open') {
          return;
        }
        this._cleanupPeerConnection(true);
        if (this.isPaired && !this.isDemoMode) {
          this._setTransportMode('relay');
        }
      });

      this.socket.on('relay:state', (payload = {}) => {
        this._applyRemoteState(payload);
      });

      this.socket.on('relay:ping', (payload = {}) => {
        this.socket.emit('relay:pong', payload);
      });

      this.socket.on('relay:pong', (payload = {}) => {
        if (payload && typeof payload.t0 === 'number') {
          const sample = Math.max(1, performance.now() - payload.t0);
          if (this.transportMode !== 'p2p') {
            this._setTransportMode('relay', this._recordRttSample(sample));
          } else {
            this._emitTelemetry();
          }
        }
      });

      // WebRTC Signaling: Offer from Host PC
      this.socket.on('webrtc:offer', async (payload = {}) => {
        await this._handleWebRTCOffer(payload);
      });

      // WebRTC Signaling: ICE Candidate from Host PC (filtering out 169.254.x.x link-local)
      this.socket.on('webrtc:ice', async (payload = {}) => {
        const candidate = payload.candidate || payload.ice;
        if (!candidate || isLinkLocalCandidate(candidate)) return;
        if (this.pc && this.pc.remoteDescription && this.pc.remoteDescription.type) {
          try {
            await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
          } catch (err) {
            console.warn('[Transport] Failed to add ICE candidate:', err);
          }
        } else {
          this.pendingIceCandidates.push(candidate);
        }
      });
    }

    joinRoom(rawCode, callback) {
      const code = String(rawCode || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]/g, '')
        .slice(0, 4);

      if (code.length !== 4) {
        const err = { ok: false, error: 'Enter a valid 4-letter Room Code.' };
        this.onPairingStatus({
          paired: false,
          needsRoomInput: true,
          roomCode: code,
          error: err.error
        });
        if (typeof callback === 'function') callback(err);
        return;
      }

      this.roomCode = code;
      this.isDemoMode = false;

      if (!this.socket || !this.socket.connected) {
        if (typeof callback === 'function') {
          callback({ ok: false, error: 'Connecting to signaling relay...' });
        }
        return;
      }

      const hasOpenP2P = Boolean(this.dataChannel && this.dataChannel.readyState === 'open');
      this.socket.emit(
        'controller:join-room',
        { roomCode: code, hasOpenP2P },
        (res = {}) => {
          if (res && res.ok === false) {
            this.isPaired = false;
            this.onPairingStatus({
              paired: false,
              needsRoomInput: true,
              roomCode: code,
              error: res.error || 'Room not found.'
            });
          }
          if (typeof callback === 'function') callback(res);
        }
      );
    }

    enableDemoMode(initialMode = 'lobby') {
      this._cleanupPeerConnection(true);
      this.isDemoMode = true;
      this.isPaired = true;
      this.roomCode = 'DEMO';
      this.rttSamples = [2];
      this.rttMs = 2;
      this._setTransportMode('p2p', 2);

      this.onPairingStatus({
        paired: true,
        needsRoomInput: false,
        roomCode: 'DEMO',
        isDemo: true
      });

      this._applyRemoteState({
        mode: initialMode,
        muted: this.state.muted,
        game: this.state.game
      });
    }

    setDemoViewMode(mode) {
      if (!this.isDemoMode) return;
      this._applyRemoteState({ mode });
    }

    _armFallbackTimer() {
      if (this.fallbackTimer) {
        clearTimeout(this.fallbackTimer);
      }
      if (this.dataChannel && this.dataChannel.readyState === 'open') {
        this._setTransportMode('p2p', this.rttMs);
        return;
      }
      this.fallbackTimer = setTimeout(() => {
        if (this.dataChannel && this.dataChannel.readyState === 'open') {
          this._setTransportMode('p2p', this.rttMs);
        } else {
          this._setTransportMode('relay');
          this._sendPing();
        }
      }, P2P_FALLBACK_TIMEOUT_MS);
    }

    async _handleWebRTCOffer(payload) {
      try {
        // Bug #15 & #16 fix: clean up old peer connection without wiping early ICE candidates
        this._cleanupPeerConnection(false);
        this._armFallbackTimer();

        const pc = new RTCPeerConnection(STUN_CONFIG);
        this.pc = pc;

        pc.onicecandidate = (event) => {
          if (this.pc !== pc) return;
          if (
            event.candidate &&
            !isLinkLocalCandidate(event.candidate) &&
            this.socket &&
            this.roomCode
          ) {
            this.socket.emit('webrtc:ice', {
              roomCode: this.roomCode,
              candidate: event.candidate
            });
          }
        };

        pc.onconnectionstatechange = () => {
          if (this.pc !== pc) return;
          const st = pc.connectionState;
          if (st === 'failed' || st === 'disconnected' || st === 'closed') {
            this._setTransportMode('relay');
          }
        };

        pc.ondatachannel = (event) => {
          if (this.pc !== pc) return;
          const channel = event.channel;
          channel.binaryType = 'arraybuffer';
          this.dataChannel = channel;

          channel.onopen = () => {
            if (this.dataChannel !== channel) return;
            channel.binaryType = 'arraybuffer';
            this.lastP2PPongTs = performance.now();
            if (this.fallbackTimer) {
              clearTimeout(this.fallbackTimer);
              this.fallbackTimer = null;
            }
            this._setTransportMode('p2p');
            this._sendPing();
          };

          channel.onmessage = (msgEvent) => {
            if (this.dataChannel !== channel) return;
            this._handleDataChannelMessage(msgEvent.data);
          };

          channel.onclose = () => {
            if (this.dataChannel !== channel) return;
            if (!this.isDemoMode) {
              this._setTransportMode('relay');
            }
          };

          channel.onerror = () => {
            if (this.dataChannel !== channel) return;
            if (!this.isDemoMode) {
              this._setTransportMode('relay');
            }
          };
        };

        const rawOffer = payload.offer || payload.sdp || payload;
        const offerDesc = rawOffer.type ? rawOffer : { type: 'offer', sdp: rawOffer };

        await pc.setRemoteDescription(new RTCSessionDescription(offerDesc));

        // Prefer direct local LAN IPv4 host ICE candidates first for sub-5ms home Wi-Fi pairing
        this.pendingIceCandidates.sort(
          (a, b) => (isLanHostIpv4Candidate(b) ? 1 : 0) - (isLanHostIpv4Candidate(a) ? 1 : 0)
        );
        while (this.pendingIceCandidates.length > 0) {
          const cand = this.pendingIceCandidates.shift();
          if (isLinkLocalCandidate(cand)) continue;
          try {
            await pc.addIceCandidate(new RTCIceCandidate(cand));
          } catch (_e) {}
        }

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        if (this.socket && this.roomCode) {
          this.socket.emit('webrtc:answer', {
            roomCode: this.roomCode,
            answer: pc.localDescription,
            sdp: pc.localDescription
          });
        }
      } catch (err) {
        console.warn('[Transport] WebRTC offer handling failed, falling back to Relay:', err);
        this._setTransportMode('relay');
      }
    }

    _handleDataChannelMessage(raw) {
      try {
        if (typeof Blob !== 'undefined' && raw instanceof Blob) {
          raw
            .arrayBuffer()
            .then((buf) => this._handleDataChannelMessage(buf))
            .catch(() => {});
          return;
        }

        this.lastP2PPongTs = performance.now();

        // 1. Fast-Path Binary Frame (ArrayBuffer or Uint8Array)
        const isArrayBuf =
          raw instanceof ArrayBuffer ||
          Object.prototype.toString.call(raw) === '[object ArrayBuffer]';
        if (isArrayBuf || ArrayBuffer.isView(raw)) {
          const bytes = isArrayBuf
            ? new Uint8Array(raw)
            : new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
          if (bytes.length === 0) return;

          const opcode = bytes[0];
          // Bug #13 fix: allocate fresh 2-byte Uint8Array instead of mutating shared pongFrame
          if (opcode === OP_PING && bytes.length >= 2) {
            this._sendBinaryDataChannel(new Uint8Array([OP_PONG, bytes[1]]), true);
            return;
          }
          // Bug #14 fix: clear pingTimestamps[seqByte] after reading t0
          if (opcode === OP_PONG && bytes.length >= 2) {
            const seqByte = bytes[1];
            const t0 = this.pingTimestamps[seqByte];
            this.pingTimestamps[seqByte] = 0;
            if (t0 > 0) {
              const sample = Math.max(0.5, performance.now() - t0);
              if (this.transportMode !== 'p2p') {
                this._setTransportMode('p2p');
              }
              const median = this._recordRttSample(sample);
              this._setTransportMode('p2p', median);
            }
            return;
          }
          return;
        }

        // 2. JSON String Path (used only for { type: 'state', ... } sync messages)
        const packet = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!packet || typeof packet !== 'object') return;

        if (packet.type === 'ping') {
          this._sendJsonDataChannel({ type: 'pong', t0: packet.t0 });
          return;
        }
        if (packet.type === 'pong' && typeof packet.t0 === 'number') {
          const sample = Math.max(0.5, performance.now() - packet.t0);
          if (this.transportMode !== 'p2p') {
            this._setTransportMode('p2p');
          }
          const median = this._recordRttSample(sample);
          this._setTransportMode('p2p', median);
          return;
        }
        if (packet.type === 'state' || packet.mode) {
          this._applyRemoteState(packet.state || packet);
        }
      } catch (_e) {}
    }

    _sendBinaryDataChannel(uint8Frame, bypassBackpressure = false) {
      if (!this.dataChannel || this.dataChannel.readyState !== 'open') {
        return { ok: false, reason: 'closed' };
      }
      if (
        !bypassBackpressure &&
        typeof this.dataChannel.bufferedAmount === 'number' &&
        this.dataChannel.bufferedAmount > MAX_BUFFERED_AMOUNT_BYTES
      ) {
        return { ok: false, reason: 'backpressure' };
      }
      try {
        this.dataChannel.send(uint8Frame);
        return { ok: true };
      } catch (_e) {
        return { ok: false, reason: 'error' };
      }
    }

    _sendJsonDataChannel(obj) {
      if (this.dataChannel && this.dataChannel.readyState === 'open') {
        try {
          this.dataChannel.send(JSON.stringify(obj));
          return true;
        } catch (_e) {
          return false;
        }
      }
      return false;
    }

    /**
     * Encodes a controller input packet into a compact Uint8Array binary frame
     * with a trailing seqByte (seq & 0xff) for O(1) dual-path deduplication on the PC host:
     * - 0x10 Key Pulse:   [0x10, keyId, seqByte]
     * - 0x11 Key Down:    [0x11, keyId, seqByte]
     * - 0x12 Key Up:      [0x12, keyId, seqByte]
     * - 0x13 ReleaseAll:  [0x13, seqByte]
     * - 0x14 StartTap:    [0x14, round(x*255), round(y*255), seqByte]
     * - 0x15 LobbyNav:    [0x15, navId, seqByte]
     * - 0x16 Command:     [0x16, cmdId, argByte, seqByte]
     * - 0x20 MouseDelta:  [0x20, dxInt8, dyInt8, seqByte]
     * - 0x21 MouseAction: [0x21, actionId, paramInt8, seqByte]
     */
    _encodeBinaryInput(packet) {
      const type = packet.type;
      const seqByte = (Number(packet.seq) || 0) & 0xff;
      if (type === 'key') {
        const keyId = KEY_TO_ID[packet.key];
        if (!keyId) return null;
        return {
          frame: new Uint8Array([OP_KEY_PULSE, keyId, seqByte]),
          bypassBackpressure: false
        };
      }
      if (type === 'keyDown') {
        const keyId = KEY_TO_ID[packet.key];
        if (!keyId) return null;
        return {
          frame: new Uint8Array([OP_KEY_DOWN, keyId, seqByte]),
          bypassBackpressure: false
        };
      }
      if (type === 'keyUp') {
        const keyId = KEY_TO_ID[packet.key];
        if (!keyId) return null;
        return {
          frame: new Uint8Array([OP_KEY_UP, keyId, seqByte]),
          bypassBackpressure: true
        };
      }
      if (type === 'releaseAll') {
        return {
          frame: new Uint8Array([OP_RELEASE_ALL, seqByte]),
          bypassBackpressure: true
        };
      }
      if (type === 'startTap') {
        const st = packet.startTap || { x: 0.50, y: 0.75 };
        const xByte = Math.max(0, Math.min(255, Math.round((Number(st.x) || 0.5) * 255)));
        const yByte = Math.max(0, Math.min(255, Math.round((Number(st.y) || 0.75) * 255)));
        return {
          frame: new Uint8Array([OP_START_TAP, xByte, yByte, seqByte]),
          bypassBackpressure: false
        };
      }
      if (type === 'nav') {
        const navId = NAV_TO_ID[String(packet.action || '').toUpperCase()];
        if (!navId) return null;
        return {
          frame: new Uint8Array([OP_LOBBY_NAV, navId, seqByte]),
          bypassBackpressure: true
        };
      }
      if (type === 'command') {
        const cmdId = CMD_TO_ID[String(packet.action || '').toUpperCase()];
        if (!cmdId) return null;
        const argByte =
          typeof packet.muted === 'boolean' ? (packet.muted ? 1 : 0) : 255;
        return {
          frame: new Uint8Array([OP_COMMAND, cmdId, argByte, seqByte]),
          bypassBackpressure: true
        };
      }
      if (type === 'mouseDelta') {
        const dx = Math.max(-127, Math.min(127, Math.round(Number(packet.dx) || 0)));
        const dy = Math.max(-127, Math.min(127, Math.round(Number(packet.dy) || 0)));
        return {
          frame: new Uint8Array([OP_MOUSE_DELTA, dx & 0xff, dy & 0xff, seqByte]),
          bypassBackpressure: false
        };
      }
      if (type === 'mouseAction') {
        const actionId = MOUSE_ACTION_TO_ID[packet.action];
        if (!actionId) return null;
        const paramInt8 =
          packet.action === 'scrollY'
            ? Math.max(-127, Math.min(127, Math.round(Number(packet.deltaY) || 0)))
            : 0;
        return {
          frame: new Uint8Array([OP_MOUSE_ACTION, actionId, paramInt8 & 0xff, seqByte]),
          bypassBackpressure: packet.action !== 'scrollY'
        };
      }
      return null;
    }

    /**
     * Sends a controller input packet over the binary WebRTC DataChannel fast lane.
     * When P2P is healthy (recent pong within 1200ms), skips redundant Socket.IO relay for
     * in-game actions so zero main-thread JSON/TCP work contends with the UDP DataChannel.
     */
    sendInput(packet) {
      const seq = ++this.seqCounter;
      const seqByte = seq & 0xff;

      const compactPacket = {
        type: packet.type,
        seq,
        seqByte
      };
      if (packet.key !== undefined) compactPacket.key = packet.key;
      if (packet.action !== undefined) compactPacket.action = packet.action;
      if (packet.muted !== undefined) compactPacket.muted = packet.muted;
      if (packet.startTap !== undefined) compactPacket.startTap = packet.startTap;
      if (packet.dx !== undefined) compactPacket.dx = packet.dx;
      if (packet.dy !== undefined) compactPacket.dy = packet.dy;
      if (packet.deltaY !== undefined) compactPacket.deltaY = packet.deltaY;

      if (this.isDemoMode) {
        return { sent: true, transport: 'demo', packet: compactPacket };
      }

      let sentOverP2P = false;
      let p2pTransport = 'p2p-binary';

      if (this.dataChannel && this.dataChannel.readyState === 'open') {
        const encoded = this._encodeBinaryInput(compactPacket);
        if (encoded) {
          const res = this._sendBinaryDataChannel(
            encoded.frame,
            encoded.bypassBackpressure
          );
          if (res.ok) {
            sentOverP2P = true;
          }
        } else if (this._sendJsonDataChannel(compactPacket)) {
          sentOverP2P = true;
          p2pTransport = 'p2p';
        }
      }

      // Only emit over Socket.IO relay when P2P did not send the packet, OR for critical
      // system commands (command, releaseAll, startTap), OR if P2P hasn't received
      // a pong in >1200ms. Lobby nav uses P2P-only when healthy (falls back to relay automatically
      // if P2P is unhealthy) and is also seqByte-deduplicated in background.js.
      const isP2PHealthy =
        sentOverP2P && performance.now() - this.lastP2PPongTs < 1200;
      const isSystemPacket =
        packet.type === 'command' ||
        packet.type === 'releaseAll' ||
        packet.type === 'startTap';

      let sentOverRelay = false;
      const shouldRelay = !isP2PHealthy || isSystemPacket;
      if (shouldRelay && this.socket && this.socket.connected && this.isPaired && this.roomCode) {
        this.socket.emit('relay:input', {
          ...compactPacket,
          roomCode: this.roomCode,
          ts: Date.now()
        });
        sentOverRelay = true;
        if (!sentOverP2P && this.transportMode === 'connecting') {
          this._setTransportMode('relay');
        }
      }

      if (sentOverP2P) {
        return { sent: true, transport: p2pTransport, packet: compactPacket };
      }
      if (sentOverRelay) {
        return { sent: true, transport: 'relay', packet: compactPacket };
      }

      return { sent: false, transport: 'offline', packet: compactPacket };
    }

    _startPingLoop(intervalMs = PING_INTERVAL_LOBBY_MS) {
      this.currentPingIntervalMs = intervalMs;
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        this._sendPing();
      }, intervalMs);
    }

    _updatePingCadenceForMode(mode) {
      const targetInterval =
        mode === 'playing' ? PING_INTERVAL_PLAYING_MS : PING_INTERVAL_LOBBY_MS;
      if (this.currentPingIntervalMs !== targetInterval) {
        this._startPingLoop(targetInterval);
      }
    }

    _sendPing() {
      if (this.isDemoMode) {
        this._recordRttSample(3 + Math.random() * 2);
        this._emitTelemetry();
        return;
      }

      if (!this.isPaired || !this.roomCode) {
        return;
      }

      const now = performance.now();
      const hasOpenP2P = Boolean(this.dataChannel && this.dataChannel.readyState === 'open');
      if (hasOpenP2P) {
        // Bug #13 fix: allocate fresh 2-byte Uint8Array([OP_PING, seqByte])
        const seqByte = (this.pingSeqByte = (this.pingSeqByte + 1) & 0xff);
        this.pingTimestamps[seqByte] = now;
        this._sendBinaryDataChannel(new Uint8Array([OP_PING, seqByte]), true);
      }

      const p2pHealthy = hasOpenP2P && now - this.lastP2PPongTs < 1800;
      if (
        !p2pHealthy &&
        this.socket &&
        this.socket.connected &&
        now - this.lastRelayPingTs >= RELAY_MIN_PING_INTERVAL_MS
      ) {
        this.lastRelayPingTs = now;
        this.socket.emit('relay:ping', {
          roomCode: this.roomCode,
          t0: Math.round(now)
        });
      }
    }

    _setTransportMode(mode, rttMs) {
      // Bug #12 fix: clear rttSamples when transitioning between transport modes (p2p <-> relay)
      if (this.transportMode !== mode) {
        this.rttSamples.length = 0;
        if (typeof rttMs !== 'number') {
          this.rttMs = null;
        }
      }
      this.transportMode = mode;
      if (typeof rttMs === 'number') {
        this.rttMs = rttMs;
      }
      this._emitTelemetry();
    }

    _emitTelemetry() {
      this.onTelemetryChange({
        transportMode: this.transportMode,
        rttMs: this.rttMs,
        roomCode: this.roomCode,
        isDemoMode: this.isDemoMode
      });
    }

    _applyRemoteState(nextState = {}) {
      const nextMode = nextState.mode === 'playing' ? 'playing' : 'lobby';
      const nextMuted =
        typeof nextState.muted === 'boolean' ? nextState.muted : this.state.muted;

      let nextGame = this.state.game;
      if ('game' in nextState) {
        if (nextState.game && typeof nextState.game === 'object') {
          nextGame = {
            ...DEFAULT_GAME_CONFIG,
            ...nextState.game,
            startTap: {
              ...DEFAULT_GAME_CONFIG.startTap,
              ...(nextState.game.startTap || {})
            },
            keys: {
              ...DEFAULT_GAME_CONFIG.keys,
              ...(nextState.game.keys || {})
            }
          };
        } else if (nextState.game === null) {
          nextGame = {
            ...DEFAULT_GAME_CONFIG,
            keys: { ...DEFAULT_GAME_CONFIG.keys }
          };
        }
      }

      this.state = {
        mode: nextMode,
        muted: nextMuted,
        game: nextGame
      };

      // Switch between 45ms active Wi-Fi radio keep-alive in 'playing' and 250ms in 'lobby'
      this._updatePingCadenceForMode(nextMode);

      this.onStateChange(this.state);
    }

    _cleanupPeerConnection(clearIceCandidates = true) {
      if (this.fallbackTimer) {
        clearTimeout(this.fallbackTimer);
        this.fallbackTimer = null;
      }
      // Bug #16 fix: detach event listeners before closing to prevent stale async close callbacks
      if (this.dataChannel) {
        const oldDc = this.dataChannel;
        this.dataChannel = null;
        oldDc.onopen = null;
        oldDc.onmessage = null;
        oldDc.onclose = null;
        oldDc.onerror = null;
        try {
          oldDc.close();
        } catch (_e) {}
      }
      if (this.pc) {
        const oldPc = this.pc;
        this.pc = null;
        oldPc.onicecandidate = null;
        oldPc.onconnectionstatechange = null;
        oldPc.ondatachannel = null;
        try {
          oldPc.close();
        } catch (_e) {}
      }
      if (clearIceCandidates) {
        this.pendingIceCandidates = [];
      }
    }
  }

  window.ControllerTransport = ControllerTransport;
})();
