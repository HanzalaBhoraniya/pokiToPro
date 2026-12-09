/**
 * Poki to Pro — Manifest V3 Background Service Worker
 * - Zero-Popup Toolbar Click: Focuses existing locked poki.com tab or opens https://poki.com; toggles Console Mode ON/OFF
 * - Single-Tab Lock & Persistence: Persists lockedTabId and hostSessionState in chrome.storage.session across MV3 SW restarts
 * - Offscreen WebRTC Lifecycle: Ensures offscreen.html stays alive across navigations and syncs telemetry on wake
 * - Message Hub: Routes WebRTC/Relay inputs (nav, key, keyDown, keyUp, releaseAll, startTap, command) when consoleModeEnabled is true
 */
importScripts('config.js');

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
 * Port(s) for targetTabId, falling back to chrome.tabs.sendMessage only if no
 * frame port is connected yet.
 */
function postFastGameInput(targetTabId, messageObj) {
  if (targetTabId === null) return;

  let deliveredViaPort = false;
  for (const port of activeFramePorts) {
    if (port._tabId === targetTabId) {
      try {
        port.postMessage(messageObj);
        deliveredViaPort = true;
      } catch (_e) {
        activeFramePorts.delete(port);
      }
    }
  }

  if (!deliveredViaPort && lockedFramePort && lockedFramePort._tabId === targetTabId) {
    try {
      lockedFramePort.postMessage(messageObj);
      deliveredViaPort = true;
    } catch (_e) {
      lockedFramePort = null;
    }
  }

  if (!deliveredViaPort) {
    chrome.tabs.sendMessage(targetTabId, messageObj).catch(() => {});
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (!port) return;

  if (port.name === 'poki-offscreen-fast') {
    offscreenPort = port;
    port.onMessage.addListener((msg) => {
      if (msg && msg.type === 'CONTROLLER_INPUT' && msg.packet) {
        handleControllerInputPacket(msg.packet);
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
    const tabId = port.sender && port.sender.tab ? port.sender.tab.id : null;
    port._tabId = tabId;
    activeFramePorts.add(port);
    if (tabId !== null && (lockedTabId === null || tabId === lockedTabId)) {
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
  (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.session) ||
  chrome.storage.local;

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

const initReadyPromise = initConsoleState();

// ----------------------------------------------------------------------------
// 2. Background Live games.json Sync
// ----------------------------------------------------------------------------
async function syncLiveGamesCatalog() {
  const serverUrl =
    (globalThis.POKI_PRO_CONFIG && globalThis.POKI_PRO_CONFIG.SERVER_URL) ||
    'http://localhost:3000';
  try {
    const res = await fetch(`${serverUrl}/games.json`, { cache: 'no-store' });
    if (res.ok) {
      const games = await res.json();
      if (Array.isArray(games) && games.length > 0) {
        await chrome.storage.local.set({ cachedGames: games });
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
    const offscreenFullUrl = chrome.runtime.getURL(OFFSCREEN_URL);
    if (chrome.runtime.getContexts) {
      const existingContexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [offscreenFullUrl]
      });
      if (existingContexts.length > 0) {
        chrome.runtime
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

    creatingOffscreenPromise = chrome.offscreen.createDocument({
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
      chrome.runtime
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

// Clean up Single-Tab Lock if the locked tab is closed
chrome.tabs.onRemoved.addListener(async (tabId) => {
  await initReadyPromise;
  if (tabId === lockedTabId) {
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
      lockedTabId = null;
      syncLockedFramePortReference();
      updateOffscreenState({ mode: 'lobby', game: null });
      await persistSessionState();
      return;
    }

    const playing = isPokiGameUrl(currentUrl);
    if (!playing) {
      hostSessionState.lobbyUrl = currentUrl;
    }

    if (hostSessionState.tvFullscreenActive && typeof tab.windowId === 'number') {
      chrome.windows.update(tab.windowId, { state: 'fullscreen' }).catch(() => {});
    }

    const nextMode = playing ? 'playing' : 'lobby';
    const nextGame = playing ? hostSessionState.game : null;
    if (hostSessionState.mode !== nextMode) {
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
  const effectiveUrl = (senderTab && senderTab.url) || msgUrl || '';
  const inGame = isPokiGameUrl(effectiveUrl);
  if (!inGame && isPokiUrl(effectiveUrl)) {
    hostSessionState.lobbyUrl = effectiveUrl;
  }
  hostSessionState.mode = inGame ? 'playing' : 'lobby';
  if (!inGame) {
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
      .sendMessage({ type: 'REQUEST_OFFSCREEN_TELEMETRY' })
      .catch(() => {});
  });

  return {
    allowed: true,
    consoleModeEnabled,
    lockedTabId,
    session: hostSessionState,
    serverUrl:
      (globalThis.POKI_PRO_CONFIG && globalThis.POKI_PRO_CONFIG.SERVER_URL) ||
      'http://localhost:3000'
  };
}

// ----------------------------------------------------------------------------
// 5. Central Message Hub (Offscreen <-> Background <-> Content Scripts)
// ----------------------------------------------------------------------------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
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

      chrome.tabs.get(lockedTabId, (existingTab) => {
        if (chrome.runtime.lastError || !existingTab || !isPokiUrl(existingTab.url)) {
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
          'http://localhost:3000',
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
    initReadyPromise.then(() => {
      hostSessionState = {
        ...hostSessionState,
        roomCode: msg.roomCode || hostSessionState.roomCode,
        controllerConnected: Boolean(msg.controllerConnected),
        transportMode: msg.transportMode || hostSessionState.transportMode,
        rttMs: typeof msg.rttMs === 'number' ? msg.rttMs : hostSessionState.rttMs
      };
      persistSessionState();

      if (lockedTabId !== null) {
        chrome.tabs
          .sendMessage(lockedTabId, {
            type: 'TV_TELEMETRY_UPDATE',
            session: hostSessionState
          })
          .catch(() => {});
      }
    });
    return false;
  }

  // D. Content script launching a game from the TV Lobby
  if (msg.type === 'LAUNCH_GAME') {
    initReadyPromise.then(async () => {
      const game = msg.game;
      const targetTabId = lockedTabId || (sender.tab && sender.tab.id);
      if (game && game.url && targetTabId) {
        lockedTabId = targetTabId;
        syncLockedFramePortReference();
        hostSessionState.mode = 'playing';
        hostSessionState.game = game;
        updateOffscreenState({
          mode: 'playing',
          game
        });
        await ensureWindowFullscreen(targetTabId);
        await chrome.tabs.update(targetTabId, { url: game.url });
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

async function handleControllerInputPacket(packet) {
  if (!consoleModeEnabled) return;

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

  // 1. Hardware Utility Bar Commands (PAUSE, MUTE, HOME)
  if (packet.type === 'command') {
    const action = String(packet.action || '').toUpperCase();
    const nowCmdTs = Date.now();
    // Deduplicate redundant P2P + Socket.IO Relay command delivery within 180ms
    if (action === lastCommandAction && nowCmdTs - lastCommandTs < 180) {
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
      sendReleaseAllToLockedTab(lockedTabId);
      hostSessionState.mode = 'lobby';
      hostSessionState.game = null;
      persistSessionState();
      updateOffscreenState({ mode: 'lobby', game: null });
      await ensureWindowFullscreen(lockedTabId);
      const targetLobbyUrl = hostSessionState.lobbyUrl || 'https://poki.com/';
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
    chrome.tabs
      .sendMessage(lockedTabId, {
        type: 'TV_LOBBY_NAV',
        action: packet.action
      })
      .catch(() => {});
    return;
  }

  // 3. In-Game Fast-Lane Packets (key, keyDown, keyUp, releaseAll, startTap)
  if (
    packet.type === 'key' ||
    packet.type === 'keyDown' ||
    packet.type === 'keyUp' ||
    packet.type === 'releaseAll' ||
    packet.type === 'startTap'
  ) {
    const enrichedPacket = {
      ...packet,
      seq: packet.seq || ++bgSeqCounter,
      pcRecvTs: typeof packet.pcRecvTs === 'number' ? packet.pcRecvTs : Date.now(),
      startTap:
        packet.startTap ||
        hostSessionState.game?.startTap || { x: 0.50, y: 0.75 }
    };
    postFastGameInput(lockedTabId, {
      type: 'INJECT_GAME_INPUT',
      packet: enrichedPacket
    });
  }
}
