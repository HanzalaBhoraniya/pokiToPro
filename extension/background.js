/**
 * Poki to Pro — Manifest V3 Background Service Worker
 * - Zero-Popup Toolbar Click: Opens https://poki.com or toggles Console Mode ON/OFF
 * - Single-Tab Lock: Locks phone session to one active poki.com tab (lockedTabId)
 * - Offscreen WebRTC Lifecycle: Ensures offscreen.html stays alive across navigations
 * - Message Hub: Routes WebRTC/Relay inputs (nav, key, startTap, command) to lockedTabId
 */
importScripts('config.js');

const OFFSCREEN_URL = 'offscreen.html';
let lockedTabId = null;
let consoleModeEnabled = true;
let creatingOffscreenPromise = null;

// Cached telemetry & room state from offscreen document
let hostSessionState = {
  roomCode: '----',
  controllerConnected: false,
  transportMode: 'waking', // 'waking' | 'ready' | 'p2p' | 'relay'
  rttMs: null,
  mode: 'lobby', // 'lobby' | 'playing'
  muted: false,
  game: null
};

// ----------------------------------------------------------------------------
// 1. Initialization & Badge State
// ----------------------------------------------------------------------------
async function initConsoleState() {
  try {
    const stored = await chrome.storage.local.get(['consoleModeEnabled', 'cachedGames']);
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

initConsoleState();

// ----------------------------------------------------------------------------
// 2. Background Live games.json Sync
// ----------------------------------------------------------------------------
async function syncLiveGamesCatalog() {
  const serverUrl = (globalThis.POKI_PRO_CONFIG && globalThis.POKI_PRO_CONFIG.SERVER_URL) || 'http://localhost:3000';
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
        return;
      }
    }

    if (creatingOffscreenPromise) {
      await creatingOffscreenPromise;
      return;
    }

    creatingOffscreenPromise = chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['WEB_RTC'],
      justification: 'Persistent WebRTC P2P data channel and Socket.IO signaling across Poki.com page navigations'
    });
    await creatingOffscreenPromise;
  } catch (err) {
    // Ignore error if offscreen document already exists
    if (!String(err?.message || '').includes('Only a single offscreen')) {
      console.warn('[Background] Offscreen creation warning:', err);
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
  if (!tab || !isPokiUrl(tab.url)) {
    // Open https://poki.com if user is on another website
    consoleModeEnabled = true;
    await chrome.storage.local.set({ consoleModeEnabled: true });
    updateToolbarBadge();
    await ensureOffscreenDocument();

    const newTab = await chrome.tabs.create({ url: 'https://poki.com/' });
    lockedTabId = newTab.id;
    return;
  }

  // Toggle Console Mode ON / OFF when already on poki.com
  consoleModeEnabled = !consoleModeEnabled;
  await chrome.storage.local.set({ consoleModeEnabled });
  updateToolbarBadge(tab.id);

  if (consoleModeEnabled) {
    lockedTabId = tab.id;
    await ensureOffscreenDocument();
  }

  chrome.tabs.reload(tab.id);
});

// Clean up Single-Tab Lock if the locked tab is closed
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === lockedTabId) {
    lockedTabId = null;
    updateOffscreenState({ mode: 'lobby', game: null });
  }
});

function sendReleaseAllToLockedTab(tabId = lockedTabId) {
  if (tabId === null) return;
  chrome.tabs
    .sendMessage(tabId, {
      type: 'INJECT_GAME_INPUT',
      packet: { type: 'releaseAll', ts: Date.now() }
    })
    .catch(() => {});
}

// Detect navigation between Poki Lobby and Playing stage on the locked tab
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tabId !== lockedTabId) return;
  if (changeInfo.status === 'loading') {
    sendReleaseAllToLockedTab(tabId);
  }
  if (changeInfo.url || changeInfo.status === 'complete') {
    const currentUrl = changeInfo.url || tab.url || '';
    if (!isPokiUrl(currentUrl)) return;

    const playing = isPokiGameUrl(currentUrl);
    const nextMode = playing ? 'playing' : 'lobby';
    if (hostSessionState.mode !== nextMode) {
      hostSessionState.mode = nextMode;
      updateOffscreenState({
        mode: nextMode,
        game: hostSessionState.game,
        muted: Boolean(tab.mutedInfo?.muted)
      });
    }
  }
});

function updateOffscreenState(partialState) {
  hostSessionState = {
    ...hostSessionState,
    ...partialState
  };
  chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'HOST_STATE_SYNC',
    state: {
      mode: hostSessionState.mode,
      muted: hostSessionState.muted,
      game: hostSessionState.game
    }
  }).catch(() => {});
}

