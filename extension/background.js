/**
 * Poki to Pro — Manifest V3 Background Service Worker
 * - Zero-Popup Toolbar Click: Focuses existing locked poki.com tab or opens https://poki.com; toggles Console Mode ON/OFF
 * - Single-Tab Lock & Persistence: Persists lockedTabId and hostSessionState in chrome.storage.session across MV3 SW restarts
 * - Offscreen WebRTC Lifecycle: Ensures offscreen.html stays alive across navigations and syncs telemetry on wake
 * - Message Hub: Routes WebRTC/Relay inputs (nav, key, keyDown, keyUp, releaseAll, startTap, command) when consoleModeEnabled is true
 */
importScripts('config.js');

const extApi = globalThis.chrome || globalThis.browser;
const DEFAULT_SERVER_URL =
  (globalThis.POKI_PRO_CONFIG &&
    (globalThis.POKI_PRO_CONFIG.DEFAULT_SERVER_URL || globalThis.POKI_PRO_CONFIG.SERVER_URL)) ||
  'https://pokitopro.onrender.com';

const OFFSCREEN_URL = 'offscreen.html';
let lockedTabId = null;
let consoleModeEnabled = true;
let creatingOffscreenPromise = null;
let bgSeqCounter = 0;

// Persistent Fast-Lane Ports (offscreenPort <-> background <-> lockedFramePort)
let offscreenPort = null;
let lockedFramePort = null;
const activeFramePorts = new Set();

function syncLockedFramePortReference() {
  lockedFramePort = null;
  for (const port of activeFramePorts) {
    if (lockedTabId !== null && port._tabId === lockedTabId) {
      lockedFramePort = port;
    }
  }
}

/**
 * Pipes a gameplay input message directly in memory over active 'poki-frame-fast'
 * Port(s) for targetTabId, and also sends via chrome.tabs.sendMessage if no sub-frame
 * port (frameId > 0) received the packet directly (deduplicated in O(1) by content-frames.js).
 */
function postFastGameInput(targetTabId, messageObj) {
  if (targetTabId === null) return;

  let deliveredToAnyPort = false;
  let deliveredToTopFrame = false;
  for (const port of activeFramePorts) {
    if (port._tabId === targetTabId) {
      try {
        port.postMessage(messageObj);
        deliveredToAnyPort = true;
        if (port._frameId === 0) {
          deliveredToTopFrame = true;
        }
      } catch (_e) {
        activeFramePorts.delete(port);
      }
    }
  }

  if (!deliveredToAnyPort && lockedFramePort && lockedFramePort._tabId === targetTabId) {
    try {
      lockedFramePort.postMessage(messageObj);
      deliveredToAnyPort = true;
      if (lockedFramePort._frameId === 0) {
        deliveredToTopFrame = true;
      }
    } catch (_e) {
      lockedFramePort = null;
    }
  }

  // Always fall back to extApi.tabs.sendMessage if the top frame (frameId === 0) did not receive via Port
  if (!deliveredToAnyPort || !deliveredToTopFrame) {
    extApi.tabs.sendMessage(targetTabId, messageObj).catch(() => {});
  }
}

extApi.runtime.onConnect.addListener((port) => {
  if (!port) return;

  if (port.name === 'poki-offscreen-fast') {
    offscreenPort = port;
    port.onMessage.addListener((msg) => {
      if (!msg) return;
      if (msg.type === 'CONTROLLER_INPUT' && msg.packet) {
        handleControllerInputPacket(msg.packet);
      } else if (msg.type === 'OFFSCREEN_TELEMETRY') {
        handleOffscreenTelemetryMessage(msg);
      } else if (msg.type === 'CONTROLLER_CONNECTION_CHANGED') {
        initReadyPromise.then(() => {
          handleControllerConnectionChanged(Boolean(msg.connected));
        });
      }
    });
    port.onDisconnect.addListener(() => {
      if (offscreenPort === port) {
        offscreenPort = null;
      }
    });
    return;
  }

  if (port.name === 'poki-frame-fast') {
    const senderTab = port.sender && port.sender.tab ? port.sender.tab : null;
    const tabId = senderTab ? senderTab.id : null;
    const tabUrl = (senderTab && senderTab.url) || (port.sender && port.sender.url) || '';
    if (tabId === null || (!isPokiUrl(tabUrl) && tabId !== lockedTabId)) {
      try {
        port.disconnect();
      } catch (_e) {}
      return;
    }
    if (lockedTabId === null && isPokiUrl(tabUrl)) {
      lockedTabId = tabId;
    }
    const frameId =
      port.sender && typeof port.sender.frameId === 'number' ? port.sender.frameId : 0;
    port._tabId = tabId;
    port._frameId = frameId;
    activeFramePorts.add(port);
    if (lockedTabId === null || tabId === lockedTabId) {
      lockedFramePort = port;
    }
    port.onDisconnect.addListener(() => {
      activeFramePorts.delete(port);
      if (lockedFramePort === port) {
        syncLockedFramePortReference();
      }
    });
  }
});

