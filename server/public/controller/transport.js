/**
 * Poki to Pro — Mobile PWA Controller Transport Layer
 * - Room Pairing (?room=XXXX + sessionStorage)
 * - WebRTC P2P RTCDataChannel ({ ordered: false, maxRetransmits: 0 }, iceCandidatePoolSize: 4)
 * - Ultra-compact DataChannel wire format (omitting redundant roomCode/metadata strings)
 * - 350ms Wi-Fi Radio Keep-Alive Heartbeat during active gameplay (2000ms in lobby)
 *   to prevent 100ms+ 802.11 power-save micro-sleep spikes
 * - Exponential Moving Average (EMA: 0.6 prev + 0.4 sample) RTT telemetry smoothing
 */
(function () {
  const STUN_CONFIG = {
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    iceCandidatePoolSize: 4
  };
  const P2P_FALLBACK_TIMEOUT_MS = 2500;
  const PING_INTERVAL_LOBBY_MS = 2000;
  const PING_INTERVAL_PLAYING_MS = 350;

  function extractInitialRoomCode() {
    try {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = (params.get('room') || params.get('code') || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]/g, '')
        .slice(0, 4);
      if (fromUrl.length === 4) {
        sessionStorage.setItem('p2p_room', fromUrl);
        return fromUrl;
      }
      const fromStorage = (sessionStorage.getItem('p2p_room') || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]/g, '')
        .slice(0, 4);
      if (fromStorage.length === 4) {
        return fromStorage;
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
      this.seqCounter = 0;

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
      this._startPingLoop(PING_INTERVAL_LOBBY_MS);
    }

    _recordRttSample(sampleMs) {
      const clamped = Math.max(1, Math.round(sampleMs));
      if (typeof this.rttMs === 'number') {
        this.rttMs = Math.max(1, Math.round(this.rttMs * 0.6 + clamped * 0.4));
      } else {
        this.rttMs = clamped;
      }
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

        // Start 2.5s timer for WebRTC P2P; if DataChannel isn't open within 2.5s, use Relay
        this._armFallbackTimer();
        this._sendPing();
      });

      this.socket.on('room:error', (payload = {}) => {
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
        this._cleanupPeerConnection();
        if (this.isPaired && !this.isDemoMode) {
          this._setTransportMode('relay', this.rttMs);
        }
      });

      this.socket.on('relay:state', (payload = {}) => {
        this._applyRemoteState(payload);
      });

      // Echo relay:ping if received from host
      this.socket.on('relay:ping', (payload = {}) => {
        this.socket.emit('relay:pong', payload);
      });

      this.socket.on('relay:pong', (payload = {}) => {
        if (payload && typeof payload.t0 === 'number') {
          const sample = Math.max(1, Math.round(performance.now() - payload.t0));
          const smoothed = this._recordRttSample(sample);
          if (this.transportMode !== 'p2p') {
            this._setTransportMode('relay', smoothed);
          } else {
            this._emitTelemetry();
          }
        }
      });

      // WebRTC Signaling: Offer from Host PC
      this.socket.on('webrtc:offer', async (payload = {}) => {
        await this._handleWebRTCOffer(payload);
      });

      // WebRTC Signaling: ICE Candidate from Host PC
      this.socket.on('webrtc:ice', async (payload = {}) => {
        const candidate = payload.candidate || payload.ice;
        if (!candidate) return;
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

      this.socket.emit('controller:join-room', { roomCode: code }, (res = {}) => {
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
      });
    }

    enableDemoMode(initialMode = 'lobby') {
      this._cleanupPeerConnection();
      this.isDemoMode = true;
      this.isPaired = true;
      this.roomCode = 'DEMO';
      this.rttMs = 3;
      this._setTransportMode('p2p', 3);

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
        this._setTransportMode('p2p', this.rttMs || 3);
        return;
      }
      this.fallbackTimer = setTimeout(() => {
        if (this.dataChannel && this.dataChannel.readyState === 'open') {
          this._setTransportMode('p2p', this.rttMs || 3);
        } else {
          this._setTransportMode('relay', this.rttMs || 24);
        }
      }, P2P_FALLBACK_TIMEOUT_MS);
    }

    async _handleWebRTCOffer(payload) {
      try {
        this._cleanupPeerConnection();
        this._armFallbackTimer();

        const pc = new RTCPeerConnection(STUN_CONFIG);
        this.pc = pc;
        this.pendingIceCandidates = [];

        pc.onicecandidate = (event) => {
          if (event.candidate && this.socket && this.roomCode) {
            this.socket.emit('webrtc:ice', {
              roomCode: this.roomCode,
              candidate: event.candidate
            });
          }
        };

        pc.onconnectionstatechange = () => {
          if (!this.pc) return;
          const st = this.pc.connectionState;
          if (st === 'failed' || st === 'disconnected' || st === 'closed') {
            this._setTransportMode('relay', this.rttMs);
          }
        };

        pc.ondatachannel = (event) => {
          const channel = event.channel;
          this.dataChannel = channel;

          channel.onopen = () => {
            if (this.fallbackTimer) {
              clearTimeout(this.fallbackTimer);
              this.fallbackTimer = null;
            }
            this._setTransportMode('p2p', this.rttMs || 3);
            this._sendPing();
          };

          channel.onmessage = (msgEvent) => {
            this._handleDataChannelMessage(msgEvent.data);
          };

          channel.onclose = () => {
            if (!this.isDemoMode) {
              this._setTransportMode('relay', this.rttMs);
            }
          };

          channel.onerror = () => {
            if (!this.isDemoMode) {
              this._setTransportMode('relay', this.rttMs);
            }
          };
        };

        const rawOffer = payload.offer || payload.sdp || payload;
        const offerDesc = rawOffer.type ? rawOffer : { type: 'offer', sdp: rawOffer };

        await pc.setRemoteDescription(new RTCSessionDescription(offerDesc));

        // Flush any queued ICE candidates
        while (this.pendingIceCandidates.length > 0) {
          const cand = this.pendingIceCandidates.shift();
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
        this._setTransportMode('relay', this.rttMs);
      }
    }

    _handleDataChannelMessage(raw) {
      try {
        const packet = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!packet || typeof packet !== 'object') return;

        if (packet.type === 'ping') {
          this._sendRawDataChannel({ type: 'pong', t0: packet.t0 });
          return;
        }
        if (packet.type === 'pong' && typeof packet.t0 === 'number') {
          const sample = Math.max(1, Math.round(performance.now() - packet.t0));
          const smoothed = this._recordRttSample(sample);
          this._setTransportMode('p2p', smoothed);
          return;
        }
        if (packet.type === 'state' || packet.mode) {
          this._applyRemoteState(packet.state || packet);
        }
      } catch (_e) {}
    }

    _sendRawDataChannel(obj) {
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
     * Sends a controller input packet over ultra-low-latency WebRTC DataChannel
     * using a compact peer-bound wire payload (omitting roomCode and redundant metadata),
     * or falls back seamlessly to Socket.IO relay:input.
     */
    sendInput(packet) {
      const seq = ++this.seqCounter;

      // Compact peer-bound payload for WebRTC DataChannel (< 48 bytes)
      const compactPacket = {
        type: packet.type,
        seq
      };
      if (packet.key !== undefined) compactPacket.key = packet.key;
      if (packet.action !== undefined) compactPacket.action = packet.action;
      if (packet.muted !== undefined) compactPacket.muted = packet.muted;
      if (packet.startTap !== undefined) compactPacket.startTap = packet.startTap;

      if (this.isDemoMode) {
        return { sent: true, transport: 'demo', packet: compactPacket };
      }

      if (this._sendRawDataChannel(compactPacket)) {
        return { sent: true, transport: 'p2p', packet: compactPacket };
      }

      if (this.socket && this.socket.connected && this.isPaired && this.roomCode) {
        const relayPacket = {
          ...compactPacket,
          roomCode: this.roomCode,
          ts: Date.now()
        };
        this.socket.emit('relay:input', relayPacket);
        if (this.transportMode === 'connecting') {
          this._setTransportMode('relay', this.rttMs);
        }
        return { sent: true, transport: 'relay', packet: relayPacket };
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
        this._recordRttSample(3 + Math.floor(Math.random() * 2));
        this._emitTelemetry();
        return;
      }

      if (!this.isPaired || !this.roomCode) {
        return;
      }

      const t0 = Math.round(performance.now());
      if (this.dataChannel && this.dataChannel.readyState === 'open') {
        // Compact ~18-byte P2P Wi-Fi radio keep-alive ping
        this._sendRawDataChannel({ type: 'ping', t0 });
      } else if (this.socket && this.socket.connected) {
        // In relay mode, keep 2s interval feel so we don't spam the WebSocket server
        this.socket.emit('relay:ping', { roomCode: this.roomCode, t0 });
      }
    }

    _setTransportMode(mode, rttMs) {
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

      // Switch between 350ms active Wi-Fi radio keep-alive in 'playing' and 2000ms in 'lobby'
      this._updatePingCadenceForMode(nextMode);

      this.onStateChange(this.state);
    }

    _cleanupPeerConnection() {
      if (this.fallbackTimer) {
        clearTimeout(this.fallbackTimer);
        this.fallbackTimer = null;
      }
      if (this.dataChannel) {
        try {
          this.dataChannel.close();
        } catch (_e) {}
        this.dataChannel = null;
      }
      if (this.pc) {
        try {
          this.pc.close();
        } catch (_e) {}
        this.pc = null;
      }
      this.pendingIceCandidates = [];
    }
  }

  window.ControllerTransport = ControllerTransport;
})();
