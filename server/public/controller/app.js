/**
 * Poki to Pro — Mobile PWA Controller UI & Multi-Controller Engine (app.js)
 * Supports:
 * - View A: Smart TV Lobby Remote (280px D-Pad + 104px OK / PLAY)
 * - View B1: Portrait Swipe-4Way Arena (Subway Surfers, Temple Run 2, Tomb of the Mask)
 * - View B2: Portrait In-Game Arcade D-Pad with discrete or holdMode keyDown/keyUp (Crossy Road, Stickman Hook, Jetpack Joyride, Neon Challenge Legends)
 * - View B3: Landscape Gyro Racing-Wheel Cockpit (Tunnel Rush — 844x390 2-row layout)
 */
(function () {
  // --------------------------------------------------------------------------
  // 1. Hardware WakeLock, Orientation Lock & Guarded Haptics
  // --------------------------------------------------------------------------
  let wakeLockSentinel = null;

  async function requestScreenWakeLock() {
    if (!('wakeLock' in navigator) || wakeLockSentinel) return;
    try {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null;
      });
    } catch (_err) {}
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      requestScreenWakeLock();
    }
  });

  function tryLockOrientation(mode) {
    try {
      if (window.screen && window.screen.orientation && typeof window.screen.orientation.lock === 'function') {
        window.screen.orientation.lock(mode).catch(() => {});
      }
    } catch (_e) {}
  }

  function pulseHaptic(durationMs = 25) {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(durationMs);
      }
    } catch (_err) {}
  }

  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.target && e.target.tagName === 'INPUT') return;
      e.preventDefault();
    },
    { passive: false }
  );

  // --------------------------------------------------------------------------
  // 2. DOM References
  // --------------------------------------------------------------------------
  const viewLobby = document.getElementById('view-lobby');
  const viewPlaying = document.getElementById('view-playing');
  const viewGyro = document.getElementById('view-gyro');

  const pairingBackdrop = document.getElementById('pairing-backdrop');
  const roomCodeInput = document.getElementById('room-code-input');
  const pairingError = document.getElementById('pairing-error');
  const btnConnectRoom = document.getElementById('btn-connect-room');
  const btnDemoMode = document.getElementById('btn-demo-mode');
  const btnCancelPairing = document.getElementById('btn-cancel-pairing');

  const pingPills = [
    document.getElementById('lobby-ping-pill'),
    document.getElementById('playing-ping-pill'),
    document.getElementById('gyro-ping-pill')
  ];
  const pingTexts = [
    document.getElementById('lobby-ping-text'),
    document.getElementById('playing-ping-text'),
    document.getElementById('gyro-ping-text')
  ];
  const lobbyRoomCodeEl = document.getElementById('lobby-room-code');
  const lobbyRoomBadge = document.getElementById('lobby-room-badge');

  // Demo mode switchers
  const demoSwitchToSwipeBtn = document.getElementById('demo-switch-to-swipe');
  const demoSwitchToOneBtn = document.getElementById('demo-switch-to-onebtn');
  const demoSwitchToDpadBtn = document.getElementById('demo-switch-to-dpad');
  const demoSwitchToGyroBtn = document.getElementById('demo-switch-to-gyro');
  const demoCycleModeBtn = document.getElementById('demo-cycle-mode-btn');
  const demoGyroBackBtn = document.getElementById('demo-gyro-back-btn');

  // Portrait playing containers (Swipe Arena, In-Game D-Pad, One-Button Arena)
  const swipeArena = document.getElementById('swipe-arena');
  const swipeCanvas = document.getElementById('swipe-canvas');
  const arenaGameTitle = document.getElementById('arena-game-title');
  const arenaVectorGraphic = document.getElementById('arena-vector-graphic');
  const guideArrows = {
    ArrowUp: document.getElementById('guide-up'),
    ArrowDown: document.getElementById('guide-down'),
    ArrowLeft: document.getElementById('guide-left'),
    ArrowRight: document.getElementById('guide-right')
  };

  const ingameDpadArena = document.getElementById('ingame-dpad-arena');
  const dpadGameTitle = document.getElementById('dpad-game-title');
  const ingameDpadUpLabel = document.getElementById('ingame-dpad-up-label');

  const oneButtonArena = document.getElementById('one-button-arena');
  const oneBtnCanvas = document.getElementById('onebtn-canvas');
  const oneBtnMainLabel = document.getElementById('onebtn-main-label');
  const oneBtnSubLabel = document.getElementById('onebtn-sub-label');
  const oneBtnGameTitle = document.getElementById('onebtn-game-title');
  const oneBtnGuides = {
    ArrowUp: document.getElementById('onebtn-guide-up'),
    ArrowDown: document.getElementById('onebtn-guide-down'),
    ArrowLeft: document.getElementById('onebtn-guide-left'),
    ArrowRight: document.getElementById('onebtn-guide-right')
  };

  // Portrait hardware utility & dock buttons
  const btnHwPause = document.getElementById('btn-hw-pause');
  const btnHwMute = document.getElementById('btn-hw-mute');
  const btnHwHome = document.getElementById('btn-hw-home');
  const actionDock = document.getElementById('action-dock');
  const btnDockStart = document.getElementById('btn-dock-start');
  const btnDockAction = document.getElementById('btn-dock-action');
  const oneButtonDock = document.getElementById('one-button-dock');
  const btnOneBtnStart = document.getElementById('btn-onebtn-start');

  // Landscape Steering Cockpit elements (Mode A: Gyro Wheel & Mode B: 2-Arrow Pedals)
  const gyroHeaderModePrefix = document.getElementById('gyro-header-mode-prefix');
  const gyroGameTitle = document.getElementById('gyro-game-title');
  const btnSteerModeToggle = document.getElementById('btn-steer-mode-toggle');
  const btnGyroPause = document.getElementById('btn-gyro-pause');
  const btnGyroMute = document.getElementById('btn-gyro-mute');
  const btnGyroHome = document.getElementById('btn-gyro-home');
  const btnGyroStart = document.getElementById('btn-gyro-start');
  const btnGyroBoost = document.getElementById('btn-gyro-boost');
  const gyroPedalRightLabel = document.getElementById('gyro-pedal-right-label');
  const gyroDialCircle = document.getElementById('gyro-dial-circle');
  const gyroSectorLeft = document.getElementById('gyro-sector-left');
  const gyroSectorRight = document.getElementById('gyro-sector-right');
  const gyroHorizonRotor = document.getElementById('gyro-horizon-rotor');
  const gyroDegreeReadout = document.getElementById('gyro-degree-readout');
  const gyroIndLeft = document.getElementById('gyro-ind-left');
  const gyroIndRight = document.getElementById('gyro-ind-right');
  const btnGyroIosPerm = document.getElementById('btn-gyro-ios-perm');

  // Mode B (steerMode === 'arrows') Landscape 2-Arrow Cockpit elements
  const btnSteerLeft = document.getElementById('btn-steer-left');
  const btnSteerRight = document.getElementById('btn-steer-right');
  const btnArrowModeStart = document.getElementById('btn-arrow-mode-start');
  const btnArrowModeBoost = document.getElementById('btn-arrow-mode-boost');
  const arrowModeRightLabel = document.getElementById('arrow-mode-right-label');

  // --------------------------------------------------------------------------
  // 3. Initialize Transport, Dual-Mode Steer Switcher & 45°–90° Gyro Engine
  // --------------------------------------------------------------------------
  const STEER_MODE_STORAGE_KEY = 'p2p_steer_mode';

  function loadSavedSteerMode() {
    try {
      const saved = localStorage.getItem(STEER_MODE_STORAGE_KEY);
      if (saved === 'gyro' || saved === 'arrows') {
        return saved;
      }
    } catch (_e) {}
    return null;
  }

  function saveSteerMode(mode) {
    try {
      localStorage.setItem(STEER_MODE_STORAGE_KEY, mode === 'arrows' ? 'arrows' : 'gyro');
    } catch (_e) {}
  }

  const BASE_ACTIVE_CONFIG = {
    id: 'subway-surfers',
    title: 'SUBWAY SURFERS',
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
  let activeConfig = {
    ...BASE_ACTIVE_CONFIG,
    keys: { ...BASE_ACTIVE_CONFIG.keys }
  };
  let isMuted = false;
  let currentSteerMode = loadSavedSteerMode() || 'gyro';

  const DEMO_PRESETS = {
    swipe: {
      id: 'subway-surfers',
      title: 'Subway Surfers',
      controllerType: 'swipe-4way',
      swipeThresholdPx: 28,
      doubleTapKey: 'Space',
      startTap: { x: 0.50, y: 0.75 },
      keys: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' }
    },
    onebtn: {
      id: 'stickman-hook',
      title: 'Stickman Hook',
      controllerType: 'one-button',
      primaryKey: 'Space',
      primaryLabel: 'TAP / HOLD',
      swipeThresholdPx: 32,
      startTap: { x: 0.50, y: 0.74 },
      keys: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', action: 'Space' }
    },
    dpad: {
      id: 'crossy-road',
      title: 'Crossy Road',
      controllerType: 'dpad',
      holdMode: false,
      startTap: { x: 0.50, y: 0.78 },
      keys: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', action: 'Space' }
    },
    gyro: {
      id: 'tunnel-rush',
      title: 'Tunnel Rush',
      controllerType: 'steer-2way',
      defaultSteerMode: 'gyro',
      deadzoneDeg: 45,
      maxSteerDeg: 90,
      rightPedalLabel: 'SELECT / B',
      startTap: { x: 0.50, y: 0.72 },
      keys: { left: 'ArrowLeft', right: 'ArrowRight', boost: 'Space' }
    }
  };

  const transport = new window.ControllerTransport({
    onStateChange: (state) => {
      syncUIWithState(state);
    },
    onTelemetryChange: (telemetry) => {
      updateTelemetryPills(telemetry);
    },
    onPairingStatus: (status) => {
      handlePairingStatus(status);
    }
  });

  const gyroEngine = new window.GyroSteeringController({
    onSendKey: (packet) => {
      transport.sendInput(packet);
    },
    onSteerUpdate: ({ angleDeg, visualAngleDeg, direction }) => {
      if (gyroHorizonRotor) {
        gyroHorizonRotor.style.transform = `rotate(${visualAngleDeg}deg)`;
      }
      if (gyroDegreeReadout) {
        const sign = angleDeg >= 0 ? '+' : '';
        gyroDegreeReadout.textContent = `${sign}${angleDeg}°`;
      }
      const isLeft = direction === 'LEFT';
      const isRight = direction === 'RIGHT';
      if (gyroIndLeft) {
        gyroIndLeft.classList.toggle('is-active', isLeft);
      }
      if (gyroIndRight) {
        gyroIndRight.classList.toggle('is-active', isRight);
      }
      if (gyroSectorLeft) {
        gyroSectorLeft.classList.toggle('is-active', isLeft);
      }
      if (gyroSectorRight) {
        gyroSectorRight.classList.toggle('is-active', isRight);
      }
    }
  });

  function applySteerModeUI(mode, isGyroViewActive) {
    const normalizedMode = mode === 'arrows' ? 'arrows' : 'gyro';
    currentSteerMode = normalizedMode;

    if (viewGyro) {
      viewGyro.setAttribute('data-steer-mode', normalizedMode);
    }
    if (btnSteerModeToggle) {
      btnSteerModeToggle.textContent =
        normalizedMode === 'arrows' ? 'MODE: ARROWS' : 'MODE: GYRO';
    }
    if (gyroHeaderModePrefix) {
      gyroHeaderModePrefix.textContent =
        normalizedMode === 'arrows' ? '2-ARROW STEER' : 'GYRO WHEEL';
    }

    if (!isGyroViewActive) {
      gyroEngine.stop();
      return;
    }

    if (normalizedMode === 'gyro') {
      if (window.GyroSteeringController.needsIOSPermission()) {
        if (btnGyroIosPerm) btnGyroIosPerm.style.display = 'flex';
      } else {
        if (btnGyroIosPerm) btnGyroIosPerm.style.display = 'none';
      }
      gyroEngine.start();
      // In Demo Preview Mode, default the steering wheel to +55° so the 45°–90° right sector glow is immediately visible
      if (transport.isDemoMode && !gyroEngine.hasSensorEvents) {
        gyroEngine.setManualTilt(55);
      }
    } else {
      gyroEngine.stop();
    }
  }

  function handlePairingStatus(status) {
    if (status.roomCode) {
      lobbyRoomCodeEl.textContent = status.roomCode;
    }

    if (btnCancelPairing) {
      btnCancelPairing.style.display = status.paired || transport.isPaired ? 'inline-block' : 'none';
    }

    if (status.needsRoomInput && !status.paired) {
      pairingBackdrop.classList.add('is-open');
      pairingError.textContent = status.error || '';
    } else {
      pairingBackdrop.classList.remove('is-open');
      pairingError.textContent = '';
    }

    const showDemo = Boolean(status.isDemo || transport.isDemoMode);
    [
      demoSwitchToSwipeBtn,
      demoSwitchToOneBtn,
      demoSwitchToDpadBtn,
      demoSwitchToGyroBtn,
      demoCycleModeBtn,
      demoGyroBackBtn
    ].forEach((btn) => {
      if (btn) btn.style.display = showDemo ? 'inline-flex' : 'none';
    });
  }

  function updateTelemetryPills({ transportMode, rttMs, roomCode }) {
    if (roomCode) {
      lobbyRoomCodeEl.textContent = roomCode;
    }

    const msLabel = typeof rttMs === 'number' ? `${rttMs}ms` : '4ms';
    let label = `P2P • ${msLabel}`;
    let modeClass = 'mode-p2p';

    if (transportMode === 'relay' || transportMode === 'connecting') {
      label = `Relay • ${msLabel}`;
      modeClass = 'mode-relay';
    }

    pingPills.forEach((pill) => {
      if (!pill) return;
      pill.classList.remove('mode-p2p', 'mode-relay', 'mode-connecting');
      pill.classList.add(modeClass);
    });

    pingTexts.forEach((txt) => {
      if (!txt) return;
      txt.textContent = label;
    });
  }

  function syncUIWithState(state) {
    if (state.game) {
      activeConfig = {
        ...BASE_ACTIVE_CONFIG,
        ...state.game,
        title: (state.game.title || 'SUBWAY SURFERS').toUpperCase(),
        controllerType: state.game.controllerType || 'swipe-4way',
        defaultSteerMode: state.game.defaultSteerMode || 'gyro',
        primaryKey: state.game.primaryKey || 'Space',
        primaryLabel: state.game.primaryLabel || 'TAP / HOLD',
        swipeThresholdPx: Number(state.game.swipeThresholdPx) || 28,
        doubleTapKey: state.game.doubleTapKey || 'Space',
        holdMode: Boolean(state.game.holdMode),
        deadzoneDeg: Number(state.game.deadzoneDeg) || 45,
        maxSteerDeg: Number(state.game.maxSteerDeg) || 90,
        rightPedalLabel: state.game.rightPedalLabel || 'SELECT / B',
        startTap: {
          ...BASE_ACTIVE_CONFIG.startTap,
          ...(state.game.startTap || {})
        },
        keys: {
          ...BASE_ACTIVE_CONFIG.keys,
          ...(state.game.keys || {})
        }
      };

      if (arenaGameTitle) arenaGameTitle.textContent = activeConfig.title;
      if (dpadGameTitle) dpadGameTitle.textContent = activeConfig.title;
      if (oneBtnGameTitle) oneBtnGameTitle.textContent = activeConfig.title;
      if (oneBtnMainLabel) oneBtnMainLabel.textContent = activeConfig.primaryLabel;
      if (oneBtnSubLabel) {
        oneBtnSubLabel.textContent = `${String(activeConfig.primaryKey || 'SPACE').toUpperCase()} • ACTION`;
      }
      if (gyroGameTitle) gyroGameTitle.textContent = activeConfig.title;
      if (gyroPedalRightLabel) {
        gyroPedalRightLabel.textContent = activeConfig.rightPedalLabel;
      }
      if (arrowModeRightLabel) {
        arrowModeRightLabel.textContent = activeConfig.rightPedalLabel;
      }
      if (ingameDpadUpLabel) {
        ingameDpadUpLabel.textContent =
          activeConfig.keys.up === 'Space' ? 'JUMP / HOOK' : 'UP';
      }
      gyroEngine.configure(activeConfig);
    }

    if (typeof state.muted === 'boolean') {
      isMuted = state.muted;
      updateMuteButtonUI();
    }

    // Activate the appropriate view layer
    viewLobby.classList.remove('is-active');
    viewPlaying.classList.remove('is-active');
    viewGyro.classList.remove('is-active');

    if (state.mode !== 'playing') {
      gyroEngine.stop();
      tryLockOrientation('portrait');
      viewLobby.classList.add('is-active');
      return;
    }

    const cType = String(activeConfig.controllerType || 'swipe-4way').toLowerCase();

    if (cType === 'steer-2way' || cType === 'gyro-steer') {
      tryLockOrientation('landscape');
      viewGyro.classList.add('is-active');
      const preferredMode =
        loadSavedSteerMode() || activeConfig.defaultSteerMode || 'gyro';
      applySteerModeUI(preferredMode, true);
    } else {
      gyroEngine.stop();
      tryLockOrientation('portrait');
      viewPlaying.classList.add('is-active');

      if (cType === 'one-button') {
        if (swipeArena) swipeArena.style.display = 'none';
        if (ingameDpadArena) ingameDpadArena.style.display = 'none';
        if (actionDock) actionDock.style.display = 'none';
        if (oneButtonArena) oneButtonArena.style.display = 'flex';
        if (oneButtonDock) oneButtonDock.style.display = 'flex';
        if (demoCycleModeBtn) demoCycleModeBtn.textContent = 'TRY D-PAD ▶';
        resizeOneBtnCanvas();
      } else if (cType === 'dpad') {
        if (swipeArena) swipeArena.style.display = 'none';
        if (oneButtonArena) oneButtonArena.style.display = 'none';
        if (oneButtonDock) oneButtonDock.style.display = 'none';
        if (ingameDpadArena) ingameDpadArena.style.display = 'flex';
        if (actionDock) actionDock.style.display = 'flex';
        if (demoCycleModeBtn) demoCycleModeBtn.textContent = 'TRY GYRO WHEEL ▶';
      } else {
        if (ingameDpadArena) ingameDpadArena.style.display = 'none';
        if (oneButtonArena) oneButtonArena.style.display = 'none';
        if (oneButtonDock) oneButtonDock.style.display = 'none';
        if (swipeArena) swipeArena.style.display = 'flex';
        if (actionDock) actionDock.style.display = 'flex';
        if (demoCycleModeBtn) demoCycleModeBtn.textContent = 'TRY 1-BTN ▶';
        resizeSwipeCanvas();
      }
    }
  }

  function updateMuteButtonUI() {
    [btnHwMute, btnGyroMute].forEach((btn) => {
      if (!btn) return;
      btn.classList.toggle('is-muted', isMuted);
    });
  }

  // --------------------------------------------------------------------------
  // 4. Pairing Overlay & Demo Mode Switchers
  // --------------------------------------------------------------------------
  if (roomCodeInput) {
    roomCodeInput.addEventListener('input', () => {
      roomCodeInput.value = roomCodeInput.value
        .toUpperCase()
        .replace(/[^A-Z]/g, '')
        .slice(0, 4);
      pairingError.textContent = '';
    });

    roomCodeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitRoomJoin();
      }
    });
  }

  function submitRoomJoin() {
    requestScreenWakeLock();
    pulseHaptic(25);
    const code = (roomCodeInput.value || '').trim().toUpperCase();
    roomCodeInput.blur();
    transport.joinRoom(code);
  }

  if (btnConnectRoom) {
    btnConnectRoom.addEventListener('click', submitRoomJoin);
  }

  if (btnDemoMode) {
    btnDemoMode.addEventListener('click', () => {
      requestScreenWakeLock();
      pulseHaptic(25);
      roomCodeInput.blur();
      transport.enableDemoMode('lobby');
    });
  }

  if (btnCancelPairing) {
    btnCancelPairing.addEventListener('click', () => {
      pulseHaptic(20);
      roomCodeInput.blur();
      pairingError.textContent = '';
      pairingBackdrop.classList.remove('is-open');
    });
  }

  if (lobbyRoomBadge) {
    lobbyRoomBadge.addEventListener('click', () => {
      pulseHaptic(20);
      roomCodeInput.value = transport.roomCode === 'DEMO' ? '' : transport.roomCode;
      if (btnCancelPairing) {
        btnCancelPairing.style.display = transport.isPaired ? 'inline-block' : 'none';
      }
      pairingBackdrop.classList.add('is-open');
    });
  }

  function launchDemoPreset(presetKey) {
    pulseHaptic(25);
    const gamePreset = DEMO_PRESETS[presetKey] || DEMO_PRESETS.swipe;
    transport._applyRemoteState({
      mode: 'playing',
      game: gamePreset
    });
  }

  if (demoSwitchToSwipeBtn) {
    demoSwitchToSwipeBtn.addEventListener('click', () => launchDemoPreset('swipe'));
  }
  if (demoSwitchToOneBtn) {
    demoSwitchToOneBtn.addEventListener('click', () => launchDemoPreset('onebtn'));
  }
  if (demoSwitchToDpadBtn) {
    demoSwitchToDpadBtn.addEventListener('click', () => launchDemoPreset('dpad'));
  }
  if (demoSwitchToGyroBtn) {
    demoSwitchToGyroBtn.addEventListener('click', () => launchDemoPreset('gyro'));
  }
  if (demoCycleModeBtn) {
    demoCycleModeBtn.addEventListener('click', () => {
      const cType = String(activeConfig.controllerType || '').toLowerCase();
      if (cType === 'swipe-4way') {
        launchDemoPreset('onebtn');
      } else if (cType === 'one-button') {
        launchDemoPreset('dpad');
      } else {
        launchDemoPreset('gyro');
      }
    });
  }
  if (demoGyroBackBtn) {
    demoGyroBackBtn.addEventListener('click', () => {
      pulseHaptic(25);
      transport.setDemoViewMode('lobby');
    });
  }

  // --------------------------------------------------------------------------
  // 5. View A — Smart TV Navigation Remote (D-Pad + OK / PLAY)
  // --------------------------------------------------------------------------
  function bindLobbyDpadButton(element, navAction) {
    if (!element) return;
    let activePtrId = null;

    element.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try {
        element.setPointerCapture(e.pointerId);
      } catch (_e) {}
      activePtrId = e.pointerId;
      requestScreenWakeLock();
      element.classList.add('is-pressed');
      pulseHaptic(25);
      transport.sendInput({ type: 'nav', action: navAction });

      if (navAction === 'OK' && transport.isDemoMode) {
        setTimeout(() => {
          launchDemoPreset('swipe');
        }, 140);
      }
    });

    const clearPress = (e) => {
      if (activePtrId !== null && e && e.pointerId !== undefined && e.pointerId !== activePtrId) {
        return;
      }
      activePtrId = null;
      element.classList.remove('is-pressed');
    };
    element.addEventListener('pointerup', clearPress);
    element.addEventListener('pointercancel', clearPress);
    element.addEventListener('lostpointercapture', clearPress);
  }

  bindLobbyDpadButton(document.getElementById('dpad-up'), 'UP');
  bindLobbyDpadButton(document.getElementById('dpad-down'), 'DOWN');
  bindLobbyDpadButton(document.getElementById('dpad-left'), 'LEFT');
  bindLobbyDpadButton(document.getElementById('dpad-right'), 'RIGHT');
  bindLobbyDpadButton(document.getElementById('dpad-ok'), 'OK');

  // --------------------------------------------------------------------------
  // 6. Shared Hardware Utility Strip & Hold-Safe Buttons (Portrait & Landscape)
  // --------------------------------------------------------------------------
  function bindCommandButton(element, onFire) {
    if (!element) return;
    let activePtrId = null;
    element.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try {
        element.setPointerCapture(e.pointerId);
      } catch (_e) {}
      activePtrId = e.pointerId;
      requestScreenWakeLock();
      element.classList.add('is-pressed');
      pulseHaptic(25);
      onFire();
    });
    const clear = (e) => {
      if (activePtrId !== null && e && e.pointerId !== undefined && e.pointerId !== activePtrId) {
        return;
      }
      activePtrId = null;
      element.classList.remove('is-pressed');
    };
    element.addEventListener('pointerup', clear);
    element.addEventListener('pointercancel', clear);
    element.addEventListener('lostpointercapture', clear);
  }

  function handlePauseCommand() {
    transport.sendInput({ type: 'releaseAll' });
    transport.sendInput({ type: 'command', action: 'PAUSE' });
  }

  function handleMuteCommand() {
    isMuted = !isMuted;
    updateMuteButtonUI();
    transport.sendInput({ type: 'command', action: 'MUTE', muted: isMuted });
  }

  function handleHomeCommand() {
    transport.sendInput({ type: 'releaseAll' });
    transport.sendInput({ type: 'command', action: 'HOME' });
    if (transport.isDemoMode) {
      transport.setDemoViewMode('lobby');
    } else {
      syncUIWithState({ mode: 'lobby' });
    }
  }

  function handleStartTapCommand() {
    transport.sendInput({
      type: 'startTap',
      startTap: activeConfig.startTap || { x: 0.50, y: 0.75 }
    });
  }

  bindCommandButton(btnHwPause, handlePauseCommand);
  bindCommandButton(btnGyroPause, handlePauseCommand);

  bindCommandButton(btnHwMute, handleMuteCommand);
  bindCommandButton(btnGyroMute, handleMuteCommand);

  bindCommandButton(btnHwHome, handleHomeCommand);
  bindCommandButton(btnGyroHome, handleHomeCommand);

  bindCommandButton(btnDockStart, handleStartTapCommand);
  bindCommandButton(btnOneBtnStart, handleStartTapCommand);
  bindCommandButton(btnGyroStart, handleStartTapCommand);
  bindCommandButton(btnArrowModeStart, handleStartTapCommand);

  /**
   * Binds a button that sends keyDown on pointerdown and keyUp on pointerup/cancel/lostpointercapture
   * when holdMode is true (or discrete key when holdMode is false), using pointer capture and source
   * deduplication so identical consecutive keyDown packets are never sent twice before a keyUp.
   */
  function bindHoldableKeyButton(element, resolveKeyFn, forceHoldMode = null) {
    if (!element) return;
    let isHolding = false;
    let activeKey = null;
    let capturedPointerId = null;

    element.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (capturedPointerId !== null && capturedPointerId !== e.pointerId) {
        return;
      }
      try {
        element.setPointerCapture(e.pointerId);
      } catch (_err) {}
      capturedPointerId = e.pointerId;

      requestScreenWakeLock();
      element.classList.add('is-pressed');
      pulseHaptic(25);

      const targetKey = resolveKeyFn();
      const useHold = forceHoldMode !== null ? forceHoldMode : Boolean(activeConfig.holdMode);

      if (useHold) {
        if (isHolding && activeKey === targetKey) {
          return;
        }
        isHolding = true;
        activeKey = targetKey;
        transport.sendInput({ type: 'keyDown', key: targetKey });
      } else {
        transport.sendInput({ type: 'key', key: targetKey });
      }
    });

    const releaseKey = (e) => {
      if (
        capturedPointerId !== null &&
        e &&
        e.pointerId !== undefined &&
        e.pointerId !== capturedPointerId
      ) {
        return;
      }
      capturedPointerId = null;
      element.classList.remove('is-pressed');
      if (isHolding && activeKey) {
        transport.sendInput({ type: 'keyUp', key: activeKey });
      }
      isHolding = false;
      activeKey = null;
    };

    element.addEventListener('pointerup', releaseKey);
    element.addEventListener('pointercancel', releaseKey);
    element.addEventListener('lostpointercapture', releaseKey);
  }

  // Action / B and SELECT / B support continuous hold (keyDown -> keyUp)
  bindHoldableKeyButton(
    btnDockAction,
    () => (activeConfig.keys && activeConfig.keys.action) || 'Space',
    true
  );
  bindHoldableKeyButton(
    btnGyroBoost,
    () => (activeConfig.keys && activeConfig.keys.boost) || 'Space',
    true
  );
  bindHoldableKeyButton(
    btnArrowModeBoost,
    () => (activeConfig.keys && activeConfig.keys.boost) || 'Space',
    true
  );

  // Mode B (steerMode === 'arrows') Left & Right Arrow Pedals (continuous hold keyDown/keyUp)
  bindHoldableKeyButton(
    btnSteerLeft,
    () => (activeConfig.keys && activeConfig.keys.left) || 'ArrowLeft',
    true
  );
  bindHoldableKeyButton(
    btnSteerRight,
    () => (activeConfig.keys && activeConfig.keys.right) || 'ArrowRight',
    true
  );

  // In-Game 4-Way Arcade D-Pad buttons (respects activeConfig.holdMode)
  bindHoldableKeyButton(
    document.getElementById('ingame-dpad-up'),
    () => (activeConfig.keys && activeConfig.keys.up) || 'ArrowUp'
  );
  bindHoldableKeyButton(
    document.getElementById('ingame-dpad-down'),
    () => (activeConfig.keys && activeConfig.keys.down) || 'ArrowDown'
  );
  bindHoldableKeyButton(
    document.getElementById('ingame-dpad-left'),
    () => (activeConfig.keys && activeConfig.keys.left) || 'ArrowLeft'
  );
  bindHoldableKeyButton(
    document.getElementById('ingame-dpad-right'),
    () => (activeConfig.keys && activeConfig.keys.right) || 'ArrowRight'
  );

  // --------------------------------------------------------------------------
  // 7. View B3 — Landscape Steering Cockpit Controls (MODE: GYRO / ARROWS Toggle, iOS Permission, Dial Drag)
  // --------------------------------------------------------------------------
  if (btnSteerModeToggle) {
    btnSteerModeToggle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      requestScreenWakeLock();
      pulseHaptic(25);
      // Immediately release any held steering keys when switching modes
      transport.sendInput({ type: 'releaseAll' });
      const nextMode = currentSteerMode === 'gyro' ? 'arrows' : 'gyro';
      saveSteerMode(nextMode);
      const isActive = viewGyro ? viewGyro.classList.contains('is-active') : false;
      applySteerModeUI(nextMode, isActive);
    });
  }

  if (btnGyroIosPerm) {
    btnGyroIosPerm.addEventListener('click', async () => {
      pulseHaptic(25);
      const granted = await gyroEngine.requestPermission();
      if (granted) {
        btnGyroIosPerm.style.display = 'none';
        if (currentSteerMode === 'gyro') {
          gyroEngine.start();
        }
      }
    });
  }

  // Interactive drag on the 156px attitude dial for desktop preview testing (-90° to +90°)
  if (gyroDialCircle) {
    let dialPointerId = null;
    let dialStartX = 0;

    gyroDialCircle.addEventListener('pointerdown', (e) => {
      if (e.target === btnGyroIosPerm) return;
      e.preventDefault();
      try {
        gyroDialCircle.setPointerCapture(e.pointerId);
      } catch (_e) {}
      dialPointerId = e.pointerId;
      dialStartX = e.clientX;
    });

    gyroDialCircle.addEventListener('pointermove', (e) => {
      if (e.pointerId !== dialPointerId) return;
      const dx = e.clientX - dialStartX;
      const simulatedDeg = Math.max(-90, Math.min(90, Math.round(dx * 0.9)));
      gyroEngine.setManualTilt(simulatedDeg);
    });

    const endDialDrag = (e) => {
      if (e.pointerId !== dialPointerId) return;
      dialPointerId = null;
      gyroEngine.setManualTilt(0);
    };

    gyroDialCircle.addEventListener('pointerup', endDialDrag);
    gyroDialCircle.addEventListener('pointercancel', endDialDrag);
  }

  // --------------------------------------------------------------------------
  // 8. View B4 — One-Button Giant Tap/Hold Pad + Swipe-for-Menu-Arrows Engine
  // --------------------------------------------------------------------------
  const oneBtnCtx = oneBtnCanvas ? oneBtnCanvas.getContext('2d') : null;
  let oneBtnCanvasW = 0;
  let oneBtnCanvasH = 0;

  function resizeOneBtnCanvas() {
    if (!oneButtonArena || !oneBtnCanvas) return;
    const rect = oneButtonArena.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    oneBtnCanvasW = rect.width;
    oneBtnCanvasH = rect.height;
    oneBtnCanvas.width = Math.max(1, Math.floor(rect.width * dpr));
    oneBtnCanvas.height = Math.max(1, Math.floor(rect.height * dpr));
    if (oneBtnCtx) {
      oneBtnCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  window.addEventListener('resize', resizeOneBtnCanvas);
  setTimeout(resizeOneBtnCanvas, 60);

  const oneBtnTrails = [];
  const oneBtnRipples = [];
  let oneBtnRafId = null;

  function scheduleOneBtnRender() {
    if (oneBtnRafId === null) {
      oneBtnRafId = requestAnimationFrame(renderOneBtnCanvas);
    }
  }

  function addOneBtnTrailPoint(x, y) {
    oneBtnTrails.push({ x, y, life: 1.0 });
    if (oneBtnTrails.length > 26) {
      oneBtnTrails.shift();
    }
    scheduleOneBtnRender();
  }

  function spawnOneBtnShockwave(x, y) {
    oneBtnRipples.push({ x, y, radius: 18, life: 1.0 });
    scheduleOneBtnRender();
  }

  function renderOneBtnCanvas() {
    oneBtnRafId = null;
    if (oneBtnCtx && oneBtnCanvasW > 0 && oneBtnCanvasH > 0) {
      oneBtnCtx.clearRect(0, 0, oneBtnCanvasW, oneBtnCanvasH);

      if (oneBtnTrails.length > 1) {
        oneBtnCtx.save();
        oneBtnCtx.lineCap = 'round';
        oneBtnCtx.lineJoin = 'round';
        for (let i = 1; i < oneBtnTrails.length; i++) {
          const p0 = oneBtnTrails[i - 1];
          const p1 = oneBtnTrails[i];
          const alpha = Math.max(0, p1.life);
          oneBtnCtx.beginPath();
          oneBtnCtx.moveTo(p0.x, p0.y);
          oneBtnCtx.lineTo(p1.x, p1.y);
          oneBtnCtx.strokeStyle = `rgba(0, 229, 255, ${alpha * 0.9})`;
          oneBtnCtx.lineWidth = 3 + alpha * 5;
          oneBtnCtx.shadowColor = '#00E5FF';
          oneBtnCtx.shadowBlur = 16;
          oneBtnCtx.stroke();
        }
        oneBtnCtx.restore();
      }

      for (let i = oneBtnTrails.length - 1; i >= 0; i--) {
        oneBtnTrails[i].life -= 0.08;
        if (oneBtnTrails[i].life <= 0) oneBtnTrails.splice(i, 1);
      }

      for (let i = oneBtnRipples.length - 1; i >= 0; i--) {
        const r = oneBtnRipples[i];
        oneBtnCtx.save();
        oneBtnCtx.beginPath();
        oneBtnCtx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
        oneBtnCtx.strokeStyle = `rgba(0, 229, 255, ${r.life * 0.85})`;
        oneBtnCtx.lineWidth = 3;
        oneBtnCtx.shadowColor = '#00E5FF';
        oneBtnCtx.shadowBlur = 16;
        oneBtnCtx.stroke();
        oneBtnCtx.restore();

        r.radius += 4.2;
        r.life -= 0.065;
        if (r.life <= 0) oneBtnRipples.splice(i, 1);
      }
    }

    if (oneBtnTrails.length > 0 || oneBtnRipples.length > 0) {
      scheduleOneBtnRender();
    }
  }

  function flashOneBtnChevron(guideKey) {
    Object.values(oneBtnGuides).forEach((el) => {
      if (el) el.classList.remove('is-flashed');
    });
    if (guideKey && oneBtnGuides[guideKey]) {
      oneBtnGuides[guideKey].classList.add('is-flashed');
      setTimeout(() => {
        if (oneBtnGuides[guideKey]) {
          oneBtnGuides[guideKey].classList.remove('is-flashed');
        }
      }, 320);
    }
  }

  if (oneButtonArena) {
    let oneBtnPointerId = null;
    let oneBtnStartX = 0;
    let oneBtnStartY = 0;
    let isPrimaryHeld = false;
    let heldPrimaryKey = 'Space';
    let swipeTriggered = false;

    oneButtonArena.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (oneBtnPointerId !== null && oneBtnPointerId !== e.pointerId) {
        return;
      }
      try {
        oneButtonArena.setPointerCapture(e.pointerId);
      } catch (_err) {}
      oneBtnPointerId = e.pointerId;

      requestScreenWakeLock();
      pulseHaptic(25);
      oneButtonArena.classList.add('is-pressed');

      const rect = oneButtonArena.getBoundingClientRect();
      oneBtnStartX = e.clientX - rect.left;
      oneBtnStartY = e.clientY - rect.top;
      swipeTriggered = false;

      heldPrimaryKey = activeConfig.primaryKey || 'Space';
      isPrimaryHeld = true;
      transport.sendInput({ type: 'keyDown', key: heldPrimaryKey });

      spawnOneBtnShockwave(oneBtnStartX, oneBtnStartY);
      addOneBtnTrailPoint(oneBtnStartX, oneBtnStartY);
    });

    oneButtonArena.addEventListener('pointermove', (e) => {
      if (e.pointerId !== oneBtnPointerId) return;
      e.preventDefault();

      const rect = oneButtonArena.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      addOneBtnTrailPoint(localX, localY);

      const dx = localX - oneBtnStartX;
      const dy = localY - oneBtnStartY;
      const distance = Math.hypot(dx, dy);
      const threshold = Number(activeConfig.swipeThresholdPx) || 32;

      if (distance >= threshold && !swipeTriggered) {
        swipeTriggered = true;

        // Immediately release primary key so Space is never held during a menu swipe
        if (isPrimaryHeld) {
          transport.sendInput({ type: 'keyUp', key: heldPrimaryKey });
          isPrimaryHeld = false;
        }
        oneButtonArena.classList.remove('is-pressed');

        let guideKey = '';
        let arrowKey = '';
        const k = activeConfig.keys || {};
        if (Math.abs(dx) >= Math.abs(dy)) {
          if (dx > 0) {
            guideKey = 'ArrowRight';
            arrowKey = k.right || 'ArrowRight';
          } else {
            guideKey = 'ArrowLeft';
            arrowKey = k.left || 'ArrowLeft';
          }
        } else if (dy > 0) {
          guideKey = 'ArrowDown';
          arrowKey = k.down || 'ArrowDown';
        } else {
          guideKey = 'ArrowUp';
          arrowKey = k.up || 'ArrowUp';
        }

        pulseHaptic(20);
        transport.sendInput({ type: 'key', key: arrowKey });
        flashOneBtnChevron(guideKey);
      }
    });

    const endOneBtnPointer = (e) => {
      if (
        oneBtnPointerId !== null &&
        e &&
        e.pointerId !== undefined &&
        e.pointerId !== oneBtnPointerId
      ) {
        return;
      }
      oneBtnPointerId = null;
      oneButtonArena.classList.remove('is-pressed');

      if (isPrimaryHeld) {
        transport.sendInput({ type: 'keyUp', key: heldPrimaryKey });
        isPrimaryHeld = false;
      }
      swipeTriggered = false;
    };

    oneButtonArena.addEventListener('pointerup', endOneBtnPointer);
    oneButtonArena.addEventListener('pointercancel', endOneBtnPointer);
    oneButtonArena.addEventListener('lostpointercapture', endOneBtnPointer);
  }

  // --------------------------------------------------------------------------
  // 9. View B1 — Upper 72% Swipe Arena (28px Instant Swipe + Double-Tap Space + Cyan Trail)
  // --------------------------------------------------------------------------
  const ctx = swipeCanvas ? swipeCanvas.getContext('2d') : null;
  let canvasWidth = 0;
  let canvasHeight = 0;

  function resizeSwipeCanvas() {
    if (!swipeArena || !swipeCanvas) return;
    const rect = swipeArena.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvasWidth = rect.width;
    canvasHeight = rect.height;
    swipeCanvas.width = Math.max(1, Math.floor(rect.width * dpr));
    swipeCanvas.height = Math.max(1, Math.floor(rect.height * dpr));
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  window.addEventListener('resize', resizeSwipeCanvas);
  setTimeout(resizeSwipeCanvas, 50);

  const trailPoints = [];
  const chevronBursts = [];
  const ringRipples = [];
  let arenaRafId = null;

  function scheduleArenaRender() {
    if (arenaRafId === null) {
      arenaRafId = requestAnimationFrame(renderArenaCanvas);
    }
  }

  function addTrailPoint(x, y) {
    trailPoints.push({ x, y, life: 1.0 });
    if (trailPoints.length > 28) {
      trailPoints.shift();
    }
    scheduleArenaRender();
  }

  function spawnChevronBurst(x, y, directionKey) {
    chevronBursts.push({ x, y, dir: directionKey, life: 1.0 });
    scheduleArenaRender();
  }

  function spawnDoubleTapRipple(x, y) {
    ringRipples.push({ x, y, radius: 14, life: 1.0 });
    scheduleArenaRender();
  }

  function renderArenaCanvas() {
    arenaRafId = null;
    if (ctx && canvasWidth > 0 && canvasHeight > 0) {
      ctx.clearRect(0, 0, canvasWidth, canvasHeight);

      if (trailPoints.length > 1) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 1; i < trailPoints.length; i++) {
          const p0 = trailPoints[i - 1];
          const p1 = trailPoints[i];
          const alpha = Math.max(0, p1.life);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.strokeStyle = `rgba(0, 229, 255, ${alpha * 0.9})`;
          ctx.lineWidth = 3 + alpha * 5;
          ctx.shadowColor = '#00E5FF';
          ctx.shadowBlur = 16;
          ctx.stroke();
        }
        ctx.restore();
      }

      for (let i = trailPoints.length - 1; i >= 0; i--) {
        trailPoints[i].life -= 0.075;
        if (trailPoints[i].life <= 0) trailPoints.splice(i, 1);
      }

      for (let i = chevronBursts.length - 1; i >= 0; i--) {
        const b = chevronBursts[i];
        ctx.save();
        ctx.translate(b.x, b.y);
        let angle = 0;
        if (b.dir === 'ArrowUp') angle = -Math.PI / 2;
        else if (b.dir === 'ArrowDown') angle = Math.PI / 2;
        else if (b.dir === 'ArrowLeft') angle = Math.PI;
        else if (b.dir === 'ArrowRight') angle = 0;

        ctx.rotate(angle);
        const offset = (1 - b.life) * 34;
        ctx.translate(offset, 0);

        ctx.strokeStyle = `rgba(0, 229, 255, ${b.life})`;
        ctx.lineWidth = 3.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.shadowColor = '#00E5FF';
        ctx.shadowBlur = 18;

        for (let c = 0; c < 2; c++) {
          const cx = c * 14;
          ctx.beginPath();
          ctx.moveTo(cx - 10, -13);
          ctx.lineTo(cx + 4, 0);
          ctx.lineTo(cx - 10, 13);
          ctx.stroke();
        }
        ctx.restore();

        b.life -= 0.065;
        if (b.life <= 0) chevronBursts.splice(i, 1);
      }

      for (let i = ringRipples.length - 1; i >= 0; i--) {
        const r = ringRipples[i];
        ctx.save();
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(0, 229, 255, ${r.life})`;
        ctx.lineWidth = 3;
        ctx.shadowColor = '#00E5FF';
        ctx.shadowBlur = 16;
        ctx.stroke();
        ctx.restore();

        r.radius += 3.2;
        r.life -= 0.06;
        if (r.life <= 0) ringRipples.splice(i, 1);
      }
    }

    if (trailPoints.length > 0 || chevronBursts.length > 0 || ringRipples.length > 0) {
      scheduleArenaRender();
    }
  }

  function rotateCenterVectorArrow(arrowKey) {
    Object.values(guideArrows).forEach((el) => {
      if (el) el.classList.remove('is-flashed');
    });
    if (arrowKey && guideArrows[arrowKey]) {
      guideArrows[arrowKey].classList.add('is-flashed');
    }

    if (!arenaVectorGraphic) return;
    let deg = 0;
    if (arrowKey === 'ArrowUp') deg = 0;
    else if (arrowKey === 'ArrowRight') deg = 90;
    else if (arrowKey === 'ArrowDown') deg = 180;
    else if (arrowKey === 'ArrowLeft') deg = -90;
    arenaVectorGraphic.style.transform = `rotate(${deg}deg)`;
  }

  let activePointerId = null;
  let anchorX = 0;
  let anchorY = 0;
  let strokeSwiped = false;
  let lastSolvedDir = null;
  let lastTapTimestamp = 0;

  if (swipeArena) {
    swipeArena.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      requestScreenWakeLock();
      try {
        swipeArena.setPointerCapture(e.pointerId);
      } catch (_err) {}

      const rect = swipeArena.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;

      activePointerId = e.pointerId;
      anchorX = localX;
      anchorY = localY;
      strokeSwiped = false;
      lastSolvedDir = null;

      swipeArena.classList.add('is-touching');
      addTrailPoint(localX, localY);
    });

    swipeArena.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activePointerId) return;
      e.preventDefault();

      const rect = swipeArena.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      addTrailPoint(localX, localY);

      const dx = localX - anchorX;
      const dy = localY - anchorY;
      const distance = Math.hypot(dx, dy);
      const threshold = Number(activeConfig.swipeThresholdPx) || 28;

      if (distance >= threshold) {
        let key = '';
        if (Math.abs(dx) >= Math.abs(dy)) {
          key = dx > 0 ? 'ArrowRight' : 'ArrowLeft';
        } else {
          key = dy > 0 ? 'ArrowDown' : 'ArrowUp';
        }

        if (!strokeSwiped || key !== lastSolvedDir) {
          strokeSwiped = true;
          lastSolvedDir = key;
          anchorX = localX;
          anchorY = localY;

          pulseHaptic(25);
          transport.sendInput({ type: 'key', key });
          spawnChevronBurst(localX, localY, key);
          rotateCenterVectorArrow(key);
        }
      }
    });

    const handlePointerEnd = (e) => {
      if (e.pointerId !== activePointerId) return;
      e.preventDefault();

      const rect = swipeArena.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;

      if (!strokeSwiped && e.type === 'pointerup') {
        const now = performance.now();
        if (now - lastTapTimestamp < 260) {
          const doubleTapKey = activeConfig.doubleTapKey || 'Space';
          pulseHaptic(30);
          transport.sendInput({ type: 'key', key: doubleTapKey });
          spawnDoubleTapRipple(localX, localY);
          lastTapTimestamp = 0;
        } else {
          lastTapTimestamp = now;
        }
      }

      activePointerId = null;
      strokeSwiped = false;
      lastSolvedDir = null;
      swipeArena.classList.remove('is-touching');
    };

    swipeArena.addEventListener('pointerup', handlePointerEnd);
    swipeArena.addEventListener('pointercancel', handlePointerEnd);
  }
})();
