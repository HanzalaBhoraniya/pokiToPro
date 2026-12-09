/**
 * Poki to Pro — Mobile PWA Controller UI & Input Engine
 * Implements View A (Lobby D-Pad Remote) and View B (Playing Swipe-4Way Arena + Action Dock)
 * with WakeLock, iOS-safe Haptics, 28px instant swipe detection, double-tap Space, and cyan trails.
 */
(function () {
  // --------------------------------------------------------------------------
  // 1. Hardware WakeLock & Guarded Haptics
  // --------------------------------------------------------------------------
  let wakeLockSentinel = null;

  async function requestScreenWakeLock() {
    if (!('wakeLock' in navigator) || wakeLockSentinel) return;
    try {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null;
      });
    } catch (_err) {
      // Silently ignore if browser rejects or battery saver is active
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      requestScreenWakeLock();
    }
  });

  function pulseHaptic(durationMs = 25) {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(durationMs);
      }
    } catch (_err) {
      // Guarded for iOS Safari / unsupported browsers
    }
  }

  // Prevent browser pull-to-refresh, pinch-zoom, and context menus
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
  const pairingBackdrop = document.getElementById('pairing-backdrop');
  const roomCodeInput = document.getElementById('room-code-input');
  const pairingError = document.getElementById('pairing-error');
  const btnConnectRoom = document.getElementById('btn-connect-room');
  const btnDemoMode = document.getElementById('btn-demo-mode');

  const pingPills = [
    document.getElementById('lobby-ping-pill'),
    document.getElementById('playing-ping-pill')
  ];
  const pingTexts = [
    document.getElementById('lobby-ping-text'),
    document.getElementById('playing-ping-text')
  ];
  const lobbyRoomCodeEl = document.getElementById('lobby-room-code');
  const lobbyRoomBadge = document.getElementById('lobby-room-badge');
  const lastInputReadout = document.getElementById('last-input-readout');

  const demoSwitchLobbyBtn = document.getElementById('demo-switch-to-playing');
  const demoSwitchPlayingBtn = document.getElementById('demo-switch-to-lobby');

  // Playing view references
  const swipeArena = document.getElementById('swipe-arena');
  const swipeCanvas = document.getElementById('swipe-canvas');
  const arenaGameTitle = document.getElementById('arena-game-title');
  const arenaThresholdTag = document.getElementById('arena-threshold-tag');
  const arenaDirectionFeedback = document.getElementById('arena-direction-feedback');
  const guideArrows = {
    ArrowUp: document.getElementById('guide-up'),
    ArrowDown: document.getElementById('guide-down'),
    ArrowLeft: document.getElementById('guide-left'),
    ArrowRight: document.getElementById('guide-right')
  };

  const btnHwPause = document.getElementById('btn-hw-pause');
  const btnHwMute = document.getElementById('btn-hw-mute');
  const btnHwHome = document.getElementById('btn-hw-home');
  const btnDockStart = document.getElementById('btn-dock-start');
  const btnDockAction = document.getElementById('btn-dock-action');

  // --------------------------------------------------------------------------
  // 3. Initialize Transport Layer
  // --------------------------------------------------------------------------
  let activeConfig = {
    title: 'SUBWAY SURFERS',
    swipeThresholdPx: 28,
    doubleTapKey: 'Space',
    startTap: { x: 0.50, y: 0.75 }
  };
  let isMuted = false;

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

  function handlePairingStatus(status) {
    if (status.roomCode) {
      lobbyRoomCodeEl.textContent = status.roomCode;
    }

    if (status.needsRoomInput && !status.paired) {
      pairingBackdrop.classList.add('is-open');
      if (status.error) {
        pairingError.textContent = status.error;
      } else {
        pairingError.textContent = '';
      }
    } else {
      pairingBackdrop.classList.remove('is-open');
      pairingError.textContent = '';
    }

    const showDemoButtons = Boolean(status.isDemo || transport.isDemoMode);
    if (demoSwitchLobbyBtn) {
      demoSwitchLobbyBtn.style.display = showDemoButtons ? 'inline-flex' : 'none';
    }
    if (demoSwitchPlayingBtn) {
      demoSwitchPlayingBtn.style.display = showDemoButtons ? 'inline-flex' : 'none';
    }
  }

  function updateTelemetryPills({ transportMode, rttMs, roomCode }) {
    if (roomCode) {
      lobbyRoomCodeEl.textContent = roomCode;
    }

    const msLabel = typeof rttMs === 'number' ? `${rttMs}ms` : '--ms';
    let label = `P2P • ${msLabel}`;
    let modeClass = 'mode-p2p';

    if (transportMode === 'relay') {
      label = `Relay • ${msLabel}`;
      modeClass = 'mode-relay';
    } else if (transportMode === 'connecting') {
      label = `Relay • ${ typeof rttMs === 'number' ? msLabel : 'Sync' }`;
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
        ...activeConfig,
        ...state.game,
        title: (state.game.title || 'SUBWAY SURFERS').toUpperCase(),
        swipeThresholdPx: Number(state.game.swipeThresholdPx) || 28,
        doubleTapKey: state.game.doubleTapKey || 'Space'
      };
      if (arenaGameTitle) {
        arenaGameTitle.textContent = activeConfig.title;
      }
      if (arenaThresholdTag) {
        arenaThresholdTag.textContent = `${activeConfig.swipeThresholdPx}PX THRESHOLD`;
      }
    }

    if (typeof state.muted === 'boolean') {
      isMuted = state.muted;
      updateMuteButtonUI();
    }

    if (state.mode === 'playing') {
      viewLobby.classList.remove('is-active');
      viewPlaying.classList.add('is-active');
      resizeSwipeCanvas();
    } else {
      viewPlaying.classList.remove('is-active');
      viewLobby.classList.add('is-active');
    }
  }

  function updateMuteButtonUI() {
    if (!btnHwMute) return;
    if (isMuted) {
      btnHwMute.classList.add('is-muted');
      btnHwMute.textContent = '🔇 MUTE';
    } else {
      btnHwMute.classList.remove('is-muted');
      btnHwMute.textContent = '🔊 MUTE';
    }
  }

  // --------------------------------------------------------------------------
  // 4. Pairing Overlay Interaction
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

  // Allow tapping ROOM: XXXX badge in Lobby to change room or open pairing dialog
  if (lobbyRoomBadge) {
    lobbyRoomBadge.addEventListener('click', () => {
      pulseHaptic(20);
      roomCodeInput.value = transport.roomCode === 'DEMO' ? '' : transport.roomCode;
      pairingBackdrop.classList.add('is-open');
    });
  }

  if (demoSwitchLobbyBtn) {
    demoSwitchLobbyBtn.addEventListener('click', () => {
      pulseHaptic(25);
      transport.setDemoViewMode('playing');
    });
  }

  if (demoSwitchPlayingBtn) {
    demoSwitchPlayingBtn.addEventListener('click', () => {
      pulseHaptic(25);
      transport.setDemoViewMode('lobby');
    });
  }

  // --------------------------------------------------------------------------
  // 5. View A — Smart TV Navigation Remote (D-Pad + OK / PLAY)
  // --------------------------------------------------------------------------
  function recordLobbyReadout(label) {
    if (lastInputReadout) {
      lastInputReadout.innerHTML = `Last Input: <strong>${label}</strong>`;
    }
  }

  function bindDpadButton(element, navAction) {
    if (!element) return;

    element.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      requestScreenWakeLock();
      element.classList.add('is-pressed');
      pulseHaptic(25);
      transport.sendInput({ type: 'nav', action: navAction });
      recordLobbyReadout(`NAV • ${navAction}`);

      // In Demo Preview Mode, pressing OK / PLAY launches View B (Playing state)
      if (navAction === 'OK' && transport.isDemoMode) {
        setTimeout(() => {
          transport.setDemoViewMode('playing');
        }, 140);
      }
    });

    const clearPress = () => element.classList.remove('is-pressed');
    element.addEventListener('pointerup', clearPress);
    element.addEventListener('pointercancel', clearPress);
    element.addEventListener('pointerleave', clearPress);
  }

  bindDpadButton(document.getElementById('dpad-up'), 'UP');
  bindDpadButton(document.getElementById('dpad-down'), 'DOWN');
  bindDpadButton(document.getElementById('dpad-left'), 'LEFT');
  bindDpadButton(document.getElementById('dpad-right'), 'RIGHT');
  bindDpadButton(document.getElementById('dpad-ok'), 'OK');

  // --------------------------------------------------------------------------
  // 6. View B — Playing State: Top Utility Strip & Lower Action Dock
  // --------------------------------------------------------------------------
  function bindPressButton(element, onFire) {
    if (!element) return;
    element.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      requestScreenWakeLock();
      element.classList.add('is-pressed');
      pulseHaptic(25);
      onFire();
    });
    const clear = () => element.classList.remove('is-pressed');
    element.addEventListener('pointerup', clear);
    element.addEventListener('pointercancel', clear);
    element.addEventListener('pointerleave', clear);
  }

  bindPressButton(btnHwPause, () => {
    transport.sendInput({ type: 'command', action: 'PAUSE' });
    flashDirectionLabel('PAUSE (ESC)');
  });

  bindPressButton(btnHwMute, () => {
    isMuted = !isMuted;
    updateMuteButtonUI();
    transport.sendInput({ type: 'command', action: 'MUTE', muted: isMuted });
    flashDirectionLabel(isMuted ? 'AUDIO MUTED' : 'AUDIO UNMUTED');
  });

  bindPressButton(btnHwHome, () => {
    transport.sendInput({ type: 'command', action: 'HOME' });
    if (transport.isDemoMode) {
      transport.setDemoViewMode('lobby');
    } else {
      syncUIWithState({ mode: 'lobby' });
    }
  });

  bindPressButton(btnDockStart, () => {
    transport.sendInput({
      type: 'startTap',
      startTap: activeConfig.startTap || { x: 0.50, y: 0.75 }
    });
    flashDirectionLabel('START / A TAP');
  });

  bindPressButton(btnDockAction, () => {
    transport.sendInput({ type: 'key', key: 'Space' });
    flashDirectionLabel('ACTION / SPACE');
  });

  // --------------------------------------------------------------------------
  // 7. View B — Upper 72% Swipe Arena (28px Instant Swipe + Double-Tap Space + Cyan Trail)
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

  // Trail & Chevron visual artifacts rendered at 60fps
  const trailPoints = []; // { x, y, life }
  const chevronBursts = []; // { x, y, dir, life }
  const ringRipples = []; // { x, y, radius, life }

  function addTrailPoint(x, y) {
    trailPoints.push({ x, y, life: 1.0 });
    if (trailPoints.length > 28) {
      trailPoints.shift();
    }
  }

  function spawnChevronBurst(x, y, directionKey) {
    chevronBursts.push({
      x,
      y,
      dir: directionKey,
      life: 1.0
    });
  }

  function spawnDoubleTapRipple(x, y) {
    ringRipples.push({
      x,
      y,
      radius: 14,
      life: 1.0
    });
  }

  function renderArenaCanvas() {
    if (ctx && canvasWidth > 0 && canvasHeight > 0) {
      ctx.clearRect(0, 0, canvasWidth, canvasHeight);

      // 1. Render glowing cyan finger swipe trail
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
          ctx.lineWidth = 3 + alpha * 6;
          ctx.shadowColor = '#00E5FF';
          ctx.shadowBlur = 16;
          ctx.stroke();
        }
        ctx.restore();
      }

      for (let i = trailPoints.length - 1; i >= 0; i--) {
        trailPoints[i].life -= 0.075;
        if (trailPoints[i].life <= 0) {
          trailPoints.splice(i, 1);
        }
      }

      // 2. Render directional Electric Cyan chevron bursts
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
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.shadowColor = '#00E5FF';
        ctx.shadowBlur = 18;

        // Draw double chevron >>
        for (let c = 0; c < 2; c++) {
          const cx = c * 14;
          ctx.beginPath();
          ctx.moveTo(cx - 10, -14);
          ctx.lineTo(cx + 4, 0);
          ctx.lineTo(cx - 10, 14);
          ctx.stroke();
        }
        ctx.restore();

        b.life -= 0.065;
        if (b.life <= 0) {
          chevronBursts.splice(i, 1);
        }
      }

      // 3. Render double-tap shockwave rings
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
        if (r.life <= 0) {
          ringRipples.splice(i, 1);
        }
      }
    }
    requestAnimationFrame(renderArenaCanvas);
  }
  requestAnimationFrame(renderArenaCanvas);

  let feedbackResetTimer = null;
  function flashDirectionLabel(text, arrowKey = null) {
    if (arenaDirectionFeedback) {
      arenaDirectionFeedback.textContent = text;
    }
    Object.values(guideArrows).forEach((el) => {
      if (el) el.classList.remove('is-flashed');
    });
    if (arrowKey && guideArrows[arrowKey]) {
      guideArrows[arrowKey].classList.add('is-flashed');
    }

    if (feedbackResetTimer) clearTimeout(feedbackResetTimer);
    feedbackResetTimer = setTimeout(() => {
      if (arenaDirectionFeedback) {
        arenaDirectionFeedback.textContent = 'READY';
      }
      Object.values(guideArrows).forEach((el) => {
        if (el) el.classList.remove('is-flashed');
      });
    }, 420);
  }

  // Pointer Tracking in Swipe Arena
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
        let label = '';
        if (Math.abs(dx) >= Math.abs(dy)) {
          if (dx > 0) {
            key = 'ArrowRight';
            label = 'SWIPE ▶ RIGHT';
          } else {
            key = 'ArrowLeft';
            label = 'SWIPE ◀ LEFT';
          }
        } else {
          if (dy > 0) {
            key = 'ArrowDown';
            label = 'SWIPE ▼ ROLL';
          } else {
            key = 'ArrowUp';
            label = 'SWIPE ▲ JUMP';
          }
        }

        // Fire immediately the instant displacement crosses 28px!
        // Also allow chained swipes if the player reverses direction without lifting finger.
        if (!strokeSwiped || key !== lastSolvedDir) {
          strokeSwiped = true;
          lastSolvedDir = key;
          anchorX = localX;
          anchorY = localY;

          pulseHaptic(25);
          transport.sendInput({ type: 'key', key });
          spawnChevronBurst(localX, localY, key);
          flashDirectionLabel(label, key);
        }
      }
    });

    const handlePointerEnd = (e) => {
      if (e.pointerId !== activePointerId) return;
      e.preventDefault();

      const rect = swipeArena.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;

      // Double-tap (<260ms) detection when the touch did not commit a swipe
      if (!strokeSwiped && e.type === 'pointerup') {
        const now = performance.now();
        if (now - lastTapTimestamp < 260) {
          const doubleTapKey = activeConfig.doubleTapKey || 'Space';
          pulseHaptic(30);
          transport.sendInput({ type: 'key', key: doubleTapKey });
          spawnDoubleTapRipple(localX, localY);
          flashDirectionLabel(`DOUBLE-TAP • ${doubleTapKey.toUpperCase()}`);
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
