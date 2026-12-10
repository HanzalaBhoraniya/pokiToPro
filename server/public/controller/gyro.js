/**
 * Poki to Pro — Gravity-Leveled 100% Landscape Gyroscope & FPS Aim Assist Engine (gyro.js)
 * - Uses gravity-referenced landscape roll (event.beta when angle === 90,
 *   -event.beta when angle === -90 || 270, gamma fallback) so holding the phone in landscape
 *   is always 0° Neutral across:
 *   1. 'landscape-wheel' (Tunnel Rush steer-2way & MR RACER gyro-racer)
 *   2. 'portrait-lanes'  (Temple Run 2 3-lane landscape tilt-swipe with RE-SYNC CENTER calibration)
 *   3. 'fps-aim'         (Blockheads fps-claw 3D camera fine-aim assist streaming dx, dy deltas)
 */
(function () {
  class GyroSteeringController {
    constructor(options = {}) {
      this.onSteerUpdate = options.onSteerUpdate || (() => {});
      this.onSendKey = options.onSendKey || (() => {});
      this.onGyroAimDelta = options.onGyroAimDelta || (() => {});

      this.enabled = false;
      this.mode = 'landscape-wheel'; // 'landscape-wheel' | 'portrait-lanes' | 'fps-aim'
      this.deadzoneDeg = 35;
      this.maxSteerDeg = 90;
      this.leftKey = 'ArrowLeft';
      this.rightKey = 'ArrowRight';

      this.rawTiltDeg = 0;
      this.calibratedDeg = 0;
      this.laneNeutralOffsetDeg = 0;
      this.activeSteerDir = null; // 'LEFT' | 'RIGHT' | null
      this.activeHeldKey = null;
      this.hasSensorEvents = false;

      // 3-Lane Stepping State (-1 = Left, 0 = Center, +1 = Right)
      this.currentLane = 0;
      this.suppressLaneUntil = 0;
      this._laneStepTimer = null;

      // FPS Claw Gyro Aim Assist State
      this.gyroAimEnabled = true;
      this.gyroAimSensitivity = 0.45;
      this._lastAlpha = null;
      this._lastBeta = null;
      this._lastGamma = null;
      this._lastMotionTs = 0;
      this._aimAccumX = 0;
      this._aimAccumY = 0;

      this._boundHandleOrientation = this._handleOrientation.bind(this);
      this._boundHandleMotion = this._handleMotion.bind(this);
    }

    _clearLaneStepTimer() {
      if (this._laneStepTimer !== null) {
        clearTimeout(this._laneStepTimer);
        this._laneStepTimer = null;
      }
    }

    _clampTriggerAngle(deg) {
      const n = Number(deg);
      if (this.mode === 'portrait-lanes') {
        if (!Number.isFinite(n)) return 14;
        return Math.max(2, Math.min(55, Math.round(n)));
      }
      if (this.isRacerProfile) {
        if (!Number.isFinite(n)) return 8;
        return Math.max(2, Math.min(55, Math.round(n)));
      }
      if (!Number.isFinite(n)) return 35;
      return Math.max(2, Math.min(55, Math.round(n)));
    }

    configure(gameConfig = {}) {
      const cType = String(gameConfig.controllerType || '').toLowerCase();
      this.isRacerProfile = cType === 'gyro-racer';
      this._clearLaneStepTimer();

      if (cType === 'fps-claw' || gameConfig.mode === 'fps-aim') {
        this.mode = 'fps-aim';
        this.gyroAimEnabled =
          gameConfig.gyroAimEnabled !== undefined ? Boolean(gameConfig.gyroAimEnabled) : true;
        const sens = Number(gameConfig.gyroAimSensitivity);
        this.gyroAimSensitivity =
          Number.isFinite(sens) && sens > 0 ? Math.max(0.1, Math.min(2.5, sens)) : 0.45;
        this._lastAlpha = null;
        this._lastBeta = null;
        this._lastGamma = null;
        this._lastMotionTs = 0;
        this._aimAccumX = 0;
        this._aimAccumY = 0;
      } else if (gameConfig.mode === 'portrait-lanes' || cType === 'tilt-swipe') {
        this.mode = 'portrait-lanes';
        const laneDeadzone = Number(gameConfig.deadzoneDeg);
        this.deadzoneDeg = this._clampTriggerAngle(
          Number.isFinite(laneDeadzone) && laneDeadzone > 0 ? laneDeadzone : 14
        );
        this.maxSteerDeg = Number(gameConfig.maxSteerDeg) || 45;
        this.currentLane = 0;
        this.laneNeutralOffsetDeg = 0;
        this.suppressLaneUntil = 0;
      } else if (this.isRacerProfile) {
        this.mode = 'landscape-wheel';
        const racerAngle =
          gameConfig.deadzoneDeg !== undefined
            ? Number(gameConfig.deadzoneDeg)
            : Number(gameConfig.defaultTriggerAngleDeg);
        this.deadzoneDeg = this._clampTriggerAngle(
          Number.isFinite(racerAngle) && racerAngle > 0 ? racerAngle : 8
        );
        this.maxSteerDeg = Number(gameConfig.maxSteerDeg) || 65;
      } else {
        this.mode = 'landscape-wheel';
        const rawAngle =
          gameConfig.defaultTriggerAngleDeg !== undefined
            ? Number(gameConfig.defaultTriggerAngleDeg)
            : Number(gameConfig.deadzoneDeg);
        this.deadzoneDeg = this._clampTriggerAngle(
          Number.isFinite(rawAngle) && rawAngle > 0 ? rawAngle : 35
        );
        this.maxSteerDeg = Number(gameConfig.maxSteerDeg) || 90;
      }

      const keys = gameConfig.keys || {};
      this.leftKey = keys.left || 'ArrowLeft';
      this.rightKey = keys.right || 'ArrowRight';
    }

    setGyroAimConfig({ enabled, sensitivity } = {}) {
      if (typeof enabled === 'boolean') {
        this.gyroAimEnabled = enabled;
      }
      if (typeof sensitivity === 'number' && Number.isFinite(sensitivity)) {
        this.gyroAimSensitivity = Math.max(0.1, Math.min(2.5, sensitivity));
      }
      this._lastAlpha = null;
      this._lastBeta = null;
      this._lastGamma = null;
      this._lastMotionTs = 0;
    }

    setTriggerAngle(deg) {
      this.deadzoneDeg = this._clampTriggerAngle(deg);
      if (this.enabled && this.mode !== 'fps-aim') {
        this._processTilt(this.rawTiltDeg);
      } else {
        this._emitVisualUpdate();
      }
      return this.deadzoneDeg;
    }

    /**
     * Silently re-syncs 3-lane landscape tilt tracker back to Center (0)
     * and calibrates the current phone roll angle as the new 0° neutral center.
     */
    resetLaneCenter() {
      this._clearLaneStepTimer();
      this.currentLane = 0;
      this.laneNeutralOffsetDeg = this.rawTiltDeg || 0;
      if (this.mode === 'portrait-lanes') {
        this.activeSteerDir = null;
        this.calibratedDeg = 0;
      }
      this._emitVisualUpdate();
    }

    /**
     * Temporarily suppresses 3-lane tilt transitions (e.g. for 400ms after a manual tap/swipe)
     */
    suppressLaneSteps(durationMs = 400) {
      this._clearLaneStepTimer();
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
        if (
          typeof window.DeviceMotionEvent !== 'undefined' &&
          typeof window.DeviceMotionEvent.requestPermission === 'function'
        ) {
          try {
            await window.DeviceMotionEvent.requestPermission();
          } catch (_e) {}
        }
        return state === 'granted';
      } catch (_err) {
        return false;
      }
    }

    start() {
      if (this.enabled) return;
      this.enabled = true;
      this._lastAlpha = null;
      this._lastBeta = null;
      this._lastGamma = null;
      this._lastMotionTs = 0;
      window.addEventListener('deviceorientation', this._boundHandleOrientation, true);
      window.addEventListener('devicemotion', this._boundHandleMotion, true);
      this._emitVisualUpdate();
    }

    stop() {
      if (!this.enabled) return;
      this.enabled = false;
      this._clearLaneStepTimer();
      window.removeEventListener('deviceorientation', this._boundHandleOrientation, true);
      window.removeEventListener('devicemotion', this._boundHandleMotion, true);
      if (this.mode === 'landscape-wheel') {
        this._releaseActiveSteer();
      } else {
        this.activeSteerDir = null;
      }
      this.calibratedDeg = 0;
      this._lastAlpha = null;
      this._lastBeta = null;
      this._lastGamma = null;
      this._lastMotionTs = 0;
      this._emitVisualUpdate();
    }

    /**
     * Manual tilt override (used when dragging the wheel dial or testing lanes on desktop preview)
     */
    setManualTilt(deg) {
      if (!this.enabled) return;
      this.rawTiltDeg = deg;
      this.laneNeutralOffsetDeg = 0;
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
      return window.innerWidth >= window.innerHeight ? 90 : 0;
    }

    /**
     * Extracts horizontal landscape roll in degrees [-90..+90]:
     * - In landscape (angle === 90), tilting left/right maps to event.beta.
     * - In inverted landscape (angle === -90 or 270), tilting left/right maps to -event.beta.
     * - In portrait fallback (angle === 0), tilting left/right maps to event.gamma.
     */
    _extractLandscapeRoll(event) {
      const angle = this._getScreenAngle();
      const beta = Number(event.beta) || 0;
      const gamma = Number(event.gamma) || 0;
      if (angle === 90) {
        return beta;
      }
      if (angle === -90 || angle === 270) {
        return -beta;
      }
      if (window.innerWidth > window.innerHeight) {
        return beta;
      }
      return gamma;
    }

    /**
     * Bug #25 fix: Use body-frame angular velocity from devicemotion (rotationRate)
     * whenever available so FPS Gyro Aim has zero Euler gimbal lock and zero axis cross-coupling.
     */
    _handleMotion(event) {
      if (!this.enabled || this.mode !== 'fps-aim' || !this.gyroAimEnabled) return;
      const rot = event && event.rotationRate;
      if (!rot || (rot.alpha === null && rot.beta === null && rot.gamma === null)) return;

      const now = performance.now();
      const dtSec =
        this._lastMotionTs > 0 ? Math.min(0.05, Math.max(0.002, (now - this._lastMotionTs) / 1000)) : 0.016;
      this._lastMotionTs = now;
      this.hasSensorEvents = true;

      const angle = this._getScreenAngle();
      const sign = angle === -90 || angle === 270 ? -1 : 1;

      // In landscape:
      // - rot.beta (deg/s around device short axis) is pure horizontal camera yaw
      // - rot.gamma (deg/s around device long axis) is pure vertical camera pitch
      const yawRate = -sign * (Number(rot.beta) || 0);
      const pitchRate = -sign * (Number(rot.gamma) || 0);

      let dYaw = yawRate * dtSec;
      let dPitch = pitchRate * dtSec;

      if (Math.abs(dYaw) < 0.04) dYaw = 0;
      if (Math.abs(dPitch) < 0.04) dPitch = 0;

      this._emitAccumulatedAimDelta(dYaw, dPitch);
    }

    _handleOrientation(event) {
      if (!this.enabled) return;
      if (event.beta === null && event.gamma === null && event.alpha === null) return;

      this.hasSensorEvents = true;

      if (this.mode === 'fps-aim') {
        if (!this.gyroAimEnabled) return;
        // Only use orientation fallback if devicemotion rotationRate is not active
        if (performance.now() - this._lastMotionTs > 150) {
          this._processFpsGyroAimFallback(event);
        }
        return;
      }

      const rollDeg = this._extractLandscapeRoll(event);
      this.rawTiltDeg = rollDeg;
      this._processTilt(rollDeg);
    }

    _normalizeAngle180(deg) {
      const n = Number(deg) || 0;
      return ((((n + 180) % 360) + 360) % 360) - 180;
    }

    _emitAccumulatedAimDelta(dYaw, dPitch) {
      const scale = this.gyroAimSensitivity * 11;
      this._aimAccumX += dYaw * scale;
      this._aimAccumY += dPitch * scale;

      const intDx = Math.trunc(this._aimAccumX);
      const intDy = Math.trunc(this._aimAccumY);
      if (intDx !== 0 || intDy !== 0) {
        this._aimAccumX -= intDx;
        this._aimAccumY -= intDy;
        this.onGyroAimDelta({
          dx: Math.max(-127, Math.min(127, intDx)),
          dy: Math.max(-127, Math.min(127, intDy))
        });
      }
    }

    _processFpsGyroAimFallback(event) {
      const angle = this._getScreenAngle();
      const alpha = Number(event.alpha) || 0;
      const beta = Number(event.beta) || 0;
      const gamma = Number(event.gamma) || 0;

      if (this._lastAlpha === null || this._lastBeta === null || this._lastGamma === null) {
        this._lastAlpha = alpha;
        this._lastBeta = beta;
        this._lastGamma = gamma;
        return;
      }

      // Compute individual axis deltas FIRST before projecting (never sum raw Euler angles first!)
      let dAlpha = this._normalizeAngle180(alpha - this._lastAlpha);
      let dBeta = this._normalizeAngle180(beta - this._lastBeta);
      let dGamma = this._normalizeAngle180(gamma - this._lastGamma);

      this._lastAlpha = alpha;
      this._lastBeta = beta;
      this._lastGamma = gamma;

      if (Math.abs(dAlpha) > 25) dAlpha = 0;
      if (Math.abs(dBeta) > 25) dBeta = 0;
      if (Math.abs(dGamma) > 25) dGamma = 0;

      const sign = angle === -90 || angle === 270 ? -1 : 1;
      const cosPitch = Math.cos((Math.max(-75, Math.min(75, gamma)) * Math.PI) / 180);

      let dYaw = -dAlpha * cosPitch + sign * dBeta * 0.45;
      let dPitch = sign * dGamma;

      if (Math.abs(dYaw) < 0.08) dYaw = 0;
      if (Math.abs(dPitch) < 0.08) dPitch = 0;

      this._emitAccumulatedAimDelta(dYaw, dPitch);
    }

    _processTilt(rawDeg) {
      const normalizedDeg = this._normalizeAngle180(rawDeg);

      if (this.mode === 'portrait-lanes') {
        const relativeDeg = this._normalizeAngle180(normalizedDeg - this.laneNeutralOffsetDeg);
        const maxLim = this.maxSteerDeg || 45;
        const clampedRoll = Math.max(-90, Math.min(90, relativeDeg));
        this.calibratedDeg = Math.max(-maxLim, Math.min(maxLim, clampedRoll));

        const threshold = this.deadzoneDeg || 14;
        let targetLane = 0;
        if (clampedRoll <= -threshold) {
          targetLane = -1;
        } else if (clampedRoll >= threshold) {
          targetLane = 1;
        }

        // Bug #26 fix: Never emit two back-to-back lane-step keystrokes in the same millisecond.
        // Step one lane immediately, and if jumping across two lanes (-1 <-> +1), stagger the second
        // key pulse by 65ms so the game loop registers both lane transitions cleanly.
        if (targetLane !== this.currentLane && performance.now() >= this.suppressLaneUntil) {
          this._clearLaneStepTimer();
          const stepOnceToward = (desiredLane) => {
            if (!this.enabled || this.mode !== 'portrait-lanes') return;
            if (this.currentLane === desiredLane) return;
            if (desiredLane > this.currentLane) {
              this.currentLane += 1;
              this.onSendKey({ type: 'key', key: this.rightKey });
            } else {
              this.currentLane -= 1;
              this.onSendKey({ type: 'key', key: this.leftKey });
            }
            this.activeSteerDir =
              this.currentLane === -1 ? 'LEFT' : this.currentLane === 1 ? 'RIGHT' : null;
            this._emitVisualUpdate();

            if (this.currentLane !== desiredLane) {
              this._laneStepTimer = setTimeout(() => {
                this._laneStepTimer = null;
                stepOnceToward(desiredLane);
              }, 65);
            }
          };

          stepOnceToward(targetLane);
          return;
        }

        this.activeSteerDir =
          this.currentLane === -1 ? 'LEFT' : this.currentLane === 1 ? 'RIGHT' : null;
        this._emitVisualUpdate();
        return;
      }

      const maxLim = this.maxSteerDeg || 90;
      // Zero-lag steering: compare raw normalizedDeg directly against deadzoneDeg without any
      // low-pass smoothing filter or requestAnimationFrame delay
      const rawTilt = normalizedDeg;
      let clampedTilt = rawTilt;
      if (clampedTilt > maxLim) clampedTilt = maxLim;
      if (clampedTilt < -maxLim) clampedTilt = -maxLim;

      this.calibratedDeg = clampedTilt;

      const threshold = this.deadzoneDeg || (this.isRacerProfile ? 8 : 35);
      const evalTilt = this.isRacerProfile ? rawTilt : clampedTilt;
      let nextDir = null;
      if (evalTilt <= -threshold) {
        nextDir = 'LEFT';
      } else if (evalTilt >= threshold) {
        nextDir = 'RIGHT';
      }

      if (nextDir !== this.activeSteerDir) {
        this._releaseActiveSteer();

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
        direction: this.activeSteerDir,
        deadzoneDeg: this.deadzoneDeg,
        maxSteerDeg: this.maxSteerDeg
      });
    }
  }

  window.GyroSteeringController = GyroSteeringController;
})();
