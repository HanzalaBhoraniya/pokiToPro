/**
 * Poki to Pro — Top-Frame Content Script (content-top.js)
 * Runs at document_start on poki.com:
 * - Immediately locks html[data-poki-pro-mode="lobby" | "stage"] before paint
 * - Renders the 10-foot Obsidian & Electric Cyan Smart TV Console Launcher on poki.com
 * - Generates a crisp, self-contained inline SVG QR Code for ${SERVER_URL}/controller/?room=${roomCode}
 * - Loads fallback-games.json in 0ms + syncs live games.json in background
 * - Handles D-Pad navigation (UP, DOWN, LEFT, RIGHT, OK) and Fullscreen/Audio unlock
 */
(function () {
  const extApi = globalThis.chrome || globalThis.browser;
  const SERVER_URL =
    (globalThis.POKI_PRO_CONFIG &&
      (globalThis.POKI_PRO_CONFIG.SERVER_URL || globalThis.POKI_PRO_CONFIG.DEFAULT_SERVER_URL)) ||
    'https://pokitopro.onrender.com';

  function isGameStagePath(pathname) {
    return /\/g\/[^/]+/.test(pathname || '');
  }

  // Set data-poki-pro-mode synchronously at document_start to prevent native Poki flash
  const initialIsStage = isGameStagePath(window.location.pathname);
  document.documentElement.setAttribute(
    'data-poki-pro-mode',
    initialIsStage ? 'stage' : 'lobby'
  );

  // --------------------------------------------------------------------------
  // Self-Contained ISO/IEC 18004 QR Code Matrix Generator (Zero External CDNs)
  // Supports Version 1 to 9, ECC Level L (Byte Mode) up to 230 bytes
  // --------------------------------------------------------------------------
  const QRGenerator = (function () {
    // Version capacities (Byte mode, ECC Level L): [totalCodewords, ecCodewordsPerBlock, numBlocks]
    const VERSION_TABLE = [
      null,
      [26, 7, 1],
      [44, 10, 1],
      [70, 15, 1],
      [100, 20, 1],
      [134, 26, 1],
      [172, 18, 2],
      [196, 20, 2],
      [242, 24, 2],
      [292, 30, 2]
    ];
    const ALIGNMENT_POS = [
      null,
      [],
      [6, 18],
      [6, 22],
      [6, 26],
      [6, 30],
      [6, 34],
      [6, 22, 38],
      [6, 24, 42],
      [6, 26, 46]
    ];
    const VERSION_INFO_BITS = {
      7: 0x07c94,
      8: 0x085bc,
      9: 0x09a99
    };

    const EXP = new Uint8Array(512);
    const LOG = new Uint8Array(256);
    (function initGalois() {
      let x = 1;
      for (let i = 0; i < 255; i++) {
        EXP[i] = x;
        LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
      }
      for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
    })();

    function gfMul(a, b) {
      return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
    }

    function getGeneratorPoly(degree) {
      let poly = new Uint8Array([1]);
      for (let i = 0; i < degree; i++) {
        const next = new Uint8Array(poly.length + 1);
        const factor = EXP[i];
        for (let j = 0; j < poly.length; j++) {
          next[j] ^= poly[j];
          next[j + 1] ^= gfMul(poly[j], factor);
        }
        poly = next;
      }
      return poly;
    }

    function computeReedSolomon(data, ecLen) {
      const gen = getGeneratorPoly(ecLen);
      const msg = new Uint8Array(data.length + ecLen);
      msg.set(data, 0);
      for (let i = 0; i < data.length; i++) {
        const coef = msg[i];
        if (coef !== 0) {
          for (let j = 0; j < gen.length; j++) {
            msg[i + j] ^= gfMul(gen[j], coef);
          }
        }
      }
      return msg.slice(data.length);
    }

    function encodeMatrix(text) {
      let bytes = new TextEncoder().encode(text);
      const maxVersion = VERSION_TABLE.length - 1;
      let version = maxVersion;
      for (let v = 1; v <= maxVersion; v++) {
        const [totalCw, ecCw, blocks] = VERSION_TABLE[v];
        const dataCapacity = totalCw - ecCw * blocks - 2;
        if (bytes.length <= dataCapacity) {
          version = v;
          break;
        }
      }

      const [totalCw, ecCw, blocks] = VERSION_TABLE[version];
      const totalDataCw = totalCw - ecCw * blocks;
      const maxByteCapacity = totalDataCw - 2;
      if (bytes.length > maxByteCapacity) {
        bytes = bytes.slice(0, maxByteCapacity);
      }

      // Build bit stream: 0100 (Byte mode) + 8-bit length + bytes + terminator
      const bits = [];
      const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
      };
      pushBits(0b0100, 4);
      pushBits(bytes.length, 8);
      for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
      for (let i = 0; i < 4 && bits.length < totalDataCw * 8; i++) bits.push(0);
      while (bits.length % 8 !== 0) bits.push(0);

      const dataCw = new Uint8Array(totalDataCw);
      const byteCount = Math.min(Math.floor(bits.length / 8), totalDataCw);
      for (let i = 0; i < byteCount; i++) {
        let b = 0;
        for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
        dataCw[i] = b;
      }
      let padToggle = true;
      for (let i = byteCount; i < totalDataCw; i++) {
        dataCw[i] = padToggle ? 0xec : 0x11;
        padToggle = !padToggle;
      }

      // Interleave blocks if blocks > 1
      const blockSize = Math.floor(totalDataCw / blocks);
      const dataBlocks = [];
      const ecBlocks = [];
      for (let b = 0; b < blocks; b++) {
        const slice = dataCw.slice(b * blockSize, (b + 1) * blockSize);
        dataBlocks.push(slice);
        ecBlocks.push(computeReedSolomon(slice, ecCw));
      }

      const finalCodewords = [];
      for (let i = 0; i < blockSize; i++) {
        for (let b = 0; b < blocks; b++) finalCodewords.push(dataBlocks[b][i]);
      }
      for (let i = 0; i < ecCw; i++) {
        for (let b = 0; b < blocks; b++) finalCodewords.push(ecBlocks[b][i]);
      }

      const size = version * 4 + 17;
      const matrix = Array.from({ length: size }, () => new Int8Array(size));
      const reserved = Array.from({ length: size }, () => new Uint8Array(size));

      function setModule(r, c, val, isFunc = true) {
        if (r < 0 || r >= size || c < 0 || c >= size) return;
        matrix[r][c] = val ? 1 : 0;
        if (isFunc) reserved[r][c] = 1;
      }

      function placeFinder(row, col) {
        for (let dr = -1; dr <= 7; dr++) {
          for (let dc = -1; dc <= 7; dc++) {
            const r = row + dr;
            const c = col + dc;
            if (r < 0 || r >= size || c < 0 || c >= size) continue;
            const inOuter =
              (dr >= 0 && dr <= 6 && (dc === 0 || dc === 6)) ||
              (dc >= 0 && dc <= 6 && (dr === 0 || dr === 6));
            const inInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
            setModule(r, c, inOuter || inInner ? 1 : 0, true);
          }
        }
      }

      placeFinder(0, 0);
      placeFinder(0, size - 7);
      placeFinder(size - 7, 0);

      // Alignment patterns
      const align = ALIGNMENT_POS[version];
      for (let i = 0; i < align.length; i++) {
        for (let j = 0; j < align.length; j++) {
          const ar = align[i];
          const ac = align[j];
          if (reserved[ar][ac]) continue;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const dark =
                Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
              setModule(ar + dr, ac + dc, dark ? 1 : 0, true);
            }
          }
        }
      }

      // Timing patterns
      for (let i = 8; i < size - 8; i++) {
        if (!reserved[6][i]) setModule(6, i, i % 2 === 0 ? 1 : 0, true);
        if (!reserved[i][6]) setModule(i, 6, i % 2 === 0 ? 1 : 0, true);
      }

      // Dark module & reserve format info slots
      setModule(size - 8, 8, 1, true);
      for (let i = 0; i < 9; i++) {
        if (i !== 6) {
          reserved[8][i] = 1;
          reserved[i][8] = 1;
        }
      }
      for (let i = 0; i < 8; i++) {
        reserved[8][size - 1 - i] = 1;
        reserved[size - 1 - i][8] = 1;
      }

      // Version information blocks for version >= 7
      if (version >= 7 && VERSION_INFO_BITS[version]) {
        const vBits = VERSION_INFO_BITS[version];
        for (let i = 0; i < 18; i++) {
          const bit = (vBits >> i) & 1;
          const a = Math.floor(i / 3);
          const b = (i % 3) + size - 11;
          setModule(b, a, bit, true);
          setModule(a, b, bit, true);
        }
      }

      // Place data bits in upward/downward 2-column zig-zag
      const allBits = [];
      for (let i = 0; i < finalCodewords.length; i++) {
        for (let b = 7; b >= 0; b--) allBits.push((finalCodewords[i] >> b) & 1);
      }

      let bitIdx = 0;
      let upward = true;
      for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let vert = 0; vert < size; vert++) {
          const r = upward ? size - 1 - vert : vert;
          for (let j = 0; j < 2; j++) {
            const c = right - j;
            if (!reserved[r][c]) {
              const bit = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
              // Apply mask 0: (r + c) % 2 === 0
              const masked = (r + c) % 2 === 0 ? bit ^ 1 : bit;
              matrix[r][c] = masked;
            }
          }
        }
        upward = !upward;
      }

      // Format info for ECC Level L (01) + Mask 0 (000) -> BCH precomputed: 0x77c4
      const formatBits = 0x77c4;
      for (let i = 0; i < 15; i++) {
        const bit = (formatBits >> i) & 1;
        // Around top-left
        if (i < 6) setModule(i, 8, bit, true);
        else if (i === 6) setModule(7, 8, bit, true);
        else if (i === 7) setModule(8, 8, bit, true);
        else if (i === 8) setModule(8, 7, bit, true);
        else setModule(8, 14 - i, bit, true);

        // Split along bottom-left and top-right
        if (i < 8) setModule(8, size - 1 - i, bit, true);
        else setModule(size - 15 + i, 8, bit, true);
      }

      return matrix;
    }

    function toSVG(text) {
      const matrix = encodeMatrix(text);
      const n = matrix.length;
      let pathData = '';
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (matrix[r][c]) {
            pathData += `M${c},${r}h1v1h-1z`;
          }
        }
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path d="${pathData}" fill="#09090B"/></svg>`;
    }

    return { toSVG };
  })();

  // --------------------------------------------------------------------------
  // State & Catalog Loading
  // --------------------------------------------------------------------------
  let gamesCatalog = [];
  let selectedIndex = 0;
  let qrControllerBaseUrl = `${SERVER_URL.replace(/\/+$/, '')}/controller/`;
  let sessionTelemetry = {
    roomCode: '----',
    controllerConnected: false,
    transportMode: 'waking',
    rttMs: null
  };

  async function resolveSmartWifiControllerBaseUrl() {
    const isLocalServer =
      SERVER_URL.includes('localhost') || SERVER_URL.includes('127.0.0.1');
    if (!isLocalServer) {
      qrControllerBaseUrl = `${SERVER_URL.replace(/\/+$/, '')}/controller/`;
      return;
    }

    try {
      const res = await fetch(`${SERVER_URL.replace(/\/+$/, '')}/api/network-info`, {
        cache: 'no-store'
      });
      if (res.ok) {
        const info = await res.json();
        if (info && info.lanIp && info.port) {
          qrControllerBaseUrl = `http://${info.lanIp}:${info.port}/controller/`;
          renderPairingDock();
        }
      }
    } catch (_e) {
      // Keep default SERVER_URL/controller/ fallback
    }
  }

  async function loadGamesCatalog() {
    // 1. Instant 0ms fallback-games.json bundled in extension
    let bundledCatalog = [];
    try {
      const localUrl = extApi.runtime.getURL('data/fallback-games.json');
      const res = await fetch(localUrl);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          bundledCatalog = data;
          gamesCatalog = data;
          renderGameGrid();
        }
      }
    } catch (_e) {}

    // 2. Check extApi.storage.local cache (ignore stale pre-v1.1 caches that still include tomb-of-the-mask)
    try {
      const stored = await extApi.storage.local.get(['cachedGames']);
      if (
        Array.isArray(stored.cachedGames) &&
        stored.cachedGames.length > 0 &&
        !stored.cachedGames.some((g) => g && g.id === 'tomb-of-the-mask')
      ) {
        gamesCatalog = stored.cachedGames;
        renderGameGrid();
      } else if (bundledCatalog.length > 0) {
        extApi.storage.local.set({ cachedGames: bundledCatalog });
      }
    } catch (_e) {}

    // 3. Silent background sync from live server /games.json
    try {
      const liveRes = await fetch(`${SERVER_URL}/games.json`, { cache: 'no-store' });
      if (liveRes.ok) {
        const liveData = await liveRes.json();
        if (
          Array.isArray(liveData) &&
          liveData.length > 0 &&
          !liveData.some((g) => g && g.id === 'tomb-of-the-mask')
        ) {
          gamesCatalog = liveData;
          extApi.storage.local.set({ cachedGames: liveData });
          renderGameGrid();
        }
      }
    } catch (_e) {}
  }

  // --------------------------------------------------------------------------
  // Smart TV Lobby UI Construction
  // --------------------------------------------------------------------------
  function controllerBadgeLabel(controllerType) {
    const t = String(controllerType || '').toLowerCase();
    if (t === 'fps-claw') return 'FPS CLAW';
    if (t === 'jump-duck') return 'JUMP / DUCK';
    if (t === 'gyro-racer') return 'GYRO RACER';
    if (t === 'tilt-swipe') return 'TILT + SWIPE';
    if (t === 'one-button' || t.includes('one-button')) return '1-BTN • SWIPE';
    if (t.includes('swipe')) return 'SWIPE';
    if (t === 'steer-2way') return 'GYRO / ARROWS';
    if (t.includes('gyro') || t.includes('steer')) return 'GYRO';
    return 'D-PAD';
  }

  function mountLobbyUI() {
    hideDisconnectCountdownBanner();
    if (document.documentElement.getAttribute('data-poki-pro-mode') !== 'lobby') {
      document.documentElement.setAttribute('data-poki-pro-mode', 'lobby');
    }
    if (document.getElementById('poki-pro-tv-root')) return;

    const root = document.createElement('div');
    root.id = 'poki-pro-tv-root';
    root.innerHTML = `
      <header class="p2p-tv-header">
        <div class="p2p-brand-lockup">
          <h1 class="p2p-wordmark">POKI TO PRO</h1>
          <span class="p2p-console-badge">CONSOLE MODE</span>
        </div>

        <div class="p2p-pairing-dock" id="p2p-pairing-dock">
          <div class="p2p-qr-frame" id="p2p-qr-frame" aria-label="QR Code to Pair Phone"></div>
          <div class="p2p-dock-meta">
            <span class="p2p-dock-kicker" id="p2p-dock-kicker">SCAN TO PAIR REMOTE</span>
            <div class="p2p-dock-room" id="p2p-dock-room">ROOM: ----</div>
            <div class="p2p-dock-status" id="p2p-dock-status">
              <span class="p2p-status-dot"></span>
              <span id="p2p-dock-status-text">Waking console server...</span>
            </div>
          </div>
        </div>
      </header>

      <section class="p2p-grid-section">
        <div class="p2p-couch-grid" id="p2p-couch-grid"></div>
      </section>

      <footer class="p2p-unlock-gate" id="p2p-unlock-gate">
        <button type="button" class="p2p-unlock-pill" id="p2p-unlock-pill">
          <span>Click anywhere once to unlock <span class="cyan-accent">TV Fullscreen &amp; Audio</span></span>
        </button>
      </footer>
    `;

    document.body.appendChild(root);

    // One-click Fullscreen & Audio unlock gate (uses persistent chrome.windows.update fullscreen
    // via background.js so navigating between Lobby and Game never exits fullscreen)
    const unlockGate = document.getElementById('p2p-unlock-gate');
    const isAlreadyFullscreen =
      Boolean(sessionTelemetry.tvFullscreenActive) ||
      Boolean(document.fullscreenElement || document.webkitFullscreenElement) ||
      window.innerHeight >= window.screen.height - 4;
    if (unlockGate && isAlreadyFullscreen) {
      unlockGate.style.display = 'none';
    }

    const handleUnlockClick = () => {
      extApi.runtime.sendMessage({ type: 'ENTER_TV_FULLSCREEN' }, () => {
        const hasDomFullscreen = Boolean(
          document.fullscreenElement || document.webkitFullscreenElement
        );
        const reqFs =
          document.documentElement.requestFullscreen ||
          document.documentElement.webkitRequestFullscreen;
        if (extApi.runtime.lastError && !hasDomFullscreen && typeof reqFs === 'function') {
          Promise.resolve(reqFs.call(document.documentElement)).catch(() => {});
        }
      });
      if (unlockGate) {
        unlockGate.style.display = 'none';
      }
      window.removeEventListener('click', handleUnlockClick);
    };
    if (!isAlreadyFullscreen) {
      window.addEventListener('click', handleUnlockClick, { once: true });
    }

    resolveSmartWifiControllerBaseUrl();
    renderPairingDock();
    renderGameGrid();
    loadGamesCatalog();
  }

  function renderPairingDock() {
    const dockEl = document.getElementById('p2p-pairing-dock');
    const qrFrameEl = document.getElementById('p2p-qr-frame');
    const kickerEl = document.getElementById('p2p-dock-kicker');
    const roomEl = document.getElementById('p2p-dock-room');
    const statusWrapEl = document.getElementById('p2p-dock-status');
    const statusTextEl = document.getElementById('p2p-dock-status-text');

    if (!dockEl || !roomEl || !statusTextEl) return;

    const code = sessionTelemetry.roomCode || '----';
    roomEl.textContent = `ROOM: ${code}`;

    // Render crisp scannable inline SVG QR code whenever a 4-char code is ready
    if (qrFrameEl && code !== '----') {
      const targetUrl = `${qrControllerBaseUrl}?room=${encodeURIComponent(code)}`;
      if (qrFrameEl.getAttribute('data-url') !== targetUrl) {
        qrFrameEl.innerHTML = QRGenerator.toSVG(targetUrl);
        qrFrameEl.setAttribute('data-url', targetUrl);
      }
    }

    statusWrapEl.classList.remove('status-ready', 'status-p2p', 'status-relay');

    if (sessionTelemetry.controllerConnected) {
      dockEl.classList.add('is-paired');
      if (kickerEl) kickerEl.textContent = 'CONTROLLER PAIRED';
      const ms = formatLiveLatencyMs(sessionTelemetry.rttMs);
      if (sessionTelemetry.transportMode === 'p2p') {
        statusWrapEl.classList.add('status-p2p');
        statusTextEl.textContent = `P2P • ${ms}`;
      } else {
        statusWrapEl.classList.add('status-relay');
        statusTextEl.textContent = `Relay • ${ms}`;
      }
    } else {
      dockEl.classList.remove('is-paired');
      if (kickerEl) kickerEl.textContent = 'SCAN TO PAIR REMOTE';
      if (code !== '----' && sessionTelemetry.transportMode !== 'waking') {
        statusWrapEl.classList.add('status-ready');
        statusTextEl.textContent = 'Ready for Controller';
      } else {
        statusTextEl.textContent = 'Waking console server...';
      }
    }
  }

  function formatLiveLatencyMs(rtt) {
    if (typeof rtt !== 'number' || !Number.isFinite(rtt)) return '--ms';
    if (rtt < 10) {
      return `${rtt.toFixed(1)}ms`;
    }
    return `${Math.round(rtt)}ms`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function resolveGameThumbnailSources(rawThumbnail, gameSlug) {
    const serverBase = SERVER_URL.replace(/\/+$/, '');
    const thumb = String(rawThumbnail || '').trim();
    const assetMatch = thumb.match(/\/?(assets\/games\/[^?#\s]+)/i);
    if (assetMatch && assetMatch[1]) {
      const relPath = assetMatch[1];
      let localUrl = '';
      try {
        localUrl = extApi.runtime.getURL(relPath);
      } catch (_e) {}
      const remoteUrl = `${serverBase}/${relPath}`;
      return {
        primary: localUrl || remoteUrl,
        fallback: localUrl ? remoteUrl : ''
      };
    }
    if (thumb) {
      return { primary: thumb, fallback: '' };
    }
    if (gameSlug) {
      const relPath = `assets/games/${gameSlug}.png`;
      let localUrl = '';
      try {
        localUrl = extApi.runtime.getURL(relPath);
      } catch (_e) {}
      const remoteUrl = `${serverBase}/${relPath}`;
      return {
        primary: localUrl || remoteUrl,
        fallback: localUrl ? remoteUrl : ''
      };
    }
    return { primary: '', fallback: '' };
  }

  let lobbyToastTimer = null;

  function showLobbyToast(message) {
    const root = document.getElementById('poki-pro-tv-root') || document.body;
    if (!root) return;
    let toast = document.getElementById('p2p-lobby-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'p2p-lobby-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      root.appendChild(toast);
    }
    toast.innerHTML = `
      <svg class="p2p-toast-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 3L2.8 19.5A1.5 1.5 0 0 0 4.1 21.75H19.9A1.5 1.5 0 0 0 21.2 19.5L12 3Z" stroke="#F59E0B" stroke-width="2" stroke-linejoin="round"/>
        <path d="M12 9.5V13.75" stroke="#F59E0B" stroke-width="2" stroke-linecap="round"/>
        <circle cx="12" cy="17.25" r="1.15" fill="#F59E0B"/>
      </svg>
      <span>${escapeHtml(message)}</span>
    `;
    toast.classList.add('is-visible');
    if (lobbyToastTimer) clearTimeout(lobbyToastTimer);
    lobbyToastTimer = setTimeout(() => {
      toast.classList.remove('is-visible');
    }, 3400);
  }

  function renderGameGrid() {
    const gridEl = document.getElementById('p2p-couch-grid');
    if (!gridEl) return;

    if (!gamesCatalog.length) return;
    if (selectedIndex >= gamesCatalog.length) {
      selectedIndex = 0;
    }

    gridEl.innerHTML = gamesCatalog
      .map((game, index) => {
        const isSelected = index === selectedIndex;
        const isUnderConstruction =
          game.underConstruction === true || game.status === 'under-construction';
        const safeTitle = escapeHtml(game.title);
        const thumbSources = resolveGameThumbnailSources(game.thumbnail, game.slug || game.id);
        const safeThumb = escapeHtml(thumbSources.primary);
        const safeFallbackThumb = escapeHtml(thumbSources.fallback);
        const safeBadge = isUnderConstruction
          ? 'UNDER CONSTRUCTION'
          : escapeHtml(controllerBadgeLabel(game.controllerType));

        const imgTag = safeThumb
          ? `<img
              class="p2p-card-art ${isUnderConstruction ? 'is-construction-art' : ''}"
              src="${safeThumb}"
              data-fallback-src="${safeFallbackThumb}"
              alt="${safeTitle}"
              referrerpolicy="no-referrer"
            />`
          : '';

        const artMarkup = isUnderConstruction
          ? `
            <div class="p2p-card-fallback">
              <div class="p2p-card-fallback-title">${safeTitle}</div>
            </div>
            ${imgTag}
            <div class="p2p-card-construction" aria-hidden="true">
              <div class="p2p-construction-stripes"></div>
              <div class="p2p-construction-emblem">
                <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M29.4 12.2a7.5 7.5 0 0 0-9.6 9.6l-8.9 8.9a2.8 2.8 0 0 0 4 4l8.9-8.9a7.5 7.5 0 0 0 9.6-9.6l-3.8 3.8-3.9-1-1-3.9 4.7-2.9Z" stroke="#F59E0B" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="rgba(245, 158, 11, 0.16)"/>
                  <path d="M13.5 14.5L19 20M28 29l6.5 6.5" stroke="#F59E0B" stroke-width="2.2" stroke-linecap="round" stroke-opacity="0.7"/>
                </svg>
                <span>UNDER CONSTRUCTION</span>
              </div>
            </div>
          `
          : `
            <div class="p2p-card-fallback">
              <div class="p2p-card-fallback-title">${safeTitle}</div>
            </div>
            ${imgTag}
          `;

        return `
          <article
            class="p2p-game-card ${isSelected ? 'is-selected' : ''} ${isUnderConstruction ? 'is-under-construction' : ''}"
            data-index="${index}"
            role="button"
            tabindex="0"
            aria-label="${safeTitle}${isUnderConstruction ? ' (Under Construction)' : ''}"
          >
            ${artMarkup}
            <div class="p2p-card-scrim"></div>
            <div class="p2p-card-footer" style="z-index:3">
              <span class="p2p-card-title">${safeTitle}</span>
              <span class="p2p-card-badge ${isUnderConstruction ? 'is-construction' : ''}">${safeBadge}</span>
            </div>
          </article>
        `;
      })
      .join('');

    // If local chrome-extension:// asset fails for any reason, automatically retry the Render HTTPS URL
    // before falling back to the Obsidian/Cyan gradient tile.
    const imgs = gridEl.querySelectorAll('.p2p-card-art');
    imgs.forEach((img) => {
      img.addEventListener('error', () => {
        const fallbackSrc = img.getAttribute('data-fallback-src') || '';
        if (fallbackSrc && img.getAttribute('data-fallback-tried') !== '1') {
          img.setAttribute('data-fallback-tried', '1');
          img.src = fallbackSrc;
          return;
        }
        img.style.display = 'none';
      });
    });

    const cards = gridEl.querySelectorAll('.p2p-game-card');
    cards.forEach((card) => {
      card.addEventListener('click', () => {
        const idx = Number(card.getAttribute('data-index')) || 0;
        selectedIndex = idx;
        updateGridSelection();
        launchSelectedGame();
      });
    });
  }

  function scrollSelectedCardIntoView(selectedCard) {
    const rootEl = document.getElementById('poki-pro-tv-root');
    if (!rootEl || !selectedCard) return;

    requestAnimationFrame(() => {
      const cols = 4;
      const currentRow = Math.floor(selectedIndex / cols);
      const lastRow = Math.floor((Math.max(1, gamesCatalog.length) - 1) / cols);

      // Top row: keep the brand header & QR pairing dock framed cleanly at the top
      if (currentRow === 0) {
        rootEl.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      // Last row: scroll cleanly all the way down so the full row & bottom glow have generous breathing room
      if (currentRow === lastRow) {
        const maxScroll = Math.max(0, rootEl.scrollHeight - rootEl.clientHeight);
        rootEl.scrollTo({ top: maxScroll, behavior: 'smooth' });
        return;
      }

      // Middle rows: frame the focused card near the comfortable vertical center
      const rootRect = rootEl.getBoundingClientRect();
      const cardRect = selectedCard.getBoundingClientRect();
      const desiredOffset = (rootRect.height - cardRect.height) * 0.45;
      const targetTop = Math.max(0, rootEl.scrollTop + (cardRect.top - rootRect.top) - desiredOffset);
      rootEl.scrollTo({ top: targetTop, behavior: 'smooth' });
    });
  }

  function updateGridSelection() {
    const gridEl = document.getElementById('p2p-couch-grid');
    if (!gridEl) return;
    const cards = gridEl.querySelectorAll('.p2p-game-card');
    let activeCard = null;
    cards.forEach((card, idx) => {
      if (idx === selectedIndex) {
        card.classList.add('is-selected');
        activeCard = card;
      } else {
        card.classList.remove('is-selected');
      }
    });
    if (activeCard) {
      scrollSelectedCardIntoView(activeCard);
    }
  }

  function handleLobbyNavigation(action) {
    if (!isGameStagePath(window.location.pathname) && !document.getElementById('poki-pro-tv-root')) {
      mountLobbyUI();
    }
    if (!gamesCatalog.length) {
      loadGamesCatalog();
      return;
    }
    if (!document.querySelector('#p2p-couch-grid .p2p-game-card')) {
      renderGameGrid();
    }
    const cols = 4;
    const total = gamesCatalog.length;
    const act = String(action || '').toUpperCase();

    if (act === 'RIGHT') {
      selectedIndex = (selectedIndex + 1) % total;
      updateGridSelection();
    } else if (act === 'LEFT') {
      selectedIndex = (selectedIndex - 1 + total) % total;
      updateGridSelection();
    } else if (act === 'DOWN') {
      const currentRow = Math.floor(selectedIndex / cols);
      const lastRow = Math.floor((total - 1) / cols);
      if (currentRow < lastRow) {
        selectedIndex = Math.min(total - 1, selectedIndex + cols);
        updateGridSelection();
      }
    } else if (act === 'UP') {
      if (selectedIndex - cols >= 0) {
        selectedIndex -= cols;
        updateGridSelection();
      }
    } else if (act === 'OK') {
      launchSelectedGame();
    }
  }

  function launchSelectedGame() {
    const game = gamesCatalog[selectedIndex];
    if (!game) return;
    if (game.underConstruction === true || game.status === 'under-construction') {
      showLobbyToast(
        `${game.title || 'This game'} is currently under construction — coming in a future update!`
      );
      return;
    }
    extApi.runtime.sendMessage({
      type: 'LAUNCH_GAME',
      game
    });
  }

  // Allow keyboard arrows + Enter in Lobby for quick testing
  window.addEventListener('keydown', (e) => {
    if (document.documentElement.getAttribute('data-poki-pro-mode') !== 'lobby') return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      handleLobbyNavigation('RIGHT');
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      handleLobbyNavigation('LEFT');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      handleLobbyNavigation('DOWN');
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      handleLobbyNavigation('UP');
    } else if (e.key === 'Enter') {
      e.preventDefault();
      handleLobbyNavigation('OK');
    }
  });

  // --------------------------------------------------------------------------
  // Theater Stage UI (poki.com/en/g/*)
  // --------------------------------------------------------------------------
  let fadeStageTimer = null;

  function mountStageUI() {
    if (document.getElementById('poki-pro-stage-pill')) return;
    const mountTarget = document.body || document.documentElement;
    if (!mountTarget) return;
    const pill = document.createElement('div');
    pill.id = 'poki-pro-stage-pill';
    pill.innerHTML = `
      <span class="p2p-status-dot" id="poki-pro-stage-dot" style="background:#71717A;box-shadow:none"></span>
      <span id="poki-pro-stage-text">No Controller</span>
    `;
    mountTarget.appendChild(pill);
    updateStagePill();
  }

  function updateStagePill() {
    if (
      !document.getElementById('poki-pro-stage-pill') &&
      (isGameStagePath(window.location.pathname) ||
        document.documentElement.getAttribute('data-poki-pro-mode') === 'stage')
    ) {
      mountStageUI();
    }
    const pill = document.getElementById('poki-pro-stage-pill');
    const dot = document.getElementById('poki-pro-stage-dot');
    const txt = document.getElementById('poki-pro-stage-text');
    if (!pill || !txt) return;

    if (!sessionTelemetry.controllerConnected) {
      pill.style.borderColor = 'rgba(255, 255, 255, 0.16)';
      pill.style.color = '#A1A1AA';
      if (dot) {
        dot.style.background = '#71717A';
        dot.style.boxShadow = 'none';
      }
      txt.textContent = 'No Controller';
    } else if (sessionTelemetry.transportMode === 'p2p') {
      const ms = formatLiveLatencyMs(sessionTelemetry.rttMs);
      pill.style.borderColor = 'rgba(16, 185, 129, 0.45)';
      pill.style.color = '#10B981';
      if (dot) {
        dot.style.background = '#10B981';
        dot.style.boxShadow = '0 0 8px #10B981';
      }
      txt.textContent = `P2P • ${ms}`;
    } else if (sessionTelemetry.transportMode === 'relay') {
      const ms = formatLiveLatencyMs(sessionTelemetry.rttMs);
      pill.style.borderColor = 'rgba(245, 158, 11, 0.45)';
      pill.style.color = '#F59E0B';
      if (dot) {
        dot.style.background = '#F59E0B';
        dot.style.boxShadow = '0 0 8px #F59E0B';
      }
      txt.textContent = `Relay • ${ms}`;
    } else {
      pill.style.borderColor = 'rgba(245, 158, 11, 0.45)';
      pill.style.color = '#F59E0B';
      if (dot) {
        dot.style.background = '#F59E0B';
        dot.style.boxShadow = '0 0 8px #F59E0B';
      }
      txt.textContent = 'Connecting...';
    }

    pill.classList.remove('is-faded');
    if (fadeStageTimer) clearTimeout(fadeStageTimer);
    fadeStageTimer = setTimeout(() => {
      pill.classList.add('is-faded');
    }, 4000);
  }

  function hideDisconnectCountdownBanner() {
    const existing = document.getElementById('poki-pro-disconnect-banner');
    if (existing) {
      existing.remove();
    }
  }

  function updateDisconnectCountdownBanner(remainingSec) {
    const sec = Math.max(0, Math.floor(Number(remainingSec) || 0));
    const isStage =
      isGameStagePath(window.location.pathname) ||
      document.documentElement.getAttribute('data-poki-pro-mode') === 'stage';

    if (sec <= 0 || !isStage) {
      hideDisconnectCountdownBanner();
      return;
    }

    let banner = document.getElementById('poki-pro-disconnect-banner');
    if (!banner && document.body) {
      banner = document.createElement('div');
      banner.id = 'poki-pro-disconnect-banner';
      banner.setAttribute('role', 'status');
      banner.setAttribute('aria-live', 'polite');
      banner.innerHTML = `
        <span class="p2p-disconnect-dot"></span>
        <span id="poki-pro-disconnect-text">Controller Disconnected • Closing game in ${sec}s...</span>
      `;
      document.body.appendChild(banner);
    }

    const textEl = document.getElementById('poki-pro-disconnect-text');
    if (textEl) {
      textEl.textContent = `Controller Disconnected • Closing game in ${sec}s...`;
    }
  }

  // --------------------------------------------------------------------------
  // Top-Frame Virtual Cursor & Input Relay Fallback (active if content-frames.js
  // is not loaded in the top frame yet, e.g. before extension manifest reload)
  // --------------------------------------------------------------------------
  const topFallbackCursor = {
    x: 0.5,
    y: 0.5,
    isLeftDown: false,
    isRightDown: false,
    hideTimer: null
  };

  function ensureTopFallbackCursorEl() {
    const mountRoot = document.documentElement || document.body;
    if (!mountRoot) return null;
    let el = document.getElementById('p2p-virtual-cursor');
    if (!el) {
      el = document.createElement('div');
      el.id = 'p2p-virtual-cursor';
      el.style.cssText =
        'position: fixed !important; left: 0px !important; top: 0px !important; width: 28px !important; height: 28px !important; pointer-events: none !important; z-index: 2147483647 !important; display: block !important; visibility: visible !important; opacity: 1 !important; transition: opacity 0.16s ease !important; will-change: transform, opacity !important; filter: drop-shadow(0 0 8px rgba(0, 229, 255, 0.9)) drop-shadow(0 2px 5px rgba(0, 0, 0, 0.95)) !important;';
      el.innerHTML = `
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block !important; visibility:visible !important; width:28px !important; height:28px !important;">
          <path d="M4 3L22 13.5L13.5 15.8L17.5 23.5L14.2 25L10.2 17.3L4 22.5V3Z" fill="#FFFFFF" stroke="#00E5FF" stroke-width="2.2" stroke-linejoin="round"/>
          <circle cx="6.5" cy="6.5" r="2" fill="#00E5FF"/>
        </svg>
      `;
      mountRoot.appendChild(el);
    } else if (!document.contains(el)) {
      mountRoot.appendChild(el);
    }
    return el;
  }

  function revealTopFallbackCursor(clientX, clientY) {
    const el = ensureTopFallbackCursorEl();
    if (!el) return;
    const scale = topFallbackCursor.isLeftDown || topFallbackCursor.isRightDown ? 0.88 : 1;
    el.style.setProperty('display', 'block', 'important');
    el.style.setProperty('visibility', 'visible', 'important');
    el.style.setProperty('opacity', '1', 'important');
    el.style.setProperty(
      'transform',
      `translate3d(${Math.round(clientX)}px, ${Math.round(clientY)}px, 0) scale(${scale})`,
      'important'
    );
    if (topFallbackCursor.hideTimer) {
      clearTimeout(topFallbackCursor.hideTimer);
    }
    topFallbackCursor.hideTimer = setTimeout(() => {
      const cur = document.getElementById('p2p-virtual-cursor');
      if (cur) cur.style.setProperty('opacity', '0', 'important');
    }, 4000);
  }

  function handleTopFallbackInputPacket(packet) {
    if (window.__POKI_TO_PRO_FRAMES_LOADED__ || !packet || typeof packet !== 'object') {
      return;
    }

    // Forward packet down to any child game iframes
    const iframes = document.querySelectorAll('iframe');
    iframes.forEach((f) => {
      try {
        if (f.contentWindow) {
          f.contentWindow.postMessage(
            { source: 'POKI_TO_PRO_HOST', type: 'INJECT_GAME_INPUT', packet },
            '*'
          );
          if (packet.type === 'mouseDelta' || packet.type === 'mouseAction') {
            f.contentWindow.postMessage({ __pokiToProMouse: true, packet }, '*');
          }
        }
      } catch (_e) {}
    });

    const vw = window.innerWidth || document.documentElement?.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement?.clientHeight || 720;

    if (packet.type === 'mouseDelta') {
      const moveX = Math.round((Number(packet.dx) || 0) * 2.2);
      const moveY = Math.round((Number(packet.dy) || 0) * 2.2);
      topFallbackCursor.x = Math.max(0, Math.min(1, topFallbackCursor.x + moveX / Math.max(200, vw)));
      topFallbackCursor.y = Math.max(0, Math.min(1, topFallbackCursor.y + moveY / Math.max(200, vh)));
      const clientX = Math.round(vw * topFallbackCursor.x);
      const clientY = Math.round(vh * topFallbackCursor.y);
      revealTopFallbackCursor(clientX, clientY);
      return;
    }

    if (packet.type === 'mouseAction') {
      const action = String(packet.action || '');
      const clientX = Math.round(vw * topFallbackCursor.x);
      const clientY = Math.round(vh * topFallbackCursor.y);
      if (action === 'leftDown' || action === 'leftClick') topFallbackCursor.isLeftDown = true;
      if (action === 'leftUp') topFallbackCursor.isLeftDown = false;
      if (action === 'rightDown' || action === 'rightClick') topFallbackCursor.isRightDown = true;
      if (action === 'rightUp') topFallbackCursor.isRightDown = false;
      revealTopFallbackCursor(clientX, clientY);

      const hitTarget = document.elementFromPoint(clientX, clientY);
      if (hitTarget && hitTarget.tagName !== 'IFRAME') {
        const evInit = {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
          clientX,
          clientY,
          button: action.startsWith('right') ? 2 : 0,
          buttons: action.includes('Down') || action.includes('Click') ? 1 : 0
        };
        if (action === 'leftDown') {
          hitTarget.dispatchEvent(new PointerEvent('pointerdown', { ...evInit, pointerId: 1, isPrimary: true }));
          hitTarget.dispatchEvent(new MouseEvent('mousedown', evInit));
        } else if (action === 'leftUp') {
          hitTarget.dispatchEvent(new PointerEvent('pointerup', { ...evInit, pointerId: 1, isPrimary: true }));
          hitTarget.dispatchEvent(new MouseEvent('mouseup', evInit));
          hitTarget.dispatchEvent(new MouseEvent('click', evInit));
        } else if (action === 'leftClick') {
          hitTarget.dispatchEvent(new PointerEvent('pointerdown', { ...evInit, pointerId: 1, isPrimary: true }));
          hitTarget.dispatchEvent(new MouseEvent('mousedown', evInit));
          setTimeout(() => {
            topFallbackCursor.isLeftDown = false;
            revealTopFallbackCursor(clientX, clientY);
            const upInit = { ...evInit, buttons: 0 };
            hitTarget.dispatchEvent(new PointerEvent('pointerup', { ...upInit, pointerId: 1, isPrimary: true }));
            hitTarget.dispatchEvent(new MouseEvent('mouseup', upInit));
            hitTarget.dispatchEvent(new MouseEvent('click', upInit));
          }, 35);
        }
      }
    }
  }

  function applyIncomingTelemetrySession(session) {
    if (!session || typeof session !== 'object') return;
    sessionTelemetry = {
      ...sessionTelemetry,
      ...session
    };
    if (sessionTelemetry.controllerConnected) {
      hideDisconnectCountdownBanner();
    }
    renderPairingDock();
    updateStagePill();
  }

  (function connectTopFallbackFastPort() {
    if (!extApi || !extApi.runtime || !extApi.runtime.connect) {
      return;
    }
    try {
      const port = extApi.runtime.connect({ name: 'poki-frame-fast' });
      port.onMessage.addListener((msg) => {
        if (!msg) return;
        if (msg.type === 'INJECT_GAME_INPUT' && msg.packet) {
          handleTopFallbackInputPacket(msg.packet);
        } else if (msg.type === 'TV_TELEMETRY_UPDATE' && msg.session) {
          applyIncomingTelemetrySession(msg.session);
        }
      });
      port.onDisconnect.addListener(() => {
        setTimeout(connectTopFallbackFastPort, 300);
      });
    } catch (_e) {}
  })();

  // --------------------------------------------------------------------------
  // Message Listener from background.js
  // --------------------------------------------------------------------------
  extApi.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'INJECT_GAME_INPUT' && msg.packet) {
      handleTopFallbackInputPacket(msg.packet);
      return;
    }

    if (msg.type === 'TV_TELEMETRY_UPDATE' && msg.session) {
      applyIncomingTelemetrySession(msg.session);
    }

    if (msg.type === 'DISCONNECT_COUNTDOWN') {
      updateDisconnectCountdownBanner(msg.remainingSec);
    }

    if (msg.type === 'TV_LOBBY_NAV') {
      handleLobbyNavigation(msg.action);
    }
  });

  // --------------------------------------------------------------------------
  // Boot & Register with Background Single-Tab Lock
  // --------------------------------------------------------------------------
  function bootForCurrentDom(attempt = 0) {
    extApi.runtime.sendMessage(
      {
        type: 'REGISTER_POKI_TAB',
        url: window.location.href
      },
      (res) => {
        if (extApi.runtime.lastError || !res) {
          // If background is still waking up, mount UI and retry registration with backoff
          if (initialIsStage) mountStageUI();
          else mountLobbyUI();
          if (attempt < 6) {
            setTimeout(() => {
              bootForCurrentDom(attempt + 1);
            }, 400 * (attempt + 1));
          }
          return;
        }

        if (!res.consoleModeEnabled || !res.allowed) {
          // Restore native Poki page if Console Mode is toggled OFF or locked to another tab
          document.documentElement.removeAttribute('data-poki-pro-mode');
          const existingRoot = document.getElementById('poki-pro-tv-root');
          if (existingRoot) existingRoot.remove();
          const existingPill = document.getElementById('poki-pro-stage-pill');
          if (existingPill) existingPill.remove();
          return;
        }

        if (res.session) {
          sessionTelemetry = {
            ...sessionTelemetry,
            ...res.session
          };
        }

        if (initialIsStage) {
          mountStageUI();
          updateStagePill();
        } else {
          mountLobbyUI();
          renderPairingDock();
        }
      }
    );
  }

  if (document.body) {
    bootForCurrentDom();
  } else {
    document.addEventListener('DOMContentLoaded', bootForCurrentDom, { once: true });
  }
})();