// Cached telemetry & room state from offscreen document (persisted in chrome.storage.session)
let hostSessionState = {
  roomCode: '----',
  controllerConnected: false,
  transportMode: 'waking', // 'waking' | 'ready' | 'p2p' | 'relay'
  rttMs: null,
  mode: 'lobby', // 'lobby' | 'playing'
  muted: false,
  game: null,
  lobbyUrl: 'https://poki.com/',
  tvFullscreenActive: false
};

const sessionStore =
  (extApi && extApi.storage && extApi.storage.session) ||
  extApi.storage.local;

async function persistSessionState() {
  try {
    await sessionStore.set({
      lockedTabId,
      hostSessionState
    });
  } catch (_e) {}
}

async function restoreSessionState() {
  try {
    const data = await sessionStore.get(['lockedTabId', 'hostSessionState']);
    if (typeof data.lockedTabId === 'number') {
      lockedTabId = data.lockedTabId;
      syncLockedFramePortReference();
    }
    if (data.hostSessionState && typeof data.hostSessionState === 'object') {
      hostSessionState = {
        ...hostSessionState,
        ...data.hostSessionState
      };
    }
  } catch (_e) {}
}

/**
 * Put the browser window hosting targetTabId into persistent OS-level fullscreen
 * via chrome.windows.update({ state: 'fullscreen' }). Unlike DOM element
 * requestFullscreen(), window-level fullscreen NEVER exits when navigating
 * between poki.com and poki.com/en/g/*.
 */
async function ensureWindowFullscreen(targetTabId = lockedTabId) {
  if (!targetTabId) return;
  try {
    const tab = await chrome.tabs.get(targetTabId);
    if (tab && typeof tab.windowId === 'number') {
      hostSessionState.tvFullscreenActive = true;
      persistSessionState();
      await chrome.windows.update(tab.windowId, { state: 'fullscreen' });
    }
  } catch (_e) {}
}

// ----------------------------------------------------------------------------
// 1. Initialization & Badge State
// ----------------------------------------------------------------------------
async function initConsoleState() {
  try {
    await restoreSessionState();
    const stored = await chrome.storage.local.get(['consoleModeEnabled']);
    if (typeof stored.consoleModeEnabled === 'boolean') {
      consoleModeEnabled = stored.consoleModeEnabled;
    } else {
      consoleModeEnabled = true;
      await chrome.storage.local.set({ consoleModeEnabled: true });
    }
    updateToolbarBadge();
    if (consoleModeEnabled) {
      await ensureOffscreenDocument();
      syncLiveGamesCatalog();
    }
  } catch (err) {
    console.warn('[Background] Init error:', err);
  }
}

function updateToolbarBadge(targetTabId = null) {
  const text = consoleModeEnabled ? 'ON' : 'OFF';
  const color = consoleModeEnabled ? '#00E5FF' : '#71717A';
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
  if (targetTabId) {
    chrome.action.setBadgeText({ tabId: targetTabId, text });
    chrome.action.setBadgeBackgroundColor({ tabId: targetTabId, color });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  initConsoleState();
});

chrome.runtime.onStartup.addListener(() => {
  initConsoleState();
});

let isInitReady = false;
const initReadyPromise = initConsoleState().finally(() => {
  isInitReady = true;
});

// ----------------------------------------------------------------------------
// 2. Background Live games.json Sync & Game URL Slug Resolver
// ----------------------------------------------------------------------------
let knownGamesCatalog = [];

async function loadBundledGamesCatalog() {
  try {
    const localUrl = chrome.runtime.getURL('data/fallback-games.json');
    const res = await fetch(localUrl);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        knownGamesCatalog = data;
      }
    }
  } catch (_e) {}

  try {
    const stored = await chrome.storage.local.get(['cachedGames']);
    if (Array.isArray(stored.cachedGames) && stored.cachedGames.length > 0) {
      knownGamesCatalog = stored.cachedGames;
    }
  } catch (_e) {}
}

loadBundledGamesCatalog();

