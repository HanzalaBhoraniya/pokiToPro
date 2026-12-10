/**
 * Poki to Pro — 100% Landscape Handheld Console & Trackpad Controller (app.js)
 * - 100% Landscape Lock (screen.orientation.lock('landscape') + iOS Portrait Rotate Overlay)
 * - Shared 44px Top Hardware Bar with [ GAMEPAD | TRACKPAD ] Segmented Tab Switcher
 * - 8 Landscape Gamepad Profiles (matching Stitch Screens 1–8 & 10):
 *     1. lobby       (35% ◀|▶ | 30% Room + LAUNCH/OK | 35% ▲/▼)
 *     2. swipe-4way  (36% Left Swipe Pad | 28% PLAY/TAP + Action | 36% Right Swipe Pad)
 *     3. dpad        (36% ◀|▶ | 28% PLAY/TAP + JUMP | 36% ▲/▼)
 *     4. steer-2way  (28% START/A | 44% 156px Shaded-Sector Gyro Dial | 28% SELECT/B + 2-Arrow Mode)
 *     5. one-button  (36% Left TAP/HOLD | 28% PLAY/RETRY | 36% Right TAP/HOLD)
 *     6. tilt-swipe  (36% SLIDE ▼ | 28% 3-Seg Tilt Bar + RUN/TAP + POWERUP | 36% JUMP ▲)
 *     7. gyro-racer  (28% TAP/REPLAY + CAM/HORN | 36% Racing Dial | 36% BRAKE + GAS Pedals)
 *     8. jump-duck   (38% HOLD DUCK ▼ | 24% START/RETRY | 38% TAP/HOLD JUMP ▲)
 *     9. fps-claw    (360° Touch-Look Aim + WASD Analog Joystick + Index Claw Fire/Jump + Gyro Aim Assist)
 * - Laptop Trackpad Tab (#view-trackpad — Stitch Screen 9):
 *     1-finger move (dx, dy), tap-to-click, double-tap-and-hold drag, 2-finger wheel scroll,
 *     inline SPEED (0.5x–2.5x) slider, LEFT CLICK, HOLD/DRAG latch toggle, ESC/BACK
 * - Free Fire-Style Custom HUD Editor (#view-hud-editor — Stitch Screen 11):
 *     Draggable HUD boxes with SIZE (70–150%), OPACITY (30–100%), RESET, and SAVE HUD
 */
