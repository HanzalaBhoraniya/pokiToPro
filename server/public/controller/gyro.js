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
      this.deadzoneDeg = 45;
      this.maxSteerDeg = 90;
      this.leftKey = 'ArrowLeft';
      this.rightKey = 'ArrowRight';

      this.rawTiltDeg = 0;
      this.calibratedDeg = 0;
      this.activeSteerDir = null; // 'LEFT' | 'RIGHT' | null
      this.activeHeldKey = null;
      this.hasSensorEvents = false;

      this._boundHandleOrientation = this._handleOrientation.bind(this);
    }

    configure(gameConfig = {}) {
      this.deadzoneDeg = Number(gameConfig.deadzoneDeg) || 45;
      this.maxSteerDeg = Number(gameConfig.maxSteerDeg) || 90;
      const keys = gameConfig.keys || {};
      this.leftKey = keys.left || 'ArrowLeft';
      this.rightKey = keys.right || 'ArrowRight';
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
      this._releaseActiveSteer();
      this.calibratedDeg = 0;
      this._emitVisualUpdate();
    }

    /**
     * Manual tilt override (used when dragging the 156px wheel dial on desktop preview)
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

    _processTilt(rawDeg) {
      const maxLim = this.maxSteerDeg || 90;
      let clampedTilt = Number(rawDeg) || 0;
      if (clampedTilt > maxLim) clampedTilt = maxLim;
      if (clampedTilt < -maxLim) clampedTilt = -maxLim;

      this.calibratedDeg = clampedTilt;

      const threshold = this.deadzoneDeg || 45;
      let nextDir = null;
      if (clampedTilt <= -threshold) {
        nextDir = 'LEFT';
      } else if (clampedTilt >= threshold) {
        nextDir = 'RIGHT';
      }

      if (nextDir !== this.activeSteerDir) {
        // Release previous steering key when returning to the [-45°, +45°] neutral sector
        this._releaseActiveSteer();

        // Fire keyDown when entering the 45°–90° shaded activation sector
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