function resolveGameForUrl(urlStr, fallbackGame = null) {
  if (!urlStr) return fallbackGame;
  try {
    const u = new URL(urlStr);
    const match = u.pathname.match(/\/g\/([^/?#]+)/);
    if (!match || !match[1]) return fallbackGame;
    const slug = match[1].toLowerCase();

    if (
      fallbackGame &&
      (String(fallbackGame.slug || '').toLowerCase() === slug ||
        String(fallbackGame.url || '').toLowerCase().includes(`/g/${slug}`))
    ) {
      return fallbackGame;
    }

    const found = knownGamesCatalog.find(
      (g) =>
        String(g.slug || '').toLowerCase() === slug ||
        String(g.id || '').toLowerCase() === slug ||
        String(g.url || '').toLowerCase().includes(`/g/${slug}`)
    );
    if (found) return found;

    // Synthesize a clean default dpad game config for unknown /g/<slug> URLs
    // so navigating away from an old game never inherits a stale controller profile
    return {
      id: slug,
      slug,
      title: slug.replace(/-/g, ' ').toUpperCase(),
      url: urlStr,
      controllerType: 'dpad',
      holdMode: true,
      startTap: { x: 0.5, y: 0.75 },
      keys: {
        up: 'ArrowUp',
        down: 'ArrowDown',
        left: 'ArrowLeft',
        right: 'ArrowRight',
        action: 'Space'
      }
    };
  } catch (_e) {}
  return fallbackGame;
}

async function syncLiveGamesCatalog() {
  await loadBundledGamesCatalog();
  const serverUrl =
    (globalThis.POKI_PRO_CONFIG && globalThis.POKI_PRO_CONFIG.SERVER_URL) ||
    DEFAULT_SERVER_URL;
  try {
    const res = await fetch(`${serverUrl}/games.json`, { cache: 'no-store' });
    if (res.ok) {
      const games = await res.json();
      if (Array.isArray(games) && games.length > 0) {
        knownGamesCatalog = games;
        await extApi.storage.local.set({ cachedGames: games });
      }
    }
  } catch (_err) {
    // Silent fallback to extension/data/fallback-games.json during cold starts
  }
}

// ----------------------------------------------------------------------------
// 3. MV3 Offscreen Document Lifecycle
// ----------------------------------------------------------------------------
async function ensureOffscreenDocument() {
  try {
    if (!extApi || !extApi.offscreen || !extApi.offscreen.createDocument) {
      return;
    }

    const offscreenFullUrl = extApi.runtime.getURL(OFFSCREEN_URL);
    if (typeof extApi.runtime.getContexts === 'function') {
      const existingContexts = await extApi.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [offscreenFullUrl]
      });
      if (existingContexts.length > 0) {
        extApi.runtime
          .sendMessage({
            target: 'offscreen',
            type: 'REQUEST_OFFSCREEN_TELEMETRY'
          })
          .catch(() => {});
        return;
      }
    } else if (
      typeof clients !== 'undefined' &&
      clients &&
      typeof clients.matchAll === 'function'
    ) {
      const matchedClients = await clients.matchAll();
      if (matchedClients.some((c) => c && c.url === offscreenFullUrl)) {
        extApi.runtime
          .sendMessage({
            target: 'offscreen',
            type: 'REQUEST_OFFSCREEN_TELEMETRY'
          })
          .catch(() => {});
        return;
      }
    }

    if (creatingOffscreenPromise) {
      await creatingOffscreenPromise;
      return;
    }

    creatingOffscreenPromise = extApi.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['WEB_RTC', 'BLOBS'],
      justification:
        'Persistent WebRTC P2P data channel and Socket.IO signaling across Poki.com page navigations'
    });
    await creatingOffscreenPromise;
  } catch (err) {
    if (!String(err?.message || '').includes('Only a single offscreen')) {
      console.warn('[Background] Offscreen creation warning:', err);
    } else {
      extApi.runtime
        .sendMessage({
          target: 'offscreen',
          type: 'REQUEST_OFFSCREEN_TELEMETRY'
        })
        .catch(() => {});
    }
  } finally {
    creatingOffscreenPromise = null;
  }
}

// ----------------------------------------------------------------------------
// 4. Zero-Popup Toolbar Action Click & Single-Tab Lock
// ----------------------------------------------------------------------------
function isPokiUrl(urlStr) {
  if (!urlStr) return false;
  try {
    const u = new URL(urlStr);
    return u.hostname === 'poki.com' || u.hostname.endsWith('.poki.com');
  } catch (_e) {
    return false;
  }
}

