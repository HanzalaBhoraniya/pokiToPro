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

  const HAPTIC_STORAGE_KEY = 'p2p_haptic_ms';

  function loadSavedHapticMs() {
    try {
      const raw = localStorage.getItem(HAPTIC_STORAGE_KEY);
      if (raw !== null && raw !== '') {
        const parsed = Number(raw);
        if (parsed === 0 || parsed === 12 || parsed === 30) {
          return parsed;
        }
      }
    } catch (_e) {}
    return 30;
  }

  let currentHapticMs = loadSavedHapticMs();

  function saveHapticMs(ms) {
    currentHapticMs = ms === 0 ? 0 : ms === 12 ? 12 : 30;
    try {
      localStorage.setItem(HAPTIC_STORAGE_KEY, String(currentHapticMs));
    } catch (_e) {}
  }

  function pulseHaptic(durationMs = 25) {
    if (currentHapticMs <= 0) return;
    const effectiveMs =
      currentHapticMs === 12
        ? Math.min(12, durationMs)
        : Math.max(durationMs, currentHapticMs);
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(effectiveMs);
      }
    } catch (_err) {}
  }

  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || (typeof e.target.closest === 'function' && e.target.closest('#ctrl-settings-card')))) {
        return;
      }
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
  const demoSwitchToRacerBtn = document.getElementById('demo-switch-to-racer');
  const demoCycleModeBtn = document.getElementById('demo-cycle-mode-btn');
  const demoGyroBackBtn = document.getElementById('demo-gyro-back-btn');

  // Portrait playing containers (Swipe Arena, In-Game D-Pad, One-Button Arena)
  const swipeArena = document.getElementById('swipe-arena');
  const swipeCanvas = document.getElementById('swipe-canvas');
  const swipeMenuHint = document.getElementById('swipe-menu-hint');
  const arenaGameTitle = document.getElementById('arena-game-title');
  const arenaVectorGraphic = document.getElementById('arena-vector-graphic');
  const guideArrows = {
    ArrowUp: document.getElementById('guide-up'),
    ArrowDown: document.getElementById('guide-down'),
    ArrowLeft: document.getElementById('guide-left'),
    ArrowRight: document.getElementById('guide-right')
  };

  const ingameDpadArena = document.getElementById('ingame-dpad-arena');
  const ingameDpadGrid = document.querySelector('.ingame-dpad-grid');
  const dpadMenuHint = document.getElementById('dpad-menu-hint');
  const dpadGameTitle = document.getElementById('dpad-game-title');
  const ingameDpadUpLabel = document.getElementById('ingame-dpad-up-label');

  const oneButtonArena = document.getElementById('one-button-arena');
  const oneBtnCanvas = document.getElementById('onebtn-canvas');
  const oneBtnMainLabel = document.getElementById('onebtn-main-label');
  const oneBtnSubLabel = document.getElementById('onebtn-sub-label');
  const oneBtnMenuHint = document.getElementById('onebtn-menu-hint');
  const oneBtnGameTitle = document.getElementById('onebtn-game-title');
  const oneBtnGuides = {
    ArrowUp: document.getElementById('onebtn-guide-up'),
    ArrowDown: document.getElementById('onebtn-guide-down'),
    ArrowLeft: document.getElementById('onebtn-guide-left'),
    ArrowRight: document.getElementById('onebtn-guide-right')
  };

  // Portrait hardware utility, tilt-swipe strip & dock buttons
  const btnPortraitIosPerm = document.getElementById('btn-portrait-ios-perm');
  const btnLaneRecenter = document.getElementById('btn-lane-recenter');
  const btnTiltToggle = document.getElementById('btn-tilt-toggle');
  const runnerLaneBar = document.getElementById('runner-lane-bar');
  const laneSegLeft = document.getElementById('lane-seg-left');
  const laneSegCenter = document.getElementById('lane-seg-center');
  const laneSegRight = document.getElementById('lane-seg-right');
  const btnControllerSettings = document.getElementById('btn-controller-settings');
  const btnHwPause = document.getElementById('btn-hw-pause');
  const btnHwMute = document.getElementById('btn-hw-mute');
  const btnHwHome = document.getElementById('btn-hw-home');
  const actionDock = document.getElementById('action-dock');
  const btnDockStart = document.getElementById('btn-dock-start');
  const btnDockStartLabel = document.getElementById('btn-dock-start-label');
  const btnDockAction = document.getElementById('btn-dock-action');
  const btnDockActionLabel = document.getElementById('btn-dock-action-label');
  const oneButtonDock = document.getElementById('one-button-dock');
  const btnOneBtnStart = document.getElementById('btn-onebtn-start');
  const btnOneBtnStartLabel = document.getElementById('btn-onebtn-start-label');

  // Dual-Thumb Jump & Duck Arena & Dock elements (controllerType === 'jump-duck')
  const jumpDuckArena = document.getElementById('jump-duck-arena');
  const btnJdDuck = document.getElementById('btn-jd-duck');
  const btnJdJump = document.getElementById('btn-jd-jump');
  const jdMenuHint = document.getElementById('jd-menu-hint');
  const jdGameTitle = document.getElementById('jd-game-title');
  const jumpDuckDock = document.getElementById('jump-duck-dock');
  const btnJdStart = document.getElementById('btn-jd-start');
  const btnJdStartLabel = document.getElementById('btn-jd-start-label');

  // Landscape Steering Cockpit elements (Mode A: Gyro Wheel, Mode B: 2-Arrow Pedals, Mode C: Gyro Racer)
  const gyroHeaderModePrefix = document.getElementById('gyro-header-mode-prefix');
  const gyroGameTitle = document.getElementById('gyro-game-title');
  const btnSteerModeToggle = document.getElementById('btn-steer-mode-toggle');
  const btnGyroSettings = document.getElementById('btn-gyro-settings');
  const btnGyroPause = document.getElementById('btn-gyro-pause');
  const btnGyroMute = document.getElementById('btn-gyro-mute');
  const btnGyroHome = document.getElementById('btn-gyro-home');
  const btnGyroStart = document.getElementById('btn-gyro-start');
  const btnGyroBoost = document.getElementById('btn-gyro-boost');
  const gyroPedalRightLabel = document.getElementById('gyro-pedal-right-label');
  const gyroDialCircle = document.getElementById('gyro-dial-circle');
  const gyroSectorLeft = document.getElementById('gyro-sector-left');
  const gyroSectorRight = document.getElementById('gyro-sector-right');
  const gyroRefLineDiag1 = document.getElementById('gyro-ref-line-diag-1');
  const gyroRefLineDiag2 = document.getElementById('gyro-ref-line-diag-2');
  const gyroHorizonRotor = document.getElementById('gyro-horizon-rotor');
  const gyroDegreeReadout = document.getElementById('gyro-degree-readout');
  const gyroIndLeft = document.getElementById('gyro-ind-left');
  const gyroIndRight = document.getElementById('gyro-ind-right');
  const btnGyroIosPerm = document.getElementById('btn-gyro-ios-perm');

  // Landscape Gyro-Racer Cockpit elements (controllerType === 'gyro-racer')
  const btnRacerReplay = document.getElementById('btn-racer-replay');
  const btnRacerCam = document.getElementById('btn-racer-cam');
  const btnRacerHorn = document.getElementById('btn-racer-horn');
  const btnRacerBrake = document.getElementById('btn-racer-brake');
  const btnRacerGas = document.getElementById('btn-racer-gas');
  const racerDialCircle = document.getElementById('racer-dial-circle');
  const racerSectorLeft = document.getElementById('racer-sector-left');
  const racerSectorRight = document.getElementById('racer-sector-right');
  const racerRefLineDiag1 = document.getElementById('racer-ref-line-diag-1');
  const racerRefLineDiag2 = document.getElementById('racer-ref-line-diag-2');
  const racerHorizonRotor = document.getElementById('racer-horizon-rotor');
  const racerDegreeReadout = document.getElementById('racer-degree-readout');
  const racerIndLeft = document.getElementById('racer-ind-left');
  const racerIndRight = document.getElementById('racer-ind-right');
  const btnRacerIosPerm = document.getElementById('btn-racer-ios-perm');

  // Menu Hints
  const gyroMenuHint = document.getElementById('gyro-menu-hint');
  const arrowsMenuHint = document.getElementById('arrows-menu-hint');
  const racerMenuHint = document.getElementById('racer-menu-hint');

  // Context-Aware Controller Settings Modal elements (#ctrl-settings-modal)
  const ctrlSettingsModal = document.getElementById('ctrl-settings-modal');
  const settingsModalTitle = document.getElementById('settings-modal-title');
  const btnCloseCtrlSettings = document.getElementById('btn-close-ctrl-settings');
  const settingsGroupSwipe = document.getElementById('settings-group-swipe');
  const settingsGroupSteer = document.getElementById('settings-group-steer');
  const settingsGroupRunner = document.getElementById('settings-group-runner');
  const settingsGroupDpad = document.getElementById('settings-group-dpad');
  const settingsGroupOneBtn = document.getElementById('settings-group-onebtn');

  const setSwipeThreshold = document.getElementById('set-swipe-threshold');
  const valSwipeThreshold = document.getElementById('val-swipe-threshold');
  const setDoubleTap = document.getElementById('set-double-tap');
  const setSwipeTrail = document.getElementById('set-swipe-trail');

  const settingsRowSteerMode = document.getElementById('settings-row-steer-mode');
  const setSteerMode = document.getElementById('set-steer-mode');
  const setSteerAngle = document.getElementById('set-steer-angle');
  const valSteerAngle = document.getElementById('val-steer-angle');
  const steerAngleScaleHints = document.getElementById('steer-angle-scale-hints');

  const setRunnerTiltEnabled = document.getElementById('set-runner-tilt-enabled');
  const setRunnerTiltAngle = document.getElementById('set-runner-tilt-angle');
  const valRunnerTiltAngle = document.getElementById('val-runner-tilt-angle');
  const setRunnerSwipeThreshold = document.getElementById('set-runner-swipe-threshold');
  const valRunnerSwipeThreshold = document.getElementById('val-runner-swipe-threshold');
  const btnRunnerResyncLane = document.getElementById('btn-runner-resync-lane');

  const setDpadHold = document.getElementById('set-dpad-hold');
  const setDpadSize = document.getElementById('set-dpad-size');

  const setOneBtnSwipe = document.getElementById('set-onebtn-swipe');
  const valOneBtnSwipe = document.getElementById('val-onebtn-swipe');

  const setHapticLevel = document.getElementById('set-haptic-level');
  const btnResetCtrlSettings = document.getElementById('btn-reset-ctrl-settings');

  // Launch-Time Steering Mode Picker Overlay
  const steerModePicker = document.getElementById('steer-mode-picker');
  const btnPickGyro = document.getElementById('btn-pick-gyro');
  const btnPickArrows = document.getElementById('btn-pick-arrows');

  // Mode B (steerMode === 'arrows') Landscape 2-Arrow Cockpit elements
  const btnSteerLeft = document.getElementById('btn-steer-left');
  const btnSteerRight = document.getElementById('btn-steer-right');
  const btnArrowModeStart = document.getElementById('btn-arrow-mode-start');
  const btnArrowModeBoost = document.getElementById('btn-arrow-mode-boost');
  const arrowModeRightLabel = document.getElementById('arrow-mode-right-label');

  // --------------------------------------------------------------------------
  // 3. Initialize Transport, Dual-Mode Steer Switcher & Dynamic Gyro Engine
  // --------------------------------------------------------------------------
  const STEER_MODE_STORAGE_KEY = 'p2p_steer_mode';
  const GYRO_TRIGGER_STORAGE_KEY = 'p2p_gyro_trigger_deg';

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

  function clampTriggerAngleDeg(deg, maxLimit = 65) {
    const n = Number(deg);
    if (!Number.isFinite(n)) return 35;
    return Math.max(10, Math.min(maxLimit, Math.round(n)));
  }

  function loadSavedTriggerAngle(fallback = 35) {
    try {
      const saved = localStorage.getItem(GYRO_TRIGGER_STORAGE_KEY);
      if (saved !== null && saved !== '') {
        const parsed = Number(saved);
        if (Number.isFinite(parsed)) {
          return clampTriggerAngleDeg(parsed);
        }
      }
    } catch (_e) {}
    return clampTriggerAngleDeg(fallback);
  }

  function saveTriggerAngle(deg) {
    try {
      localStorage.setItem(GYRO_TRIGGER_STORAGE_KEY, String(clampTriggerAngleDeg(deg)));
    } catch (_e) {}
  }

  const BASE_ACTIVE_CONFIG = {
    id: 'subway-surfers',
    title: 'SUBWAY SURFERS',
    controllerType: 'swipe-4way',
    defaultSteerMode: 'gyro',
    promptModeOnLaunch: true,
    defaultTriggerAngleDeg: 35,
    primaryKey: 'Space',
    primaryLabel: 'SWING',
    startLabel: 'PLAY / TAP',
    leftDockLabel: 'PLAY / TAP',
    rightDockLabel: 'HOVERBOARD',
    menuHint: 'TAP PLAY TO START • DOUBLE-TAP OR B FOR HOVERBOARD',
    swipeThresholdPx: 28,
    doubleTapKey: 'Space',
    holdMode: false,
    deadzoneDeg: 35,
    maxSteerDeg: 90,
    rightPedalLabel: 'SELECT / B',
    startTap: { x: 0.50, y: 0.75 },
    keys: {
      up: 'ArrowUp',
      down: 'ArrowDown',
      left: 'ArrowLeft',
      right: 'ArrowRight',
      action: 'Space',
      boost: 'Space',
      horn: 'h',
      camera: 'c'
    }
  };
  let activeConfig = {
    ...BASE_ACTIVE_CONFIG,
    keys: { ...BASE_ACTIVE_CONFIG.keys }
  };
  let rawGameDefaults = {
    ...BASE_ACTIVE_CONFIG,
    keys: { ...BASE_ACTIVE_CONFIG.keys }
  };
  let isMuted = false;
  let isPortraitTiltEnabled = true;
  let isDoubleTapEnabled = true;
  let isSwipeTrailEnabled = true;
  let currentDpadScale = 1;
  let currentSteerMode = loadSavedSteerMode() || 'gyro';
  let currentTriggerAngleDeg = loadSavedTriggerAngle(35);

  function getGamePrefsStorageKey(gameId) {
    const id = String(gameId || activeConfig.id || 'default')
      .trim()
      .toLowerCase();
    return `p2p_ctrl_prefs_${id}`;
  }

  function loadGamePrefs(gameId) {
    try {
      const raw = localStorage.getItem(getGamePrefsStorageKey(gameId));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return parsed;
        }
      }
    } catch (_e) {}
    return {};
  }

  function saveGamePref(patch = {}, gameId) {
    try {
      const key = getGamePrefsStorageKey(gameId);
      const existing = loadGamePrefs(gameId);
      const next = { ...existing, ...patch };
      localStorage.setItem(key, JSON.stringify(next));
      return next;
    } catch (_e) {
      return patch;
    }
  }

  function clearGamePrefs(gameId) {
    try {
      localStorage.removeItem(getGamePrefsStorageKey(gameId));
    } catch (_e) {}
  }

  function applyDpadScale(scaleVal) {
    const num = Number(scaleVal);
    currentDpadScale = num === 0.9 ? 0.9 : num === 1.15 ? 1.15 : 1;
    if (ingameDpadGrid) {
      ingameDpadGrid.style.setProperty('--dpad-scale', String(currentDpadScale));
    }
  }

  const DEMO_PRESETS = {
    swipe: {
      id: 'subway-surfers',
      title: 'Subway Surfers',
      controllerType: 'swipe-4way',
      swipeThresholdPx: 28,
      doubleTapKey: 'Space',
      leftDockLabel: 'PLAY / TAP',
      rightDockLabel: 'HOVERBOARD',
      menuHint: 'TAP PLAY TO START • DOUBLE-TAP OR B FOR HOVERBOARD',
      startTap: { x: 0.50, y: 0.75 },
      keys: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', action: 'Space' }
    },
    runner: {
      id: 'temple-run-2',
      title: 'Temple Run 2',
      controllerType: 'tilt-swipe',
      swipeThresholdPx: 28,
      doubleTapKey: 'Space',
      deadzoneDeg: 14,
      maxSteerDeg: 45,
      leftDockLabel: 'RUN / TAP',
      rightDockLabel: 'POWERUP',
      menuHint: 'TILT TO SHIFT LANES • SWIPE UP/DOWN OR CORNERS',
      startTap: { x: 0.50, y: 0.80 },
      keys: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', action: 'Space' }
    },
    onebtn: {
      id: 'stickman-hook',
      title: 'Stickman Hook',
      controllerType: 'one-button',
      primaryKey: 'Space',
      primaryLabel: 'SWING',
      startLabel: 'PLAY / TAP',
      menuHint: 'HOLD TO SWING • SWIPE FOR LEVELS',
      swipeThresholdPx: 32,
      startTap: { x: 0.50, y: 0.74 },
      keys: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', action: 'Space' }
    },
    dpad: {
      id: 'crossy-road',
      title: 'Crossy Road',
      controllerType: 'dpad',
      holdMode: false,
      leftDockLabel: 'PLAY / TAP',
      rightDockLabel: 'HOP / B',
      menuHint: 'D-PAD TO HOP • TAP PLAY ON MENU',
      startTap: { x: 0.50, y: 0.78 },
      keys: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', action: 'Space' }
    },
    gyro: {
      id: 'tunnel-rush',
      title: 'Tunnel Rush',
      controllerType: 'steer-2way',
      defaultSteerMode: 'gyro',
      promptModeOnLaunch: true,
      defaultTriggerAngleDeg: 35,
      deadzoneDeg: 35,
      maxSteerDeg: 90,
      rightPedalLabel: 'SELECT / B',
      menuHint: 'TILT OR ARROWS TO BROWSE • SELECT TO CONFIRM',
      startTap: { x: 0.50, y: 0.72 },
      keys: { left: 'ArrowLeft', right: 'ArrowRight', boost: 'Space' }
    },
    racer: {
      id: 'mr-racer',
      title: 'MR RACER - Car Racing',
      controllerType: 'gyro-racer',
      deadzoneDeg: 16,
      maxSteerDeg: 65,
      menuHint: 'TILT TO STEER • HOLD GAS/BRAKE • TAP REPLAY ON MENUS',
      startTap: { x: 0.58, y: 0.80 },
      keys: {
        up: 'ArrowUp',
        down: 'ArrowDown',
        left: 'ArrowLeft',
        right: 'ArrowRight',
        horn: 'h',
        camera: 'c',
        action: 'Enter'
      }
    },
    dino: {
      id: 'dinosaur-game',
      title: 'Dino Game',
      controllerType: 'jump-duck',
      leftDockLabel: 'START / RETRY',
      menuHint: 'LEFT THUMB: HOLD DUCK • RIGHT THUMB: JUMP',
      startTap: { x: 0.50, y: 0.55 },
      keys: {
        up: 'ArrowUp',
        down: 'ArrowDown',
        action: 'Space'
      }
    }
  };

  /**
   * Dynamically updates the SVG diagonal threshold lines and shaded cyan Left/Right
   * activation wedges inside both #gyro-dial-circle (156px) and #racer-dial-circle (136px)
   * (156x156 viewBox, center 78,78, r=74) whenever triggerAngleDeg changes.
   */
  function updateGyroSectorSVG(triggerAngleDeg) {
    const deg = clampTriggerAngleDeg(triggerAngleDeg);
    const rad = (deg * Math.PI) / 180;
    const cx = 78;
    const cy = 78;
    const r = 74;
    const dx = r * Math.cos(rad);
    const dy = r * Math.sin(rad);

    const lx = (cx - dx).toFixed(2);
    const ly = (cy + dy).toFixed(2);
    const rx = (cx + dx).toFixed(2);
    const ry = (cy + dy).toFixed(2);
    const ulx = (cx - dx).toFixed(2);
    const uly = (cy - dy).toFixed(2);
    const urx = (cx + dx).toFixed(2);
    const ury = (cy - dy).toFixed(2);

    const leftPath = `M ${cx} ${cy} L ${cx} ${cy + r} A ${r} ${r} 0 0 1 ${lx} ${ly} Z`;
    const rightPath = `M ${cx} ${cy} L ${rx} ${ry} A ${r} ${r} 0 0 1 ${cx} ${cy + r} Z`;

    [gyroSectorLeft, racerSectorLeft].forEach((el) => {
      if (el) el.setAttribute('d', leftPath);
    });
    [gyroSectorRight, racerSectorRight].forEach((el) => {
      if (el) el.setAttribute('d', rightPath);
    });
    [gyroRefLineDiag1, racerRefLineDiag1].forEach((el) => {
      if (!el) return;
      el.setAttribute('x1', lx);
      el.setAttribute('y1', ly);
      el.setAttribute('x2', urx);
      el.setAttribute('y2', ury);
    });
    [gyroRefLineDiag2, racerRefLineDiag2].forEach((el) => {
      if (!el) return;
      el.setAttribute('x1', ulx);
      el.setAttribute('y1', uly);
      el.setAttribute('x2', rx);
      el.setAttribute('y2', ry);
    });
  }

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

  function updateRunnerLaneBar(lane = 0) {
    if (laneSegLeft) laneSegLeft.classList.toggle('is-active', lane === -1);
    if (laneSegCenter) laneSegCenter.classList.toggle('is-active', lane === 0);
    if (laneSegRight) laneSegRight.classList.toggle('is-active', lane === 1);
  }

  const gyroEngine = new window.GyroSteeringController({
    onSendKey: (packet) => {
      transport.sendInput(packet);
    },
    onSteerUpdate: ({ mode, currentLane, angleDeg, visualAngleDeg, direction }) => {
      if (mode === 'portrait-lanes') {
        updateRunnerLaneBar(typeof currentLane === 'number' ? currentLane : 0);
        return;
      }
      const sign = angleDeg >= 0 ? '+' : '';
      const degLabel = `${sign}${angleDeg}°`;
      const isLeft = direction === 'LEFT';
      const isRight = direction === 'RIGHT';

      [gyroHorizonRotor, racerHorizonRotor].forEach((el) => {
        if (el) el.style.transform = `rotate(${visualAngleDeg}deg)`;
      });
      [gyroDegreeReadout, racerDegreeReadout].forEach((el) => {
        if (el) el.textContent = degLabel;
      });
      [gyroIndLeft, racerIndLeft].forEach((el) => {
        if (el) el.classList.toggle('is-active', isLeft);
      });
      [gyroIndRight, racerIndRight].forEach((el) => {
        if (el) el.classList.toggle('is-active', isRight);
      });
      [gyroSectorLeft, racerSectorLeft].forEach((el) => {
        if (el) el.classList.toggle('is-active', isLeft);
      });
      [gyroSectorRight, racerSectorRight].forEach((el) => {
        if (el) el.classList.toggle('is-active', isRight);
      });
    }
  });

  function applyTriggerAngle(deg, persist = true) {
    const clamped = gyroEngine.setTriggerAngle(deg);
    currentTriggerAngleDeg = clamped;
    if (persist) {
      saveTriggerAngle(clamped);
    }
    if (valSteerAngle) {
      valSteerAngle.textContent = `${clamped}°`;
    }
    if (setSteerAngle) {
      setSteerAngle.value = String(clamped);
    }
    updateGyroSectorSVG(clamped);
  }

  // Initialize SVG sectors and readout on startup
  applyTriggerAngle(currentTriggerAngleDeg, false);

  function applySteerModeUI(mode, isGyroViewActive) {
    const normalizedMode = mode === 'arrows' ? 'arrows' : 'gyro';
    currentSteerMode = normalizedMode;

    if (viewGyro) {
      viewGyro.setAttribute('data-steer-mode', normalizedMode);
    }
    if (btnSteerModeToggle) {
      btnSteerModeToggle.style.display = 'inline-flex';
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
      // In Demo Preview Mode, default the steering wheel past the trigger angle so the right sector glow is immediately visible
      if (transport.isDemoMode && !gyroEngine.hasSensorEvents) {
        gyroEngine.setManualTilt(Math.min(85, currentTriggerAngleDeg + 15));
      }
    } else {
      gyroEngine.stop();
    }
  }

  function applyRacerModeUI(isGyroViewActive) {
    if (viewGyro) {
      viewGyro.setAttribute('data-steer-mode', 'racer');
    }
    if (btnSteerModeToggle) {
      btnSteerModeToggle.style.display = 'none';
    }
    if (gyroHeaderModePrefix) {
      gyroHeaderModePrefix.textContent = 'GYRO RACER';
    }
    if (steerModePicker) {
      steerModePicker.classList.remove('is-open');
    }

    if (!isGyroViewActive) {
      gyroEngine.stop();
      return;
    }

    if (window.GyroSteeringController.needsIOSPermission()) {
      if (btnRacerIosPerm) btnRacerIosPerm.style.display = 'flex';
    } else {
      if (btnRacerIosPerm) btnRacerIosPerm.style.display = 'none';
    }
    gyroEngine.start();
    if (transport.isDemoMode && !gyroEngine.hasSensorEvents) {
      gyroEngine.setManualTilt(Math.min(55, currentTriggerAngleDeg + 12));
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
      demoSwitchToRacerBtn,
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
    const wasGyroActive = viewGyro ? viewGyro.classList.contains('is-active') : false;

    if (state.game) {
      const incomingType = String(state.game.controllerType || 'swipe-4way').toLowerCase();
      const defaultMenuHint =
        incomingType === 'jump-duck'
          ? 'LEFT THUMB: HOLD DUCK • RIGHT THUMB: JUMP'
          : incomingType === 'gyro-racer'
            ? 'TILT TO STEER • HOLD GAS/BRAKE • TAP REPLAY ON MENUS'
            : incomingType === 'steer-2way' || incomingType === 'gyro-steer'
              ? 'TILT OR ARROWS TO BROWSE • SELECT TO CONFIRM'
              : incomingType === 'tilt-swipe'
                ? 'TILT TO SHIFT LANES • SWIPE UP/DOWN OR CORNERS'
                : incomingType === 'one-button'
                  ? 'HOLD TO PLAY • SWIPE FOR MENU ARROWS'
                  : incomingType === 'dpad'
                    ? 'D-PAD TO HOP • TAP PLAY ON MENU'
                    : 'TAP PLAY TO START • DOUBLE-TAP OR B FOR HOVERBOARD';

      const gameDefaultTrigger =
        Number(state.game.defaultTriggerAngleDeg) ||
        Number(state.game.deadzoneDeg) ||
        (incomingType === 'tilt-swipe' ? 14 : incomingType === 'gyro-racer' ? 16 : 35);

      const baseGameConfig = {
        ...BASE_ACTIVE_CONFIG,
        ...state.game,
        title: (state.game.title || 'SUBWAY SURFERS').toUpperCase(),
        controllerType: state.game.controllerType || 'swipe-4way',
        defaultSteerMode: state.game.defaultSteerMode || 'gyro',
        promptModeOnLaunch:
          state.game.promptModeOnLaunch !== undefined
            ? Boolean(state.game.promptModeOnLaunch)
            : incomingType !== 'gyro-racer',
        defaultTriggerAngleDeg: gameDefaultTrigger,
        primaryKey: state.game.primaryKey || 'Space',
        primaryLabel: state.game.primaryLabel || 'TAP / HOLD',
        startLabel: state.game.startLabel || state.game.leftDockLabel || 'PLAY / TAP',
        leftDockLabel: state.game.leftDockLabel || state.game.startLabel || 'PLAY / TAP',
        rightDockLabel: state.game.rightDockLabel || 'ACTION / B',
        menuHint: state.game.menuHint || defaultMenuHint,
        swipeThresholdPx: Number(state.game.swipeThresholdPx) || 28,
        doubleTapKey: state.game.doubleTapKey || 'Space',
        holdMode: Boolean(state.game.holdMode),
        deadzoneDeg: Number(state.game.deadzoneDeg) || gameDefaultTrigger,
        maxSteerDeg:
          Number(state.game.maxSteerDeg) ||
          (incomingType === 'tilt-swipe' ? 45 : incomingType === 'gyro-racer' ? 65 : 90),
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

      rawGameDefaults = {
        ...baseGameConfig,
        startTap: { ...baseGameConfig.startTap },
        keys: { ...baseGameConfig.keys }
      };

      // Merge per-game user preferences from localStorage (p2p_ctrl_prefs_<gameId>)
      const savedPrefs = loadGamePrefs(baseGameConfig.id);
      activeConfig = {
        ...baseGameConfig,
        swipeThresholdPx:
          typeof savedPrefs.swipeThresholdPx === 'number'
            ? savedPrefs.swipeThresholdPx
            : baseGameConfig.swipeThresholdPx,
        holdMode:
          typeof savedPrefs.holdMode === 'boolean'
            ? savedPrefs.holdMode
            : baseGameConfig.holdMode,
        deadzoneDeg:
          typeof savedPrefs.deadzoneDeg === 'number'
            ? savedPrefs.deadzoneDeg
            : baseGameConfig.deadzoneDeg,
        defaultTriggerAngleDeg:
          typeof savedPrefs.triggerAngleDeg === 'number'
            ? savedPrefs.triggerAngleDeg
            : baseGameConfig.defaultTriggerAngleDeg
      };

      isDoubleTapEnabled =
        typeof savedPrefs.doubleTapEnabled === 'boolean' ? savedPrefs.doubleTapEnabled : true;
      isSwipeTrailEnabled =
        typeof savedPrefs.swipeTrailEnabled === 'boolean' ? savedPrefs.swipeTrailEnabled : true;
      isPortraitTiltEnabled =
        typeof savedPrefs.runnerTiltEnabled === 'boolean' ? savedPrefs.runnerTiltEnabled : true;
      applyDpadScale(savedPrefs.dpadScale !== undefined ? savedPrefs.dpadScale : 1);

      if (savedPrefs.steerMode === 'gyro' || savedPrefs.steerMode === 'arrows') {
        currentSteerMode = savedPrefs.steerMode;
      }

      // Update game titles
      if (arenaGameTitle) arenaGameTitle.textContent = activeConfig.title;
      if (dpadGameTitle) dpadGameTitle.textContent = activeConfig.title;
      if (oneBtnGameTitle) oneBtnGameTitle.textContent = activeConfig.title;
      if (jdGameTitle) jdGameTitle.textContent = activeConfig.title;
      if (gyroGameTitle) gyroGameTitle.textContent = activeConfig.title;

      // Update per-game button labels
      if (btnDockStartLabel) {
        btnDockStartLabel.textContent = activeConfig.leftDockLabel;
      } else if (btnDockStart) {
        btnDockStart.textContent = activeConfig.leftDockLabel;
      }

      if (btnDockActionLabel) {
        btnDockActionLabel.textContent = activeConfig.rightDockLabel;
      } else if (btnDockAction) {
        btnDockAction.textContent = activeConfig.rightDockLabel;
      }

      if (btnOneBtnStartLabel) {
        btnOneBtnStartLabel.textContent = activeConfig.startLabel;
      }

      if (btnJdStartLabel) {
        btnJdStartLabel.textContent = activeConfig.leftDockLabel || 'START / RETRY';
      }

      if (oneBtnMainLabel) oneBtnMainLabel.textContent = activeConfig.primaryLabel;
      if (oneBtnSubLabel) {
        oneBtnSubLabel.textContent = `${String(activeConfig.primaryKey || 'SPACE').toUpperCase()} • ACTION`;
      }

      if (gyroPedalRightLabel) {
        gyroPedalRightLabel.textContent = activeConfig.rightPedalLabel;
      }
      if (arrowModeRightLabel) {
        arrowModeRightLabel.textContent = activeConfig.rightPedalLabel;
      }

      // Update per-game menu hints across all controller arenas
      if (swipeMenuHint) swipeMenuHint.textContent = activeConfig.menuHint;
      if (dpadMenuHint) dpadMenuHint.textContent = activeConfig.menuHint;
      if (oneBtnMenuHint) oneBtnMenuHint.textContent = activeConfig.menuHint;
      if (jdMenuHint) jdMenuHint.textContent = activeConfig.menuHint;
      if (gyroMenuHint) gyroMenuHint.textContent = activeConfig.menuHint;
      if (arrowsMenuHint) arrowsMenuHint.textContent = activeConfig.menuHint;
      if (racerMenuHint) racerMenuHint.textContent = activeConfig.menuHint;

      if (ingameDpadUpLabel) {
        ingameDpadUpLabel.textContent =
          activeConfig.keys.up === 'Space' ? 'JUMP / HOOK' : 'UP';
      }

      gyroEngine.configure(activeConfig);
      if (incomingType === 'gyro-racer') {
        const resolvedRacerAngle =
          typeof savedPrefs.triggerAngleDeg === 'number'
            ? clampTriggerAngleDeg(savedPrefs.triggerAngleDeg, 55)
            : clampTriggerAngleDeg(activeConfig.deadzoneDeg || 16, 55);
        applyTriggerAngle(resolvedRacerAngle, false);
      } else if (incomingType === 'steer-2way' || incomingType === 'gyro-steer') {
        const resolvedTriggerAngle =
          typeof savedPrefs.triggerAngleDeg === 'number'
            ? clampTriggerAngleDeg(savedPrefs.triggerAngleDeg, 65)
            : loadSavedTriggerAngle(activeConfig.defaultTriggerAngleDeg);
        applyTriggerAngle(resolvedTriggerAngle, false);
      }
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
      if (steerModePicker) steerModePicker.classList.remove('is-open');
      if (ctrlSettingsModal) {
        ctrlSettingsModal.classList.remove('is-open');
        ctrlSettingsModal.setAttribute('aria-hidden', 'true');
      }
      tryLockOrientation('portrait');
      viewLobby.classList.add('is-active');
      return;
    }

    const cType = String(activeConfig.controllerType || 'swipe-4way').toLowerCase();

    if (cType === 'gyro-racer') {
      tryLockOrientation('landscape');
      viewGyro.classList.add('is-active');
      applyRacerModeUI(true);
    } else if (cType === 'steer-2way' || cType === 'gyro-steer') {
      tryLockOrientation('landscape');
      viewGyro.classList.add('is-active');
      const savedPrefs = loadGamePrefs(activeConfig.id);
      const preferredMode =
        savedPrefs.steerMode ||
        loadSavedSteerMode() ||
        activeConfig.defaultSteerMode ||
        'gyro';
      applySteerModeUI(preferredMode, true);

      // Show launch-time steering mode picker whenever entering a steer-2way game
      if (
        steerModePicker &&
        activeConfig.promptModeOnLaunch !== false &&
        (!wasGyroActive || Boolean(state.game))
      ) {
        steerModePicker.classList.add('is-open');
      }
    } else {
      if (steerModePicker) steerModePicker.classList.remove('is-open');
      tryLockOrientation('portrait');
      viewPlaying.classList.add('is-active');

      const isTiltSwipe = cType === 'tilt-swipe';
      if (runnerLaneBar) {
        runnerLaneBar.style.display = isTiltSwipe ? 'grid' : 'none';
      }
      if (swipeArena) {
        swipeArena.classList.toggle('has-lane-bar', isTiltSwipe);
      }
      if (btnLaneRecenter) {
        btnLaneRecenter.style.display = isTiltSwipe ? 'inline-flex' : 'none';
      }
      if (btnTiltToggle) {
        btnTiltToggle.style.display = isTiltSwipe ? 'inline-flex' : 'none';
        btnTiltToggle.textContent = isPortraitTiltEnabled ? 'TILT: ON' : 'TILT: OFF';
        btnTiltToggle.classList.toggle('is-on', isPortraitTiltEnabled);
      }
      if (btnPortraitIosPerm) {
        btnPortraitIosPerm.style.display =
          isTiltSwipe && window.GyroSteeringController.needsIOSPermission()
            ? 'inline-flex'
            : 'none';
      }

      if (cType === 'jump-duck') {
        gyroEngine.stop();
        if (swipeArena) swipeArena.style.display = 'none';
        if (ingameDpadArena) ingameDpadArena.style.display = 'none';
        if (oneButtonArena) oneButtonArena.style.display = 'none';
        if (actionDock) actionDock.style.display = 'none';
        if (oneButtonDock) oneButtonDock.style.display = 'none';
        if (jumpDuckArena) jumpDuckArena.style.display = 'flex';
        if (jumpDuckDock) jumpDuckDock.style.display = 'flex';
        if (demoCycleModeBtn) demoCycleModeBtn.textContent = 'TRY D-PAD ▶';
      } else if (cType === 'one-button') {
        gyroEngine.stop();
        if (swipeArena) swipeArena.style.display = 'none';
        if (ingameDpadArena) ingameDpadArena.style.display = 'none';
        if (jumpDuckArena) jumpDuckArena.style.display = 'none';
        if (actionDock) actionDock.style.display = 'none';
        if (jumpDuckDock) jumpDuckDock.style.display = 'none';
        if (oneButtonArena) oneButtonArena.style.display = 'flex';
        if (oneButtonDock) oneButtonDock.style.display = 'flex';
        if (demoCycleModeBtn) demoCycleModeBtn.textContent = 'TRY JUMP/DUCK ▶';
        resizeOneBtnCanvas();
      } else if (cType === 'dpad') {
        gyroEngine.stop();
        if (swipeArena) swipeArena.style.display = 'none';
        if (oneButtonArena) oneButtonArena.style.display = 'none';
        if (oneButtonDock) oneButtonDock.style.display = 'none';
        if (jumpDuckArena) jumpDuckArena.style.display = 'none';
        if (jumpDuckDock) jumpDuckDock.style.display = 'none';
        if (ingameDpadArena) ingameDpadArena.style.display = 'flex';
        if (actionDock) actionDock.style.display = 'flex';
        if (demoCycleModeBtn) demoCycleModeBtn.textContent = 'TRY GYRO WHEEL ▶';
      } else if (isTiltSwipe) {
        if (ingameDpadArena) ingameDpadArena.style.display = 'none';
        if (oneButtonArena) oneButtonArena.style.display = 'none';
        if (oneButtonDock) oneButtonDock.style.display = 'none';
        if (jumpDuckArena) jumpDuckArena.style.display = 'none';
        if (jumpDuckDock) jumpDuckDock.style.display = 'none';
        if (swipeArena) swipeArena.style.display = 'flex';
        if (actionDock) actionDock.style.display = 'flex';
        if (demoCycleModeBtn) demoCycleModeBtn.textContent = 'TRY 1-BTN ▶';

        gyroEngine.configure(activeConfig);
        updateRunnerLaneBar(gyroEngine.currentLane);
        if (isPortraitTiltEnabled) {
          gyroEngine.start();
        } else {
          gyroEngine.stop();
        }
        resizeSwipeCanvas();
      } else {
        gyroEngine.stop();
        if (ingameDpadArena) ingameDpadArena.style.display = 'none';
        if (oneButtonArena) oneButtonArena.style.display = 'none';
        if (oneButtonDock) oneButtonDock.style.display = 'none';
        if (jumpDuckArena) jumpDuckArena.style.display = 'none';
        if (jumpDuckDock) jumpDuckDock.style.display = 'none';
        if (swipeArena) swipeArena.style.display = 'flex';
        if (actionDock) actionDock.style.display = 'flex';
        if (demoCycleModeBtn) demoCycleModeBtn.textContent = 'TRY TILT+SWIPE ▶';
        resizeSwipeCanvas();
      }
    }

    if (ctrlSettingsModal && ctrlSettingsModal.classList.contains('is-open')) {
      syncSettingsModalControls();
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
  if (demoSwitchToRacerBtn) {
    demoSwitchToRacerBtn.addEventListener('click', () => launchDemoPreset('racer'));
  }
  if (demoCycleModeBtn) {
    demoCycleModeBtn.addEventListener('click', () => {
      const cType = String(activeConfig.controllerType || '').toLowerCase();
      if (cType === 'swipe-4way') {
        launchDemoPreset('runner');
      } else if (cType === 'tilt-swipe') {
        launchDemoPreset('onebtn');
      } else if (cType === 'one-button') {
        launchDemoPreset('dino');
      } else if (cType === 'jump-duck') {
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
  // 5. View A — Smart TV Navigation Remote (D-Pad + Swipe + OK / PLAY)
  // --------------------------------------------------------------------------
  const lastInputReadoutEl = document.getElementById('last-input-readout');
  const lobbyStageEl = document.querySelector('#view-lobby .lobby-stage');
  const lobbyDpadButtons = {
    UP: document.getElementById('dpad-up'),
    DOWN: document.getElementById('dpad-down'),
    LEFT: document.getElementById('dpad-left'),
    RIGHT: document.getElementById('dpad-right'),
    OK: document.getElementById('dpad-ok')
  };

  function triggerLobbyNavAction(navAction) {
    requestScreenWakeLock();
    pulseHaptic(25);
    transport.sendInput({ type: 'nav', action: navAction });

    if (lastInputReadoutEl) {
      lastInputReadoutEl.textContent =
        navAction === 'OK'
          ? 'LAUNCHING SELECTED GAME...'
          : `TV NAV • ${navAction} • TAP OK TO LAUNCH`;
    }

    if (navAction === 'OK' && transport.isDemoMode) {
      setTimeout(() => {
        launchDemoPreset('swipe');
      }, 140);
    }
  }

  function bindLobbyDpadButton(element, navAction) {
    if (!element) return;
    let activePtrId = null;

    element.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try {
        element.setPointerCapture(e.pointerId);
      } catch (_e) {}
      activePtrId = e.pointerId;
      element.classList.add('is-pressed');
      triggerLobbyNavAction(navAction);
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

  bindLobbyDpadButton(lobbyDpadButtons.UP, 'UP');
  bindLobbyDpadButton(lobbyDpadButtons.DOWN, 'DOWN');
  bindLobbyDpadButton(lobbyDpadButtons.LEFT, 'LEFT');
  bindLobbyDpadButton(lobbyDpadButtons.RIGHT, 'RIGHT');
  bindLobbyDpadButton(lobbyDpadButtons.OK, 'OK');

  // Also support swiping Up/Down/Left/Right anywhere on the Lobby stage to browse TV games
  if (lobbyStageEl) {
    let lobbyPtrId = null;
    let lobbyStartX = 0;
    let lobbyStartY = 0;
    let lobbySwiped = false;

    lobbyStageEl.addEventListener('pointerdown', (e) => {
      if (e.target && typeof e.target.closest === 'function' && e.target.closest('button')) {
        return;
      }
      lobbyPtrId = e.pointerId;
      lobbyStartX = e.clientX;
      lobbyStartY = e.clientY;
      lobbySwiped = false;
    });

    lobbyStageEl.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lobbyPtrId || lobbySwiped) return;
      const dx = e.clientX - lobbyStartX;
      const dy = e.clientY - lobbyStartY;
      if (Math.hypot(dx, dy) >= 28) {
        lobbySwiped = true;
        let dir = 'RIGHT';
        if (Math.abs(dx) >= Math.abs(dy)) {
          dir = dx > 0 ? 'RIGHT' : 'LEFT';
        } else {
          dir = dy > 0 ? 'DOWN' : 'UP';
        }
        const btn = lobbyDpadButtons[dir];
        if (btn) {
          btn.classList.add('is-pressed');
          setTimeout(() => btn.classList.remove('is-pressed'), 160);
        }
        triggerLobbyNavAction(dir);
      }
    });

    const clearLobbySwipe = (e) => {
      if (e && e.pointerId !== undefined && e.pointerId !== lobbyPtrId) return;
      lobbyPtrId = null;
      lobbySwiped = false;
    };
    lobbyStageEl.addEventListener('pointerup', clearLobbySwipe);
    lobbyStageEl.addEventListener('pointercancel', clearLobbySwipe);
  }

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
      transport._applyRemoteState({ mode: 'lobby', game: null });
    }
  }

  function handleStartTapCommand() {
    if (String(activeConfig.controllerType || '').toLowerCase() === 'tilt-swipe') {
      gyroEngine.resetLaneCenter();
    }
    transport.sendInput({
      type: 'startTap',
      startTap: activeConfig.startTap || { x: 0.50, y: 0.75 }
    });
  }

  // Portrait Tilt-Swipe utility buttons (#btn-lane-recenter, #btn-tilt-toggle, #btn-portrait-ios-perm)
  bindCommandButton(btnLaneRecenter, () => {
    gyroEngine.resetLaneCenter();
  });

  bindCommandButton(btnTiltToggle, () => {
    isPortraitTiltEnabled = !isPortraitTiltEnabled;
    saveGamePref({ runnerTiltEnabled: isPortraitTiltEnabled });
    if (btnTiltToggle) {
      btnTiltToggle.textContent = isPortraitTiltEnabled ? 'TILT: ON' : 'TILT: OFF';
      btnTiltToggle.classList.toggle('is-on', isPortraitTiltEnabled);
    }
    if (String(activeConfig.controllerType || '').toLowerCase() === 'tilt-swipe') {
      if (isPortraitTiltEnabled) {
        gyroEngine.resetLaneCenter();
        gyroEngine.start();
      } else {
        gyroEngine.stop();
      }
    }
  });

  if (btnPortraitIosPerm) {
    btnPortraitIosPerm.addEventListener('click', async () => {
      pulseHaptic(25);
      const granted = await gyroEngine.requestPermission();
      if (granted) {
        btnPortraitIosPerm.style.display = 'none';
        if (
          String(activeConfig.controllerType || '').toLowerCase() === 'tilt-swipe' &&
          isPortraitTiltEnabled
        ) {
          gyroEngine.start();
        }
      }
    });
  }

  // Interactive tap on #runner-lane-bar segments for desktop preview testing of 3-lane stepping
  [laneSegLeft, laneSegCenter, laneSegRight].forEach((segEl) => {
    if (!segEl) return;
    segEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      requestScreenWakeLock();
      pulseHaptic(20);
      const targetLane = Number(segEl.getAttribute('data-lane')) || 0;
      const simulatedGamma = targetLane === -1 ? -22 : targetLane === 1 ? 22 : 0;
      if (!gyroEngine.enabled && isPortraitTiltEnabled) {
        gyroEngine.start();
      }
      gyroEngine.setManualTilt(simulatedGamma);
    });
  });

  bindCommandButton(btnHwPause, handlePauseCommand);
  bindCommandButton(btnGyroPause, handlePauseCommand);

  bindCommandButton(btnHwMute, handleMuteCommand);
  bindCommandButton(btnGyroMute, handleMuteCommand);

  bindCommandButton(btnHwHome, handleHomeCommand);
  bindCommandButton(btnGyroHome, handleHomeCommand);

  bindCommandButton(btnDockStart, handleStartTapCommand);
  bindCommandButton(btnOneBtnStart, handleStartTapCommand);
  bindCommandButton(btnJdStart, handleStartTapCommand);
  bindCommandButton(btnGyroStart, handleStartTapCommand);
  bindCommandButton(btnArrowModeStart, handleStartTapCommand);
  bindCommandButton(btnRacerReplay, handleStartTapCommand);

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

  // Mode C (controllerType === 'gyro-racer') Multi-Touch Racing Pedals & Utility Buttons
  bindHoldableKeyButton(
    btnRacerGas,
    () => (activeConfig.keys && activeConfig.keys.up) || 'ArrowUp',
    true
  );
  bindHoldableKeyButton(
    btnRacerBrake,
    () => (activeConfig.keys && activeConfig.keys.down) || 'ArrowDown',
    true
  );
  bindHoldableKeyButton(
    btnRacerCam,
    () => (activeConfig.keys && activeConfig.keys.camera) || 'c',
    true
  );
  bindHoldableKeyButton(
    btnRacerHorn,
    () => (activeConfig.keys && activeConfig.keys.horn) || 'h',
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

  // Dual-Thumb Split Jump & Duck Pedals (controllerType === 'jump-duck')
  bindHoldableKeyButton(
    btnJdDuck,
    () => (activeConfig.keys && activeConfig.keys.down) || 'ArrowDown',
    true
  );
  bindHoldableKeyButton(
    btnJdJump,
    () => (activeConfig.keys && activeConfig.keys.up) || 'ArrowUp',
    true
  );

  // --------------------------------------------------------------------------
  // 7. View B3 — Landscape Steering Cockpit Controls (Mode Picker, Toggle, Bend Angle, iOS Perm, Dial Drag)
  // --------------------------------------------------------------------------
  function selectSteerModeFromPicker(chosenMode) {
    requestScreenWakeLock();
    pulseHaptic(25);
    tryLockOrientation('landscape');
    transport.sendInput({ type: 'releaseAll' });
    if (steerModePicker) {
      steerModePicker.classList.remove('is-open');
    }
    saveSteerMode(chosenMode);
    saveGamePref({ steerMode: chosenMode });
    const isActive = viewGyro ? viewGyro.classList.contains('is-active') : true;
    applySteerModeUI(chosenMode, isActive);
  }

  if (btnPickGyro) {
    btnPickGyro.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      selectSteerModeFromPicker('gyro');
    });
  }

  if (btnPickArrows) {
    btnPickArrows.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      selectSteerModeFromPicker('arrows');
    });
  }

  if (btnSteerModeToggle) {
    btnSteerModeToggle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      requestScreenWakeLock();
      pulseHaptic(25);
      // Immediately release any held steering keys when switching modes
      transport.sendInput({ type: 'releaseAll' });
      const nextMode = currentSteerMode === 'gyro' ? 'arrows' : 'gyro';
      saveSteerMode(nextMode);
      saveGamePref({ steerMode: nextMode });
      const isActive = viewGyro ? viewGyro.classList.contains('is-active') : false;
      applySteerModeUI(nextMode, isActive);
    });
  }

  // --------------------------------------------------------------------------
  // 7B. Context-Aware Controller Settings Gear Modal (#ctrl-settings-modal)
  // --------------------------------------------------------------------------
  function formatSwipeThresholdLabel(px) {
    const val = Number(px) || 28;
    if (val <= 20) return `${val}px • Hair-Trigger`;
    if (val <= 34) return `${val}px • Balanced`;
    return `${val}px • Deliberate`;
  }

  function updateTogglePillUI(pillEl, isOn) {
    if (!pillEl) return;
    pillEl.classList.toggle('is-on', Boolean(isOn));
    pillEl.setAttribute('aria-pressed', isOn ? 'true' : 'false');
    pillEl.textContent = isOn ? 'ON' : 'OFF';
  }

  function syncSettingsModalControls() {
    const cType = String(activeConfig.controllerType || 'swipe-4way').toLowerCase();

    const titleMap = {
      'swipe-4way': 'SWIPE-4WAY SETTINGS',
      'steer-2way': 'STEER-2WAY SETTINGS',
      'gyro-steer': 'STEER-2WAY SETTINGS',
      'gyro-racer': 'GYRO RACER SETTINGS',
      'tilt-swipe': 'TILT-SWIPE SETTINGS',
      dpad: 'ARCADE D-PAD SETTINGS',
      'one-button': 'ONE-BUTTON SETTINGS',
      'jump-duck': 'JUMP / DUCK SETTINGS'
    };
    if (settingsModalTitle) {
      settingsModalTitle.textContent = titleMap[cType] || 'CONTROLLER SETTINGS';
    }

    if (settingsGroupSwipe) {
      settingsGroupSwipe.style.display = cType === 'swipe-4way' ? 'flex' : 'none';
    }
    if (settingsGroupSteer) {
      settingsGroupSteer.style.display =
        cType === 'steer-2way' || cType === 'gyro-steer' || cType === 'gyro-racer'
          ? 'flex'
          : 'none';
    }
    if (settingsRowSteerMode) {
      settingsRowSteerMode.style.display = cType === 'gyro-racer' ? 'none' : 'flex';
    }
    if (settingsGroupRunner) {
      settingsGroupRunner.style.display = cType === 'tilt-swipe' ? 'flex' : 'none';
    }
    if (settingsGroupDpad) {
      settingsGroupDpad.style.display = cType === 'dpad' ? 'flex' : 'none';
    }
    if (settingsGroupOneBtn) {
      settingsGroupOneBtn.style.display = cType === 'one-button' ? 'flex' : 'none';
    }

    // 1. swipe-4way controls
    const swipePx = Math.max(16, Math.min(50, Number(activeConfig.swipeThresholdPx) || 28));
    if (setSwipeThreshold) setSwipeThreshold.value = String(swipePx);
    if (valSwipeThreshold) valSwipeThreshold.textContent = formatSwipeThresholdLabel(swipePx);
    updateTogglePillUI(setDoubleTap, isDoubleTapEnabled);
    updateTogglePillUI(setSwipeTrail, isSwipeTrailEnabled);

    // 2. steer-2way & gyro-racer controls
    if (setSteerMode) {
      setSteerMode.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.classList.toggle(
          'is-active',
          btn.getAttribute('data-steer-mode') === currentSteerMode
        );
      });
    }
    if (setSteerAngle) {
      setSteerAngle.min = '10';
      setSteerAngle.max = cType === 'gyro-racer' ? '55' : '65';
      setSteerAngle.step = cType === 'gyro-racer' ? '1' : '5';
      setSteerAngle.value = String(currentTriggerAngleDeg);
    }
    if (valSteerAngle) valSteerAngle.textContent = `${currentTriggerAngleDeg}°`;
    if (steerAngleScaleHints) {
      if (cType === 'gyro-racer') {
        steerAngleScaleHints.innerHTML =
          '<span>10° Quick Tilt</span><span>16° Highway Default</span><span>55° Deep Turn</span>';
      } else {
        steerAngleScaleHints.innerHTML =
          '<span>10° Quick Tilt</span><span>35° Standard</span><span>65° Deep Bend</span>';
      }
    }

    // 3. tilt-swipe controls
    updateTogglePillUI(setRunnerTiltEnabled, isPortraitTiltEnabled);
    const runnerAngle = Math.max(8, Math.min(30, Number(activeConfig.deadzoneDeg) || 14));
    if (setRunnerTiltAngle) setRunnerTiltAngle.value = String(runnerAngle);
    if (valRunnerTiltAngle) valRunnerTiltAngle.textContent = `${runnerAngle}°`;
    const runnerSwipePx = Math.max(18, Math.min(48, Number(activeConfig.swipeThresholdPx) || 28));
    if (setRunnerSwipeThreshold) setRunnerSwipeThreshold.value = String(runnerSwipePx);
    if (valRunnerSwipeThreshold) valRunnerSwipeThreshold.textContent = `${runnerSwipePx}px`;

    // 4. dpad controls
    if (setDpadHold) {
      const holdStr = activeConfig.holdMode ? 'true' : 'false';
      setDpadHold.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-hold-mode') === holdStr);
      });
    }
    if (setDpadSize) {
      const scaleStr = String(currentDpadScale);
      setDpadSize.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-dpad-scale') === scaleStr);
      });
    }

    // 5. one-button controls
    const oneBtnSwipePx = Math.max(22, Math.min(60, Number(activeConfig.swipeThresholdPx) || 32));
    if (setOneBtnSwipe) setOneBtnSwipe.value = String(oneBtnSwipePx);
    if (valOneBtnSwipe) valOneBtnSwipe.textContent = `${oneBtnSwipePx}px`;

    // Shared Universal Footer — Haptic Level
    if (setHapticLevel) {
      const hapticStr = String(currentHapticMs);
      setHapticLevel.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-haptic-ms') === hapticStr);
      });
    }
  }

  function openControllerSettingsModal() {
    if (!ctrlSettingsModal) return;
    requestScreenWakeLock();
    pulseHaptic(20);
    // Safely release any held keys and pause gyro while tuning settings
    transport.sendInput({ type: 'releaseAll' });
    gyroEngine.stop();
    syncSettingsModalControls();
    ctrlSettingsModal.classList.add('is-open');
    ctrlSettingsModal.setAttribute('aria-hidden', 'false');
  }

  function closeControllerSettingsModal() {
    if (!ctrlSettingsModal || !ctrlSettingsModal.classList.contains('is-open')) return;
    pulseHaptic(15);
    ctrlSettingsModal.classList.remove('is-open');
    ctrlSettingsModal.setAttribute('aria-hidden', 'true');

    // Resume gyro if the active controller view uses motion sensors
    const cType = String(activeConfig.controllerType || 'swipe-4way').toLowerCase();
    const isGyroView = viewGyro && viewGyro.classList.contains('is-active');
    const isPlayingView = viewPlaying && viewPlaying.classList.contains('is-active');
    if (isGyroView && cType === 'gyro-racer') {
      applyRacerModeUI(true);
    } else if (isGyroView && (cType === 'steer-2way' || cType === 'gyro-steer')) {
      applySteerModeUI(currentSteerMode, true);
    } else if (isPlayingView && cType === 'tilt-swipe') {
      if (isPortraitTiltEnabled) {
        gyroEngine.start();
      } else {
        gyroEngine.stop();
      }
    }
  }

  bindCommandButton(btnControllerSettings, openControllerSettingsModal);
  bindCommandButton(btnGyroSettings, openControllerSettingsModal);

  if (btnCloseCtrlSettings) {
    btnCloseCtrlSettings.addEventListener('click', () => {
      closeControllerSettingsModal();
    });
  }

  if (ctrlSettingsModal) {
    ctrlSettingsModal.addEventListener('pointerdown', (e) => {
      if (e.target === ctrlSettingsModal) {
        e.preventDefault();
        closeControllerSettingsModal();
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ctrlSettingsModal && ctrlSettingsModal.classList.contains('is-open')) {
      e.preventDefault();
      closeControllerSettingsModal();
    }
  });

  // 1. swipe-4way listeners
  if (setSwipeThreshold) {
    setSwipeThreshold.addEventListener('input', () => {
      const val = Number(setSwipeThreshold.value) || 28;
      activeConfig.swipeThresholdPx = val;
      if (valSwipeThreshold) valSwipeThreshold.textContent = formatSwipeThresholdLabel(val);
      saveGamePref({ swipeThresholdPx: val });
    });
  }

  if (setDoubleTap) {
    setDoubleTap.addEventListener('click', () => {
      isDoubleTapEnabled = !isDoubleTapEnabled;
      pulseHaptic(20);
      updateTogglePillUI(setDoubleTap, isDoubleTapEnabled);
      saveGamePref({ doubleTapEnabled: isDoubleTapEnabled });
    });
  }

  if (setSwipeTrail) {
    setSwipeTrail.addEventListener('click', () => {
      isSwipeTrailEnabled = !isSwipeTrailEnabled;
      pulseHaptic(20);
      updateTogglePillUI(setSwipeTrail, isSwipeTrailEnabled);
      saveGamePref({ swipeTrailEnabled: isSwipeTrailEnabled });
    });
  }

  // 2. steer-2way & gyro-racer listeners
  if (setSteerMode) {
    setSteerMode.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chosen = btn.getAttribute('data-steer-mode') === 'arrows' ? 'arrows' : 'gyro';
        pulseHaptic(20);
        transport.sendInput({ type: 'releaseAll' });
        saveSteerMode(chosen);
        saveGamePref({ steerMode: chosen });
        applySteerModeUI(chosen, false);
        syncSettingsModalControls();
      });
    });
  }

  if (setSteerAngle) {
    setSteerAngle.addEventListener('input', () => {
      const val = Number(setSteerAngle.value) || 35;
      const cType = String(activeConfig.controllerType || '').toLowerCase();
      applyTriggerAngle(val, cType !== 'gyro-racer');
      activeConfig.deadzoneDeg = currentTriggerAngleDeg;
      saveGamePref({ triggerAngleDeg: currentTriggerAngleDeg, deadzoneDeg: currentTriggerAngleDeg });
    });
  }

  // 3. tilt-swipe listeners
  if (setRunnerTiltEnabled) {
    setRunnerTiltEnabled.addEventListener('click', () => {
      isPortraitTiltEnabled = !isPortraitTiltEnabled;
      pulseHaptic(20);
      updateTogglePillUI(setRunnerTiltEnabled, isPortraitTiltEnabled);
      if (btnTiltToggle) {
        btnTiltToggle.textContent = isPortraitTiltEnabled ? 'TILT: ON' : 'TILT: OFF';
        btnTiltToggle.classList.toggle('is-on', isPortraitTiltEnabled);
      }
      saveGamePref({ runnerTiltEnabled: isPortraitTiltEnabled });
    });
  }

  if (setRunnerTiltAngle) {
    setRunnerTiltAngle.addEventListener('input', () => {
      const val = Math.max(8, Math.min(30, Number(setRunnerTiltAngle.value) || 14));
      activeConfig.deadzoneDeg = val;
      gyroEngine.setTriggerAngle(val);
      if (valRunnerTiltAngle) valRunnerTiltAngle.textContent = `${val}°`;
      saveGamePref({ deadzoneDeg: val });
    });
  }

  if (setRunnerSwipeThreshold) {
    setRunnerSwipeThreshold.addEventListener('input', () => {
      const val = Math.max(18, Math.min(48, Number(setRunnerSwipeThreshold.value) || 28));
      activeConfig.swipeThresholdPx = val;
      if (valRunnerSwipeThreshold) valRunnerSwipeThreshold.textContent = `${val}px`;
      saveGamePref({ swipeThresholdPx: val });
    });
  }

  if (btnRunnerResyncLane) {
    btnRunnerResyncLane.addEventListener('click', () => {
      pulseHaptic(25);
      gyroEngine.resetLaneCenter();
      updateRunnerLaneBar(0);
    });
  }

  // 4. dpad listeners
  if (setDpadHold) {
    setDpadHold.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextHold = btn.getAttribute('data-hold-mode') === 'true';
        pulseHaptic(20);
        transport.sendInput({ type: 'releaseAll' });
        activeConfig.holdMode = nextHold;
        saveGamePref({ holdMode: nextHold });
        syncSettingsModalControls();
      });
    });
  }

  if (setDpadSize) {
    setDpadSize.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextScale = Number(btn.getAttribute('data-dpad-scale')) || 1;
        pulseHaptic(20);
        applyDpadScale(nextScale);
        saveGamePref({ dpadScale: currentDpadScale });
        syncSettingsModalControls();
      });
    });
  }

  // 5. one-button listeners
  if (setOneBtnSwipe) {
    setOneBtnSwipe.addEventListener('input', () => {
      const val = Math.max(22, Math.min(60, Number(setOneBtnSwipe.value) || 32));
      activeConfig.swipeThresholdPx = val;
      if (valOneBtnSwipe) valOneBtnSwipe.textContent = `${val}px`;
      saveGamePref({ swipeThresholdPx: val });
    });
  }

  // Shared Universal Footer — Haptic Level & Reset to Game Defaults
  if (setHapticLevel) {
    setHapticLevel.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ms = Number(btn.getAttribute('data-haptic-ms'));
        saveHapticMs(ms);
        pulseHaptic(25);
        syncSettingsModalControls();
      });
    });
  }

  if (btnResetCtrlSettings) {
    btnResetCtrlSettings.addEventListener('click', () => {
      clearGamePrefs(activeConfig.id);
      activeConfig = {
        ...rawGameDefaults,
        startTap: { ...rawGameDefaults.startTap },
        keys: { ...rawGameDefaults.keys }
      };
      isDoubleTapEnabled = true;
      isSwipeTrailEnabled = true;
      isPortraitTiltEnabled = true;
      applyDpadScale(1);

      const cType = String(activeConfig.controllerType || 'swipe-4way').toLowerCase();
      if (cType === 'gyro-racer') {
        gyroEngine.configure(activeConfig);
        applyTriggerAngle(activeConfig.deadzoneDeg || 16, false);
        applyRacerModeUI(false);
      } else if (cType === 'steer-2way' || cType === 'gyro-steer') {
        currentSteerMode = activeConfig.defaultSteerMode || 'gyro';
        saveSteerMode(currentSteerMode);
        applyTriggerAngle(activeConfig.defaultTriggerAngleDeg || 35, true);
        applySteerModeUI(currentSteerMode, false);
      } else if (cType === 'tilt-swipe') {
        gyroEngine.configure(activeConfig);
        gyroEngine.resetLaneCenter();
        updateRunnerLaneBar(0);
        if (btnTiltToggle) {
          btnTiltToggle.textContent = 'TILT: ON';
          btnTiltToggle.classList.add('is-on');
        }
      }

      pulseHaptic(25);
      syncSettingsModalControls();
    });
  }

  [btnGyroIosPerm, btnRacerIosPerm].forEach((permBtn) => {
    if (!permBtn) return;
    permBtn.addEventListener('click', async () => {
      pulseHaptic(25);
      const granted = await gyroEngine.requestPermission();
      if (granted) {
        if (btnGyroIosPerm) btnGyroIosPerm.style.display = 'none';
        if (btnRacerIosPerm) btnRacerIosPerm.style.display = 'none';
        const cType = String(activeConfig.controllerType || '').toLowerCase();
        if (cType === 'gyro-racer' || currentSteerMode === 'gyro') {
          gyroEngine.start();
        }
      }
    });
  });

  // Interactive drag on the 156px & 136px attitude dials for desktop preview testing (-90° to +90°)
  [gyroDialCircle, racerDialCircle].forEach((dialEl) => {
    if (!dialEl) return;
    let dialPointerId = null;
    let dialStartX = 0;

    dialEl.addEventListener('pointerdown', (e) => {
      if (e.target === btnGyroIosPerm || e.target === btnRacerIosPerm) return;
      e.preventDefault();
      try {
        dialEl.setPointerCapture(e.pointerId);
      } catch (_e) {}
      dialPointerId = e.pointerId;
      dialStartX = e.clientX;
    });

    dialEl.addEventListener('pointermove', (e) => {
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

    dialEl.addEventListener('pointerup', endDialDrag);
    dialEl.addEventListener('pointercancel', endDialDrag);
  });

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
    if (!isSwipeTrailEnabled) return;
    trailPoints.push({ x, y, life: 1.0 });
    if (trailPoints.length > 28) {
      trailPoints.shift();
    }
    scheduleArenaRender();
  }

  function spawnChevronBurst(x, y, directionKey) {
    if (!isSwipeTrailEnabled) return;
    chevronBursts.push({ x, y, dir: directionKey, life: 1.0 });
    scheduleArenaRender();
  }

  function spawnDoubleTapRipple(x, y) {
    if (!isSwipeTrailEnabled) return;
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
      if (e.target && typeof e.target.closest === 'function' && e.target.closest('#runner-lane-bar')) {
        return;
      }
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
        const k = activeConfig.keys || {};
        if (Math.abs(dx) >= Math.abs(dy)) {
          key = dx > 0 ? k.right || 'ArrowRight' : k.left || 'ArrowLeft';
        } else {
          key = dy > 0 ? k.down || 'ArrowDown' : k.up || 'ArrowUp';
        }

        if (!strokeSwiped || key !== lastSolvedDir) {
          strokeSwiped = true;
          lastSolvedDir = key;
          anchorX = localX;
          anchorY = localY;

          // If in tilt-swipe mode and swiping left/right for a 90° corner turn, pause tilt lane steps for 400ms
          if (
            String(activeConfig.controllerType || '').toLowerCase() === 'tilt-swipe' &&
            Math.abs(dx) >= Math.abs(dy)
          ) {
            gyroEngine.suppressLaneSteps(400);
          }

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

      if (!strokeSwiped && e.type === 'pointerup' && isDoubleTapEnabled) {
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
