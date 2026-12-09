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
        // Offscreen document survived SW restart — request fresh telemetry immediately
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

    // Include 'BLOBS' alongside 'WEB_RTC' so Chromium does not terminate the offscreen
    // document after the 30-second WEB_RTC-only lifetime limit.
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

    // If an existing locked poki.com tab is already open, focus it instead of hijacking the session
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

    // Also check if any open poki.com tab exists before creating a new one
    const pokiTabs = await chrome.tabs.query({
      url: ['https://poki.com/*', 'https://*.poki.com/*']
    });
    if (pokiTabs.length > 0) {
      lockedTabId = pokiTabs[0].id;
      await persistSessionState();
      await chrome.tabs.update(pokiTabs[0].id, { active: true });
      if (pokiTabs[0].windowId) {
        await chrome.windows.update(pokiTabs[0].windowId, { focused: true });
      }
      return;
    }

    const newTab = await chrome.tabs.create({ url: 'https://poki.com/' });
    lockedTabId = newTab.id;
    await persistSessionState();
    return;
  }

  // Toggle Console Mode ON / OFF when already on poki.com
  consoleModeEnabled = !consoleModeEnabled;
  await chrome.storage.local.set({ consoleModeEnabled });
  updateToolbarBadge(tab.id);

  if (consoleModeEnabled) {
    lockedTabId = tab.id;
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
    hostSessionState.tvFullscreenActive = false;
    updateOffscreenState({ mode: 'lobby', game: null });
    await persistSessionState();
  }
});

function sendReleaseAllToLockedTab(tabId = lockedTabId) {
  if (tabId === null) return;
  chrome.tabs
    .sendMessage(tabId, {
      type: 'INJECT_GAME_INPUT',
      packet: { type: 'releaseAll', seq: ++bgSeqCounter, ts: Date.now() }
    })
    .catch(() => {});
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

    // Bug #8 fix: Release Single-Tab Lock if the locked tab navigated away from poki.com
    if (!isPokiUrl(currentUrl)) {
      lockedTabId = null;
      updateOffscreenState({ mode: 'lobby', game: null });
      await persistSessionState();
      return;
    }

    const playing = isPokiGameUrl(currentUrl);
    if (!playing) {
      hostSessionState.lobbyUrl = currentUrl;
    }

    // Re-assert window fullscreen if TV Fullscreen mode is active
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

// Shared helper to acquire/reassign Single-Tab Lock and sync state (Bug #7 fix)
function activateLockedTabSession(senderTabId, senderTab, msgUrl) {
  lockedTabId = senderTabId;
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

  // Keepalive ping from offscreen.js to keep Service Worker & offscreen active
  if (msg.type === 'OFFSCREEN_KEEPALIVE') {
    sendResponse({ ok: true });
    return false;
  }

  // Content script requesting persistent OS-level TV Window Fullscreen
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

      // Check if previous lockedTabId still exists on poki.com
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

  // E. Phone controller input packet arriving from Offscreen document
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
// 6. Routing Controller Inputs to Locked Tab
// ----------------------------------------------------------------------------
async function handleControllerInputPacket(packet) {
  // Bug #6 fix: Do not route controller inputs or commands when Console Mode is OFF
  if (!consoleModeEnabled) return;

  if (lockedTabId === null) {
    const tabs = await chrome.tabs.query({
      url: ['https://poki.com/*', 'https://*.poki.com/*']
    });
    if (tabs.length > 0) {
      lockedTabId = tabs[0].id;
      await persistSessionState();
    } else {
      return;
    }
  }

  // 1. Hardware Utility Bar Commands (PAUSE, MUTE, HOME)
  if (packet.type === 'command') {
    const action = String(packet.action || '').toUpperCase();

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
      updateOffscreenState({ mode: 'lobby', game: null });
      await ensureWindowFullscreen(lockedTabId);
      const targetLobbyUrl = hostSessionState.lobbyUrl || 'https://poki.com/';
      chrome.tabs.update(lockedTabId, { url: targetLobbyUrl }).catch(() => {});
      return;
    }

    if (action === 'PAUSE') {
      sendReleaseAllToLockedTab(lockedTabId);
      chrome.tabs
        .sendMessage(lockedTabId, {
          type: 'INJECT_GAME_INPUT',
          packet: {
            type: 'key',
            key: 'Escape',
            seq: ++bgSeqCounter,
            ts: Date.now()
          }
        })
        .catch(() => {});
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

  // 3. In-Game Swipe Keys, Continuous Hold Keys (keyDown / keyUp / releaseAll) & Calibrated startTap Clicks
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
      startTap:
        packet.startTap ||
        hostSessionState.game?.startTap || { x: 0.50, y: 0.75 }
    };
    chrome.tabs
      .sendMessage(lockedTabId, {
        type: 'INJECT_GAME_INPUT',
        packet: enrichedPacket
      })
      .catch(() => {});
  }
}