function isPokiGameUrl(urlStr) {
  if (!isPokiUrl(urlStr)) return false;
  try {
    const u = new URL(urlStr);
    return /\/g\/[^/]+/.test(u.pathname);
  } catch (_e) {
    return false;
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  await initReadyPromise;

  if (!tab || !isPokiUrl(tab.url)) {
    const wasConsoleModeEnabled = consoleModeEnabled;
    consoleModeEnabled = true;
    await chrome.storage.local.set({ consoleModeEnabled: true });
    updateToolbarBadge();
    await ensureOffscreenDocument();

    if (lockedTabId !== null) {
      try {
        const existingLocked = await chrome.tabs.get(lockedTabId);
        if (existingLocked && isPokiUrl(existingLocked.url)) {
          await chrome.tabs.update(existingLocked.id, { active: true });
          if (existingLocked.windowId) {
            await chrome.windows.update(existingLocked.windowId, { focused: true });
          }
          if (!wasConsoleModeEnabled) {
            chrome.tabs.reload(existingLocked.id);
          }
          return;
        }
      } catch (_e) {
        lockedTabId = null;
      }
    }

    const pokiTabs = await chrome.tabs.query({
      url: ['https://poki.com/*', 'https://*.poki.com/*']
    });
    if (pokiTabs.length > 0) {
      lockedTabId = pokiTabs[0].id;
      syncLockedFramePortReference();
      await persistSessionState();
      await chrome.tabs.update(pokiTabs[0].id, { active: true });
      if (pokiTabs[0].windowId) {
        await chrome.windows.update(pokiTabs[0].windowId, { focused: true });
      }
      if (!wasConsoleModeEnabled) {
        chrome.tabs.reload(pokiTabs[0].id);
      }
      return;
    }

    const newTab = await chrome.tabs.create({ url: 'https://poki.com/' });
    lockedTabId = newTab.id;
    syncLockedFramePortReference();
    await persistSessionState();
    return;
  }

  // Toggle Console Mode ON / OFF when already on poki.com
  consoleModeEnabled = !consoleModeEnabled;
  await chrome.storage.local.set({ consoleModeEnabled });
  updateToolbarBadge(tab.id);

  if (consoleModeEnabled) {
    lockedTabId = tab.id;
    syncLockedFramePortReference();
    await persistSessionState();
    await ensureOffscreenDocument();
  } else {
    hostSessionState.tvFullscreenActive = false;
    await persistSessionState();
    sendReleaseAllToLockedTab(tab.id);
    if (typeof tab.windowId === 'number') {
      chrome.windows.update(tab.windowId, { state: 'maximized' }).catch(() => {});
    }
  }

  chrome.tabs.reload(tab.id);
});

// ----------------------------------------------------------------------------
// 4B. 15-Second Auto-Return to TV Lobby on Prolonged Controller Disconnect
// ----------------------------------------------------------------------------
const DISCONNECT_GRACE_SECONDS = 15;
let disconnectGraceTimer = null;
let disconnectRemainingSec = 0;

function broadcastDisconnectCountdown(remainingSec, tabId = lockedTabId) {
  if (tabId === null) return;
  chrome.tabs
    .sendMessage(tabId, {
      type: 'DISCONNECT_COUNTDOWN',
      remainingSec: Math.max(0, Math.floor(Number(remainingSec) || 0))
    })
    .catch(() => {});
}

function clearDisconnectGraceTimer(notifyTab = true) {
  if (disconnectGraceTimer !== null) {
    clearInterval(disconnectGraceTimer);
    disconnectGraceTimer = null;
  }
  const hadActiveCountdown = disconnectRemainingSec > 0;
  disconnectRemainingSec = 0;
  if (notifyTab && (hadActiveCountdown || lockedTabId !== null)) {
    broadcastDisconnectCountdown(0, lockedTabId);
  }
}

function handleControllerConnectionChanged(connected) {
  const isConnected = Boolean(connected);
  hostSessionState.controllerConnected = isConnected;
  if (!isConnected) {
    hostSessionState.rttMs = null;
    if (hostSessionState.transportMode === 'p2p' || hostSessionState.transportMode === 'relay') {
      hostSessionState.transportMode = 'ready';
    }
  }
  persistSessionState();

  if (lockedTabId !== null) {
    const payload = {
      type: 'TV_TELEMETRY_UPDATE',
      session: hostSessionState
    };
    for (const port of activeFramePorts) {
      if (port._tabId === lockedTabId) {
        try {
          port.postMessage(payload);
        } catch (_e) {}
      }
    }
    extApi.tabs.sendMessage(lockedTabId, payload).catch(() => {});
  }

  // Cancel countdown immediately when controller reconnects
  if (isConnected) {
    clearDisconnectGraceTimer(true);
    return;
  }

  // Start 15-second countdown if disconnected while a game is actively running
  if (hostSessionState.mode === 'playing' && lockedTabId !== null) {
    // Immediately release all held movement keys so no key gets stuck while offline
    sendReleaseAllToLockedTab(lockedTabId);

    if (disconnectGraceTimer !== null) {
      return;
    }

    disconnectRemainingSec = DISCONNECT_GRACE_SECONDS;
    broadcastDisconnectCountdown(disconnectRemainingSec, lockedTabId);

    disconnectGraceTimer = setInterval(async () => {
      if (
        hostSessionState.controllerConnected ||
        hostSessionState.mode !== 'playing' ||
        lockedTabId === null
      ) {
        clearDisconnectGraceTimer(true);
        return;
      }

      disconnectRemainingSec -= 1;

      if (disconnectRemainingSec > 0) {
        broadcastDisconnectCountdown(disconnectRemainingSec, lockedTabId);
        return;
      }

      // 15-second countdown reached 0 while still disconnected in 'playing' mode:
      // Release keys, reset state to lobby, and navigate PC screen back to https://poki.com/
      const targetTabId = lockedTabId;
      clearDisconnectGraceTimer(true);
      sendReleaseAllToLockedTab(targetTabId);
      hostSessionState.mode = 'lobby';
      hostSessionState.game = null;
      updateOffscreenState({ mode: 'lobby', game: null });
      await ensureWindowFullscreen(targetTabId);
      chrome.tabs.update(targetTabId, { url: 'https://poki.com/' }).catch(() => {});
    }, 1000);
  }
}

