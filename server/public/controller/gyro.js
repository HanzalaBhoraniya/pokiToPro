/**
 * Poki to Pro — Landscape Racing-Wheel Gyroscope Engine (gyro.js)
 * - Reads DeviceOrientationEvent (event.beta adjusted by screen.orientation.angle so
 *   tilting left always steers left regardless of clockwise/counter-clockwise landscape grip)
 * - Supports iOS Safari DeviceOrientationEvent.requestPermission()
 * - Supports RECENTER zero-offset calibration
 * - Applies deadzoneDeg (default 5°) and maxSteerDeg (default 28°)
 * - Emits { type: 'keyDown', key: 'ArrowLeft' | 'ArrowRight' } beyond deadzone
 *   and { type: 'keyUp', key } when returning to neutral
 * - Supports touch/drag simulation on the steering dial for desktop browser testing
 */
(function () {
  class GyroSteeringController {
    constructor(options = {}) {
      this.onSteerUpdate = options.onSteerUpdate || (() => {});
      this.onSendKey = options.onSendKey || (() => {});

      this.enabled = false;
      this.deadzoneDeg = 5;
      this.maxSteerDeg = 28;
      this.leftKey = 'ArrowLeft';
      this.rightKey = 'ArrowRight';

      this.rawTiltDeg = 0;
      this.zeroOffsetDeg = 0;
      this.calibratedDeg = 0;
      this.activeSteerDir = null; // 'LEFT' | 'RIGHT' | null
      this.hasSensorEvents = false;

      this._boundHandleOrientation = this._handleOrientation.bind(this);
    }

    configure(gameConfig = {}) {
      this.deadzoneDeg = Number(gameConfig.deadzoneDeg) || 5;
      this.maxSteerDeg = Number(gameConfig.maxSteerDeg) || 28;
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

    recenter() {
      this.zeroOffsetDeg = this.rawTiltDeg;
      this._processTilt(this.rawTiltDeg);
    }

    /**
     * Manual tilt override (used when dragging the 156px wheel dial on desktop preview)
     */
    setManualTilt(deg) {
      if (!this.enabled) return;
      this.rawTiltDeg = deg;
      this.zeroOffsetDeg = 0;
      this._processTilt(deg);
    }

    _getScreenAngle() {
      if (window.screen && window.screen.orientation && typeof window.screen.orientation.angle === 'number') {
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

      // In Landscape (90° or -90°/270°), tilting the phone like a steering wheel
      // rotates along the beta axis. Invert sign for 270/-90 so left tilt is always negative.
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
      let delta = ((((rawDeg - this.zeroOffsetDeg) + 180) % 360) + 360) % 360 - 180;
      const clampLim = Math.max(45, this.maxSteerDeg * 1.5);
      if (delta > clampLim) delta = clampLim;
      if (delta < -clampLim) delta = -clampLim;

      this.calibratedDeg = Math.round(delta);

      let nextDir = null;
      if (delta <= -this.deadzoneDeg) {
        nextDir = 'LEFT';
      } else if (delta >= this.deadzoneDeg) {
        nextDir = 'RIGHT';
      }

      if (nextDir !== this.activeSteerDir) {
        // Release previous steering key
        this._releaseActiveSteer();

        // Press new steering key if outside deadzone
        if (nextDir === 'LEFT') {
          this.activeSteerDir = 'LEFT';
          this.onSendKey({ type: 'keyDown', key: this.leftKey });
        } else if (nextDir === 'RIGHT') {
          this.activeSteerDir = 'RIGHT';
          this.onSendKey({ type: 'keyDown', key: this.rightKey });
        }
      }

      this._emitVisualUpdate();
    }

    _releaseActiveSteer() {
      if (this.activeSteerDir === 'LEFT') {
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
        angleDeg: this.calibratedDeg,
        visualAngleDeg: clampedVisual,
        direction: this.activeSteerDir, // 'LEFT' | 'RIGHT' | null
        deadzoneDeg: this.deadzoneDeg
      });
    }
  }

  window.GyroSteeringController = GyroSteeringController;
})();
