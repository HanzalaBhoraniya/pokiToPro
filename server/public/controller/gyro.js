/**
 * Poki to Pro — High-Reflex Landscape Racing-Wheel Gyroscope Engine (gyro.js)
 * - Sub-degree floating-point steering precision (no Math.round threshold lag)
 * - Live sensitivity gain multiplier (1.2x - 3.0x, default 2.0x)
 * - Angular Velocity Wrist-Flick Assist (|degPerSec| > 110 triggers steering at 1.2°)
 * - Source keyDown deduplication so identical consecutive keyDown packets are never sent twice
 */
(function () {
  class GyroSteeringController {
    constructor(options = {}) {
      this.onSteerUpdate = options.onSteerUpdate || (() => {});
      this.onSendKey = options.onSendKey || (() => {});

      this.enabled = false;
      this.deadzoneDeg = 2.5;
      this.maxSteerDeg = 18;
      this.sensitivity = 2.0;
      this.userSensitivityOverride = null;
      this.leftKey = 'ArrowLeft';
      this.rightKey = 'ArrowRight';

      this.rawTiltDeg = 0;
      this.zeroOffsetDeg = 0;
      this.calibratedDeg = 0;
      this.activeSteerDir = null; // 'LEFT' | 'RIGHT' | null
      this.activeHeldKey = null;
      this.hasSensorEvents = false;

      this._lastSampleTime = 0;
      this._lastRawDiff = 0;

      this._boundHandleOrientation = this._handleOrientation.bind(this);
    }

    configure(gameConfig = {}) {
      this.deadzoneDeg = Number(gameConfig.deadzoneDeg) || 2.5;
      this.maxSteerDeg = Number(gameConfig.maxSteerDeg) || 18;
      if (this.userSensitivityOverride !== null) {
        this.sensitivity = this.userSensitivityOverride;
      } else {
        this.sensitivity = Number(gameConfig.sensitivity) || 2.0;
      }
      const keys = gameConfig.keys || {};
      this.leftKey = keys.left || 'ArrowLeft';
      this.rightKey = keys.right || 'ArrowRight';
    }

    setSensitivity(multiplier) {
      const parsed = Number(multiplier);
      if (!Number.isFinite(parsed) || parsed <= 0) return;
      this.sensitivity = parsed;
      this.userSensitivityOverride = parsed;
      if (this.enabled) {
        this._processTilt(this.rawTiltDeg, 0);
      } else {
        this._emitVisualUpdate();
      }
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
      this._lastSampleTime = 0;
      this._lastRawDiff = 0;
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
      this._lastRawDiff = 0;
      this._lastSampleTime = performance.now();
      this._processTilt(this.rawTiltDeg, 0);
    }

    /**
     * Manual tilt override (used when dragging the 156px wheel dial on desktop preview)
     */
    setManualTilt(deg) {
      if (!this.enabled) return;
      this.zeroOffsetDeg = 0;
      this.rawTiltDeg = deg / (this.sensitivity || 1);
      this._processTilt(this.rawTiltDeg, 0);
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

    _unwrapDeltaDeg(rawDeg) {
      return ((((rawDeg - this.zeroOffsetDeg) + 180) % 360) + 360) % 360 - 180;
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

      const now = performance.now();
      const rawDiff = this._unwrapDeltaDeg(wheelTilt);
      let degPerSec = 0;
      if (this._lastSampleTime > 0) {
        const dtSec = (now - this._lastSampleTime) / 1000;
        if (dtSec > 0.002 && dtSec < 0.25) {
          degPerSec = ((rawDiff - this._lastRawDiff) / dtSec) * this.sensitivity;
        }
      }
      this._lastSampleTime = now;
      this._lastRawDiff = rawDiff;

      this._processTilt(wheelTilt, degPerSec);
    }

    _processTilt(rawDeg, degPerSec = 0) {
      const rawDiff = this._unwrapDeltaDeg(rawDeg);
      let delta = rawDiff * this.sensitivity;

      const clampLim = Math.max(45, this.maxSteerDeg * 2);
      if (delta > clampLim) delta = clampLim;
      if (delta < -clampLim) delta = -clampLim;

      // Keep exact floating-point calibratedDeg for instant sub-degree threshold checks
      this.calibratedDeg = delta;

      const FLICK_VELOCITY_THRESHOLD = 110;
      const FLICK_MIN_ANGLE_DEG = 1.2;

      let nextDir = null;
      if (
        delta <= -this.deadzoneDeg ||
        (degPerSec < -FLICK_VELOCITY_THRESHOLD && delta <= -FLICK_MIN_ANGLE_DEG) ||
        (this.activeSteerDir === 'LEFT' && delta <= -FLICK_MIN_ANGLE_DEG && degPerSec <= 25)
      ) {
        nextDir = 'LEFT';
      } else if (
        delta >= this.deadzoneDeg ||
        (degPerSec > FLICK_VELOCITY_THRESHOLD && delta >= FLICK_MIN_ANGLE_DEG) ||
        (this.activeSteerDir === 'RIGHT' && delta >= FLICK_MIN_ANGLE_DEG && degPerSec >= -25)
      ) {
        nextDir = 'RIGHT';
      }

      if (nextDir !== this.activeSteerDir) {
        // Release previous steering key
        this._releaseActiveSteer();

        // Press new steering key if outside deadzone or flick threshold (deduplicated)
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
        sensitivity: this.sensitivity
      });
    }
  }

  window.GyroSteeringController = GyroSteeringController;
})();