// Clean up Single-Tab Lock if the locked tab is closed
chrome.tabs.onRemoved.addListener(async (tabId) => {
  await initReadyPromise;
  if (tabId === lockedTabId) {
    clearDisconnectGraceTimer(false);
    lockedTabId = null;
    syncLockedFramePortReference();
    hostSessionState.tvFullscreenActive = false;
    updateOffscreenState({ mode: 'lobby', game: null });
    await persistSessionState();
  }
});

function sendReleaseAllToLockedTab(tabId = lockedTabId) {
  if (tabId === null) return;
  const now = Date.now();
  postFastGameInput(tabId, {
    type: 'INJECT_GAME_INPUT',
    packet: { type: 'releaseAll', seq: ++bgSeqCounter, ts: now, pcRecvTs: now }
  });
}

// Detect navigation between Poki Lobby, Playing stage, or leaving Poki on the locked tab
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  await initReadyPromise;
  if (tabId !== lockedTabId) return;

  if (changeInfo.status === 'loading') {
    sendReleaseAllToLockedTab(tabId);
  }

  if (changeInfo.url || changeInfo.status === 'complete') {
    const currentUrl = changeInfo.url || tab.url || '';
    if (!currentUrl) return;

    if (!isPokiUrl(currentUrl)) {
      clearDisconnectGraceTimer(false);
      lockedTabId = null;
      syncLockedFramePortReference();
      updateOffscreenState({ mode: 'lobby', game: null });
      await persistSessionState();
      return;
    }

    const playing = isPokiGameUrl(currentUrl);
    if (!playing) {
      clearDisconnectGraceTimer(true);
      hostSessionState.lobbyUrl = currentUrl;
    }

    if (hostSessionState.tvFullscreenActive && typeof tab.windowId === 'number') {
      chrome.windows.update(tab.windowId, { state: 'fullscreen' }).catch(() => {});
    }

    const nextMode = playing ? 'playing' : 'lobby';
    const nextGame = playing ? resolveGameForUrl(currentUrl, hostSessionState.game) : null;
    if (
      hostSessionState.mode !== nextMode ||
      (playing && nextGame && hostSessionState.game?.id !== nextGame.id)
    ) {
      hostSessionState.mode = nextMode;
      hostSessionState.game = nextGame;
      updateOffscreenState({
        mode: nextMode,
        game: nextGame,
        muted: Boolean(tab.mutedInfo?.muted)
      });
      await persistSessionState();
    }
  }
});

function updateOffscreenState(partialState) {
  hostSessionState = {
    ...hostSessionState,
    ...partialState
  };
  persistSessionState();
  chrome.runtime
    .sendMessage({
      target: 'offscreen',
      type: 'HOST_STATE_SYNC',
      state: {
        mode: hostSessionState.mode,
        muted: hostSessionState.muted,
        game: hostSessionState.game
      }
    })
    .catch(() => {});
}

