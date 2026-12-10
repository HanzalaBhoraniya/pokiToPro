/**
 * Poki to Pro — Cross-Origin Game Canvas Input Injector (content-frames.js)
 * Injected with "all_frames": true across poki.com and *.poki-cdn.com iframes.
 * - Locates and focuses the largest visible <canvas> element
 * - Deduplicates dual-channel delivery using monotonic seq + composite packet key
 *   (never dropping distinct same-millisecond inputs)
 * - Dispatches KeyboardEvent on a single primary target with natural DOM bubbling
 * - Supports discrete 45ms key pulses (respecting heldKeys), continuous hold-key injection
 *   (keyDown / keyUp tracked in heldKeys Set), and instant cleanup (releaseAll)
 * - Dispatches calibrated PointerEvent & MouseEvent tap sequences via document.elementFromPoint
 */
(function () {
  // When matched via <all_urls>, only run in top-level frames on poki.* domains,
  // while remaining active inside all embedded child iframes (window !== window.top)
  if (
    window === window.top &&
    !/poki\.(com|io|gdn|cdn)/i.test(window.location.hostname || '')
  ) {
    return;
  }

  const KEY_MAP = {
    ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38, which: 38 },
    ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, which: 40 },
    ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37, which: 37 },
    ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39, which: 39 },
    Space: { key: ' ', code: 'Space', keyCode: 32, which: 32 },
    ' ': { key: ' ', code: 'Space', keyCode: 32, which: 32 },
    Escape: { key: 'Escape', code: 'Escape', keyCode: 27, which: 27 },
    Enter: { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 },
    h: { key: 'h', code: 'KeyH', keyCode: 72, which: 72 },
    H: { key: 'h', code: 'KeyH', keyCode: 72, which: 72 },
    KeyH: { key: 'h', code: 'KeyH', keyCode: 72, which: 72 },
    c: { key: 'c', code: 'KeyC', keyCode: 67, which: 67 },
    C: { key: 'c', code: 'KeyC', keyCode: 67, which: 67 },
    KeyC: { key: 'c', code: 'KeyC', keyCode: 67, which: 67 },
    w: { key: 'w', code: 'KeyW', keyCode: 87, which: 87 },
    W: { key: 'w', code: 'KeyW', keyCode: 87, which: 87 },
    KeyW: { key: 'w', code: 'KeyW', keyCode: 87, which: 87 },
    a: { key: 'a', code: 'KeyA', keyCode: 65, which: 65 },
    A: { key: 'a', code: 'KeyA', keyCode: 65, which: 65 },
    KeyA: { key: 'a', code: 'KeyA', keyCode: 65, which: 65 },
    s: { key: 's', code: 'KeyS', keyCode: 83, which: 83 },
    S: { key: 's', code: 'KeyS', keyCode: 83, which: 83 },
    KeyS: { key: 's', code: 'KeyS', keyCode: 83, which: 83 },
    d: { key: 'd', code: 'KeyD', keyCode: 68, which: 68 },
    D: { key: 'd', code: 'KeyD', keyCode: 68, which: 68 },
    KeyD: { key: 'd', code: 'KeyD', keyCode: 68, which: 68 },
    r: { key: 'r', code: 'KeyR', keyCode: 82, which: 82 },
    R: { key: 'r', code: 'KeyR', keyCode: 82, which: 82 },
    KeyR: { key: 'r', code: 'KeyR', keyCode: 82, which: 82 }
  };

  // Track currently held keys and re-assert keydown (repeat: true) every 33ms (~30Hz)
  // so pressing a second key (e.g., Space while holding ArrowRight in Level Devil)
  // never causes the game engine to drop the first held key.
  const heldKeysSet = new Set();
  const heldKeys = heldKeysSet;
  const HELD_KEY_REPEAT_INTERVAL_MS = 33;
  let heldKeyRepeatTimer = null;

  // Virtual PC Cursor state (normalized 0.00..1.00 within active game canvas or viewport)
  const virtualCursor = {
    x: 0.5,
    y: 0.5,
    visible: false,
    isLeftDown: false,
    isRightDown: false,
    hideTimer: null,
    el: null
  };

  // Bounded composite deduplication cache so dual delivery (chrome.runtime.onMessage + postMessage)
  // is deduplicated without ever dropping two distinct packets emitted in the same millisecond
  const processedPacketSignatures = new Set();
  const signatureQueue = [];
  const MAX_SIGNATURE_CACHE = 512;

  function isDuplicatePacket(packet) {
    if (packet.type === 'mouseDelta') return false;
    // Only deduplicate packets that carry an explicit seq or timestamp
    if (!packet.seq && !packet.ts) return false;
    const sig = `${packet.seq || ''}|${packet.ts || ''}|${packet.type || ''}|${packet.key || ''}|${packet.action || ''}`;
    if (processedPacketSignatures.has(sig)) {
      return true;
    }
    processedPacketSignatures.add(sig);
    signatureQueue.push(sig);
    if (signatureQueue.length > MAX_SIGNATURE_CACHE) {
      const oldest = signatureQueue.shift();
      processedPacketSignatures.delete(oldest);
    }
    return false;
  }

  /**
   * Recursively finds all <iframe> elements in the current document, including inside open Shadow DOMs.
   */
  function getAllChildIframes(root = document) {
    const results = [];
    if (!root || !root.querySelectorAll) return results;
    const directIframes = root.querySelectorAll('iframe');
    directIframes.forEach((f) => results.push(f));

    const allEls = root.querySelectorAll('*');
    for (let i = 0; i < allEls.length; i++) {
      const sr = allEls[i].shadowRoot;
      if (sr) {
        const nested = getAllChildIframes(sr);
        for (let j = 0; j < nested.length; j++) {
          results.push(nested[j]);
        }
      }
    }
    return results;
  }

  /**
   * Finds the largest visible child <iframe> (the actual game container frame),
   * avoiding 0x0 or 1x1 hidden tracking/analytics/consent iframes so we never steal focus from the game.
   */
  function getPrimaryChildIframe(frames) {
    if (!frames || frames.length === 0) return null;
    let bestFrame = null;
    let maxArea = 0;
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      try {
        const rect = f.getBoundingClientRect();
        const area = rect.width * rect.height;
        if (rect.width >= 150 && rect.height >= 150 && area > maxArea) {
          maxArea = area;
          bestFrame = f;
        }
      } catch (_e) {}
    }
    return bestFrame;
  }

  /**
   * Finds the largest visible <canvas> in this frame (including inside open Shadow DOMs).
   */
  function getPrimaryGameCanvas(root = document) {
    if (!root || !root.querySelectorAll) return null;
    const canvases = Array.from(root.querySelectorAll('canvas'));
    const allEls = root.querySelectorAll('*');
    for (let i = 0; i < allEls.length; i++) {
      if (allEls[i].shadowRoot) {
        canvases.push(...allEls[i].shadowRoot.querySelectorAll('canvas'));
      }
    }
    if (canvases.length === 0) return null;

    let bestCanvas = null;
    let maxArea = 0;

    for (const c of canvases) {
      const rect = c.getBoundingClientRect();
      if (rect.width < 100 || rect.height < 100) continue;
      const area = rect.width * rect.height;
      if (area > maxArea) {
        maxArea = area;
        bestCanvas = c;
      }
    }
    return maxArea >= 10000 ? bestCanvas : null;
  }

  function focusGameCanvas(canvas) {
    try {
      window.focus();
      if (canvas) {
        if (!canvas.hasAttribute('tabindex')) {
          canvas.setAttribute('tabindex', '-1');
        }
        canvas.focus({ preventScroll: true });
      }
    } catch (_e) {}
  }

  function createSyntheticKeyboardEvent(eventType, descriptor, isRepeat = false) {
    const ev = new KeyboardEvent(eventType, {
      key: descriptor.key,
      code: descriptor.code,
      keyCode: descriptor.keyCode,
      which: descriptor.which,
      charCode: eventType === 'keypress' ? descriptor.keyCode : 0,
      repeat: Boolean(isRepeat),
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window
    });
    try {
      Object.defineProperty(ev, 'keyCode', { get: () => descriptor.keyCode });
      Object.defineProperty(ev, 'which', { get: () => descriptor.which });
    } catch (_e) {}
    return ev;
  }

  /**
   * Dispatches a KeyboardEvent inside the active game frame.
   * Only dispatches in frames that actually host a game canvas (or leaf game frames with no child iframes)
   * so parent wrapper frames never interfere. Dispatches with bubbles: true on the primary target
   * (canvas -> document -> window); if no canvas is in the DOM yet, dispatches directly on document/window.
   */
  function fireKeyEventOnPrimaryTarget(eventType, rawKey, isRepeat = false) {
    const canvas = getPrimaryGameCanvas();
    const childFrames = getAllChildIframes();
    const primaryChildFrame = getPrimaryChildIframe(childFrames);

    // If this frame is merely an outer container with a visible game iframe and no game canvas,
    // focus only the primary visible game iframe (never hidden tracking iframes).
    if (!canvas && primaryChildFrame) {
      try {
        primaryChildFrame.focus();
      } catch (_e) {}
      return;
    }

    // Do not fire duplicate top-frame keyboard events when poki.com's outer shell has child iframes
    if (!canvas && window === window.top && childFrames.length > 0) {
      return;
    }

    const descriptor = KEY_MAP[rawKey] || {
      key: rawKey,
      code: rawKey,
      keyCode: 0,
      which: 0
    };

    if (eventType === 'keydown' && !isRepeat) {
      focusGameCanvas(canvas);
    }

    const activeEl =
      document.activeElement &&
      document.activeElement !== document.body &&
      document.activeElement !== document.documentElement &&
      document.activeElement.tagName !== 'IFRAME'
        ? document.activeElement
        : null;

    const primaryTarget =
      canvas || activeEl || document.body || document.documentElement || document || window;

    try {
      const ev = createSyntheticKeyboardEvent(eventType, descriptor, isRepeat);
      primaryTarget.dispatchEvent(ev);
    } catch (_e) {
      try {
        window.dispatchEvent(createSyntheticKeyboardEvent(eventType, descriptor, isRepeat));
      } catch (_err) {}
    }
  }

  function startHeldKeyRepeatLoop() {
    if (heldKeyRepeatTimer !== null) return;
    heldKeyRepeatTimer = setInterval(() => {
      if (heldKeysSet.size === 0) {
        clearInterval(heldKeyRepeatTimer);
        heldKeyRepeatTimer = null;
        return;
      }
      for (const k of heldKeysSet) {
        fireKeyEventOnPrimaryTarget('keydown', k, true);
      }
    }, HELD_KEY_REPEAT_INTERVAL_MS);
  }

  function stopHeldKeyRepeatLoopIfEmpty() {
    if (heldKeysSet.size === 0 && heldKeyRepeatTimer !== null) {
      clearInterval(heldKeyRepeatTimer);
      heldKeyRepeatTimer = null;
    }
  }

  /**
   * 1. Discrete pulse (keydown -> 32ms -> keyup), skipping keyup if key is actively held in heldKeysSet
   */
  function dispatchSyntheticKeyPulse(rawKey) {
    if (!rawKey) return;
    if (!heldKeysSet.has(rawKey)) {
      fireKeyEventOnPrimaryTarget('keydown', rawKey, false);
    }
    setTimeout(() => {
      if (!heldKeysSet.has(rawKey)) {
        fireKeyEventOnPrimaryTarget('keyup', rawKey, false);
      }
    }, 32);
  }

  /**
   * 2. Continuous Hold Key Down (tracks in heldKeysSet and maintains 33ms repeat loop)
   */
  function dispatchKeyDownHold(rawKey) {
    if (!rawKey) return;
    const alreadyHeld = heldKeysSet.has(rawKey);
    heldKeysSet.add(rawKey);
    fireKeyEventOnPrimaryTarget('keydown', rawKey, alreadyHeld);
    startHeldKeyRepeatLoop();
  }

  /**
   * 3. Continuous Hold Key Up
   */
  function dispatchKeyUpHold(rawKey) {
    if (!rawKey) return;
    heldKeysSet.delete(rawKey);
    stopHeldKeyRepeatLoopIfEmpty();
    fireKeyEventOnPrimaryTarget('keyup', rawKey, false);
  }

  /**
   * 4. Release All Currently Held Keys & Mouse Buttons
   */
  function releaseAllHeldKeys() {
    if (heldKeyRepeatTimer !== null) {
      clearInterval(heldKeyRepeatTimer);
      heldKeyRepeatTimer = null;
    }
    if (heldKeysSet.size > 0) {
      const currentlyHeld = Array.from(heldKeysSet);
      heldKeysSet.clear();
      for (const k of currentlyHeld) {
        fireKeyEventOnPrimaryTarget('keyup', k, false);
      }
    }
    if (virtualCursor.isLeftDown) {
      handleMouseActionPacket({ action: 'leftUp' });
    }
    if (virtualCursor.isRightDown) {
      handleMouseActionPacket({ action: 'rightUp' });
    }
  }

  // Automatically release any held keys if frame loses visibility or unloads
  window.addEventListener('pagehide', releaseAllHeldKeys);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      releaseAllHeldKeys();
    }
  });

  // --------------------------------------------------------------------------
  // Virtual PC Cursor (#p2p-virtual-cursor) & Binary Mouse Stream Injector
  // --------------------------------------------------------------------------
  const CURSOR_AUTO_HIDE_MS = 4000;

  function ensureVirtualCursor() {
    const mountRoot = document.body || document.documentElement;
    if (!mountRoot) return null;

    if (virtualCursor.el && document.contains(virtualCursor.el)) {
      return virtualCursor.el;
    }

    let el = document.getElementById('p2p-virtual-cursor');
    if (!el) {
      el = document.createElement('div');
      el.id = 'p2p-virtual-cursor';
      el.style.cssText =
        'position: fixed !important; left: 0 !important; top: 0 !important; width: 24px !important; height: 24px !important; pointer-events: none !important; z-index: 2147483647 !important; display: block !important; opacity: 1 !important; transition: opacity 0.16s ease !important; will-change: transform, opacity !important; filter: drop-shadow(0 0 8px rgba(0, 229, 255, 0.85)) drop-shadow(0 2px 4px rgba(0, 0, 0, 0.9)) !important;';
      el.innerHTML = `
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block !important; width:24px !important; height:24px !important;">
          <path d="M3 2L19.5 11.5L12 13.6L15.5 20.5L12.6 21.8L9.1 14.9L3 19.6V2Z" fill="#FFFFFF" stroke="#00E5FF" stroke-width="2" stroke-linejoin="round"/>
          <circle cx="5.5" cy="5.5" r="1.8" fill="#00E5FF"/>
        </svg>
      `;
      mountRoot.appendChild(el);
    } else if (!document.contains(el)) {
      mountRoot.appendChild(el);
    }
    virtualCursor.el = el;
    return el;
  }

  function revealVirtualCursorAt(clientX, clientY) {
    const el = ensureVirtualCursor();
    if (!el) return;
    const scale = virtualCursor.isLeftDown || virtualCursor.isRightDown ? 0.88 : 1;
    el.style.setProperty('display', 'block', 'important');
    el.style.setProperty('opacity', '1', 'important');
    el.style.setProperty(
      'transform',
      `translate3d(${Math.round(clientX)}px, ${Math.round(clientY)}px, 0) scale(${scale})`,
      'important'
    );
    virtualCursor.visible = true;

    if (virtualCursor.hideTimer) {
      clearTimeout(virtualCursor.hideTimer);
    }
    virtualCursor.hideTimer = setTimeout(() => {
      if (virtualCursor.el) {
        virtualCursor.el.style.setProperty('opacity', '0', 'important');
      }
      virtualCursor.visible = false;
    }, CURSOR_AUTO_HIDE_MS);
  }

  function resolveActiveMouseViewport(packet, isCrossFrameForwarded = false) {
    const canvas = getPrimaryGameCanvas();
    const childFrames = getAllChildIframes();
    const primaryChildFrame = getPrimaryChildIframe(childFrames);

    // If this frame is an outer container hosting a visible child game iframe and no direct >=100x100 canvas,
    // forward the mouse packet directly into the primary child game iframe and let the inner frame render the cursor.
    if (!canvas && primaryChildFrame) {
      try {
        primaryChildFrame.focus();
        if (packet && !isCrossFrameForwarded && primaryChildFrame.contentWindow) {
          primaryChildFrame.contentWindow.postMessage(
            { __pokiToProMouse: true, packet },
            '*'
          );
        }
      } catch (_e) {}
      return null;
    }

    // Skip tiny 0x0 or 1x1 hidden analytics/consent subframes
    if (!canvas && window !== window.top) {
      const vw = window.innerWidth || document.documentElement?.clientWidth || 0;
      const vh = window.innerHeight || document.documentElement?.clientHeight || 0;
      if (vw < 150 || vh < 150) {
        return null;
      }
    }

    let rect = canvas ? canvas.getBoundingClientRect() : null;
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      rect = {
        left: 0,
        top: 0,
        width: window.innerWidth || document.documentElement?.clientWidth || 800,
        height: window.innerHeight || document.documentElement?.clientHeight || 600
      };
    }
    if (rect.width <= 0 || rect.height <= 0) return null;

    return { canvas, rect };
  }

  function getMouseButtonsBitmask() {
    return (virtualCursor.isLeftDown ? 1 : 0) | (virtualCursor.isRightDown ? 2 : 0);
  }

  function defineMovementProps(ev, moveX, moveY) {
    try {
      Object.defineProperty(ev, 'movementX', { value: moveX, configurable: true });
      Object.defineProperty(ev, 'movementY', { value: moveY, configurable: true });
    } catch (_e) {}
    return ev;
  }

  function dispatchMouseAndPointerEvent(target, pointerTypeStr, mouseTypeStr, initObj) {
    if (!target) return;
    const moveX = Number(initObj.movementX) || 0;
    const moveY = Number(initObj.movementY) || 0;
    try {
      if (pointerTypeStr) {
        const pev = defineMovementProps(
          new PointerEvent(pointerTypeStr, {
            ...initObj,
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
            pressure: initObj.buttons ? 0.6 : 0
          }),
          moveX,
          moveY
        );
        target.dispatchEvent(pev);
      }
      if (mouseTypeStr) {
        const mev = defineMovementProps(new MouseEvent(mouseTypeStr, initObj), moveX, moveY);
        target.dispatchEvent(mev);
      }
    } catch (_e) {}
  }

  function handleMouseDeltaPacket(packet, isCrossFrameForwarded = false) {
    const ctx = resolveActiveMouseViewport(packet, isCrossFrameForwarded);
    if (!ctx) return;
    const { canvas, rect } = ctx;

    const dx = Number(packet.dx) || 0;
    const dy = Number(packet.dy) || 0;
    const moveX = Math.round(dx * 2.2);
    const moveY = Math.round(dy * 2.2);

    virtualCursor.x = Math.max(
      0,
      Math.min(1, virtualCursor.x + moveX / Math.max(200, rect.width))
    );
    virtualCursor.y = Math.max(
      0,
      Math.min(1, virtualCursor.y + moveY / Math.max(200, rect.height))
    );

    const clientX = Math.round(rect.left + rect.width * virtualCursor.x);
    const clientY = Math.round(rect.top + rect.height * virtualCursor.y);
    const screenX = (window.screenX || 0) + clientX;
    const screenY = (window.screenY || 0) + clientY;

    revealVirtualCursorAt(clientX, clientY);

    const hitTarget =
      canvas ||
      document.elementFromPoint(clientX, clientY) ||
      document.body ||
      document.documentElement;
    if (!hitTarget) return;

    const buttons = getMouseButtonsBitmask();
    const moveInit = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX,
      clientY,
      screenX,
      screenY,
      movementX: moveX,
      movementY: moveY,
      button: 0,
      buttons
    };

    // Dispatch on both the canvas/target AND document so Unity WebGL Pointer Lock
    // camera look (Blockheads) and standard DOM hover listeners both receive movementX/movementY.
    dispatchMouseAndPointerEvent(hitTarget, 'pointermove', 'mousemove', moveInit);
    if (hitTarget !== document) {
      dispatchMouseAndPointerEvent(document, 'pointermove', 'mousemove', moveInit);
    }
  }

  function handleMouseActionPacket(packet, isCrossFrameForwarded = false) {
    const ctx = resolveActiveMouseViewport(packet, isCrossFrameForwarded);
    if (!ctx) return;
    const { canvas, rect } = ctx;

    const action = String(packet.action || '');
    const clientX = Math.round(rect.left + rect.width * virtualCursor.x);
    const clientY = Math.round(rect.top + rect.height * virtualCursor.y);
    const screenX = (window.screenX || 0) + clientX;
    const screenY = (window.screenY || 0) + clientY;

    revealVirtualCursorAt(clientX, clientY);

    const hitTarget =
      document.elementFromPoint(clientX, clientY) ||
      canvas ||
      document.body ||
      document.documentElement;
    if (!hitTarget) return;

    if (action === 'scrollY') {
      const wheelDeltaY = (Number(packet.deltaY) || 0) * 16;
      try {
        hitTarget.dispatchEvent(
          new WheelEvent('wheel', {
            bubbles: true,
            cancelable: true,
            composed: true,
            view: window,
            clientX,
            clientY,
            screenX,
            screenY,
            deltaY: wheelDeltaY,
            deltaMode: 0
          })
        );
      } catch (_e) {}
      return;
    }

    focusGameCanvas(canvas);

    const baseInit = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX,
      clientY,
      screenX,
      screenY,
      movementX: 0,
      movementY: 0
    };

    const dispatchActionTargets = (pType, mType, evInit) => {
      dispatchMouseAndPointerEvent(hitTarget, pType, mType, evInit);
      if (canvas && hitTarget !== canvas) {
        dispatchMouseAndPointerEvent(canvas, pType, mType, evInit);
      }
    };

    if (action === 'leftDown') {
      virtualCursor.isLeftDown = true;
      revealVirtualCursorAt(clientX, clientY);
      dispatchActionTargets('pointerdown', 'mousedown', {
        ...baseInit,
        button: 0,
        buttons: getMouseButtonsBitmask() || 1
      });
      return;
    }

    if (action === 'leftUp') {
      virtualCursor.isLeftDown = false;
      revealVirtualCursorAt(clientX, clientY);
      const upInit = {
        ...baseInit,
        button: 0,
        buttons: getMouseButtonsBitmask()
      };
      dispatchActionTargets('pointerup', 'mouseup', upInit);
      try {
        hitTarget.dispatchEvent(new MouseEvent('click', upInit));
        if (canvas && hitTarget !== canvas) {
          canvas.dispatchEvent(new MouseEvent('click', upInit));
        }
      } catch (_e) {}
      return;
    }

    if (action === 'leftClick') {
      virtualCursor.isLeftDown = true;
      revealVirtualCursorAt(clientX, clientY);
      dispatchActionTargets('pointerdown', 'mousedown', {
        ...baseInit,
        button: 0,
        buttons: getMouseButtonsBitmask() || 1
      });
      setTimeout(() => {
        virtualCursor.isLeftDown = false;
        revealVirtualCursorAt(clientX, clientY);
        const upTarget = document.elementFromPoint(clientX, clientY) || hitTarget;
        const upInit = {
          ...baseInit,
          button: 0,
          buttons: getMouseButtonsBitmask()
        };
        dispatchMouseAndPointerEvent(upTarget, 'pointerup', 'mouseup', upInit);
        if (canvas && upTarget !== canvas) {
          dispatchMouseAndPointerEvent(canvas, 'pointerup', 'mouseup', upInit);
        }
        try {
          upTarget.dispatchEvent(new MouseEvent('click', upInit));
          if (canvas && upTarget !== canvas) {
            canvas.dispatchEvent(new MouseEvent('click', upInit));
          }
        } catch (_e) {}
      }, 35);
      return;
    }

    if (action === 'rightDown') {
      virtualCursor.isRightDown = true;
      revealVirtualCursorAt(clientX, clientY);
      dispatchActionTargets('pointerdown', 'mousedown', {
        ...baseInit,
        button: 2,
        buttons: getMouseButtonsBitmask() || 2
      });
      return;
    }

    if (action === 'rightUp') {
      virtualCursor.isRightDown = false;
      revealVirtualCursorAt(clientX, clientY);
      const upInit = {
        ...baseInit,
        button: 2,
        buttons: getMouseButtonsBitmask()
      };
      dispatchActionTargets('pointerup', 'mouseup', upInit);
      try {
        hitTarget.dispatchEvent(new MouseEvent('contextmenu', upInit));
        if (canvas && hitTarget !== canvas) {
          canvas.dispatchEvent(new MouseEvent('contextmenu', upInit));
        }
      } catch (_e) {}
      return;
    }

    if (action === 'rightClick') {
      virtualCursor.isRightDown = true;
      revealVirtualCursorAt(clientX, clientY);
      dispatchActionTargets('pointerdown', 'mousedown', {
        ...baseInit,
        button: 2,
        buttons: getMouseButtonsBitmask() || 2
      });
      setTimeout(() => {
        virtualCursor.isRightDown = false;
        revealVirtualCursorAt(clientX, clientY);
        const upTarget = document.elementFromPoint(clientX, clientY) || hitTarget;
        const upInit = {
          ...baseInit,
          button: 2,
          buttons: getMouseButtonsBitmask()
        };
        dispatchMouseAndPointerEvent(upTarget, 'pointerup', 'mouseup', upInit);
        if (canvas && upTarget !== canvas) {
          dispatchMouseAndPointerEvent(canvas, 'pointerup', 'mouseup', upInit);
        }
        try {
          upTarget.dispatchEvent(new MouseEvent('contextmenu', upInit));
          if (canvas && upTarget !== canvas) {
            canvas.dispatchEvent(new MouseEvent('contextmenu', upInit));
          }
        } catch (_e) {}
      }, 35);
    }
  }

  /**
   * Dispatches a calibrated PointerEvent + MouseEvent click sequence at normalized
   * coordinates startTap: { x: 0.50, y: 0.75 }, targeting document.elementFromPoint(clientX, clientY)
   * so both HTML DOM "Play" overlays and WebGL <canvas> buttons receive the tap.
   * Also sends Space/Enter key pulses on startTap for games whose start/retry screens expect keyboard start.
   */
  function dispatchCalibratedStartTap(coords = { x: 0.50, y: 0.75 }) {
    const canvas = getPrimaryGameCanvas();
    const childFrames = getAllChildIframes();
    const primaryChildFrame = getPrimaryChildIframe(childFrames);

    // If this frame is just an outer wrapper with a visible child game iframe and no canvas, focus the game iframe
    if (!canvas && primaryChildFrame) {
      try {
        primaryChildFrame.focus();
      } catch (_e) {}
      return;
    }

    if (!canvas && window === window.top && childFrames.length > 0) {
      return;
    }

    focusGameCanvas(canvas);

    let rect = canvas ? canvas.getBoundingClientRect() : null;
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      if (window === window.top) return;
      rect = {
        left: 0,
        top: 0,
        width: window.innerWidth || document.documentElement?.clientWidth || 800,
        height: window.innerHeight || document.documentElement?.clientHeight || 600
      };
    }
    if (rect.width <= 0 || rect.height <= 0) return;

    const normX = typeof coords.x === 'number' ? coords.x : 0.50;
    const normY = typeof coords.y === 'number' ? coords.y : 0.75;

    const clientX = Math.round(rect.left + rect.width * normX);
    const clientY = Math.round(rect.top + rect.height * normY);
    const screenX = (window.screenX || 0) + clientX;
    const screenY = (window.screenY || 0) + clientY;

    const hitTarget =
      document.elementFromPoint(clientX, clientY) ||
      canvas ||
      document.body ||
      document.documentElement;
    if (!hitTarget) return;

    const commonInit = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX,
      clientY,
      screenX,
      screenY,
      button: 0,
      buttons: 1
    };

    try {
      hitTarget.dispatchEvent(
        new PointerEvent('pointerdown', {
          ...commonInit,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
          pressure: 0.5
        })
      );
      hitTarget.dispatchEvent(new MouseEvent('mousedown', commonInit));

      setTimeout(() => {
        const upTarget = document.elementFromPoint(clientX, clientY) || hitTarget;
        const upInit = { ...commonInit, buttons: 0 };
        upTarget.dispatchEvent(
          new PointerEvent('pointerup', {
            ...upInit,
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
            pressure: 0
          })
        );
        upTarget.dispatchEvent(new MouseEvent('mouseup', upInit));
        upTarget.dispatchEvent(new MouseEvent('click', upInit));
      }, 32);
    } catch (_e) {}
  }

  // 2500ms stale-packet guard (protects against multi-second tab suspension backlogs
  // while never dropping valid packets during WebGL/WASM game initialization)
  const STALE_PACKET_CUTOFF_MS = 2500;

  function processInputPacket(packet) {
    if (!packet || typeof packet !== 'object') return;

    if (isDuplicatePacket(packet)) {
      return;
    }

    // 1. Always forward down to any nested child iframes inside this frame (including Shadow DOMs),
    // but ONLY focus the largest visible primary game iframe so hidden tracking iframes never steal focus.
    const childFrames = getAllChildIframes();
    const primaryChildFrame = getPrimaryChildIframe(childFrames);
    if (primaryChildFrame) {
      try {
        primaryChildFrame.focus();
      } catch (_e) {}
    }
    childFrames.forEach((f) => {
      try {
        if (f.contentWindow) {
          f.contentWindow.postMessage(
            { source: 'POKI_TO_PRO_HOST', type: 'INJECT_GAME_INPUT', packet },
            '*'
          );
        }
      } catch (_e) {}
    });

    // 2. Discard genuinely stale backlogged impulses (> 2500ms old)
    if (
      (packet.type === 'key' || packet.type === 'startTap') &&
      typeof packet.pcRecvTs === 'number' &&
      Date.now() - packet.pcRecvTs > STALE_PACKET_CUTOFF_MS
    ) {
      return;
    }

    if (packet.type === 'key' && packet.key) {
      dispatchSyntheticKeyPulse(packet.key);
    } else if (packet.type === 'keyDown' && packet.key) {
      dispatchKeyDownHold(packet.key);
    } else if (packet.type === 'keyUp' && packet.key) {
      dispatchKeyUpHold(packet.key);
    } else if (packet.type === 'releaseAll') {
      releaseAllHeldKeys();
    } else if (packet.type === 'startTap') {
      dispatchCalibratedStartTap(packet.startTap || { x: 0.50, y: 0.75 });
    } else if (packet.type === 'mouseDelta') {
      handleMouseDeltaPacket(packet);
    } else if (packet.type === 'mouseAction') {
      handleMouseActionPacket(packet);
    }
  }

  // 1. Direct Persistent chrome.runtime.Port Fast Lane ('poki-frame-fast')
  let fastPort = null;

  function connectFrameFastPort() {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.connect) {
      return;
    }
    try {
      fastPort = chrome.runtime.connect({ name: 'poki-frame-fast' });
      fastPort.onMessage.addListener((msg) => {
        if (msg && msg.type === 'INJECT_GAME_INPUT' && msg.packet) {
          processInputPacket(msg.packet);
        }
      });
      fastPort.onDisconnect.addListener(() => {
        fastPort = null;
        setTimeout(connectFrameFastPort, 300);
      });
    } catch (_e) {
      fastPort = null;
    }
  }

  connectFrameFastPort();

  // 2. Fallback message listener from background.js (all_frames)
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === 'INJECT_GAME_INPUT' && msg.packet) {
        processInputPacket(msg.packet);
      }
    });
  }

  // 3. PostMessage relay from parent frame (including __pokiToProMouse direct cross-frame mouse forwarding)
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data) return;
    if (data.__pokiToProMouse && data.packet) {
      if (data.packet.type === 'mouseDelta') {
        handleMouseDeltaPacket(data.packet, true);
      } else if (data.packet.type === 'mouseAction') {
        handleMouseActionPacket(data.packet, true);
      }
      return;
    }
    if (data.source === 'POKI_TO_PRO_HOST' && data.type === 'INJECT_GAME_INPUT') {
      processInputPacket(data.packet);
    }
  });
})();
