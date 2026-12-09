/**
 * Poki to Pro — Cross-Origin Game Canvas Input Injector (content-frames.js)
 * Injected with "all_frames": true across poki.com and *.poki-cdn.com iframes.
 * - Locates and focuses the largest visible <canvas> element
 * - Dispatches realistic KeyboardEvent (keydown -> 45ms -> keyup) with key, code, keyCode, which
 * - Dispatches normalized PointerEvent & MouseEvent tap sequences at startTap: { x: 0.50, y: 0.75 }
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
    Enter: { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 }
  };

  let lastProcessedTimestamp = 0;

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
   * Dispatches keydown followed 45ms later by keyup with full legacy keyCode/which properties
   * defined via Object.defineProperty so HTML5/WebGL engines (Unity, Pixi, Phaser, Poki SDK) register it.
   */
  function dispatchSyntheticKey(rawKey) {
    const descriptor = KEY_MAP[rawKey] || {
      key: rawKey,
      code: rawKey,
      keyCode: 0,
      which: 0
    };

    const canvas = getPrimaryGameCanvas();
    if (canvas) {
      focusGameCanvas(canvas);
    }

    const targets = [canvas, document, window].filter(Boolean);

    function fireKeyEvent(eventType) {
      for (const target of targets) {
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
          target.dispatchEvent(ev);
        } catch (_e) {}
      }
    }

    fireKeyEvent('keydown');
    setTimeout(() => {
      fireKeyEvent('keyup');
    }, 45);
  }

  /**
   * Dispatches a calibrated PointerEvent + MouseEvent click sequence on the primary <canvas>
   * at normalized coordinates startTap: { x: 0.50, y: 0.75 }.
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

    const commonInit = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX,
      clientY,
      screenX: clientX,
      screenY: clientY,
      button: 0,
      buttons: 1
    };

    try {
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', {
          ...commonInit,
          pointerId: 1,
          pointerType: 'touch',
          isPrimary: true,
          pressure: 0.5
        })
      );
      canvas.dispatchEvent(new MouseEvent('mousedown', commonInit));

      setTimeout(() => {
        const upInit = { ...commonInit, buttons: 0 };
        canvas.dispatchEvent(
          new PointerEvent('pointerup', {
            ...upInit,
            pointerId: 1,
            pointerType: 'touch',
            isPrimary: true,
            pressure: 0
          })
        );
        canvas.dispatchEvent(new MouseEvent('mouseup', upInit));
        canvas.dispatchEvent(new MouseEvent('click', upInit));
      }, 45);
    } catch (_e) {}
  }

  function processInputPacket(packet) {
    if (!packet || typeof packet !== 'object') return;

    // Deduplicate if delivered via both chrome.runtime.onMessage and window.postMessage
    if (packet.ts && packet.ts === lastProcessedTimestamp) {
      return;
    }
    if (packet.ts) {
      lastProcessedTimestamp = packet.ts;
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
      dispatchSyntheticKey(packet.key);
    } else if (packet.type === 'startTap') {
      dispatchCalibratedStartTap(packet.startTap || { x: 0.50, y: 0.75 });
    }
  }

  // 1. Direct message from background.js (all_frames)
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === 'INJECT_GAME_INPUT' && msg.packet) {
        processInputPacket(msg.packet);
      }
    });
  }

  // 2. PostMessage relay from parent frame
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (data && data.source === 'POKI_TO_PRO_HOST' && data.type === 'INJECT_GAME_INPUT') {
      processInputPacket(data.packet);
    }
  });
})();