function activateLockedTabSession(senderTabId, senderTab, msgUrl) {
  lockedTabId = senderTabId;
  syncLockedFramePortReference();
  // Prefer msgUrl (window.location.href from content script at document_start) over potentially stale senderTab.url
  const effectiveUrl = msgUrl || (senderTab && senderTab.url) || '';
  const inGame = isPokiGameUrl(effectiveUrl);
  if (!inGame && isPokiUrl(effectiveUrl)) {
    clearDisconnectGraceTimer(false);
    hostSessionState.lobbyUrl = effectiveUrl;
  }
  hostSessionState.mode = inGame ? 'playing' : 'lobby';
  if (inGame) {
    hostSessionState.game = resolveGameForUrl(effectiveUrl, hostSessionState.game);
  } else {
    hostSessionState.game = null;
  }
  hostSessionState.muted = Boolean(senderTab && senderTab.mutedInfo?.muted);
  persistSessionState();

  ensureOffscreenDocument().then(() => {
    updateOffscreenState({
      mode: hostSessionState.mode,
      muted: hostSessionState.muted,
      game: hostSessionState.game
    });
    chrome.runtime
      .sendMessage({
        target: 'offscreen',
        type: 'REQUEST_OFFSCREEN_TELEMETRY'
      })
      .catch(() => {});
  });

  return {
    allowed: true,
    consoleModeEnabled,
    lockedTabId,
    session: hostSessionState,
    serverUrl:
      (globalThis.POKI_PRO_CONFIG && globalThis.POKI_PRO_CONFIG.SERVER_URL) ||
      DEFAULT_SERVER_URL
  };
}

function handleOffscreenTelemetryMessage(msg) {
  initReadyPromise.then(() => {
    const prevConnected = Boolean(hostSessionState.controllerConnected);
    const prevRoom = hostSessionState.roomCode;
    const prevMode = hostSessionState.transportMode;
    const nextConnected =
      typeof msg.controllerConnected === 'boolean'
        ? msg.controllerConnected
        : prevConnected;

    hostSessionState = {
      ...hostSessionState,
      roomCode: msg.roomCode || hostSessionState.roomCode,
      controllerConnected: nextConnected,
      transportMode: msg.transportMode || hostSessionState.transportMode,
      rttMs: !nextConnected
        ? null
        : typeof msg.rttMs === 'number'
          ? msg.rttMs
          : msg.rttMs === null
            ? null
            : hostSessionState.rttMs
    };

    if (nextConnected) {
      clearDisconnectGraceTimer(true);
    } else if (prevConnected && !nextConnected) {
      handleControllerConnectionChanged(false);
    }

    // Only write to chrome.storage.session when discrete state changes, not on every 120ms RTT tick
    if (
      prevConnected !== nextConnected ||
      prevRoom !== hostSessionState.roomCode ||
      prevMode !== hostSessionState.transportMode
    ) {
      persistSessionState();
    }

    if (lockedTabId !== null && consoleModeEnabled) {
      const payload = {
        type: 'TV_TELEMETRY_UPDATE',
        session: hostSessionState
      };
      for (const port of activeFramePorts) {
        if (port._tabId === lockedTabId) {
          try {
            port.postMessage(payload);
          } catch (_e) {}
        }
      }
      extApi.tabs.sendMessage(lockedTabId, payload).catch(() => {});
    }
  });
}

// ----------------------------------------------------------------------------
// 5. Central Message Hub (Offscreen <-> Background <-> Content Scripts)
// ----------------------------------------------------------------------------
extApi.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'OFFSCREEN_KEEPALIVE') {
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'ENTER_TV_FULLSCREEN') {
    initReadyPromise.then(async () => {
      const targetTabId = (sender.tab && sender.tab.id) || lockedTabId;
      await ensureWindowFullscreen(targetTabId);
      sendResponse({ ok: true, tvFullscreenActive: true });
    });
    return true;
  }

  // A. Content script registering & checking Single-Tab Lock
  if (msg.type === 'REGISTER_POKI_TAB') {
    initReadyPromise.then(() => {
      const senderTabId = sender.tab ? sender.tab.id : null;
      if (!senderTabId) {
        sendResponse({ allowed: false, consoleModeEnabled });
        return;
      }

      if (lockedTabId === null || lockedTabId === senderTabId) {
        sendResponse(activateLockedTabSession(senderTabId, sender.tab, msg.url));
        return;
      }

      extApi.tabs.get(lockedTabId, (existingTab) => {
        if (extApi.runtime.lastError || !existingTab || !isPokiUrl(existingTab.url)) {
          sendResponse(activateLockedTabSession(senderTabId, sender.tab, msg.url));
        } else {
          sendResponse({
            allowed: false,
            reason: 'SINGLE_TAB_LOCKED',
            consoleModeEnabled,
            lockedTabId
          });
        }
      });
    });
    return true;
  }

  // B. Offscreen document requesting current state & persisted roomCode on boot
  if (msg.type === 'OFFSCREEN_READY') {
    initReadyPromise.then(() => {
      sendResponse({
        serverUrl:
          (globalThis.POKI_PRO_CONFIG && globalThis.POKI_PRO_CONFIG.SERVER_URL) ||
          DEFAULT_SERVER_URL,
        roomCode:
          hostSessionState.roomCode && hostSessionState.roomCode !== '----'
            ? hostSessionState.roomCode
            : '',
        state: {
          mode: hostSessionState.mode,
          muted: hostSessionState.muted,
          game: hostSessionState.game
        }
      });
    });
    return true;
  }

  // C. Offscreen document broadcasting connection/room telemetry updates
  if (msg.type === 'OFFSCREEN_TELEMETRY') {
    handleOffscreenTelemetryMessage(msg);
    return false;
  }

  // C2. Explicit controller connection state transition from offscreen.js
  if (msg.type === 'CONTROLLER_CONNECTION_CHANGED') {
    initReadyPromise.then(() => {
      handleControllerConnectionChanged(Boolean(msg.connected));
    });
    return false;
  }

  // D. Content script launching a game from the TV Lobby
  if (msg.type === 'LAUNCH_GAME') {
    initReadyPromise.then(async () => {
      const game = msg.game;
      if (game && (game.underConstruction === true || game.status === 'under-construction')) {
        sendResponse({ ok: false, reason: 'UNDER_CONSTRUCTION' });
        return;
      }
      const targetTabId = lockedTabId || (sender.tab && sender.tab.id);
      if (game && game.url && targetTabId) {
        clearDisconnectGraceTimer(false);
        lockedTabId = targetTabId;
        syncLockedFramePortReference();
        hostSessionState.mode = 'playing';
        hostSessionState.game = game;
        updateOffscreenState({
          mode: 'playing',
          game
        });
        await ensureWindowFullscreen(targetTabId);
        await extApi.tabs.update(targetTabId, { url: game.url });
      }
      sendResponse({ ok: true });
    });
    return true;
  }

  // E. Phone controller input packet arriving via fallback sendMessage
  if (msg.type === 'CONTROLLER_INPUT') {
    initReadyPromise.then(() => {
      const packet = msg.packet || {};
      handleControllerInputPacket(packet);
    });
    return false;
  }

  return false;
});

