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
    KeyC: { key: 'c', code: 'KeyC', keyCode: 67, which: 67 }
  };

  // Track currently held keys so we avoid duplicate keydown spam and can releaseAll cleanly
  const heldKeys = new Set();

  // Bounded composite deduplication cache so dual delivery (chrome.runtime.onMessage + postMessage)
  // is deduplicated without ever dropping two distinct packets emitted in the same millisecond
  const processedPacketSignatures = new Set();
  const signatureQueue = [];
  const MAX_SIGNATURE_CACHE = 64;

  function isDuplicatePacket(packet) {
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
   * Finds the largest visible <canvas> in this frame.
   */
  function getPrimaryGameCanvas() {
    const canvases = Array.from(document.querySelectorAll('canvas'));
    if (canvases.length === 0) return null;

    let bestCanvas = null;
    let maxArea = 0;

    for (const c of canvases) {
      const rect = c.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (area > maxArea) {
        maxArea = area;
        bestCanvas = c;
      }
    }
    return maxArea >= 4000 ? bestCanvas : null;
  }

  function focusGameCanvas(canvas) {
    if (!canvas) return;
    try {
      if (!canvas.hasAttribute('tabindex')) {
        canvas.setAttribute('tabindex', '-1');
      }
      window.focus();
      canvas.focus({ preventScroll: true });
    } catch (_e) {}
  }

  /**
   * Dispatches a KeyboardEvent on a single primary target (canvas || document.body || document)
   * with bubbles: true so it propagates naturally through canvas -> document -> window once.
   */
  function fireKeyEventOnPrimaryTarget(eventType, rawKey) {
    const descriptor = KEY_MAP[rawKey] || {
      key: rawKey,
      code: rawKey,
      keyCode: 0,
      which: 0
    };

    const canvas = getPrimaryGameCanvas();
    if (canvas && eventType === 'keydown') {
      focusGameCanvas(canvas);
    }

    const primaryTarget = canvas || document.body || document.documentElement || document;

    try {
      const ev = new KeyboardEvent(eventType, {
        key: descriptor.key,
        code: descriptor.code,
        keyCode: descriptor.keyCode,
        which: descriptor.which,
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window
      });
      Object.defineProperty(ev, 'keyCode', { get: () => descriptor.keyCode });
      Object.defineProperty(ev, 'which', { get: () => descriptor.which });
      primaryTarget.dispatchEvent(ev);
    } catch (_e) {}
  }

  /**
   * 1. Discrete 45ms pulse (keydown -> 45ms -> keyup), skipping keyup if key is actively held in heldKeys
   */
  function dispatchSyntheticKeyPulse(rawKey) {
    if (!rawKey) return;
    if (!heldKeys.has(rawKey)) {
      fireKeyEventOnPrimaryTarget('keydown', rawKey);
    }
    setTimeout(() => {
      if (!heldKeys.has(rawKey)) {
        fireKeyEventOnPrimaryTarget('keyup', rawKey);
      }
    }, 45);
  }

  /**
   * 2. Continuous Hold Key Down (avoids duplicate keydown spam if already held)
   */
  function dispatchKeyDownHold(rawKey) {
    if (!rawKey || heldKeys.has(rawKey)) return;
    heldKeys.add(rawKey);
    fireKeyEventOnPrimaryTarget('keydown', rawKey);
  }

  /**
   * 3. Continuous Hold Key Up
   */
  function dispatchKeyUpHold(rawKey) {
    if (!rawKey) return;
    heldKeys.delete(rawKey);
    fireKeyEventOnPrimaryTarget('keyup', rawKey);
  }

  /**
   * 4. Release All Currently Held Keys
   */
  function releaseAllHeldKeys() {
    if (heldKeys.size === 0) return;
    const currentlyHeld = Array.from(heldKeys);
    heldKeys.clear();
    for (const k of currentlyHeld) {
      fireKeyEventOnPrimaryTarget('keyup', k);
    }
  }

  // Automatically release any held keys if frame loses visibility or unloads
  window.addEventListener('pagehide', releaseAllHeldKeys);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      releaseAllHeldKeys();
    }
  });

  /**
   * Dispatches a calibrated PointerEvent + MouseEvent click sequence at normalized
   * coordinates startTap: { x: 0.50, y: 0.75 }, targeting document.elementFromPoint(clientX, clientY)
   * so both HTML DOM "Play" overlays and WebGL <canvas> buttons receive the tap.
   */
  function dispatchCalibratedStartTap(coords = { x: 0.50, y: 0.75 }) {
    const canvas = getPrimaryGameCanvas();
    if (!canvas) return;

    focusGameCanvas(canvas);
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const normX = typeof coords.x === 'number' ? coords.x : 0.50;
    const normY = typeof coords.y === 'number' ? coords.y : 0.75;

    const clientX = Math.round(rect.left + rect.width * normX);
    const clientY = Math.round(rect.top + rect.height * normY);
    const screenX = (window.screenX || 0) + clientX;
    const screenY = (window.screenY || 0) + clientY;

    const hitTarget = document.elementFromPoint(clientX, clientY) || canvas;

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
          pointerType: 'touch',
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
            pointerType: 'touch',
            isPrimary: true,
            pressure: 0
          })
        );
        upTarget.dispatchEvent(new MouseEvent('mouseup', upInit));
        upTarget.dispatchEvent(new MouseEvent('click', upInit));
      }, 45);
    } catch (_e) {}
  }

  const STALE_PACKET_CUTOFF_MS = 25;

  function processInputPacket(packet) {
    if (!packet || typeof packet !== 'object') return;

    if (isDuplicatePacket(packet)) {
      return;
    }

    // 25ms Stale-Packet Cutoff: if a WebGL GC stall delayed a discrete key pulse or startTap
    // impulse by more than 25ms after PC arrival, discard it immediately rather than firing a late ghost turn.
    if (
      (packet.type === 'key' || packet.type === 'startTap') &&
      typeof packet.pcRecvTs === 'number' &&
      Date.now() - packet.pcRecvTs > STALE_PACKET_CUTOFF_MS
    ) {
      return;
    }

    // Forward down to any nested child iframes inside this frame
    const childFrames = document.querySelectorAll('iframe');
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

  // 3. PostMessage relay from parent frame
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (data && data.source === 'POKI_TO_PRO_HOST' && data.type === 'INJECT_GAME_INPUT') {
      processInputPacket(data.packet);
    }
  });
})();
