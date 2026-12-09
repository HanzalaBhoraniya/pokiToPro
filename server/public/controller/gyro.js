/**
 * Poki to Pro — Gravity-Leveled 45°–90° Shaded-Sector Gyroscope Engine (gyro.js)
 * - Uses absolute gravity-referenced landscape roll (event.beta when angle === 90,
 *   -event.beta when angle === -90 || 270) so holding the phone horizontal is always 0° Neutral
 *   with zero manual recenter button needed
 * - Clamps wheelTilt to [-90°, +90°]
 * - Upper region (-45° < wheelTilt < +45°) is NEUTRAL (releases active steering keys)
 * - Lower-left shaded sector (wheelTilt <= -45° toward -90°) holds ArrowLeft (keyDown)
 * - Lower-right shaded sector (wheelTilt >= +45° toward +90°) holds ArrowRight (keyDown)
 * - Emits true 1:1 angleDeg (-90 to +90) to rotate the 156px dial needle across the shaded sectors
 */
(function () {
  class GyroSteeringController {
    constructor(options = {}) {
      this.onSteerUpdate = options.onSteerUpdate || (() => {});
      this.onSendKey = options.onSendKey || (() => {});

      this.enabled = false;
      this.mode = 'landscape-wheel'; // 'landscape-wheel' | 'portrait-lanes'
      this.deadzoneDeg = 35;
      this.maxSteerDeg = 90;
      this.leftKey = 'ArrowLeft';
      this.rightKey = 'ArrowRight';

      this.rawTiltDeg = 0;
      this.calibratedDeg = 0;
      this.activeSteerDir = null; // 'LEFT' | 'RIGHT' | null
      this.activeHeldKey = null;
      this.hasSensorEvents = false;

      // Portrait 3-Lane Stepping State (-1 = Left, 0 = Center, +1 = Right)
      this.currentLane = 0;
      this.suppressLaneUntil = 0;

      this._boundHandleOrientation = this._handleOrientation.bind(this);
    }

    _clampTriggerAngle(deg) {
      const n = Number(deg);
      if (this.mode === 'portrait-lanes') {
        if (!Number.isFinite(n)) return 14;
        return Math.max(8, Math.min(30, Math.round(n)));
      }
      if (this.isRacerProfile) {
        if (!Number.isFinite(n)) return 16;
        return Math.max(10, Math.min(55, Math.round(n)));
      }
      if (!Number.isFinite(n)) return 35;
      return Math.max(10, Math.min(65, Math.round(n)));
    }

    configure(gameConfig = {}) {
      const cType = String(gameConfig.controllerType || '').toLowerCase();
      this.isRacerProfile = cType === 'gyro-racer';
      if (gameConfig.mode === 'portrait-lanes' || cType === 'tilt-swipe') {
        this.mode = 'portrait-lanes';
        const laneDeadzone = Number(gameConfig.deadzoneDeg);
        this.deadzoneDeg = Number.isFinite(laneDeadzone) && laneDeadzone > 0 ? laneDeadzone : 14;
        this.maxSteerDeg = Number(gameConfig.maxSteerDeg) || 45;
        this.currentLane = 0;
        this.suppressLaneUntil = 0;
      } else if (this.isRacerProfile) {
        this.mode = 'landscape-wheel';
        const racerAngle =
          gameConfig.deadzoneDeg !== undefined
            ? Number(gameConfig.deadzoneDeg)
            : Number(gameConfig.defaultTriggerAngleDeg);
        this.deadzoneDeg = this._clampTriggerAngle(racerAngle || 16);
        this.maxSteerDeg = Number(gameConfig.maxSteerDeg) || 65;
      } else {
        this.mode = 'landscape-wheel';
        const rawAngle =
          gameConfig.defaultTriggerAngleDeg !== undefined
            ? Number(gameConfig.defaultTriggerAngleDeg)
            : Number(gameConfig.deadzoneDeg);
        this.deadzoneDeg = this._clampTriggerAngle(rawAngle || 35);
        this.maxSteerDeg = Number(gameConfig.maxSteerDeg) || 90;
      }

      const keys = gameConfig.keys || {};
      this.leftKey = keys.left || 'ArrowLeft';
      this.rightKey = keys.right || 'ArrowRight';
    }

    setTriggerAngle(deg) {
      this.deadzoneDeg = this._clampTriggerAngle(deg);
      if (this.enabled) {
        this._processTilt(this.rawTiltDeg);
      } else {
        this._emitVisualUpdate();
      }
      return this.deadzoneDeg;
    }

    /**
     * Silently resets 3-lane portrait tracker back to Center (0) without firing a key
     */
    resetLaneCenter() {
      this.currentLane = 0;
      if (this.mode === 'portrait-lanes') {
        this.activeSteerDir = null;
      }
      this._emitVisualUpdate();
    }

    /**
     * Temporarily suppresses portrait tilt-lane transitions (e.g. for 400ms after a manual left/right corner swipe)
     */
    suppressLaneSteps(durationMs = 400) {
      const ms = Math.max(0, Number(durationMs) || 400);
      this.suppressLaneUntil = performance.now() + ms;
    }

    static needsIOSPermission() {
      return (
        typeof window.DeviceOrientationEvent !== 'undefined' &&
        typeof window.DeviceOrientationEvent.requestPermission === 'function'
      );
    }

    async requestPermission() {
      if (!GyroSteeringController.needsIOSPermission()) {
        return true;
      }
      try {
        const state = await window.DeviceOrientationEvent.requestPermission();
        return state === 'granted';
      } catch (_err) {
        return false;
      }
    }

    start() {
      if (this.enabled) return;
      this.enabled = true;
      window.addEventListener('deviceorientation', this._boundHandleOrientation, true);
      this._emitVisualUpdate();
    }

    stop() {
      if (!this.enabled) return;
      this.enabled = false;
      window.removeEventListener('deviceorientation', this._boundHandleOrientation, true);
      if (this.mode === 'landscape-wheel') {
        this._releaseActiveSteer();
      } else {
        this.activeSteerDir = null;
      }
      this.calibratedDeg = 0;
      this._emitVisualUpdate();
    }

    /**
     * Manual tilt override (used when dragging the 156px wheel dial or testing portrait lanes on desktop preview)
     */
    setManualTilt(deg) {
      if (!this.enabled) return;
      this.rawTiltDeg = deg;
      this._processTilt(deg);
    }

    _getScreenAngle() {
      if (
        window.screen &&
        window.screen.orientation &&
        typeof window.screen.orientation.angle === 'number'
      ) {
        return window.screen.orientation.angle;
      }
      if (typeof window.orientation === 'number') {
        return window.orientation;
      }
      return window.innerWidth > window.innerHeight ? 90 : 0;
    }

    _handleOrientation(event) {
      if (!this.enabled) return;
      if (event.beta === null && event.gamma === null) return;

      this.hasSensorEvents = true;

      if (this.mode === 'portrait-lanes') {
        const gamma = Math.max(-90, Math.min(90, Number(event.gamma) || 0));
        this.rawTiltDeg = gamma;
        this._processTilt(gamma);
        return;
      }

      const angle = this._getScreenAngle();
      const beta = Number(event.beta) || 0;
      const gamma = Number(event.gamma) || 0;

      // In Landscape (90° or -90°/270°), holding the phone horizontally gives 0° along beta.
      // Invert sign for 270/-90 so tilting left is always negative [-90..0] and right is [+0..+90].
      let wheelTilt = 0;
      if (angle === 90) {
        wheelTilt = beta;
      } else if (angle === -90 || angle === 270) {
        wheelTilt = -beta;
      } else {
        // Portrait fallback uses gamma roll
        wheelTilt = gamma;
      }

      this.rawTiltDeg = wheelTilt;
      this._processTilt(wheelTilt);
    }

    _normalizeAngle180(deg) {
      const n = Number(deg) || 0;
      return ((((n + 180) % 360) + 360) % 360) - 180;
    }

    _processTilt(rawDeg) {
      const normalizedDeg = this._normalizeAngle180(rawDeg);

      if (this.mode === 'portrait-lanes') {
        const maxLim = this.maxSteerDeg || 45;
        let clampedGamma = normalizedDeg;
        if (clampedGamma > 90) clampedGamma = 90;
        if (clampedGamma < -90) clampedGamma = -90;
        this.calibratedDeg = Math.max(-maxLim, Math.min(maxLim, clampedGamma));

        const threshold = this.deadzoneDeg || 14;
        let targetLane = 0;
        if (clampedGamma <= -threshold) {
          targetLane = -1;
        } else if (clampedGamma >= threshold) {
          targetLane = 1;
        }

        if (targetLane !== this.currentLane && performance.now() >= this.suppressLaneUntil) {
          while (this.currentLane !== targetLane) {
            if (targetLane > this.currentLane) {
              this.currentLane += 1;
              this.onSendKey({ type: 'key', key: this.rightKey });
            } else {
              this.currentLane -= 1;
              this.onSendKey({ type: 'key', key: this.leftKey });
            }
          }
        }

        this.activeSteerDir =
          this.currentLane === -1 ? 'LEFT' : this.currentLane === 1 ? 'RIGHT' : null;
        this._emitVisualUpdate();
        return;
      }

      const maxLim = this.maxSteerDeg || 90;
      let clampedTilt = normalizedDeg;
      if (clampedTilt > maxLim) clampedTilt = maxLim;
      if (clampedTilt < -maxLim) clampedTilt = -maxLim;

      this.calibratedDeg = clampedTilt;

      const threshold = this.deadzoneDeg || 35;
      let nextDir = null;
      if (clampedTilt <= -threshold) {
        nextDir = 'LEFT';
      } else if (clampedTilt >= threshold) {
        nextDir = 'RIGHT';
      }

      if (nextDir !== this.activeSteerDir) {
        // Release previous steering key when returning to the neutral sector
        this._releaseActiveSteer();

        // Fire keyDown when entering the shaded activation sector
        if (nextDir === 'LEFT') {
          this.activeSteerDir = 'LEFT';
          if (this.activeHeldKey !== this.leftKey) {
            this.activeHeldKey = this.leftKey;
            this.onSendKey({ type: 'keyDown', key: this.leftKey });
          }
        } else if (nextDir === 'RIGHT') {
          this.activeSteerDir = 'RIGHT';
          if (this.activeHeldKey !== this.rightKey) {
            this.activeHeldKey = this.rightKey;
            this.onSendKey({ type: 'keyDown', key: this.rightKey });
          }
        }
      }

      this._emitVisualUpdate();
    }

    _releaseActiveSteer() {
      if (this.activeHeldKey) {
        this.onSendKey({ type: 'keyUp', key: this.activeHeldKey });
        this.activeHeldKey = null;
      } else if (this.activeSteerDir === 'LEFT') {
        this.onSendKey({ type: 'keyUp', key: this.leftKey });
      } else if (this.activeSteerDir === 'RIGHT') {
        this.onSendKey({ type: 'keyUp', key: this.rightKey });
      }
      this.activeSteerDir = null;
    }

    _emitVisualUpdate() {
      const clampedVisual = Math.max(
        -this.maxSteerDeg,
        Math.min(this.maxSteerDeg, this.calibratedDeg)
      );
      this.onSteerUpdate({
        mode: this.mode,
        currentLane: this.currentLane,
        angleDeg: Math.round(this.calibratedDeg),
        rawAngleDeg: this.calibratedDeg,
        visualAngleDeg: clampedVisual,
        direction: this.activeSteerDir, // 'LEFT' | 'RIGHT' | null
        deadzoneDeg: this.deadzoneDeg,
        maxSteerDeg: this.maxSteerDeg
      });
    }
  }

  window.GyroSteeringController = GyroSteeringController;
})();