// ----------------------------------------------------------------------------
// 6. Routing Controller Inputs to Locked Tab (In-Memory Port Fast Lane)
// ----------------------------------------------------------------------------
let lastCommandAction = '';
let lastCommandTs = 0;
let lastNavAction = '';
let lastNavTs = 0;
const recentInputSeqTimestamps = new Map();

function isDuplicateDualPathInput(packet, nowTs) {
  if (packet.type === 'mouseDelta') return false;
  const sb =
    typeof packet.seqByte === 'number'
      ? packet.seqByte
      : typeof packet.seq === 'number'
        ? packet.seq & 0xff
        : null;
  if (sb === null) return false;
  const keySig = `${sb}|${packet.type || ''}|${packet.key || ''}|${String(packet.action || '').toUpperCase()}`;
  const prevTs = recentInputSeqTimestamps.get(keySig);
  if (typeof prevTs === 'number' && nowTs - prevTs < 15000) {
    return true;
  }
  recentInputSeqTimestamps.set(keySig, nowTs);
  if (recentInputSeqTimestamps.size > 512) {
    const firstKey = recentInputSeqTimestamps.keys().next().value;
    if (firstKey !== undefined) {
      recentInputSeqTimestamps.delete(firstKey);
    }
  }
  return false;
}

function dispatchInGameFastLaneSync(packet) {
  const nowInGameTs = Date.now();
  if (isDuplicateDualPathInput(packet, nowInGameTs)) {
    return;
  }
  const canonicalSeq = ++bgSeqCounter;
  const enrichedPacket = {
    ...packet,
    seq: canonicalSeq,
    ts: nowInGameTs,
    pcRecvTs: nowInGameTs,
    startTap:
      packet.startTap ||
      hostSessionState.game?.startTap || { x: 0.50, y: 0.75 }
  };
  postFastGameInput(lockedTabId, {
    type: 'INJECT_GAME_INPUT',
    packet: enrichedPacket
  });
}

function handleControllerInputPacket(packet) {
  if (!packet) return;

  const isFastInGameType =
    packet.type === 'key' ||
    packet.type === 'keyDown' ||
    packet.type === 'keyUp' ||
    packet.type === 'releaseAll' ||
    packet.type === 'startTap' ||
    packet.type === 'mouseDelta' ||
    packet.type === 'mouseAction';

  // Synchronous 0-microtask fast path when initialized and lockedTabId is ready
  if (isInitReady && lockedTabId !== null && isFastInGameType) {
    if (!consoleModeEnabled) return;
    if (!hostSessionState.controllerConnected || disconnectGraceTimer !== null) {
      hostSessionState.controllerConnected = true;
      clearDisconnectGraceTimer(true);
    }
    dispatchInGameFastLaneSync(packet);
    return;
  }

  handleControllerInputPacketAsync(packet, isFastInGameType);
}