// ----------------------------------------------------------------------------
// 5. Central Message Hub (Offscreen <-> Background <-> Content Scripts)
// ----------------------------------------------------------------------------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  // A. Content script registering & checking Single-Tab Lock
  if (msg.type === 'REGISTER_POKI_TAB') {
    const senderTabId = sender.tab ? sender.tab.id : null;
    if (!senderTabId) {
      sendResponse({ allowed: false, consoleModeEnabled });
      return false;
    }

    // Acquire Single-Tab Lock if unlocked or if same tab navigated
    if (lockedTabId === null || lockedTabId === senderTabId) {
      lockedTabId = senderTabId;
      const inGame = isPokiGameUrl(sender.tab.url || msg.url || '');
      hostSessionState.mode = inGame ? 'playing' : 'lobby';
      hostSessionState.muted = Boolean(sender.tab.mutedInfo?.muted);

      ensureOffscreenDocument().then(() => {
        updateOffscreenState({
          mode: hostSessionState.mode,
          muted: hostSessionState.muted
        });
      });

      sendResponse({
        allowed: true,
        consoleModeEnabled,
        lockedTabId,
        session: hostSessionState,
        serverUrl: (globalThis.POKI_PRO_CONFIG && globalThis.POKI_PRO_CONFIG.SERVER_URL) || 'http://localhost:3000'
      });
      return false;
    }

    // Check if previous lockedTabId still exists on poki.com
    chrome.tabs.get(lockedTabId, (existingTab) => {
      if (chrome.runtime.lastError || !existingTab || !isPokiUrl(existingTab.url)) {
        lockedTabId = senderTabId;
        ensureOffscreenDocument();
        sendResponse({
          allowed: true,
          consoleModeEnabled,
          lockedTabId,
          session: hostSessionState,
          serverUrl: (globalThis.POKI_PRO_CONFIG && globalThis.POKI_PRO_CONFIG.SERVER_URL) || 'http://localhost:3000'
        });
      } else {
        // Another poki.com tab holds the Single-Tab Lock
        sendResponse({
          allowed: false,
          reason: 'SINGLE_TAB_LOCKED',
          consoleModeEnabled,
          lockedTabId
        });
      }
    });
    return true;
  }

  // B. Offscreen document requesting current state on boot
  if (msg.type === 'OFFSCREEN_READY') {
    sendResponse({
      serverUrl: (globalThis.POKI_PRO_CONFIG && globalThis.POKI_PRO_CONFIG.SERVER_URL) || 'http://localhost:3000',
      state: {
        mode: hostSessionState.mode,
        muted: hostSessionState.muted,
        game: hostSessionState.game
      }
    });
    return false;
  }

  // C. Offscreen document broadcasting connection/room telemetry updates
  if (msg.type === 'OFFSCREEN_TELEMETRY') {
    hostSessionState = {
      ...hostSessionState,
      roomCode: msg.roomCode || hostSessionState.roomCode,
      controllerConnected: Boolean(msg.controllerConnected),
      transportMode: msg.transportMode || hostSessionState.transportMode,
      rttMs: typeof msg.rttMs === 'number' ? msg.rttMs : hostSessionState.rttMs
    };

    if (lockedTabId !== null) {
      chrome.tabs.sendMessage(lockedTabId, {
        type: 'TV_TELEMETRY_UPDATE',
        session: hostSessionState
      }).catch(() => {});
    }
    return false;
  }

  // D. Content script launching a game from the TV Lobby
  if (msg.type === 'LAUNCH_GAME') {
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
      chrome.tabs.update(targetTabId, { url: game.url });
    }
    sendResponse({ ok: true });
    return false;
  }

  // E. Phone controller input packet arriving from Offscreen document
  if (msg.type === 'CONTROLLER_INPUT') {
    const packet = msg.packet || {};
    handleControllerInputPacket(packet);
    return false;
  }

  return false;
});

// ----------------------------------------------------------------------------
// 6. Routing Controller Inputs to Locked Tab
// ----------------------------------------------------------------------------
async function handleControllerInputPacket(packet) {
  if (lockedTabId === null) {
    // Attempt to find an active poki.com tab to lock onto
    const tabs = await chrome.tabs.query({ url: ['https://poki.com/*', 'https://*.poki.com/*'] });
    if (tabs.length > 0) {
      lockedTabId = tabs[0].id;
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
        const nextMuted = typeof packet.muted === 'boolean' ? packet.muted : !currentMuted;
        await chrome.tabs.update(lockedTabId, { muted: nextMuted });
        hostSessionState.muted = nextMuted;
        updateOffscreenState({ muted: nextMuted });
      } catch (_e) {}
      return;
    }

    if (action === 'HOME') {
      sendReleaseAllToLockedTab(lockedTabId);
      hostSessionState.mode = 'lobby';
      updateOffscreenState({ mode: 'lobby' });
      chrome.tabs.update(lockedTabId, { url: 'https://poki.com/' }).catch(() => {});
      return;
    }

    if (action === 'PAUSE') {
      sendReleaseAllToLockedTab(lockedTabId);
      chrome.tabs.sendMessage(lockedTabId, {
        type: 'INJECT_GAME_INPUT',
        packet: { type: 'key', key: 'Escape', ts: Date.now() }
      }).catch(() => {});
      return;
    }
  }

  // 2. Lobby D-Pad Navigation (UP, DOWN, LEFT, RIGHT, OK)
  if (packet.type === 'nav') {
    chrome.tabs.sendMessage(lockedTabId, {
      type: 'TV_LOBBY_NAV',
      action: packet.action
    }).catch(() => {});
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
      startTap: packet.startTap || hostSessionState.game?.startTap || { x: 0.50, y: 0.75 }
    };
    chrome.tabs.sendMessage(lockedTabId, {
      type: 'INJECT_GAME_INPUT',
      packet: enrichedPacket
    }).catch(() => {});
  }
}