(function () {
  // --------------------------------------------------------------------------
  // DOM References
  // --------------------------------------------------------------------------
  const rotateOverlay = document.getElementById('rotate-landscape-overlay');
  const btnDismissRotate = document.getElementById('btn-dismiss-rotate');

  // Shared 44px Top Hardware Bar
  const headerActiveTitle = document.getElementById('header-active-title');
  const headerModeBadge = document.getElementById('header-mode-badge');
  const btnSteerModeToggle = document.getElementById('btn-steer-mode-toggle');
  const btnOpenHudEditor = document.getElementById('btn-open-hud-editor');
  const btnPortraitIosPerm = document.getElementById('btn-portrait-ios-perm');
  const demoCycleModeBtn = document.getElementById('demo-cycle-mode-btn');

  const tabBtnGamepad = document.getElementById('tab-btn-gamepad');
  const tabBtnTrackpad = document.getElementById('tab-btn-trackpad');

  const playingPingPill = document.getElementById('playing-ping-pill');
  const playingPingText = document.getElementById('playing-ping-text');
  const btnHwPause = document.getElementById('btn-hw-pause');
  const btnHwMute = document.getElementById('btn-hw-mute');
  const btnControllerSettings = document.getElementById('btn-controller-settings');
  const btnHwHome = document.getElementById('btn-hw-home');

  // Views
  const viewLobby = document.getElementById('view-lobby');
  const viewPlaying = document.getElementById('view-playing');
  const viewGyro = document.getElementById('view-gyro');
  const viewTrackpad = document.getElementById('view-trackpad');
  const viewHudEditor = document.getElementById('view-hud-editor');

  // View 1: TV Lobby Remote
  const lobbyRoomBadge = document.getElementById('lobby-room-badge');
  const lobbyRoomCodeEl = document.getElementById('lobby-room-code');
  const lastInputReadout = document.getElementById('last-input-readout');
  const dpadUp = document.getElementById('dpad-up');
  const dpadDown = document.getElementById('dpad-down');
  const dpadLeft = document.getElementById('dpad-left');
  const dpadRight = document.getElementById('dpad-right');
  const dpadOk = document.getElementById('dpad-ok');

  // Demo Preview Quick-Jump Buttons
  const demoSwitchToSwipeBtn = document.getElementById('demo-switch-to-swipe');
  const demoSwitchToDpadBtn = document.getElementById('demo-switch-to-dpad');
  const demoSwitchToOneBtn = document.getElementById('demo-switch-to-onebtn');
  const demoSwitchToGyroBtn = document.getElementById('demo-switch-to-gyro');
  const demoSwitchToRacerBtn = document.getElementById('demo-switch-to-racer');
  const demoSwitchToFpsBtn = document.getElementById('demo-switch-to-fps');

  // View 2: Ambidextrous Swipe (swipe-4way)
  const swipeArena = document.getElementById('swipe-arena');
  const swipePadLeft = document.getElementById('swipe-pad-left');
  const swipePadRight = document.getElementById('swipe-pad-right');
  const swipeCanvasLeft = document.getElementById('swipe-canvas');
  const swipeCanvasRight = document.getElementById('swipe-canvas-right');
  const btnDockStart = document.getElementById('btn-dock-start');
  const btnDockStartLabel = document.getElementById('btn-dock-start-label');
  const btnDockAction = document.getElementById('btn-dock-action');
  const btnDockActionLabel = document.getElementById('btn-dock-action-label');
  const swipeMenuHint = document.getElementById('swipe-menu-hint');

  const guidesLeftPad = {
    UP: document.getElementById('guide-up'),
    DOWN: document.getElementById('guide-down'),
    LEFT: document.getElementById('guide-left'),
    RIGHT: document.getElementById('guide-right')
  };
  const guidesRightPad = {
    UP: document.getElementById('guide-up-right'),
    DOWN: document.getElementById('guide-down-right'),
    LEFT: document.getElementById('guide-left-right'),
    RIGHT: document.getElementById('guide-right-right')
  };

  // View 3: Split-Thumb Arcade D-Pad (dpad)
  const ingameDpadArena = document.getElementById('ingame-dpad-arena');
  const ingameDpadUp = document.getElementById('ingame-dpad-up');
  const ingameDpadDown = document.getElementById('ingame-dpad-down');
  const ingameDpadLeft = document.getElementById('ingame-dpad-left');
  const ingameDpadRight = document.getElementById('ingame-dpad-right');
  const btnDpadStart = document.getElementById('btn-dpad-start');
  const btnDpadStartLabel = document.getElementById('btn-dpad-start-label');
  const btnDpadAction = document.getElementById('btn-dpad-action');
  const btnDpadActionLabel = document.getElementById('btn-dpad-action-label');
  const dpadMenuHint = document.getElementById('dpad-menu-hint');

  // View 5: Two-Sided One-Button (one-button)
  const oneButtonArena = document.getElementById('one-button-arena');
  const onebtnPadLeft = document.getElementById('onebtn-pad-left');
  const onebtnPadRight = document.getElementById('onebtn-pad-right');
  const onebtnCanvasLeft = document.getElementById('onebtn-canvas');
  const onebtnCanvasRight = document.getElementById('onebtn-canvas-right');
  const onebtnMainLabel = document.getElementById('onebtn-main-label');
  const onebtnMainLabelRight = document.getElementById('onebtn-main-label-right');
  const btnOnebtnStart = document.getElementById('btn-onebtn-start');
  const btnOnebtnStartLabel = document.getElementById('btn-onebtn-start-label');
  const onebtnMenuHint = document.getElementById('onebtn-menu-hint');
  const onebtnGuides = {
    UP: document.getElementById('onebtn-guide-up'),
    DOWN: document.getElementById('onebtn-guide-down'),
    LEFT: document.getElementById('onebtn-guide-left'),
    RIGHT: document.getElementById('onebtn-guide-right')
  };

  // View 6: 3-Lane Tilt + Pad (tilt-swipe)
  const tiltSwipeArena = document.getElementById('tilt-swipe-arena');
  const btnTiltSlide = document.getElementById('btn-tilt-slide');
  const btnTiltJump = document.getElementById('btn-tilt-jump');
  const btnTiltStart = document.getElementById('btn-tilt-start');
  const btnTiltStartLabel = document.getElementById('btn-tilt-start-label');
  const btnTiltPowerup = document.getElementById('btn-tilt-powerup');
  const btnTiltPowerupLabel = document.getElementById('btn-tilt-powerup-label');
  const runnerLaneBar = document.getElementById('runner-lane-bar');
  const laneSegLeft = document.getElementById('lane-seg-left');
  const laneSegCenter = document.getElementById('lane-seg-center');
  const laneSegRight = document.getElementById('lane-seg-right');

  // View 8: Split Jump & Duck (jump-duck)
  const jumpDuckArena = document.getElementById('jump-duck-arena');
  const btnJdDuck = document.getElementById('btn-jd-duck');
  const btnJdJump = document.getElementById('btn-jd-jump');
  const btnJdStart = document.getElementById('btn-jd-start');
  const btnJdStartLabel = document.getElementById('btn-jd-start-label');
  const jdMenuHint = document.getElementById('jd-menu-hint');

  // View 10: 3-Finger Claw FPS Shooter (fps-claw)
  const fpsClawArena = document.getElementById('fps-claw-arena');
  const fpsMenuHint = document.getElementById('fps-menu-hint');
  const fpsJoystickWell = document.getElementById('fps-joystick-well');
  const fpsJoystickKnob = document.getElementById('fps-joystick-knob');
  const btnFpsJump = document.getElementById('btn-fps-jump');
  const btnFpsClawFire = document.getElementById('btn-fps-claw-fire');
  const btnFpsReload = document.getElementById('btn-fps-reload');
  const btnFpsScope = document.getElementById('btn-fps-scope');
  const btnFpsThumbFire = document.getElementById('btn-fps-thumb-fire');

  const fpsHudNodes = {
    joystick: document.getElementById('fps-hud-joystick'),
    jump: document.getElementById('fps-hud-jump'),
    clawFire: document.getElementById('fps-hud-clawFire'),
    reload: document.getElementById('fps-hud-reload'),
    scope: document.getElementById('fps-hud-scope'),
    thumbFire: document.getElementById('fps-hud-thumbFire')
  };

  // View 4 & 7: Steering & Racing Cockpits (#view-gyro)
  const gyroDialCircle = document.getElementById('gyro-dial-circle');
  const gyroHorizonRotor = document.getElementById('gyro-horizon-rotor');
  const gyroDegreeReadout = document.getElementById('gyro-degree-readout');
  const gyroIndLeft = document.getElementById('gyro-ind-left');
  const gyroIndRight = document.getElementById('gyro-ind-right');
  const gyroSectorLeft = document.getElementById('gyro-sector-left');
  const gyroSectorRight = document.getElementById('gyro-sector-right');
  const gyroRefLineDiag1 = document.getElementById('gyro-ref-line-diag-1');
  const gyroRefLineDiag2 = document.getElementById('gyro-ref-line-diag-2');
  const btnGyroStart = document.getElementById('btn-gyro-start');
  const btnGyroBoost = document.getElementById('btn-gyro-boost');
  const gyroPedalRightLabel = document.getElementById('gyro-pedal-right-label');
  const gyroMenuHint = document.getElementById('gyro-menu-hint');
  const btnGyroIosPerm = document.getElementById('btn-gyro-ios-perm');

  const btnSteerLeft = document.getElementById('btn-steer-left');
  const btnSteerRight = document.getElementById('btn-steer-right');
  const btnArrowModeStart = document.getElementById('btn-arrow-mode-start');
  const btnArrowModeBoost = document.getElementById('btn-arrow-mode-boost');
  const arrowModeRightLabel = document.getElementById('arrow-mode-right-label');
  const arrowsMenuHint = document.getElementById('arrows-menu-hint');

  const racerDialCircle = document.getElementById('racer-dial-circle');
  const racerHorizonRotor = document.getElementById('racer-horizon-rotor');
  const racerDegreeReadout = document.getElementById('racer-degree-readout');
  const racerIndLeft = document.getElementById('racer-ind-left');
  const racerIndRight = document.getElementById('racer-ind-right');
  const racerSectorLeft = document.getElementById('racer-sector-left');
  const racerSectorRight = document.getElementById('racer-sector-right');
  const racerRefLineDiag1 = document.getElementById('racer-ref-line-diag-1');
  const racerRefLineDiag2 = document.getElementById('racer-ref-line-diag-2');
  const btnRacerIosPerm = document.getElementById('btn-racer-ios-perm');
  const racerMenuHint = document.getElementById('racer-menu-hint');
  const btnRacerReplay = document.getElementById('btn-racer-replay');
  const btnRacerCam = document.getElementById('btn-racer-cam');
  const btnRacerHorn = document.getElementById('btn-racer-horn');
  const btnRacerBrake = document.getElementById('btn-racer-brake');
  const btnRacerGas = document.getElementById('btn-racer-gas');

  const steerModePicker = document.getElementById('steer-mode-picker');
  const btnPickGyro = document.getElementById('btn-pick-gyro');
  const btnPickArrows = document.getElementById('btn-pick-arrows');

  // View 9: Laptop Trackpad (#view-trackpad)
  const trackpadSurface = document.getElementById('trackpad-surface');
  const trackpadCursorRing = document.getElementById('trackpad-cursor-ring');
  const trackpadSpeedSlider = document.getElementById('trackpad-speed-slider');
  const trackpadSpeedVal = document.getElementById('trackpad-speed-val');
  const btnTrackpadLeftClick = document.getElementById('btn-trackpad-left-click');
  const btnTrackpadHoldDrag = document.getElementById('btn-trackpad-hold-drag');
  const btnTrackpadEsc = document.getElementById('btn-trackpad-esc');

  // View 11: Custom HUD Editor (#view-hud-editor)
  const hudEditorCanvas = document.getElementById('hud-editor-canvas');
  const hudSliderSize = document.getElementById('hud-slider-size');
  const hudValSize = document.getElementById('hud-val-size');
  const hudSliderOpacity = document.getElementById('hud-slider-opacity');
  const hudValOpacity = document.getElementById('hud-val-opacity');
  const btnHudReset = document.getElementById('btn-hud-reset');
  const btnHudSave = document.getElementById('btn-hud-save');

  // Settings Modal
  const ctrlSettingsModal = document.getElementById('ctrl-settings-modal');
  const btnCloseCtrlSettings = document.getElementById('btn-close-ctrl-settings');
  const settingsModalTitle = document.getElementById('settings-modal-title');
  const settingsGroupSwipe = document.getElementById('settings-group-swipe');
  const settingsGroupSteer = document.getElementById('settings-group-steer');
  const settingsGroupRunner = document.getElementById('settings-group-runner');
  const settingsGroupDpad = document.getElementById('settings-group-dpad');
  const settingsGroupOnebtn = document.getElementById('settings-group-onebtn');
  const settingsGroupFps = document.getElementById('settings-group-fps');
  const settingsRowSteerMode = document.getElementById('settings-row-steer-mode');

  const setSwipeThreshold = document.getElementById('set-swipe-threshold');
  const valSwipeThreshold = document.getElementById('val-swipe-threshold');
  const setDoubleTap = document.getElementById('set-double-tap');
  const setSwipeTrail = document.getElementById('set-swipe-trail');

  const setSteerModeGroup = document.getElementById('set-steer-mode');
  const setSteerAngle = document.getElementById('set-steer-angle');
  const valSteerAngle = document.getElementById('val-steer-angle');

  const setRunnerTiltEnabled = document.getElementById('set-runner-tilt-enabled');
  const setRunnerTiltAngle = document.getElementById('set-runner-tilt-angle');
  const valRunnerTiltAngle = document.getElementById('val-runner-tilt-angle');
  const setRunnerSwipeThreshold = document.getElementById('set-runner-swipe-threshold');
  const valRunnerSwipeThreshold = document.getElementById('val-runner-swipe-threshold');
  const btnRunnerResyncLane = document.getElementById('btn-runner-resync-lane');

  const setDpadHoldGroup = document.getElementById('set-dpad-hold');
  const setDpadSizeGroup = document.getElementById('set-dpad-size');

  const setOnebtnSwipe = document.getElementById('set-onebtn-swipe');
  const valOnebtnSwipe = document.getElementById('val-onebtn-swipe');

  const setFpsGyroEnabled = document.getElementById('set-fps-gyro-enabled');
  const setFpsTouchSens = document.getElementById('set-fps-touch-sens');
  const valFpsTouchSens = document.getElementById('val-fps-touch-sens');
  const setFpsGyroSens = document.getElementById('set-fps-gyro-sens');
  const valFpsGyroSens = document.getElementById('val-fps-gyro-sens');
  const btnSettingsOpenHudEditor = document.getElementById('btn-settings-open-hud-editor');

  const setHapticLevelGroup = document.getElementById('set-haptic-level');
  const btnResetCtrlSettings = document.getElementById('btn-reset-ctrl-settings');

  // Pairing Modal
  const pairingBackdrop = document.getElementById('pairing-backdrop');
  const roomCodeInput = document.getElementById('room-code-input');
  const pairingError = document.getElementById('pairing-error');
  const btnConnectRoom = document.getElementById('btn-connect-room');
  const btnDemoMode = document.getElementById('btn-demo-mode');
  const btnCancelPairing = document.getElementById('btn-cancel-pairing');

  // Legacy Hidden Title Spans
  const arenaGameTitle = document.getElementById('arena-game-title');
  const dpadGameTitle = document.getElementById('dpad-game-title');
  const oneBtnGameTitle = document.getElementById('onebtn-game-title');
  const jdGameTitle = document.getElementById('jd-game-title');
  const gyroGameTitle = document.getElementById('gyro-game-title');

  // --------------------------------------------------------------------------
  // 1. 100% Landscape Lock & iOS Portrait Rotate Prompt
  // --------------------------------------------------------------------------
  let rotateOverlayDismissed = false;

  function tryLockLandscapeOrientation() {
    try {
      if (
        window.screen &&
        window.screen.orientation &&
        typeof window.screen.orientation.lock === 'function'
      ) {
        window.screen.orientation.lock('landscape').catch(() => {});
      }
    } catch (_e) {}
  }

  function checkViewportOrientation() {
    if (!rotateOverlay) return;
    const isPortrait = window.innerHeight > window.innerWidth;
    if (!isPortrait) {
      rotateOverlayDismissed = false;
      rotateOverlay.classList.remove('is-visible');
    } else if (!rotateOverlayDismissed) {
      rotateOverlay.classList.add('is-visible');
    }
  }

  if (btnDismissRotate) {
    btnDismissRotate.addEventListener('click', () => {
      rotateOverlayDismissed = true;
      if (rotateOverlay) rotateOverlay.classList.remove('is-visible');
      tryLockLandscapeOrientation();
    });
  }

  window.addEventListener('resize', checkViewportOrientation);
  window.addEventListener('orientationchange', checkViewportOrientation);
  checkViewportOrientation();
  tryLockLandscapeOrientation();

  // --------------------------------------------------------------------------
  // 2. Controller State, Preferences & Haptics
  // --------------------------------------------------------------------------
  const TRIGGER_ANGLE_STORAGE_KEY = 'poki_pro_steer_trigger_deg';
  const HAPTIC_STORAGE_KEY = 'p2p_ctrl_haptic_ms';
  const TRACKPAD_SPEED_STORAGE_KEY = 'p2p_trackpad_speed';
  const FPS_HUD_STORAGE_KEY = 'p2p_fps_hud_layout_v1';
  const GAME_PREFS_PREFIX = 'p2p_ctrl_prefs_';

  const BASE_ACTIVE_CONFIG = {
    id: 'subway-surfers',
    slug: 'subway-surfers',
    title: 'SUBWAY SURFERS',
    controllerType: 'swipe-4way',
    defaultSteerMode: 'gyro',
    promptModeOnLaunch: true,
    defaultTriggerAngleDeg: 35,
    swipeThresholdPx: 28,
    doubleTapKey: 'Space',
    holdMode: false,
    primaryKey: 'Space',
    primaryLabel: 'TAP / HOLD',
    startLabel: 'PLAY / TAP',
    leftDockLabel: 'PLAY / TAP',
    rightDockLabel: 'HOVERBOARD',
    rightPedalLabel: 'SELECT / B',
    menuHint: 'TAP PLAY TO START • DOUBLE-TAP OR B FOR HOVERBOARD',
    deadzoneDeg: 35,
    maxSteerDeg: 90,
    gyroAimSensitivity: 0.45,
    gyroAimEnabled: true,
    startTap: { x: 0.5, y: 0.75 },
    keys: {
      up: 'ArrowUp',
      down: 'ArrowDown',
      left: 'ArrowLeft',
      right: 'ArrowRight',
      action: 'Space',
      boost: 'Space',
      jump: 'Space',
      reload: 'r',
      horn: 'h',
      camera: 'c'
    }
  };

  let activeConfig = {
    ...BASE_ACTIVE_CONFIG,
    startTap: { ...BASE_ACTIVE_CONFIG.startTap },
    keys: { ...BASE_ACTIVE_CONFIG.keys }
  };

  let rawGameDefaults = {
    ...BASE_ACTIVE_CONFIG,
    startTap: { ...BASE_ACTIVE_CONFIG.startTap },
    keys: { ...BASE_ACTIVE_CONFIG.keys }
  };

  let currentHostMode = 'lobby'; // 'lobby' | 'playing'
  let activeTopTab = 'gamepad'; // 'gamepad' | 'trackpad' | 'hud-editor'
  let currentSteerMode = 'gyro'; // 'gyro' | 'arrows'
  let lastSteerPickerGameId = null;

  let isDoubleTapEnabled = true;
  let isSwipeTrailEnabled = true;
  let isPortraitTiltEnabled = true;
  let currentDpadScale = 1;

  // FPS Claw Settings
  let isFpsGyroAimEnabled = true;
  let fpsTouchSensitivity = 1.4;
  let fpsGyroSensitivity = 0.45;

  // Trackpad Speed
  let trackpadSpeed = (function () {
    try {
      const v = Number(localStorage.getItem(TRACKPAD_SPEED_STORAGE_KEY));
      return Number.isFinite(v) && v >= 0.5 && v <= 2.5 ? v : 1.5;
    } catch (_e) {
      return 1.5;
    }
  })();

  let hapticMs = (function () {
    try {
      const saved = localStorage.getItem(HAPTIC_STORAGE_KEY);
      if (saved !== null) {
        const parsed = Number(saved);
        if ([0, 12, 30].includes(parsed)) return parsed;
      }
    } catch (_e) {}
    return 30;
  })();

  function clampTriggerAngleDeg(deg) {
    const num = Number(deg);
    if (!Number.isFinite(num)) return 35;
    return Math.max(8, Math.min(65, Math.round(num)));
  }

  let currentTriggerAngleDeg = (function () {
    try {
      const saved = Number(localStorage.getItem(TRIGGER_ANGLE_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 10 && saved <= 65) {
        return Math.round(saved);
      }
    } catch (_e) {}
    return 35;
  })();

  function saveTriggerAngle(deg) {
    try {
      localStorage.setItem(TRIGGER_ANGLE_STORAGE_KEY, String(deg));
    } catch (_e) {}
  }

  function loadGamePrefs(gameId) {
    if (!gameId) return {};
    try {
      const raw = localStorage.getItem(GAME_PREFS_PREFIX + gameId);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_e) {
      return {};
    }
  }

  function saveGamePrefs(gameId, partial) {
    if (!gameId) return;
    try {
      const existing = loadGamePrefs(gameId);
      const merged = { ...existing, ...partial };
      localStorage.setItem(GAME_PREFS_PREFIX + gameId, JSON.stringify(merged));
    } catch (_e) {}
  }

  function clearGamePrefs(gameId) {
    if (!gameId) return;
    try {
      localStorage.removeItem(GAME_PREFS_PREFIX + gameId);
    } catch (_e) {}
  }

  function triggerHaptic(durationMs = 15) {
    if (hapticMs <= 0) return;
    const scale = hapticMs / 30;
    const finalMs = Math.max(6, Math.round(durationMs * scale));
    if (navigator.vibrate) {
      try {
        navigator.vibrate(finalMs);
      } catch (_e) {}
    }
  }

  function flashButtonPress(btn, duration = 120) {
    if (!btn) return;
    btn.classList.add('is-pressed');
    setTimeout(() => {
      btn.classList.remove('is-pressed');
    }, duration);
  }

  // --------------------------------------------------------------------------
  // 3. Transport & Gyroscope Initialization
  // --------------------------------------------------------------------------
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
    onGyroAimDelta: ({ dx, dy }) => {
      if (activeTopTab === 'gamepad' && currentHostMode === 'playing') {
        transport.sendInput({
          type: 'mouseDelta',
          dx,
          dy
        });
      }
    },
    onSteerUpdate: ({ mode, currentLane, angleDeg, visualAngleDeg, direction }) => {
      if (mode === 'portrait-lanes') {
        updateRunnerLaneBar(typeof currentLane === 'number' ? currentLane : 0);
        return;
      }
      if (mode === 'fps-aim') {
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

  applyTriggerAngle(currentTriggerAngleDeg, false);

  // --------------------------------------------------------------------------
  // 4. Shared 44px Header & [ GAMEPAD | TRACKPAD ] Tab Switcher
  // --------------------------------------------------------------------------
  function getProfileBadgeText(controllerType) {
    const cType = String(controllerType || 'swipe-4way').toLowerCase();
    if (cType === 'dpad') return 'D-PAD';
    if (cType === 'one-button') return 'ONE-BUTTON';
    if (cType === 'tilt-swipe') return 'TILT + PAD';
    if (cType === 'jump-duck') return 'JUMP-DUCK';
    if (cType === 'gyro-racer') return 'GYRO-RACER';
    if (cType === 'steer-2way' || cType === 'gyro-steer') {
      return currentSteerMode === 'arrows' ? '2-ARROW STEER' : 'GYRO WHEEL';
    }
    if (cType === 'fps-claw') return 'FPS CLAW';
    return 'SWIPE-4WAY';
  }

  function updateSharedTopBar() {
    const inLobby = currentHostMode !== 'playing';
    const cType = String(activeConfig.controllerType || 'swipe-4way').toLowerCase();

    if (headerActiveTitle) {
      headerActiveTitle.textContent = inLobby ? 'POKI TO PRO' : activeConfig.title;
    }

    if (headerModeBadge) {
      if (activeTopTab === 'trackpad') {
        headerModeBadge.textContent = 'MOUSE MODE';
      } else if (activeTopTab === 'hud-editor') {
        headerModeBadge.textContent = 'HUD EDITOR';
      } else if (inLobby) {
        headerModeBadge.textContent = 'TV REMOTE';
      } else {
        headerModeBadge.textContent = getProfileBadgeText(cType);
      }
    }

    if (tabBtnGamepad) {
      const isGamepadTab = activeTopTab === 'gamepad' || activeTopTab === 'hud-editor';
      tabBtnGamepad.classList.toggle('is-active', isGamepadTab);
      tabBtnGamepad.setAttribute('aria-selected', isGamepadTab ? 'true' : 'false');
    }
    if (tabBtnTrackpad) {
      const isTrackpadTab = activeTopTab === 'trackpad';
      tabBtnTrackpad.classList.toggle('is-active', isTrackpadTab);
      tabBtnTrackpad.setAttribute('aria-selected', isTrackpadTab ? 'true' : 'false');
    }

    // Contextual header pills
    const showSteerToggle =
      !inLobby &&
      activeTopTab === 'gamepad' &&
      (cType === 'steer-2way' || cType === 'gyro-steer');
    if (btnSteerModeToggle) {
      btnSteerModeToggle.style.display = showSteerToggle ? 'inline-flex' : 'none';
      btnSteerModeToggle.textContent =
        currentSteerMode === 'arrows' ? 'MODE: ARROWS' : 'MODE: GYRO';
    }

    const showHudEditorBtn =
      !inLobby && activeTopTab === 'gamepad' && cType === 'fps-claw';
    if (btnOpenHudEditor) {
      btnOpenHudEditor.style.display = showHudEditorBtn ? 'inline-flex' : 'none';
    }

    const needsIosSensorBtn =
      !inLobby &&
      activeTopTab === 'gamepad' &&
      (cType === 'tilt-swipe' || cType === 'fps-claw') &&
      window.GyroSteeringController.needsIOSPermission();
    if (btnPortraitIosPerm) {
      btnPortraitIosPerm.style.display = needsIosSensorBtn ? 'inline-flex' : 'none';
    }
  }

  function activateTopTab(targetTab) {
    const normalized =
      targetTab === 'trackpad'
        ? 'trackpad'
        : targetTab === 'hud-editor'
          ? 'hud-editor'
          : 'gamepad';

    if (activeTopTab !== normalized) {
      // Release any held keys when switching tabs so no key sticks
      transport.sendInput({ type: 'releaseAll' });
    }
    activeTopTab = normalized;

    [viewLobby, viewPlaying, viewGyro, viewTrackpad, viewHudEditor].forEach((v) => {
      if (v) v.classList.remove('is-active');
    });

    if (normalized === 'trackpad') {
      if (viewTrackpad) viewTrackpad.classList.add('is-active');
      gyroEngine.stop();
    } else if (normalized === 'hud-editor') {
      if (viewHudEditor) viewHudEditor.classList.add('is-active');
      gyroEngine.stop();
      renderHudEditorItems();
    } else {
      // Gamepad tab: show Lobby or the active In-Game cockpit
      if (currentHostMode !== 'playing') {
        if (viewLobby) viewLobby.classList.add('is-active');
        gyroEngine.stop();
      } else {
        const cType = String(activeConfig.controllerType || 'swipe-4way').toLowerCase();
        const isWheelCockpit =
          cType === 'steer-2way' || cType === 'gyro-steer' || cType === 'gyro-racer';

        if (isWheelCockpit) {
          if (viewGyro) viewGyro.classList.add('is-active');
          if (cType === 'gyro-racer') {
            applyRacerModeUI(true);
          } else {
            applySteerModeUI(currentSteerMode, true);
          }
        } else {
          if (viewPlaying) viewPlaying.classList.add('is-active');
          if (cType === 'tilt-swipe' && isPortraitTiltEnabled) {
            gyroEngine.configure({
              ...activeConfig,
              mode: 'portrait-lanes',
              deadzoneDeg: activeConfig.deadzoneDeg || 14,
              maxSteerDeg: activeConfig.maxSteerDeg || 45
            });
            gyroEngine.start();
          } else if (cType === 'fps-claw' && isFpsGyroAimEnabled) {
            gyroEngine.configure({
              ...activeConfig,
              mode: 'fps-aim',
              gyroAimEnabled: isFpsGyroAimEnabled,
              gyroAimSensitivity: fpsGyroSensitivity
            });
            gyroEngine.start();
          } else {
            gyroEngine.stop();
          }
        }
      }
    }

    updateSharedTopBar();
    setTimeout(resizeAllCanvases, 30);
  }

  if (tabBtnGamepad) {
    tabBtnGamepad.addEventListener('click', () => {
      triggerHaptic(10);
      activateTopTab('gamepad');
    });
  }
  if (tabBtnTrackpad) {
    tabBtnTrackpad.addEventListener('click', () => {
      triggerHaptic(10);
      activateTopTab('trackpad');
    });
  }
  if (btnOpenHudEditor) {
    btnOpenHudEditor.addEventListener('click', () => {
      triggerHaptic(12);
      activateTopTab('hud-editor');
    });
  }

  // --------------------------------------------------------------------------
  // 5. Steering & Racing Cockpit Mode Switching
  // --------------------------------------------------------------------------
  function applySteerModeUI(mode, isGyroViewActive) {
    const normalizedMode = mode === 'arrows' ? 'arrows' : 'gyro';
    currentSteerMode = normalizedMode;

    if (viewGyro) {
      viewGyro.setAttribute('data-steer-mode', normalizedMode);
    }
    updateSharedTopBar();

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
      if (transport.isDemoMode && !gyroEngine.hasSensorEvents) {
        gyroEngine.setManualTilt(Math.min(85, currentTriggerAngleDeg + 15));
      }
    } else {
      gyroEngine.stop();
      transport.sendInput({ type: 'releaseAll' });
    }
  }

  function applyRacerModeUI(isGyroViewActive) {
    if (viewGyro) {
      viewGyro.setAttribute('data-steer-mode', 'racer');
    }
    if (steerModePicker) {
      steerModePicker.classList.remove('is-open');
    }
    updateSharedTopBar();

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

  // --------------------------------------------------------------------------
  // 6. Pairing & Telemetry Status Updates
  // --------------------------------------------------------------------------
  function handlePairingStatus(status) {
    if (status.roomCode && lobbyRoomCodeEl) {
      lobbyRoomCodeEl.textContent = status.roomCode;
    }

    if (btnCancelPairing) {
      btnCancelPairing.style.display =
        status.paired || transport.isPaired ? 'inline-block' : 'none';
    }

    if (status.needsRoomInput && !status.paired) {
      if (pairingBackdrop) pairingBackdrop.classList.add('is-open');
      if (pairingError) pairingError.textContent = status.error || '';
    } else {
      if (pairingBackdrop) pairingBackdrop.classList.remove('is-open');
      if (pairingError) pairingError.textContent = '';
    }

    const showDemo = Boolean(status.isDemo || transport.isDemoMode);
    [
      demoSwitchToSwipeBtn,
      demoSwitchToOneBtn,
      demoSwitchToDpadBtn,
      demoSwitchToGyroBtn,
      demoSwitchToRacerBtn,
      demoSwitchToFpsBtn,
      demoCycleModeBtn
    ].forEach((btn) => {
      if (btn) btn.style.display = showDemo ? 'inline-flex' : 'none';
    });
  }

  function updateTelemetryPills({ transportMode, rttMs, roomCode }) {
    if (roomCode && lobbyRoomCodeEl) {
      lobbyRoomCodeEl.textContent = roomCode;
    }

    const hasMeasuredRtt = typeof rttMs === 'number' && Number.isFinite(rttMs);
    const msLabel = hasMeasuredRtt ? `${Math.max(1, Math.round(rttMs))}ms` : '--ms';
    let label = `P2P • ${msLabel}`;
    let modeClass = 'mode-p2p';

    if (transportMode === 'connecting') {
      label = hasMeasuredRtt ? `Sync • ${msLabel}` : 'Connecting...';
      modeClass = 'mode-connecting';
    } else if (transportMode === 'relay') {
      label = `Relay • ${msLabel}`;
      modeClass = 'mode-relay';
    }

    if (playingPingPill) {
      playingPingPill.classList.remove('mode-p2p', 'mode-relay', 'mode-connecting');
      playingPingPill.classList.add(modeClass);
    }
    if (playingPingText) {
      playingPingText.textContent = label;
    }
  }

  function applyDpadScale(scale) {
    const num = Number(scale);
    currentDpadScale = [0.9, 1, 1.15].includes(num) ? num : 1;
  }

  // --------------------------------------------------------------------------
  // 7. Synchronize Controller UI With Host Game State
  // --------------------------------------------------------------------------
  function syncUIWithState(state) {
    if (state.game) {
      const incomingType = String(state.game.controllerType || 'swipe-4way').toLowerCase();
      const defaultMenuHint =
        incomingType === 'fps-claw'
          ? 'USE TRACKPAD TAB FOR MENUS • CLAW FIRE + GYRO AIM IN MATCH'
          : incomingType === 'jump-duck'
            ? 'LEFT THUMB: HOLD DUCK • RIGHT THUMB: JUMP'
            : incomingType === 'gyro-racer'
              ? 'TILT TO STEER • HOLD GAS/BRAKE • TAP REPLAY ON MENUS'
              : incomingType === 'steer-2way' || incomingType === 'gyro-steer'
                ? 'TILT OR ARROWS TO BROWSE • SELECT TO CONFIRM'
                : incomingType === 'tilt-swipe'
                  ? 'TILT TO SHIFT LANES • TAP SLIDE OR JUMP'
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
            : incomingType === 'steer-2way' || incomingType === 'gyro-steer',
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
        gyroAimSensitivity: Number(state.game.gyroAimSensitivity) || 0.45,
        gyroAimEnabled:
          state.game.gyroAimEnabled !== undefined ? Boolean(state.game.gyroAimEnabled) : true,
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
      isFpsGyroAimEnabled =
        typeof savedPrefs.fpsGyroEnabled === 'boolean'
          ? savedPrefs.fpsGyroEnabled
          : baseGameConfig.gyroAimEnabled;
      fpsTouchSensitivity =
        typeof savedPrefs.fpsTouchSens === 'number' ? savedPrefs.fpsTouchSens : 1.4;
      fpsGyroSensitivity =
        typeof savedPrefs.fpsGyroSens === 'number'
          ? savedPrefs.fpsGyroSens
          : baseGameConfig.gyroAimSensitivity;

      applyDpadScale(savedPrefs.dpadScale !== undefined ? savedPrefs.dpadScale : 1);

      if (savedPrefs.steerMode === 'gyro' || savedPrefs.steerMode === 'arrows') {
        currentSteerMode = savedPrefs.steerMode;
      }

      // Sync labels
      if (arenaGameTitle) arenaGameTitle.textContent = activeConfig.title;
      if (dpadGameTitle) dpadGameTitle.textContent = activeConfig.title;
      if (oneBtnGameTitle) oneBtnGameTitle.textContent = activeConfig.title;
      if (jdGameTitle) jdGameTitle.textContent = activeConfig.title;
      if (gyroGameTitle) gyroGameTitle.textContent = activeConfig.title;

      if (btnDockStartLabel) btnDockStartLabel.textContent = activeConfig.leftDockLabel;
      if (btnDockActionLabel) btnDockActionLabel.textContent = activeConfig.rightDockLabel;
      if (btnDpadStartLabel) btnDpadStartLabel.textContent = activeConfig.leftDockLabel;
      if (btnDpadActionLabel) btnDpadActionLabel.textContent = activeConfig.rightDockLabel;
      if (btnTiltStartLabel) btnTiltStartLabel.textContent = activeConfig.leftDockLabel;
      if (btnTiltPowerupLabel) btnTiltPowerupLabel.textContent = activeConfig.rightDockLabel;
      if (btnJdStartLabel) btnJdStartLabel.textContent = activeConfig.leftDockLabel;

      if (gyroPedalRightLabel) gyroPedalRightLabel.textContent = activeConfig.rightPedalLabel;
      if (arrowModeRightLabel) arrowModeRightLabel.textContent = activeConfig.rightPedalLabel;

      if (swipeMenuHint) swipeMenuHint.textContent = activeConfig.menuHint;
      if (dpadMenuHint) dpadMenuHint.textContent = activeConfig.menuHint;
      if (onebtnMenuHint) onebtnMenuHint.textContent = activeConfig.menuHint;
      if (jdMenuHint) jdMenuHint.textContent = activeConfig.menuHint;
      if (gyroMenuHint) gyroMenuHint.textContent = activeConfig.menuHint;
      if (arrowsMenuHint) arrowsMenuHint.textContent = activeConfig.menuHint;
      if (racerMenuHint) racerMenuHint.textContent = activeConfig.menuHint;
      if (fpsMenuHint) fpsMenuHint.textContent = activeConfig.menuHint;

      if (onebtnMainLabel) onebtnMainLabel.textContent = activeConfig.primaryLabel;
      if (onebtnMainLabelRight) onebtnMainLabelRight.textContent = activeConfig.primaryLabel;
      if (btnOnebtnStartLabel) btnOnebtnStartLabel.textContent = activeConfig.startLabel;

      gyroEngine.configure(activeConfig);
      if (incomingType === 'gyro-racer') {
        const initialRacerAngle =
          typeof savedPrefs.triggerAngleDeg === 'number'
            ? savedPrefs.triggerAngleDeg
            : Number(state.game.deadzoneDeg) || 16;
        applyTriggerAngle(initialRacerAngle, false);
      } else if (incomingType === 'steer-2way' || incomingType === 'gyro-steer') {
        const initialSteerAngle =
          typeof savedPrefs.triggerAngleDeg === 'number'
            ? savedPrefs.triggerAngleDeg
            : Number(state.game.defaultTriggerAngleDeg) || currentTriggerAngleDeg || 35;
        applyTriggerAngle(initialSteerAngle, false);
      }
    }

    if (btnHwMute) {
      btnHwMute.classList.toggle('is-muted', Boolean(state.muted));
    }

    currentHostMode = state.mode === 'playing' ? 'playing' : 'lobby';
    const cType = String(activeConfig.controllerType || 'swipe-4way').toLowerCase();

    if (currentHostMode === 'playing') {
      // Toggle which cockpit inside #view-playing is visible
      if (swipeArena) {
        swipeArena.style.display = cType === 'swipe-4way' ? 'grid' : 'none';
      }
      if (ingameDpadArena) {
        ingameDpadArena.style.display = cType === 'dpad' ? 'grid' : 'none';
      }
      if (oneButtonArena) {
        oneButtonArena.style.display = cType === 'one-button' ? 'grid' : 'none';
      }
      if (tiltSwipeArena) {
        tiltSwipeArena.style.display = cType === 'tilt-swipe' ? 'grid' : 'none';
      }
      if (jumpDuckArena) {
        jumpDuckArena.style.display = cType === 'jump-duck' ? 'grid' : 'none';
      }
      if (fpsClawArena) {
        fpsClawArena.style.display = cType === 'fps-claw' ? 'block' : 'none';
      }

      if (cType === 'tilt-swipe') {
        updateRunnerLaneBar(0);
      }
      if (cType === 'fps-claw') {
        applyHudLayoutToLiveDom();
      }

      // Prompt steering mode picker on first launch of steer-2way game
      if (
        (cType === 'steer-2way' || cType === 'gyro-steer') &&
        activeConfig.promptModeOnLaunch &&
        lastSteerPickerGameId !== activeConfig.id
      ) {
        lastSteerPickerGameId = activeConfig.id;
        if (steerModePicker) steerModePicker.classList.add('is-open');
      } else if (steerModePicker) {
        steerModePicker.classList.remove('is-open');
      }
    } else {
      lastSteerPickerGameId = null;
      if (steerModePicker) steerModePicker.classList.remove('is-open');
    }

    // Return to Gamepad tab when host mode changes (e.g. launching a game or returning to lobby)
    if (activeTopTab === 'hud-editor') {
      activeTopTab = 'gamepad';
    }
    activateTopTab(activeTopTab);
  }

  // --------------------------------------------------------------------------
  // 8. Steering Mode Picker & Wheel Touch-Test Handlers
  // --------------------------------------------------------------------------
  if (btnSteerModeToggle) {
    btnSteerModeToggle.addEventListener('click', () => {
      triggerHaptic(14);
      const nextMode = currentSteerMode === 'gyro' ? 'arrows' : 'gyro';
      saveGamePrefs(activeConfig.id, { steerMode: nextMode });
      applySteerModeUI(nextMode, viewGyro && viewGyro.classList.contains('is-active'));
    });
  }

  if (btnPickGyro) {
    btnPickGyro.addEventListener('click', async () => {
      triggerHaptic(18);
      if (steerModePicker) steerModePicker.classList.remove('is-open');
      if (window.GyroSteeringController.needsIOSPermission()) {
        const granted = await gyroEngine.requestPermission();
        if (btnGyroIosPerm) {
          btnGyroIosPerm.style.display = granted ? 'none' : 'flex';
        }
      }
      saveGamePrefs(activeConfig.id, { steerMode: 'gyro' });
      applySteerModeUI('gyro', true);
    });
  }

  if (btnPickArrows) {
    btnPickArrows.addEventListener('click', () => {
      triggerHaptic(18);
      if (steerModePicker) steerModePicker.classList.remove('is-open');
      saveGamePrefs(activeConfig.id, { steerMode: 'arrows' });
      applySteerModeUI('arrows', true);
    });
  }

  [btnGyroIosPerm, btnRacerIosPerm, btnPortraitIosPerm].forEach((permBtn) => {
    if (!permBtn) return;
    permBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const granted = await gyroEngine.requestPermission();
      if (granted) {
        permBtn.style.display = 'none';
        gyroEngine.start();
      }
    });
  });

  // Allow dragging the steering dial in Demo or desktop preview (Bug #7 fix: track pointerId + pointercancel)
  [gyroDialCircle, racerDialCircle].forEach((dialEl) => {
    if (!dialEl) return;
    let draggingPointerId = null;
    const updateDialFromPointer = (clientX) => {
      const rect = dialEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      const center = rect.left + rect.width / 2;
      const norm = Math.max(-1, Math.min(1, (clientX - center) / (rect.width / 2)));
      gyroEngine.setManualTilt(Math.round(norm * 75));
    };
    dialEl.addEventListener('pointerdown', (e) => {
      if (e.target === btnGyroIosPerm || e.target === btnRacerIosPerm) return;
      draggingPointerId = e.pointerId;
      updateDialFromPointer(e.clientX);
    });
    window.addEventListener('pointermove', (e) => {
      if (draggingPointerId === null || e.pointerId !== draggingPointerId) return;
      updateDialFromPointer(e.clientX);
    });
    const endDialDrag = (e) => {
      if (draggingPointerId === null) return;
      if (e && typeof e.pointerId === 'number' && e.pointerId !== draggingPointerId) return;
      draggingPointerId = null;
      gyroEngine.setManualTilt(0);
    };
    window.addEventListener('pointerup', endDialDrag);
    window.addEventListener('pointercancel', endDialDrag);
  });

  // --------------------------------------------------------------------------
  // 9. Screen 1 — TV Lobby Navigation Remote (D-Pad + Swipe)
  // --------------------------------------------------------------------------
  function sendLobbyNav(action, buttonEl) {
    transport.sendInput({
      type: 'nav',
      action
    });
    triggerHaptic(15);
    flashButtonPress(buttonEl, 130);
    if (lastInputReadout) {
      lastInputReadout.textContent = `Sent: ${action}`;
    }
  }

  [
    [dpadUp, 'UP'],
    [dpadDown, 'DOWN'],
    [dpadLeft, 'LEFT'],
    [dpadRight, 'RIGHT'],
    [dpadOk, 'OK']
  ].forEach(([btn, action]) => {
    if (!btn) return;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      sendLobbyNav(action, btn);
    });
  });

  // Lobby swipe gestures
  let lobbyTouchStart = null;
  if (viewLobby) {
    viewLobby.addEventListener('pointerdown', (e) => {
      if (
        e.target.closest('button') ||
        e.target.closest('#lobby-room-badge')
      ) {
        return;
      }
      lobbyTouchStart = { x: e.clientX, y: e.clientY };
    });

    viewLobby.addEventListener('pointerup', (e) => {
      if (!lobbyTouchStart) return;
      const dx = e.clientX - lobbyTouchStart.x;
      const dy = e.clientY - lobbyTouchStart.y;
      lobbyTouchStart = null;
      if (Math.hypot(dx, dy) < 28) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        sendLobbyNav(dx > 0 ? 'RIGHT' : 'LEFT', dx > 0 ? dpadRight : dpadLeft);
      } else {
        sendLobbyNav(dy > 0 ? 'DOWN' : 'UP', dy > 0 ? dpadDown : dpadUp);
      }
    });
  }

  // --------------------------------------------------------------------------
  // 10. Screen 2 — Ambidextrous 4-Way Swipe Pads (Left & Right Thumb Zones)
  // --------------------------------------------------------------------------
  const swipeRenderers = [];

  function attachSwipePad(padEl, canvasEl, guidesMap) {
    if (!padEl || !canvasEl) return;
    const ctx = canvasEl.getContext('2d');
    const trailPoints = [];
    const particles = [];
    let animFrame = null;

    function resize() {
      const rect = padEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvasEl.width = rect.width * dpr;
      canvasEl.height = rect.height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    swipeRenderers.push(resize);

    function spawnBurst(x, y) {
      if (!isSwipeTrailEnabled) return;
      for (let i = 0; i < 10; i++) {
        const angle = (Math.PI * 2 * i) / 10 + (Math.random() - 0.5) * 0.3;
        const speed = 1.6 + Math.random() * 2.6;
        particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 1
        });
      }
      startRenderLoop();
    }

    function renderFrame() {
      const now = performance.now();
      const width = canvasEl.clientWidth;
      const height = canvasEl.clientHeight;
      ctx.clearRect(0, 0, width, height);

      while (trailPoints.length > 0 && now - trailPoints[0].t > 160) {
        trailPoints.shift();
      }

      if (isSwipeTrailEnabled && trailPoints.length >= 2) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.shadowColor = '#00E5FF';
        ctx.shadowBlur = 14;
        for (let i = 1; i < trailPoints.length; i++) {
          const p0 = trailPoints[i - 1];
          const p1 = trailPoints[i];
          const age = (now - p1.t) / 160;
          const alpha = Math.max(0, 1 - age);
          ctx.strokeStyle = `rgba(0, 229, 255, ${alpha.toFixed(2)})`;
          ctx.lineWidth = 3 + (1 - age) * 3;
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
        ctx.restore();
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const pt = particles[i];
        pt.x += pt.vx;
        pt.y += pt.vy;
        pt.life -= 0.075;
        if (pt.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        ctx.fillStyle = `rgba(0, 229, 255, ${pt.life.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 2.2 * pt.life, 0, Math.PI * 2);
        ctx.fill();
      }

      if (trailPoints.length > 0 || particles.length > 0) {
        animFrame = requestAnimationFrame(renderFrame);
      } else {
        animFrame = null;
      }
    }

    function startRenderLoop() {
      if (!animFrame) {
        animFrame = requestAnimationFrame(renderFrame);
      }
    }

    function flashGuide(dir) {
      Object.values(guidesMap).forEach((el) => {
        if (el) el.classList.remove('is-flashed');
      });
      const target = guidesMap[dir];
      if (target) {
        target.classList.add('is-flashed');
        setTimeout(() => target.classList.remove('is-flashed'), 180);
      }
    }

    let swipeState = null;
    let lastTapTs = 0;
    const SWIPE_REVERSAL_COOLDOWN_MS = 140;

    padEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try {
        padEl.setPointerCapture(e.pointerId);
      } catch (_err) {}
      const rect = padEl.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const now = performance.now();

      swipeState = {
        pointerId: e.pointerId,
        anchorX: x,
        anchorY: y,
        extremumX: x,
        extremumY: y,
        startTime: now,
        swipedInGesture: false,
        lockedDir: null,
        lastSwipeTs: 0
      };

      if (isSwipeTrailEnabled) {
        trailPoints.push({ x, y, t: now });
        startRenderLoop();
      }
    });

    padEl.addEventListener('pointermove', (e) => {
      if (!swipeState || e.pointerId !== swipeState.pointerId) return;
      const rect = padEl.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const now = performance.now();

      if (isSwipeTrailEnabled) {
        trailPoints.push({ x, y, t: now });
        startRenderLoop();
      }

      const threshold = activeConfig.swipeThresholdPx || 28;

      // Bug #3 fix: 1 swipe gesture = 1 arrow key.
      // Once a swipe fires in a direction, track the furthest point in that direction
      // and NEVER fire the same direction twice in the same touch stroke.
      // Only allow a second swipe in the same touch if the user reverses/changes direction
      // from the extremum by >= threshold * 1.35 after SWIPE_REVERSAL_COOLDOWN_MS.
      if (swipeState.swipedInGesture) {
        if (swipeState.lockedDir === 'RIGHT' && x > swipeState.extremumX) {
          swipeState.extremumX = x;
          swipeState.extremumY = y;
          return;
        }
        if (swipeState.lockedDir === 'LEFT' && x < swipeState.extremumX) {
          swipeState.extremumX = x;
          swipeState.extremumY = y;
          return;
        }
        if (swipeState.lockedDir === 'DOWN' && y > swipeState.extremumY) {
          swipeState.extremumX = x;
          swipeState.extremumY = y;
          return;
        }
        if (swipeState.lockedDir === 'UP' && y < swipeState.extremumY) {
          swipeState.extremumX = x;
          swipeState.extremumY = y;
          return;
        }
      }

      const refX = swipeState.swipedInGesture ? swipeState.extremumX : swipeState.anchorX;
      const refY = swipeState.swipedInGesture ? swipeState.extremumY : swipeState.anchorY;
      const dx = x - refX;
      const dy = y - refY;
      const dist = Math.hypot(dx, dy);
      const effectiveThreshold = swipeState.swipedInGesture ? threshold * 1.35 : threshold;

      if (dist >= effectiveThreshold) {
        let dir = 'UP';
        let keyToFire = activeConfig.keys.up || 'ArrowUp';
        if (Math.abs(dx) > Math.abs(dy)) {
          if (dx > 0) {
            dir = 'RIGHT';
            keyToFire = activeConfig.keys.right || 'ArrowRight';
          } else {
            dir = 'LEFT';
            keyToFire = activeConfig.keys.left || 'ArrowLeft';
          }
        } else if (dy > 0) {
          dir = 'DOWN';
          keyToFire = activeConfig.keys.down || 'ArrowDown';
        }

        // Prevent duplicate trigger in the same direction during a single stroke
        if (
          swipeState.swipedInGesture &&
          (dir === swipeState.lockedDir || now - swipeState.lastSwipeTs < SWIPE_REVERSAL_COOLDOWN_MS)
        ) {
          return;
        }

        // Send network input FIRST before haptics/canvas burst for minimum latency
        transport.sendInput({ type: 'key', key: keyToFire });

        swipeState.anchorX = x;
        swipeState.anchorY = y;
        swipeState.extremumX = x;
        swipeState.extremumY = y;
        swipeState.swipedInGesture = true;
        swipeState.lockedDir = dir;
        swipeState.lastSwipeTs = now;

        triggerHaptic(15);
        flashGuide(dir);
        spawnBurst(x, y);
      }
    });

    const endGesture = (e) => {
      if (!swipeState || e.pointerId !== swipeState.pointerId) return;
      const elapsed = performance.now() - swipeState.startTime;
      const wasTap = !swipeState.swipedInGesture && elapsed < 240;
      const tapX = swipeState.anchorX;
      const tapY = swipeState.anchorY;
      swipeState = null;

      if (wasTap && isDoubleTapEnabled) {
        const now = performance.now();
        if (now - lastTapTs <= 260) {
          lastTapTs = 0;
          transport.sendInput({
            type: 'key',
            key: activeConfig.doubleTapKey || 'Space'
          });
          triggerHaptic(22);
          spawnBurst(tapX, tapY);
        } else {
          lastTapTs = now;
        }
      }
    };

    padEl.addEventListener('pointerup', endGesture);
    padEl.addEventListener('pointercancel', endGesture);
  }

  attachSwipePad(swipePadLeft, swipeCanvasLeft, guidesLeftPad);
  attachSwipePad(swipePadRight, swipeCanvasRight, guidesRightPad);

  // --------------------------------------------------------------------------
  // 11. Screen 3 — Split-Thumb Arcade D-Pad (Crossy Road pulse / Level Devil hold)
  // --------------------------------------------------------------------------
  const activeDpadPointers = new Map();

  [
    [ingameDpadUp, 'up', 'ArrowUp'],
    [ingameDpadDown, 'down', 'ArrowDown'],
    [ingameDpadLeft, 'left', 'ArrowLeft'],
    [ingameDpadRight, 'right', 'ArrowRight']
  ].forEach(([btn, keyProp, fallbackKey]) => {
    if (!btn) return;

    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try {
        btn.setPointerCapture(e.pointerId);
      } catch (_err) {}
      const targetKey = activeConfig.keys[keyProp] || fallbackKey;

      if (activeConfig.holdMode) {
        activeDpadPointers.set(e.pointerId, { btn, key: targetKey });
        transport.sendInput({ type: 'keyDown', key: targetKey });
        btn.classList.add('is-pressed');
      } else {
        transport.sendInput({ type: 'key', key: targetKey });
        btn.classList.add('is-pressed');
        setTimeout(() => btn.classList.remove('is-pressed'), 130);
      }
      triggerHaptic(14);
    });

    const releaseDpad = (e) => {
      const held = activeDpadPointers.get(e.pointerId);
      if (held) {
        activeDpadPointers.delete(e.pointerId);
        transport.sendInput({ type: 'keyUp', key: held.key });
        held.btn.classList.remove('is-pressed');
      } else {
        btn.classList.remove('is-pressed');
      }
    };

    btn.addEventListener('pointerup', releaseDpad);
    btn.addEventListener('pointercancel', releaseDpad);
  });

  // --------------------------------------------------------------------------
  // 12. Screen 5 — Two-Sided One-Button Pads (Hold Action + Swipe Menu Arrows)
  // --------------------------------------------------------------------------
  function attachOneButtonPad(padEl, canvasEl) {
    if (!padEl) return;
    let state = null;

    if (canvasEl) {
      swipeRenderers.push(() => {
        const rect = padEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvasEl.width = rect.width * dpr;
        canvasEl.height = rect.height * dpr;
      });
    }

    padEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      // Bug #6 fix: If an earlier pointer was holding a key on this pad, release it first
      // so multi-touch on the same pad can never strand Spacebar down.
      if (state && state.holdingKey) {
        transport.sendInput({ type: 'keyUp', key: state.holdingKey });
        state = null;
      }
      try {
        padEl.setPointerCapture(e.pointerId);
      } catch (_err) {}
      const primaryKey =
        activeConfig.primaryKey || activeConfig.keys.action || 'Space';
      transport.sendInput({ type: 'keyDown', key: primaryKey });
      padEl.classList.add('is-holding');
      triggerHaptic(15);

      state = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        holdingKey: primaryKey,
        swipedMenuArrow: false
      };
    });

    padEl.addEventListener('pointermove', (e) => {
      if (!state || e.pointerId !== state.pointerId || state.swipedMenuArrow) return;
      const dx = e.clientX - state.startX;
      const dy = e.clientY - state.startY;
      const dist = Math.hypot(dx, dy);
      const threshold = activeConfig.swipeThresholdPx || 32;

      if (dist >= threshold) {
        state.swipedMenuArrow = true;
        if (state.holdingKey) {
          transport.sendInput({ type: 'keyUp', key: state.holdingKey });
          state.holdingKey = null;
        }
        padEl.classList.remove('is-holding');

        let arrowKey = activeConfig.keys.up || 'ArrowUp';
        let dir = 'UP';
        if (Math.abs(dx) > Math.abs(dy)) {
          if (dx > 0) {
            arrowKey = activeConfig.keys.right || 'ArrowRight';
            dir = 'RIGHT';
          } else {
            arrowKey = activeConfig.keys.left || 'ArrowLeft';
            dir = 'LEFT';
          }
        } else if (dy > 0) {
          arrowKey = activeConfig.keys.down || 'ArrowDown';
          dir = 'DOWN';
        }

        transport.sendInput({ type: 'key', key: arrowKey });
        triggerHaptic(14);
        const guideEl = onebtnGuides[dir];
        if (guideEl) {
          guideEl.classList.add('is-flashed');
          setTimeout(() => guideEl.classList.remove('is-flashed'), 180);
        }
      }
    });

    const releaseOneBtn = (e) => {
      if (!state || e.pointerId !== state.pointerId) return;
      if (state.holdingKey) {
        transport.sendInput({ type: 'keyUp', key: state.holdingKey });
      }
      padEl.classList.remove('is-holding');
      state = null;
    };

    padEl.addEventListener('pointerup', releaseOneBtn);
    padEl.addEventListener('pointercancel', releaseOneBtn);
  }

  attachOneButtonPad(onebtnPadLeft, onebtnCanvasLeft);
  attachOneButtonPad(onebtnPadRight, onebtnCanvasRight);

  // --------------------------------------------------------------------------
  // 13. Screen 6 — 3-Lane Tilt + Pad (Temple Run 2: SLIDE ▼ + Tilt Bar + JUMP ▲)
  // --------------------------------------------------------------------------
  function bindTiltPadButton(btn, defaultKeyProp, fallbackKey) {
    if (!btn) return;
    let startPt = null;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try {
        btn.setPointerCapture(e.pointerId);
      } catch (_err) {}
      btn.classList.add('is-pressed');
      // Bug #5 fix: Do not fire Jump/Slide on pointerdown before knowing if user is swipe-turning
      startPt = {
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        resolved: false
      };
    });
    btn.addEventListener('pointermove', (e) => {
      if (!startPt || e.pointerId !== startPt.pointerId || startPt.resolved) return;
      const dx = e.clientX - startPt.x;
      const dy = e.clientY - startPt.y;
      if (Math.hypot(dx, dy) >= (activeConfig.swipeThresholdPx || 28)) {
        startPt.resolved = true;
        if (Math.abs(dx) > Math.abs(dy)) {
          const turnKey =
            dx > 0
              ? activeConfig.keys.right || 'ArrowRight'
              : activeConfig.keys.left || 'ArrowLeft';
          gyroEngine.suppressLaneSteps(400);
          transport.sendInput({ type: 'key', key: turnKey });
          triggerHaptic(15);
        } else {
          const vertKey =
            dy > 0
              ? activeConfig.keys.down || 'ArrowDown'
              : activeConfig.keys.up || 'ArrowUp';
          transport.sendInput({ type: 'key', key: vertKey });
          triggerHaptic(15);
        }
      }
    });
    btn.addEventListener('pointerup', (e) => {
      if (!startPt || e.pointerId !== startPt.pointerId) return;
      const wasResolved = startPt.resolved;
      startPt = null;
      btn.classList.remove('is-pressed');
      if (!wasResolved) {
        const targetKey = activeConfig.keys[defaultKeyProp] || fallbackKey;
        transport.sendInput({ type: 'key', key: targetKey });
        triggerHaptic(15);
      }
    });
    btn.addEventListener('pointercancel', (e) => {
      if (!startPt || e.pointerId !== startPt.pointerId) return;
      startPt = null;
      btn.classList.remove('is-pressed');
    });
  }

  bindTiltPadButton(btnTiltSlide, 'down', 'ArrowDown');
  bindTiltPadButton(btnTiltJump, 'up', 'ArrowUp');

  if (runnerLaneBar) {
    runnerLaneBar.addEventListener('click', () => {
      triggerHaptic(14);
      gyroEngine.resetLaneCenter();
      updateRunnerLaneBar(0);
    });
  }

  // --------------------------------------------------------------------------
  // 14. Screen 8 — Split Jump & Duck (Dino Game)
  // --------------------------------------------------------------------------
  function bindHoldPedal(btn, keyResolver, activeClass = 'is-holding') {
    if (!btn) return;
    let activeKey = null;
    let activePointerId = null;

    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (activeKey && activePointerId !== null && activePointerId !== e.pointerId) {
        transport.sendInput({ type: 'keyUp', key: activeKey });
      }
      try {
        btn.setPointerCapture(e.pointerId);
      } catch (_err) {}
      activePointerId = e.pointerId;
      activeKey = keyResolver();
      transport.sendInput({ type: 'keyDown', key: activeKey });
      btn.classList.add(activeClass);
      triggerHaptic(14);
    });

    const release = (e) => {
      if (!activeKey) return;
      if (e && activePointerId !== null && e.pointerId !== activePointerId) return;
      const k = activeKey;
      activeKey = null;
      activePointerId = null;
      transport.sendInput({ type: 'keyUp', key: k });
      btn.classList.remove(activeClass);
    };

    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
  }

  bindHoldPedal(btnJdDuck, () => activeConfig.keys.down || 'ArrowDown');
  bindHoldPedal(btnJdJump, () => activeConfig.keys.up || 'ArrowUp');

  // Steering & Racing Pedals
  bindHoldPedal(btnSteerLeft, () => activeConfig.keys.left || 'ArrowLeft');
  bindHoldPedal(btnSteerRight, () => activeConfig.keys.right || 'ArrowRight');
  bindHoldPedal(btnRacerBrake, () => activeConfig.keys.down || 'ArrowDown');
  bindHoldPedal(btnRacerGas, () => activeConfig.keys.up || 'ArrowUp');
  bindHoldPedal(btnRacerHorn, () => activeConfig.keys.horn || 'h', 'is-pressed');

  if (btnRacerCam) {
    btnRacerCam.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      transport.sendInput({
        type: 'key',
        key: activeConfig.keys.camera || 'c'
      });
      triggerHaptic(14);
      flashButtonPress(btnRacerCam, 130);
    });
  }

  // Start / Play / Action Triggers across all profiles
  function triggerStartTap(btn) {
    if (String(activeConfig.controllerType).toLowerCase() === 'tilt-swipe') {
      gyroEngine.resetLaneCenter();
      updateRunnerLaneBar(0);
    }
    transport.sendInput({
      type: 'startTap',
      startTap: activeConfig.startTap || { x: 0.5, y: 0.75 }
    });
    triggerHaptic(18);
    flashButtonPress(btn, 140);
  }

  function triggerSecondaryAction(btn) {
    const key =
      activeConfig.keys.action ||
      activeConfig.keys.boost ||
      activeConfig.doubleTapKey ||
      'Space';
    transport.sendInput({ type: 'key', key });
    triggerHaptic(18);
    flashButtonPress(btn, 140);
  }

  [
    btnDockStart,
    btnDpadStart,
    btnOnebtnStart,
    btnTiltStart,
    btnJdStart,
    btnGyroStart,
    btnArrowModeStart,
    btnRacerReplay
  ].forEach((btn) => {
    if (!btn) return;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      triggerStartTap(btn);
    });
  });

  [
    btnDockAction,
    btnDpadAction,
    btnTiltPowerup,
    btnGyroBoost,
    btnArrowModeBoost
  ].forEach((btn) => {
    if (!btn) return;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      triggerSecondaryAction(btn);
    });
  });

  // --------------------------------------------------------------------------
  // 15. Screen 10 — 3-Finger Claw FPS Shooter (WASD Analog Stick + Touch-Look Aim + Claw Fire)
  // --------------------------------------------------------------------------
  const activeWasdKeys = new Set();

  function updateWasdHeldKeys(nextKeysSet) {
    const kUp = activeConfig.keys.up || 'w';
    const kDown = activeConfig.keys.down || 's';
    const kLeft = activeConfig.keys.left || 'a';
    const kRight = activeConfig.keys.right || 'd';

    const allMoveKeys = [kUp, kDown, kLeft, kRight];
    for (const k of allMoveKeys) {
      if (activeWasdKeys.has(k) && !nextKeysSet.has(k)) {
        activeWasdKeys.delete(k);
        transport.sendInput({ type: 'keyUp', key: k });
      }
    }
    for (const k of nextKeysSet) {
      if (!activeWasdKeys.has(k)) {
        activeWasdKeys.add(k);
        transport.sendInput({ type: 'keyDown', key: k });
      }
    }
  }

  function releaseAllWasd() {
    if (activeWasdKeys.size === 0) return;
    for (const k of activeWasdKeys) {
      transport.sendInput({ type: 'keyUp', key: k });
    }
    activeWasdKeys.clear();
  }

  // Virtual Analog Joystick (#fps-joystick-well)
  if (fpsJoystickWell && fpsJoystickKnob) {
    let joyPointerId = null;

    const handleJoystickMove = (clientX, clientY) => {
      const rect = fpsJoystickWell.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const maxRadius = Math.max(24, rect.width * 0.31);

      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);

      if (dist > maxRadius) {
        dx = (dx / dist) * maxRadius;
        dy = (dy / dist) * maxRadius;
      }

      fpsJoystickKnob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;

      const nextSet = new Set();
      const deadzonePx = maxRadius * 0.26;
      if (dist >= deadzonePx) {
        const kUp = activeConfig.keys.up || 'w';
        const kDown = activeConfig.keys.down || 's';
        const kLeft = activeConfig.keys.left || 'a';
        const kRight = activeConfig.keys.right || 'd';

        const normX = dx / dist;
        const normY = dy / dist;
        if (normY < -0.38) nextSet.add(kUp);
        if (normY > 0.38) nextSet.add(kDown);
        if (normX < -0.38) nextSet.add(kLeft);
        if (normX > 0.38) nextSet.add(kRight);
      }

      updateWasdHeldKeys(nextSet);
    };

    fpsJoystickWell.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      joyPointerId = e.pointerId;
      try {
        fpsJoystickWell.setPointerCapture(e.pointerId);
      } catch (_err) {}
      triggerHaptic(10);
      handleJoystickMove(e.clientX, e.clientY);
    });

    fpsJoystickWell.addEventListener('pointermove', (e) => {
      if (e.pointerId !== joyPointerId) return;
      e.preventDefault();
      e.stopPropagation();
      handleJoystickMove(e.clientX, e.clientY);
    });

    const endJoystick = (e) => {
      if (e.pointerId !== joyPointerId) return;
      joyPointerId = null;
      fpsJoystickKnob.style.transform = 'translate3d(0px, 0px, 0)';
      releaseAllWasd();
    };

    fpsJoystickWell.addEventListener('pointerup', endJoystick);
    fpsJoystickWell.addEventListener('pointercancel', endJoystick);
  }

  // 360° Touch-Look Camera Aim Surface (#fps-claw-arena)
  if (fpsClawArena) {
    let aimPointerId = null;
    let lastAimX = 0;
    let lastAimY = 0;
    let aimSubX = 0;
    let aimSubY = 0;

    fpsClawArena.addEventListener('pointerdown', (e) => {
      if (
        e.target.closest('button') ||
        e.target.closest('#fps-joystick-well')
      ) {
        return;
      }
      e.preventDefault();
      aimPointerId = e.pointerId;
      lastAimX = e.clientX;
      lastAimY = e.clientY;
      aimSubX = 0;
      aimSubY = 0;
    });

    fpsClawArena.addEventListener('pointermove', (e) => {
      if (e.pointerId !== aimPointerId) return;
      e.preventDefault();
      const rawDx = (e.clientX - lastAimX) * fpsTouchSensitivity * 1.6;
      const rawDy = (e.clientY - lastAimY) * fpsTouchSensitivity * 1.6;
      lastAimX = e.clientX;
      lastAimY = e.clientY;

      aimSubX += rawDx;
      aimSubY += rawDy;
      const intDx = Math.trunc(aimSubX);
      const intDy = Math.trunc(aimSubY);
      if (intDx !== 0 || intDy !== 0) {
        aimSubX -= intDx;
        aimSubY -= intDy;
        transport.sendInput({
          type: 'mouseDelta',
          dx: Math.max(-127, Math.min(127, intDx)),
          dy: Math.max(-127, Math.min(127, intDy))
        });
      }
    });

    const endAim = (e) => {
      if (e.pointerId === aimPointerId) {
        aimPointerId = null;
      }
    };
    fpsClawArena.addEventListener('pointerup', endAim);
    fpsClawArena.addEventListener('pointercancel', endAim);
  }

  // FPS Claw Buttons (Jump, Claw Fire, Reload, Scope, Thumb Fire)
  bindHoldPedal(
    btnFpsJump,
    () => activeConfig.keys.jump || activeConfig.keys.action || 'Space',
    'is-pressed'
  );

  function bindMouseFireButton(btn) {
    if (!btn) return;
    let activePointerId = null;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (activePointerId !== null) return;
      activePointerId = e.pointerId;
      try {
        btn.setPointerCapture(e.pointerId);
      } catch (_err) {}
      transport.sendInput({ type: 'mouseAction', action: 'leftDown' });
      btn.classList.add('is-pressed');
      triggerHaptic(16);
    });

    const releaseFire = (e) => {
      if (activePointerId === null) return;
      if (e && typeof e.pointerId === 'number' && e.pointerId !== activePointerId) return;
      if (e) e.stopPropagation();
      activePointerId = null;
      transport.sendInput({ type: 'mouseAction', action: 'leftUp' });
      btn.classList.remove('is-pressed');
    };

    btn.addEventListener('pointerup', releaseFire);
    btn.addEventListener('pointercancel', releaseFire);
  }

  bindMouseFireButton(btnFpsClawFire);
  bindMouseFireButton(btnFpsThumbFire);

  if (btnFpsReload) {
    btnFpsReload.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      transport.sendInput({
        type: 'key',
        key: activeConfig.keys.reload || 'r'
      });
      triggerHaptic(14);
      flashButtonPress(btnFpsReload, 140);
    });
  }

  if (btnFpsScope) {
    let scopePointerId = null;
    btnFpsScope.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (scopePointerId !== null) return;
      scopePointerId = e.pointerId;
      try {
        btnFpsScope.setPointerCapture(e.pointerId);
      } catch (_err) {}
      transport.sendInput({ type: 'mouseAction', action: 'rightDown' });
      btnFpsScope.classList.add('is-pressed');
      triggerHaptic(14);
    });

    const releaseScope = (e) => {
      if (scopePointerId === null) return;
      if (e && typeof e.pointerId === 'number' && e.pointerId !== scopePointerId) return;
      if (e) e.stopPropagation();
      scopePointerId = null;
      transport.sendInput({ type: 'mouseAction', action: 'rightUp' });
      btnFpsScope.classList.remove('is-pressed');
    };

    btnFpsScope.addEventListener('pointerup', releaseScope);
    btnFpsScope.addEventListener('pointercancel', releaseScope);
  }

  // --------------------------------------------------------------------------
  // 16. Screen 9 — Laptop Trackpad Tab (#view-trackpad)
  // --------------------------------------------------------------------------
  function syncTrackpadSpeedUI() {
    if (trackpadSpeedSlider) {
      trackpadSpeedSlider.value = String(trackpadSpeed.toFixed(1));
    }
    if (trackpadSpeedVal) {
      trackpadSpeedVal.textContent = `${trackpadSpeed.toFixed(1)}x`;
    }
  }
  syncTrackpadSpeedUI();

  if (trackpadSpeedSlider) {
    trackpadSpeedSlider.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    trackpadSpeedSlider.addEventListener('input', (e) => {
      e.stopPropagation();
      const val = Number(trackpadSpeedSlider.value);
      if (Number.isFinite(val)) {
        trackpadSpeed = Math.max(0.5, Math.min(2.5, val));
        syncTrackpadSpeedUI();
        try {
          localStorage.setItem(TRACKPAD_SPEED_STORAGE_KEY, String(trackpadSpeed));
        } catch (_err) {}
      }
    });
  }

  let isHoldDragLatched = false;

  function setHoldDragLatch(latched) {
    isHoldDragLatched = Boolean(latched);
    transport.sendInput({
      type: 'mouseAction',
      action: isHoldDragLatched ? 'leftDown' : 'leftUp'
    });
    if (btnTrackpadHoldDrag) {
      btnTrackpadHoldDrag.classList.toggle('is-latched', isHoldDragLatched);
      btnTrackpadHoldDrag.setAttribute('aria-pressed', isHoldDragLatched ? 'true' : 'false');
    }
  }

  if (btnTrackpadHoldDrag) {
    btnTrackpadHoldDrag.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      setHoldDragLatch(!isHoldDragLatched);
      triggerHaptic(16);
    });
  }

  if (btnTrackpadLeftClick) {
    let clickPointerId = null;

    btnTrackpadLeftClick.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (clickPointerId !== null) return;
      clickPointerId = e.pointerId;
      try {
        btnTrackpadLeftClick.setPointerCapture(e.pointerId);
      } catch (_err) {}
      // Bug #4 fix: send leftDown on press and leftUp on release (leftUp dispatches pointerup + mouseup + click).
      // Do NOT send an extra leftClick on pointerup, which caused double-clicks.
      transport.sendInput({ type: 'mouseAction', action: 'leftDown' });
      btnTrackpadLeftClick.classList.add('is-pressed');
      triggerHaptic(15);
    });

    const releaseLeftClick = (e) => {
      if (clickPointerId === null) return;
      if (e && typeof e.pointerId === 'number' && e.pointerId !== clickPointerId) return;
      clickPointerId = null;
      transport.sendInput({ type: 'mouseAction', action: 'leftUp' });
      btnTrackpadLeftClick.classList.remove('is-pressed');
    };

    btnTrackpadLeftClick.addEventListener('pointerup', releaseLeftClick);
    btnTrackpadLeftClick.addEventListener('pointercancel', releaseLeftClick);
  }

  if (btnTrackpadEsc) {
    btnTrackpadEsc.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      transport.sendInput({ type: 'key', key: 'Escape' });
      triggerHaptic(14);
      flashButtonPress(btnTrackpadEsc, 130);
    });
  }

  // Multi-Touch Trackpad Surface Gestures:
  // - 1-finger move -> mouseDelta (dx, dy) with pointer acceleration
  // - 1-finger tap (<180ms, <8px) -> leftClick
  // - Double-tap-and-hold -> leftDown + drag + leftUp
  // - 2-finger vertical drag -> scrollY (wheel)
  if (trackpadSurface) {
    const activeTouches = new Map();
    let singleGesture = null;
    let lastSingleTapEndTs = 0;
    let subPixelX = 0;
    let subPixelY = 0;
    let scrollAccumY = 0;

    trackpadSurface.addEventListener('pointerdown', (e) => {
      if (e.target.closest('#trackpad-bottom-bar')) return;
      e.preventDefault();
      try {
        trackpadSurface.setPointerCapture(e.pointerId);
      } catch (_err) {}

      const now = performance.now();
      activeTouches.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        prevX: e.clientX,
        prevY: e.clientY
      });

      if (activeTouches.size === 1) {
        const isDoubleTapHold = now - lastSingleTapEndTs <= 260;
        singleGesture = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          startTime: now,
          totalMove: 0,
          isDoubleTapDragging: isDoubleTapHold
        };
        if (isDoubleTapHold) {
          triggerHaptic(16);
          transport.sendInput({ type: 'mouseAction', action: 'leftDown' });
        }
      } else if (activeTouches.size >= 2 && singleGesture) {
        // Upgraded to 2-finger scroll; cancel single-finger tap/drag
        if (singleGesture.isDoubleTapDragging) {
          transport.sendInput({ type: 'mouseAction', action: 'leftUp' });
        }
        singleGesture = null;
      }
    });

    trackpadSurface.addEventListener('pointermove', (e) => {
      const pt = activeTouches.get(e.pointerId);
      if (!pt) return;
      e.preventDefault();

      const rawDx = e.clientX - pt.prevX;
      const rawDy = e.clientY - pt.prevY;
      pt.prevX = e.clientX;
      pt.prevY = e.clientY;
      pt.x = e.clientX;
      pt.y = e.clientY;

      // 2-Finger Vertical Scroll
      if (activeTouches.size >= 2) {
        scrollAccumY += rawDy * 0.85;
        const intScroll = Math.trunc(scrollAccumY);
        if (Math.abs(intScroll) >= 2) {
          scrollAccumY -= intScroll;
          transport.sendInput({
            type: 'mouseAction',
            action: 'scrollY',
            deltaY: Math.max(-127, Math.min(127, -intScroll))
          });
        }
        return;
      }

      // 1-Finger Cursor Delta with Smooth Pointer Acceleration
      if (singleGesture && singleGesture.pointerId === e.pointerId) {
        singleGesture.totalMove += Math.hypot(rawDx, rawDy);
      }

      const velocity = Math.hypot(rawDx, rawDy);
      const accelBoost = 1 + Math.min(1.15, velocity * 0.045);
      const mult = trackpadSpeed * accelBoost * 1.45;

      subPixelX += rawDx * mult;
      subPixelY += rawDy * mult;

      const sendDx = Math.trunc(subPixelX);
      const sendDy = Math.trunc(subPixelY);

      if (sendDx !== 0 || sendDy !== 0) {
        subPixelX -= sendDx;
        subPixelY -= sendDy;
        transport.sendInput({
          type: 'mouseDelta',
          dx: Math.max(-127, Math.min(127, sendDx)),
          dy: Math.max(-127, Math.min(127, sendDy))
        });

        if (trackpadCursorRing) {
          const shiftX = Math.max(-18, Math.min(18, sendDx * 0.9));
          const shiftY = Math.max(-14, Math.min(14, sendDy * 0.9));
          trackpadCursorRing.style.transform = `translate3d(${shiftX}px, ${shiftY}px, 0)`;
        }
      }
    });

    const endTrackpadPointer = (e) => {
      if (!activeTouches.has(e.pointerId)) return;
      activeTouches.delete(e.pointerId);

      if (trackpadCursorRing && activeTouches.size === 0) {
        trackpadCursorRing.style.transform = 'translate3d(0px, 0px, 0)';
      }

      if (singleGesture && singleGesture.pointerId === e.pointerId) {
        const now = performance.now();
        const elapsed = now - singleGesture.startTime;

        if (singleGesture.isDoubleTapDragging) {
          transport.sendInput({ type: 'mouseAction', action: 'leftUp' });
          lastSingleTapEndTs = 0;
        } else if (elapsed < 185 && singleGesture.totalMove < 8) {
          // Crisp 1-Finger Tap -> Left Click
          triggerHaptic(12);
          transport.sendInput({ type: 'mouseAction', action: 'leftClick' });
          lastSingleTapEndTs = now;
        }
        singleGesture = null;
      }
    };

    trackpadSurface.addEventListener('pointerup', endTrackpadPointer);
    trackpadSurface.addEventListener('pointercancel', endTrackpadPointer);
  }

  // --------------------------------------------------------------------------
  // 17. Screen 11 — Free Fire-Style Custom HUD Layout Editor (#view-hud-editor)
  // --------------------------------------------------------------------------
  const DEFAULT_FPS_HUD_LAYOUT = {
    joystick: { xPct: 3.5, yPct: 54.0, scale: 100, opacity: 85 },
    jump: { xPct: 77.5, yPct: 5.0, scale: 100, opacity: 85 },
    clawFire: { xPct: 87.5, yPct: 4.5, scale: 115, opacity: 95 },
    reload: { xPct: 71.0, yPct: 76.0, scale: 100, opacity: 85 },
    scope: { xPct: 79.5, yPct: 76.0, scale: 100, opacity: 85 },
    thumbFire: { xPct: 88.5, yPct: 72.5, scale: 100, opacity: 85 }
  };

  function cloneHudLayout(src) {
    const out = {};
    Object.keys(DEFAULT_FPS_HUD_LAYOUT).forEach((k) => {
      out[k] = {
        ...DEFAULT_FPS_HUD_LAYOUT[k],
        ...(src && src[k] ? src[k] : {})
      };
    });
    return out;
  }

  let savedFpsHudLayout = (function () {
    try {
      const raw = localStorage.getItem(FPS_HUD_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return cloneHudLayout(parsed);
        }
      }
    } catch (_e) {}
    return cloneHudLayout(DEFAULT_FPS_HUD_LAYOUT);
  })();

  let workingHudLayout = cloneHudLayout(savedFpsHudLayout);
  let selectedHudItemKey = 'clawFire';

  function applyHudLayoutToLiveDom() {
    Object.keys(fpsHudNodes).forEach((key) => {
      const node = fpsHudNodes[key];
      const cfg = savedFpsHudLayout[key] || DEFAULT_FPS_HUD_LAYOUT[key];
      if (!node || !cfg) return;
      node.style.left = `${cfg.xPct.toFixed(1)}%`;
      node.style.top = `${cfg.yPct.toFixed(1)}%`;
      node.style.right = 'auto';
      node.style.bottom = 'auto';
      node.style.transformOrigin = 'top left';
      node.style.transform = `scale(${(cfg.scale / 100).toFixed(2)})`;
      node.style.opacity = String((cfg.opacity / 100).toFixed(2));
    });
  }

  function renderHudEditorItems() {
    if (!hudEditorCanvas) return;
    const items = hudEditorCanvas.querySelectorAll('.hud-editor-item');
    items.forEach((itemEl) => {
      const key = itemEl.getAttribute('data-hud-item');
      const title = itemEl.getAttribute('data-hud-title') || key.toUpperCase();
      const cfg = workingHudLayout[key] || DEFAULT_FPS_HUD_LAYOUT[key];
      if (!cfg) return;

      const isSelected = key === selectedHudItemKey;
      itemEl.classList.toggle('hud-box-active', isSelected);
      itemEl.classList.toggle('hud-box-idle', !isSelected);

      itemEl.style.left = `${cfg.xPct.toFixed(1)}%`;
      itemEl.style.top = `${cfg.yPct.toFixed(1)}%`;
      itemEl.style.transformOrigin = 'top left';
      itemEl.style.transform = `scale(${(cfg.scale / 100).toFixed(2)})`;
      itemEl.style.opacity = String((cfg.opacity / 100).toFixed(2));

      const tagEl = itemEl.querySelector('.hud-item-tag');
      if (tagEl) {
        tagEl.textContent = `${title} • ${cfg.scale}%`;
      }
    });

    const activeCfg =
      workingHudLayout[selectedHudItemKey] || DEFAULT_FPS_HUD_LAYOUT.clawFire;
    if (hudSliderSize) hudSliderSize.value = String(activeCfg.scale);
    if (hudValSize) hudValSize.textContent = `${activeCfg.scale}%`;
    if (hudSliderOpacity) hudSliderOpacity.value = String(activeCfg.opacity);
    if (hudValOpacity) hudValOpacity.textContent = `${activeCfg.opacity}%`;
  }

  if (hudEditorCanvas) {
    let draggingHudEl = null;
    let draggingKey = null;
    let dragOffsetX = 0;
    let dragOffsetY = 0;

    hudEditorCanvas.querySelectorAll('.hud-editor-item').forEach((itemEl) => {
      itemEl.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const key = itemEl.getAttribute('data-hud-item');
        if (!key) return;
        selectedHudItemKey = key;
        triggerHaptic(10);
        renderHudEditorItems();

        const itemRect = itemEl.getBoundingClientRect();
        draggingHudEl = itemEl;
        draggingKey = key;
        dragOffsetX = e.clientX - itemRect.left;
        dragOffsetY = e.clientY - itemRect.top;

        try {
          itemEl.setPointerCapture(e.pointerId);
        } catch (_err) {}
      });

      itemEl.addEventListener('pointermove', (e) => {
        if (draggingHudEl !== itemEl || !draggingKey) return;
        e.preventDefault();
        const canvasRect = hudEditorCanvas.getBoundingClientRect();
        if (canvasRect.width <= 0 || canvasRect.height <= 0) return;

        // Bug #9 fix: use scaled getBoundingClientRect() dimensions for clamping
        const itemRect = itemEl.getBoundingClientRect();
        const scaledWidth = itemRect.width || itemEl.offsetWidth;
        const scaledHeight = itemRect.height || itemEl.offsetHeight;

        const rawLeftPx = e.clientX - canvasRect.left - dragOffsetX;
        const rawTopPx = e.clientY - canvasRect.top - dragOffsetY;

        const maxLeftPx = Math.max(4, canvasRect.width - scaledWidth - 4);
        const maxTopPx = Math.max(4, canvasRect.height - scaledHeight - 4);

        const clampedLeftPx = Math.max(4, Math.min(maxLeftPx, rawLeftPx));
        const clampedTopPx = Math.max(4, Math.min(maxTopPx, rawTopPx));

        workingHudLayout[draggingKey].xPct = (clampedLeftPx / canvasRect.width) * 100;
        workingHudLayout[draggingKey].yPct = (clampedTopPx / canvasRect.height) * 100;

        itemEl.style.left = `${workingHudLayout[draggingKey].xPct.toFixed(1)}%`;
        itemEl.style.top = `${workingHudLayout[draggingKey].yPct.toFixed(1)}%`;
      });

      const endHudDrag = () => {
        if (draggingHudEl === itemEl) {
          draggingHudEl = null;
          draggingKey = null;
        }
      };

      itemEl.addEventListener('pointerup', endHudDrag);
      itemEl.addEventListener('pointercancel', endHudDrag);
    });
  }

  if (hudSliderSize) {
    hudSliderSize.addEventListener('input', () => {
      const val = Number(hudSliderSize.value) || 100;
      if (workingHudLayout[selectedHudItemKey]) {
        workingHudLayout[selectedHudItemKey].scale = val;
        renderHudEditorItems();
      }
    });
  }

  if (hudSliderOpacity) {
    hudSliderOpacity.addEventListener('input', () => {
      const val = Number(hudSliderOpacity.value) || 85;
      if (workingHudLayout[selectedHudItemKey]) {
        workingHudLayout[selectedHudItemKey].opacity = val;
        renderHudEditorItems();
      }
    });
  }

  if (btnHudReset) {
    btnHudReset.addEventListener('click', () => {
      triggerHaptic(15);
      workingHudLayout = cloneHudLayout(DEFAULT_FPS_HUD_LAYOUT);
      renderHudEditorItems();
    });
  }

  if (btnHudSave) {
    btnHudSave.addEventListener('click', () => {
      triggerHaptic(18);
      savedFpsHudLayout = cloneHudLayout(workingHudLayout);
      try {
        localStorage.setItem(FPS_HUD_STORAGE_KEY, JSON.stringify(savedFpsHudLayout));
      } catch (_e) {}
      applyHudLayoutToLiveDom();
      activateTopTab('gamepad');
    });
  }

  applyHudLayoutToLiveDom();

  // --------------------------------------------------------------------------
  // 18. Hardware Utility Bar Commands (PAUSE, MUTE, HOME) & Settings Gear
  // --------------------------------------------------------------------------
  if (btnHwPause) {
    btnHwPause.addEventListener('click', () => {
      triggerHaptic(14);
      flashButtonPress(btnHwPause, 130);
      transport.sendInput({ type: 'command', action: 'PAUSE' });
    });
  }

  if (btnHwMute) {
    btnHwMute.addEventListener('click', () => {
      triggerHaptic(14);
      const nextMuted = !btnHwMute.classList.contains('is-muted');
      btnHwMute.classList.toggle('is-muted', nextMuted);
      transport.sendInput({
        type: 'command',
        action: 'MUTE',
        muted: nextMuted
      });
    });
  }

  if (btnHwHome) {
    btnHwHome.addEventListener('click', () => {
      triggerHaptic(22);
      flashButtonPress(btnHwHome, 150);
      transport.sendInput({ type: 'releaseAll' });
      transport.sendInput({ type: 'command', action: 'HOME' });
      if (transport.isDemoMode) {
        syncUIWithState({ mode: 'lobby', game: null });
      }
    });
  }

  // Context-Aware Settings Gear Modal
  function openControllerSettingsModal() {
    if (!ctrlSettingsModal) return;
    triggerHaptic(14);
    const cType = String(activeConfig.controllerType || 'swipe-4way').toLowerCase();

    [
      settingsGroupSwipe,
      settingsGroupSteer,
      settingsGroupRunner,
      settingsGroupDpad,
      settingsGroupOnebtn,
      settingsGroupFps
    ].forEach((g) => {
      if (g) g.style.display = 'none';
    });

    if (cType === 'steer-2way' || cType === 'gyro-steer' || cType === 'gyro-racer') {
      if (settingsGroupSteer) settingsGroupSteer.style.display = 'flex';
      if (settingsRowSteerMode) {
        settingsRowSteerMode.style.display = cType === 'gyro-racer' ? 'none' : 'flex';
      }
      if (settingsModalTitle) {
        settingsModalTitle.textContent =
          cType === 'gyro-racer' ? 'GYRO-RACER SETTINGS' : 'STEERING SETTINGS';
      }
    } else if (cType === 'tilt-swipe') {
      if (settingsGroupRunner) settingsGroupRunner.style.display = 'flex';
      if (settingsModalTitle) settingsModalTitle.textContent = '3-LANE TILT + PAD SETTINGS';
    } else if (cType === 'dpad') {
      if (settingsGroupDpad) settingsGroupDpad.style.display = 'flex';
      if (settingsModalTitle) settingsModalTitle.textContent = 'ARCADE D-PAD SETTINGS';
    } else if (cType === 'one-button' || cType === 'jump-duck') {
      if (settingsGroupOnebtn) settingsGroupOnebtn.style.display = 'flex';
      if (settingsModalTitle) {
        settingsModalTitle.textContent =
          cType === 'jump-duck' ? 'JUMP-DUCK SETTINGS' : 'ONE-BUTTON SETTINGS';
      }
    } else if (cType === 'fps-claw') {
      if (settingsGroupFps) settingsGroupFps.style.display = 'flex';
      if (settingsModalTitle) settingsModalTitle.textContent = 'FPS CLAW & GYRO AIM SETTINGS';
    } else {
      if (settingsGroupSwipe) settingsGroupSwipe.style.display = 'flex';
      if (settingsModalTitle) settingsModalTitle.textContent = 'SWIPE-4WAY SETTINGS';
    }

    syncSettingsModalValues();
    ctrlSettingsModal.classList.add('is-open');
    ctrlSettingsModal.setAttribute('aria-hidden', 'false');
  }

  function closeControllerSettingsModal() {
    if (!ctrlSettingsModal) return;
    ctrlSettingsModal.classList.remove('is-open');
    ctrlSettingsModal.setAttribute('aria-hidden', 'true');
  }

  function syncSettingsModalValues() {
    if (setSwipeThreshold) setSwipeThreshold.value = String(activeConfig.swipeThresholdPx || 28);
    if (valSwipeThreshold) {
      valSwipeThreshold.textContent = `${activeConfig.swipeThresholdPx || 28}px`;
    }
    if (setDoubleTap) {
      setDoubleTap.classList.toggle('is-on', isDoubleTapEnabled);
      setDoubleTap.textContent = isDoubleTapEnabled ? 'ON' : 'OFF';
    }
    if (setSwipeTrail) {
      setSwipeTrail.classList.toggle('is-on', isSwipeTrailEnabled);
      setSwipeTrail.textContent = isSwipeTrailEnabled ? 'ON' : 'OFF';
    }
    if (setSteerModeGroup) {
      setSteerModeGroup.querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.toggle(
          'is-active',
          b.getAttribute('data-steer-mode') === currentSteerMode
        );
      });
    }
    if (setSteerAngle) setSteerAngle.value = String(currentTriggerAngleDeg);
    if (valSteerAngle) valSteerAngle.textContent = `${currentTriggerAngleDeg}°`;

    if (setRunnerTiltEnabled) {
      setRunnerTiltEnabled.classList.toggle('is-on', isPortraitTiltEnabled);
      setRunnerTiltEnabled.textContent = isPortraitTiltEnabled ? 'ON' : 'OFF';
    }
    if (setRunnerTiltAngle) setRunnerTiltAngle.value = String(activeConfig.deadzoneDeg || 14);
    if (valRunnerTiltAngle) valRunnerTiltAngle.textContent = `${activeConfig.deadzoneDeg || 14}°`;
    if (setRunnerSwipeThreshold) {
      setRunnerSwipeThreshold.value = String(activeConfig.swipeThresholdPx || 28);
    }
    if (valRunnerSwipeThreshold) {
      valRunnerSwipeThreshold.textContent = `${activeConfig.swipeThresholdPx || 28}px`;
    }

    if (setDpadHoldGroup) {
      setDpadHoldGroup.querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.toggle(
          'is-active',
          (b.getAttribute('data-hold-mode') === 'true') === Boolean(activeConfig.holdMode)
        );
      });
    }
    if (setDpadSizeGroup) {
      setDpadSizeGroup.querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.toggle(
          'is-active',
          Number(b.getAttribute('data-dpad-scale')) === currentDpadScale
        );
      });
    }

    if (setOnebtnSwipe) setOnebtnSwipe.value = String(activeConfig.swipeThresholdPx || 32);
    if (valOnebtnSwipe) valOnebtnSwipe.textContent = `${activeConfig.swipeThresholdPx || 32}px`;

    if (setFpsGyroEnabled) {
      setFpsGyroEnabled.classList.toggle('is-on', isFpsGyroAimEnabled);
      setFpsGyroEnabled.textContent = isFpsGyroAimEnabled ? 'ON' : 'OFF';
    }
    if (setFpsTouchSens) setFpsTouchSens.value = String(fpsTouchSensitivity.toFixed(1));
    if (valFpsTouchSens) valFpsTouchSens.textContent = `${fpsTouchSensitivity.toFixed(1)}x`;
    if (setFpsGyroSens) setFpsGyroSens.value = String(fpsGyroSensitivity.toFixed(2));
    if (valFpsGyroSens) valFpsGyroSens.textContent = `${fpsGyroSensitivity.toFixed(2)}x`;

    if (setHapticLevelGroup) {
      setHapticLevelGroup.querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.toggle('is-active', Number(b.getAttribute('data-haptic-ms')) === hapticMs);
      });
    }
  }

  if (btnControllerSettings) {
    btnControllerSettings.addEventListener('click', openControllerSettingsModal);
  }
  if (btnCloseCtrlSettings) {
    btnCloseCtrlSettings.addEventListener('click', closeControllerSettingsModal);
  }
  if (ctrlSettingsModal) {
    ctrlSettingsModal.addEventListener('click', (e) => {
      if (e.target === ctrlSettingsModal) closeControllerSettingsModal();
    });
  }

  // Settings Input Bindings
  if (setSwipeThreshold) {
    setSwipeThreshold.addEventListener('input', () => {
      const v = Number(setSwipeThreshold.value) || 28;
      activeConfig.swipeThresholdPx = v;
      if (valSwipeThreshold) valSwipeThreshold.textContent = `${v}px`;
      saveGamePrefs(activeConfig.id, { swipeThresholdPx: v });
    });
  }
  if (setDoubleTap) {
    setDoubleTap.addEventListener('click', () => {
      isDoubleTapEnabled = !isDoubleTapEnabled;
      syncSettingsModalValues();
      saveGamePrefs(activeConfig.id, { doubleTapEnabled: isDoubleTapEnabled });
    });
  }
  if (setSwipeTrail) {
    setSwipeTrail.addEventListener('click', () => {
      isSwipeTrailEnabled = !isSwipeTrailEnabled;
      syncSettingsModalValues();
      saveGamePrefs(activeConfig.id, { swipeTrailEnabled: isSwipeTrailEnabled });
    });
  }
  if (setSteerModeGroup) {
    setSteerModeGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-steer-mode') || 'gyro';
        saveGamePrefs(activeConfig.id, { steerMode: mode });
        applySteerModeUI(mode, viewGyro && viewGyro.classList.contains('is-active'));
        syncSettingsModalValues();
      });
    });
  }
  if (setSteerAngle) {
    setSteerAngle.addEventListener('input', () => {
      const deg = Number(setSteerAngle.value) || 35;
      applyTriggerAngle(deg, true);
      saveGamePrefs(activeConfig.id, { triggerAngleDeg: deg });
    });
  }
  if (setRunnerTiltEnabled) {
    setRunnerTiltEnabled.addEventListener('click', () => {
      isPortraitTiltEnabled = !isPortraitTiltEnabled;
      saveGamePrefs(activeConfig.id, { runnerTiltEnabled: isPortraitTiltEnabled });
      if (isPortraitTiltEnabled) {
        gyroEngine.start();
      } else {
        gyroEngine.stop();
      }
      syncSettingsModalValues();
    });
  }
  if (setRunnerTiltAngle) {
    setRunnerTiltAngle.addEventListener('input', () => {
      const deg = Number(setRunnerTiltAngle.value) || 14;
      activeConfig.deadzoneDeg = deg;
      gyroEngine.setTriggerAngle(deg);
      if (valRunnerTiltAngle) valRunnerTiltAngle.textContent = `${deg}°`;
      saveGamePrefs(activeConfig.id, { deadzoneDeg: deg });
    });
  }
  if (setRunnerSwipeThreshold) {
    setRunnerSwipeThreshold.addEventListener('input', () => {
      const v = Number(setRunnerSwipeThreshold.value) || 28;
      activeConfig.swipeThresholdPx = v;
      if (valRunnerSwipeThreshold) valRunnerSwipeThreshold.textContent = `${v}px`;
      saveGamePrefs(activeConfig.id, { swipeThresholdPx: v });
    });
  }
  if (btnRunnerResyncLane) {
    btnRunnerResyncLane.addEventListener('click', () => {
      triggerHaptic(15);
      gyroEngine.resetLaneCenter();
      updateRunnerLaneBar(0);
      closeControllerSettingsModal();
    });
  }
  if (setDpadHoldGroup) {
    setDpadHoldGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hold = btn.getAttribute('data-hold-mode') === 'true';
        activeConfig.holdMode = hold;
        saveGamePrefs(activeConfig.id, { holdMode: hold });
        syncSettingsModalValues();
      });
    });
  }
  if (setDpadSizeGroup) {
    setDpadSizeGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const scale = Number(btn.getAttribute('data-dpad-scale')) || 1;
        applyDpadScale(scale);
        saveGamePrefs(activeConfig.id, { dpadScale: scale });
        syncSettingsModalValues();
      });
    });
  }
  if (setOnebtnSwipe) {
    setOnebtnSwipe.addEventListener('input', () => {
      const v = Number(setOnebtnSwipe.value) || 32;
      activeConfig.swipeThresholdPx = v;
      if (valOnebtnSwipe) valOnebtnSwipe.textContent = `${v}px`;
      saveGamePrefs(activeConfig.id, { swipeThresholdPx: v });
    });
  }
  if (setFpsGyroEnabled) {
    setFpsGyroEnabled.addEventListener('click', () => {
      isFpsGyroAimEnabled = !isFpsGyroAimEnabled;
      gyroEngine.setGyroAimConfig({
        enabled: isFpsGyroAimEnabled,
        sensitivity: fpsGyroSensitivity
      });
      if (isFpsGyroAimEnabled) gyroEngine.start();
      else gyroEngine.stop();
      saveGamePrefs(activeConfig.id, { fpsGyroEnabled: isFpsGyroAimEnabled });
      syncSettingsModalValues();
    });
  }
  if (setFpsTouchSens) {
    setFpsTouchSens.addEventListener('input', () => {
      fpsTouchSensitivity = Number(setFpsTouchSens.value) || 1.4;
      if (valFpsTouchSens) valFpsTouchSens.textContent = `${fpsTouchSensitivity.toFixed(1)}x`;
      saveGamePrefs(activeConfig.id, { fpsTouchSens: fpsTouchSensitivity });
    });
  }
  if (setFpsGyroSens) {
    setFpsGyroSens.addEventListener('input', () => {
      fpsGyroSensitivity = Number(setFpsGyroSens.value) || 0.45;
      if (valFpsGyroSens) valFpsGyroSens.textContent = `${fpsGyroSensitivity.toFixed(2)}x`;
      gyroEngine.setGyroAimConfig({
        enabled: isFpsGyroAimEnabled,
        sensitivity: fpsGyroSensitivity
      });
      saveGamePrefs(activeConfig.id, { fpsGyroSens: fpsGyroSensitivity });
    });
  }
  if (btnSettingsOpenHudEditor) {
    btnSettingsOpenHudEditor.addEventListener('click', () => {
      closeControllerSettingsModal();
      workingHudLayout = cloneHudLayout(savedFpsHudLayout);
      activateTopTab('hud-editor');
    });
  }
  if (setHapticLevelGroup) {
    setHapticLevelGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        hapticMs = Number(btn.getAttribute('data-haptic-ms')) || 0;
        try {
          localStorage.setItem(HAPTIC_STORAGE_KEY, String(hapticMs));
        } catch (_e) {}
        triggerHaptic(18);
        syncSettingsModalValues();
      });
    });
  }
  if (btnResetCtrlSettings) {
    btnResetCtrlSettings.addEventListener('click', () => {
      triggerHaptic(18);
      clearGamePrefs(activeConfig.id);
      syncUIWithState({
        mode: currentHostMode,
        game: rawGameDefaults
      });
      syncSettingsModalValues();
    });
  }

  // --------------------------------------------------------------------------
  // 19. Pairing Modal & Demo Preview Mode Switchers
  // --------------------------------------------------------------------------
  if (lobbyRoomBadge) {
    lobbyRoomBadge.addEventListener('click', (e) => {
      if (e.target.closest('.demo-switch-btn')) return;
      if (pairingBackdrop) pairingBackdrop.classList.add('is-open');
      if (roomCodeInput) {
        roomCodeInput.value = transport.roomCode || '';
        roomCodeInput.focus();
      }
    });
  }

  if (btnConnectRoom) {
    btnConnectRoom.addEventListener('click', () => {
      const code = (roomCodeInput ? roomCodeInput.value : '').trim().toUpperCase();
      if (code.length !== 4) {
        if (pairingError) pairingError.textContent = 'Please enter a 4-letter Room Code.';
        return;
      }
      tryLockLandscapeOrientation();
      // Bug #2 fix: call transport.joinRoom(code)
      transport.joinRoom(code);
    });
  }

  if (roomCodeInput) {
    roomCodeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (btnConnectRoom) btnConnectRoom.click();
      }
    });
  }

  if (btnCancelPairing) {
    btnCancelPairing.addEventListener('click', () => {
      if (pairingBackdrop) pairingBackdrop.classList.remove('is-open');
    });
  }

  const DEMO_PROFILES = [
    {
      id: 'subway-surfers',
      title: 'Subway Surfers',
      controllerType: 'swipe-4way',
      leftDockLabel: 'PLAY / TAP',
      rightDockLabel: 'HOVERBOARD',
      menuHint: 'TAP PLAY TO START • DOUBLE-TAP OR B FOR HOVERBOARD'
    },
    {
      id: 'crossy-road',
      title: 'Crossy Road',
      controllerType: 'dpad',
      holdMode: false,
      leftDockLabel: 'PLAY / TAP',
      rightDockLabel: 'JUMP',
      menuHint: 'D-PAD TO HOP • TAP PLAY ON MENU'
    },
    {
      id: 'stickman-hook',
      title: 'Stickman Hook',
      controllerType: 'one-button',
      primaryLabel: 'TAP / HOLD',
      startLabel: 'PLAY / RETRY',
      menuHint: 'HOLD TO SWING • SWIPE FOR LEVELS'
    },
    {
      id: 'temple-run-2',
      title: 'Temple Run 2',
      controllerType: 'tilt-swipe',
      deadzoneDeg: 14,
      maxSteerDeg: 45,
      leftDockLabel: 'RUN / TAP',
      rightDockLabel: 'POWERUP',
      menuHint: 'TILT TO SHIFT LANES • TAP SLIDE OR JUMP'
    },
    {
      id: 'dinosaur-game',
      title: 'Dino Game',
      controllerType: 'jump-duck',
      leftDockLabel: 'START / RETRY',
      menuHint: 'LEFT: HOLD DUCK • RIGHT: JUMP'
    },
    {
      id: 'tunnel-rush',
      title: 'Tunnel Rush',
      controllerType: 'steer-2way',
      promptModeOnLaunch: false,
      defaultTriggerAngleDeg: 35,
      rightPedalLabel: 'SELECT / B',
      menuHint: 'TILT OR ARROWS TO BROWSE • SELECT TO CONFIRM'
    },
    {
      id: 'mr-racer',
      title: 'MR RACER',
      controllerType: 'gyro-racer',
      deadzoneDeg: 16,
      maxSteerDeg: 65,
      menuHint: 'TILT TO STEER • HOLD GAS/BRAKE • TAP REPLAY ON MENUS'
    },
    {
      id: 'blockheads',
      title: 'Blockheads',
      controllerType: 'fps-claw',
      gyroAimSensitivity: 0.45,
      gyroAimEnabled: true,
      menuHint: 'USE TRACKPAD TAB FOR MENUS • CLAW FIRE + GYRO AIM IN MATCH',
      keys: { up: 'w', down: 's', left: 'a', right: 'd', jump: 'Space', reload: 'r' }
    }
  ];

  let demoProfileIdx = 0;

  function launchDemoProfile(idx) {
    demoProfileIdx = ((idx % DEMO_PROFILES.length) + DEMO_PROFILES.length) % DEMO_PROFILES.length;
    syncUIWithState({
      mode: 'playing',
      game: DEMO_PROFILES[demoProfileIdx]
    });
  }

  if (btnDemoMode) {
    btnDemoMode.addEventListener('click', () => {
      tryLockLandscapeOrientation();
      transport.enableDemoMode();
      if (pairingBackdrop) pairingBackdrop.classList.remove('is-open');
    });
  }

  if (demoSwitchToSwipeBtn) {
    demoSwitchToSwipeBtn.addEventListener('click', () => launchDemoProfile(0));
  }
  if (demoSwitchToDpadBtn) {
    demoSwitchToDpadBtn.addEventListener('click', () => launchDemoProfile(1));
  }
  if (demoSwitchToOneBtn) {
    demoSwitchToOneBtn.addEventListener('click', () => launchDemoProfile(2));
  }
  if (demoSwitchToGyroBtn) {
    demoSwitchToGyroBtn.addEventListener('click', () => launchDemoProfile(5));
  }
  if (demoSwitchToRacerBtn) {
    demoSwitchToRacerBtn.addEventListener('click', () => launchDemoProfile(6));
  }
  if (demoSwitchToFpsBtn) {
    demoSwitchToFpsBtn.addEventListener('click', () => launchDemoProfile(7));
  }
  if (demoCycleModeBtn) {
    demoCycleModeBtn.addEventListener('click', () => {
      launchDemoProfile(demoProfileIdx + 1);
    });
  }

  function resizeAllCanvases() {
    swipeRenderers.forEach((fn) => {
      try {
        fn();
      } catch (_e) {}
    });
  }

  window.addEventListener('resize', resizeAllCanvases);
  setTimeout(resizeAllCanvases, 50);

  // Bug #1 fix: ControllerTransport initializes in constructor; only call init() if defined
  if (typeof transport.init === 'function') {
    transport.init();
  }
})();