async function handleControllerInputPacketAsync(packet, isFastInGameType) {
  await initReadyPromise;
  if (!consoleModeEnabled) return;

  // Any live input from the controller cancels an active disconnect countdown immediately
  if (!hostSessionState.controllerConnected || disconnectGraceTimer !== null) {
    hostSessionState.controllerConnected = true;
    clearDisconnectGraceTimer(true);
  }

  if (lockedTabId === null) {
    const tabs = await chrome.tabs.query({
      url: ['https://poki.com/*', 'https://*.poki.com/*']
    });
    if (tabs.length > 0) {
      lockedTabId = tabs[0].id;
      syncLockedFramePortReference();
      await persistSessionState();
    } else {
      return;
    }
  }

  if (isFastInGameType) {
    dispatchInGameFastLaneSync(packet);
    return;
  }

  // 1. Hardware Utility Bar Commands (PAUSE, MUTE, HOME)
  if (packet.type === 'command') {
    const action = String(packet.action || '').toUpperCase();
    const nowCmdTs = Date.now();
    // Primary seqByte dual-path deduplication (covers P2P + late Render Socket.IO Relay copy)
    if (isDuplicateDualPathInput(packet, nowCmdTs)) {
      return;
    }
    // Fallback time guard only for legacy packets without seqByte
    const hasSeq = typeof packet.seqByte === 'number' || typeof packet.seq === 'number';
    if (!hasSeq && action === lastCommandAction && nowCmdTs - lastCommandTs < 180) {
      return;
    }
    lastCommandAction = action;
    lastCommandTs = nowCmdTs;

    if (action === 'MUTE') {
      try {
        const tab = await chrome.tabs.get(lockedTabId);
        const currentMuted = Boolean(tab.mutedInfo?.muted);
        const nextMuted =
          typeof packet.muted === 'boolean' ? packet.muted : !currentMuted;
        await chrome.tabs.update(lockedTabId, { muted: nextMuted });
        hostSessionState.muted = nextMuted;
        updateOffscreenState({ muted: nextMuted });
      } catch (_e) {}
      return;
    }

    if (action === 'HOME') {
      clearDisconnectGraceTimer(true);
      sendReleaseAllToLockedTab(lockedTabId);
      hostSessionState.mode = 'lobby';
      hostSessionState.game = null;
      persistSessionState();
      updateOffscreenState({ mode: 'lobby', game: null });
      await ensureWindowFullscreen(lockedTabId);
      const targetLobbyUrl = 'https://poki.com/';
      hostSessionState.lobbyUrl = targetLobbyUrl;
      chrome.tabs.update(lockedTabId, { url: targetLobbyUrl }).catch(() => {});
      return;
    }

    if (action === 'PAUSE') {
      sendReleaseAllToLockedTab(lockedTabId);
      const now = Date.now();
      postFastGameInput(lockedTabId, {
        type: 'INJECT_GAME_INPUT',
        packet: {
          type: 'key',
          key: 'Escape',
          seq: ++bgSeqCounter,
          ts: now,
          pcRecvTs: packet.pcRecvTs || now
        }
      });
      return;
    }
  }

  // 2. Lobby D-Pad Navigation (UP, DOWN, LEFT, RIGHT, OK)
  if (packet.type === 'nav') {
    const navAction = String(packet.action || '').toUpperCase();
    const nowNavTs = Date.now();
    // Primary seqByte dual-path deduplication (prevents P2P 7ms + Render Relay 200ms double-jump)
    if (isDuplicateDualPathInput(packet, nowNavTs)) {
      return;
    }
    // Fallback time guard only for legacy packets without seqByte
    const hasSeq = typeof packet.seqByte === 'number' || typeof packet.seq === 'number';
    if (!hasSeq && navAction === lastNavAction && nowNavTs - lastNavTs < 95) {
      return;
    }
    lastNavAction = navAction;
    lastNavTs = nowNavTs;

    try {
      await chrome.tabs.sendMessage(lockedTabId, {
        type: 'TV_LOBBY_NAV',
        action: navAction
      });
    } catch (_err) {
      // If lockedTabId became stale, find the active Poki tab and deliver TV_LOBBY_NAV
      const tabs = await chrome.tabs.query({
        url: ['https://poki.com/*', 'https://*.poki.com/*']
      });
      if (tabs.length > 0) {
        lockedTabId = tabs[0].id;
        syncLockedFramePortReference();
        await persistSessionState();
        chrome.tabs
          .sendMessage(lockedTabId, {
            type: 'TV_LOBBY_NAV',
            action: navAction
          })
          .catch(() => {});
      }
    }
  }
}
