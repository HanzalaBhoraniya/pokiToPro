# Poki to Pro — Comprehensive Bug Audit Report

**Repository:** `HanzalaBhoraniya/pokiToPro`  
**Total Verified Bugs:** 27 (3 Critical, 9 High, 11 Medium, 4 Low)

---

## Summary by Severity

| Severity | Count | Components Affected |
|----------|-------|---------------------|
| Critical | 3 | `content-frames.js`, `background.js`, `server.js` |
| High | 9 | `content-frames.js`, `background.js`, `offscreen.js`, `server.js`, `content-top.js`, `transport.js`, `app.js` |
| Medium | 11 | `content-frames.js`, `background.js`, `offscreen.js`, `server.js`, `tv-lobby.css`, `content-top.js`, `transport.js`, `app.js`, `gyro.js` |
| Low | 4 | `content-top.js`, `index.html`, `manifest.json`, `app.js` |

---

## 1. Chrome Extension — Input Injection (`extension/content/content-frames.js`)

### 1. [Critical] Timestamp-only deduplication drops valid same-millisecond inputs
- **Location:** `extension/content/content-frames.js` (lines 23, 201–207)
- **Details:** `transport.js` stamps packets with `ts: Date.now()` (1ms resolution), and `processInputPacket()` drops any packet where `packet.ts === lastProcessedTimestamp`.
- **Impact:** Multiple subsystems synchronously emit two distinct packets in the same millisecond:
  - `app.js` `handlePauseCommand()` (lines 489–492): `releaseAll` + `PAUSE`
  - `background.js` `PAUSE` handler (lines 391–396): `releaseAll` + `Escape`
  - `gyro.js` `_processTilt()` (lines 141–153): `keyUp` + `keyDown` when rapidly steering `LEFT ↔ RIGHT`
  Both packets share the exact same `Date.now()` value, causing the second input (`Escape` or the new `keyDown`) to be silently dropped.
- **Fix:** Deduplicate using a monotonic sequence ID (`seq`) or composite key (`ts + type + key + action`) instead of `ts` alone.

### 2. [High] Triple `KeyboardEvent` dispatch per single keystroke
- **Location:** `extension/content/content-frames.js` (lines 70–88)
- **Details:** `fireKeyEventOnTargets()` dispatches a `KeyboardEvent` with `bubbles: true` on `canvas`, then `document`, then `window`.
- **Impact:** Because `bubbles: true`, the `canvas` event bubbles up to `document` and `window`, and the `document` event bubbles up to `window`. `window` receives **3** events and `document` receives **2** events for every single key press/swipe.
- **Fix:** Dispatch on `canvas || document || window` (a single primary target) and let `bubbles: true` propagate it naturally, or set `bubbles: false` when dispatching to multiple targets.

### 3. [Medium] Discrete `key` pulse clobbers `heldKeys`
- **Location:** `extension/content/content-frames.js` (lines 94–99, 104–117)
- **Details:** If a key (e.g., `Space`) is currently held via `dispatchKeyDownHold()`, triggering a discrete `dispatchSyntheticKeyPulse()` for the same key fires `keyup` after 45ms without checking `heldKeys.has(rawKey)`, prematurely releasing the held key.
- **Fix:** Skip firing `keyup` in `dispatchSyntheticKeyPulse()` if `heldKeys.has(rawKey)` is true.

### 4. [Medium] `dispatchCalibratedStartTap()` bypasses HTML overlay buttons
- **Location:** `extension/content/content-frames.js` (lines 142–196)
- **Details:** Events are dispatched directly on `<canvas>` rather than `document.elementFromPoint(clientX, clientY)`, missing DOM-based "Play" overlays positioned above the canvas. Also sets `screenX`/`screenY` to `clientX`/`clientY` without adding `window.screenX`/`window.screenY`.
- **Fix:** Target `document.elementFromPoint(clientX, clientY) || canvas`.

---

## 2. Chrome Extension — Background Service Worker (`extension/background.js`)

### 5. [Critical] MV3 Service Worker idle restart wipes `lockedTabId` and `hostSessionState`
- **Location:** `extension/background.js` (lines 11–24, 67, 90–101, 294–304)
- **Details:** `lockedTabId` and `hostSessionState` are stored only in volatile JS variables. When Chrome suspends and restarts the MV3 service worker, `lockedTabId` resets to `null` and `hostSessionState` resets to `{ roomCode: '----', game: null, mode: 'lobby' }`. Because `ensureOffscreenDocument()` sees the offscreen document is already alive, `OFFSCREEN_READY` is never re-sent—leaving `roomCode` stuck at `'----'` and losing the active game's calibrated `startTap`.
- **Fix:** Persist `lockedTabId` and `hostSessionState` in `chrome.storage.session`, and have `background.js` query `offscreen.js` for current telemetry on SW startup if the offscreen document already exists.

### 6. [High] Toggling Console Mode OFF does not disable controller input routing
- **Location:** `extension/background.js` (lines 160–170, 356–427)
- **Details:** Clicking the extension icon on `poki.com` sets `consoleModeEnabled = false` and reloads the tab, but `offscreen.js` stays connected and `handleControllerInputPacket()` never checks `consoleModeEnabled`. The phone can still trigger `HOME` (navigating the tab), `PAUSE` (`Escape`), `MUTE`, or game inputs while Console Mode is OFF.
- **Fix:** Guard `handleControllerInputPacket()` with `if (!consoleModeEnabled) return;`.

### 7. [High] `REGISTER_POKI_TAB` lock-steal branch skips mode/mute/offscreen sync
- **Location:** `extension/background.js` (lines 269–280)
- **Details:** When the previously locked tab is closed or navigated away from Poki, the new tab acquires `lockedTabId`, but unlike lines 247–255, this branch never updates `hostSessionState.mode`, `hostSessionState.muted`, or calls `updateOffscreenState()`.
- **Fix:** Reuse the same state-update logic as lines 247–255 when reassigning `lockedTabId`.

### 8. [Medium] Navigating the locked tab away from `poki.com` never releases `lockedTabId`
- **Location:** `extension/background.js` (lines 192–212)
- **Details:** `if (!isPokiUrl(currentUrl)) return;` exits early without clearing `lockedTabId` or resetting `hostSessionState.mode` to `'lobby'`.
- **Fix:** Clear `lockedTabId = null` and reset `hostSessionState.mode = 'lobby'` when the locked tab navigates to a non-Poki URL.

### 9. [Medium] Clicking the toolbar icon on a non-Poki tab hijacks an active session
- **Location:** `extension/background.js` (lines 148–158)
- **Details:** Always creates a new `poki.com` tab and overwrites `lockedTabId`, even if another Poki tab is already locked and paired.
- **Fix:** Check if `lockedTabId` still points to an open `poki.com` tab and focus it instead of hijacking the session.

---

## 3. Chrome Extension — Offscreen WebRTC Host (`extension/offscreen.js`)

### 10. [High] Socket.IO reconnect downgrades active WebRTC P2P to `'relay'`
- **Location:** `extension/offscreen.js` (lines 117–137)
- **Details:** On Socket.IO `connect`, the `host:create-room` callback unconditionally sets `transportMode = controllerConnected ? 'relay' : 'ready'`, even if `dataChannel.readyState === 'open'` (P2P is still active).
- **Fix:** Preserve `transportMode = 'p2p'` if `dataChannel && dataChannel.readyState === 'open'`.

### 11. [High] Host-side `relay:ping` freezes RTT at `18ms` (or stale P2P RTT)
- **Location:** `extension/offscreen.js` (lines 215–222, 240, 277–289)
- **Details:** `armFallbackTimer()` sets `rttMs = 18` if `rttMs === null`, and `relay:ping` only measures RTT when `rttMs === null`. Once fallback triggers or P2P drops, the host never measures real relay RTT again.
- **Fix:** Allow periodic `relay:ping` measurement whenever `transportMode !== 'p2p'` regardless of whether `rttMs` is non-null.

### 12. [Medium] `currentHostState.game` can never be cleared to `null`
- **Location:** `extension/offscreen.js` (lines 94, 388)
- **Details:** `game: msg.state.game || currentHostState.game` retains the previous game object when returning to the lobby.
- **Fix:** Check `'game' in msg.state` instead of truthiness.

---

## 4. Signaling & Relay Server (`server/server.js`)

### 13. [Critical] Cross-room / unauthenticated event & state injection
- **Location:** `server/server.js` (lines 282–366)
- **Details:** `webrtc:offer`, `webrtc:answer`, `webrtc:ice`, `relay:input`, `relay:state`, `relay:ping`, and `relay:pong` all resolve the target room via `const code = normalizeRoomCode(payload) || meta?.code;`.
- **Impact:** Any connected socket—even one not joined to the room—can pass `{ roomCode: 'ABCD', ... }` in a payload to inject inputs, hijack WebRTC signaling, or overwrite `room.state` (lines 332–338) in any active room.
- **Fix:** Always derive `code` strictly from `meta?.code` (`socketToRoom.get(socket.id)`), and verify `meta?.role === 'host'` for `relay:state` and `webrtc:offer`.

### 14. [High] `controller:join-room` does not evict the previous controller from `room:${code}`
- **Location:** `server/server.js` (lines 256–258)
- **Details:** When a second controller joins an occupied room, `room.controllerSocketId` is overwritten, but the previous controller's socket is never removed from `room:${code}`—so it continues receiving `relay:state` and `webrtc:offer`/`webrtc:ice` broadcasts.
- **Fix:** Before assigning `room.controllerSocketId = socket.id`, remove any existing `room.controllerSocketId` from `room:${code}` and notify it.

### 15. [Medium] `host:create-room` accepts non-alphabetic codes and doesn't leave previous rooms
- **Location:** `server/server.js` (lines 136–144, 155–167)
- **Details:** `normalizeRoomCode()` only trims/uppercases/slices to 4 chars without stripping non-`[A-Z]` characters (unlike `transport.js`). Calling `host:create-room` a second time on the same socket also leaves the socket subscribed to its previous `room:*`.
- **Fix:** Strip `[^A-Z]` in `normalizeRoomCode()` and leave any previous room in `host:create-room`.

---

## 5. TV Lobby UI, QR Generator & CSS (`extension/content/content-top.js`, `tv-lobby.css`, `manifest.json`)

### 16. [High] `QRGenerator.encodeMatrix()` silently corrupts URLs longer than 134 bytes
- **Location:** `extension/content/content-top.js` (lines 91–99)
- **Details:** `version` defaults to `3` (53-byte capacity). If `text` exceeds Version 6 capacity (134 bytes), the version-selection loop finishes without updating `version`, leaving it at `3` and overflowing/truncating `dataCw`.
- **Fix:** Clamp/fallback to Version 6 or support higher QR versions (e.g., V7–V10) / throw a clear error if capacity is exceeded.

### 17. [Medium] Broad `[class*="Ad"]` selector in Stage Mode
- **Location:** `extension/content/tv-lobby.css` (line 391)
- **Details:** Case-sensitive substring match `display: none !important` hides any Poki DOM element whose class contains `Ad` (e.g., `Audio`, `Adaptive`, `Advance`), which can accidentally hide legitimate game wrappers.
- **Fix:** Use more specific ad selectors rather than a broad `*Ad*` substring match.

### 18. [Medium] No retry when `REGISTER_POKI_TAB` fails during SW wake-up
- **Location:** `extension/content/content-top.js` (lines 674–679)
- **Details:** If `chrome.runtime.lastError` occurs, it mounts the Lobby UI without retrying registration, leaving `ROOM: ----` stuck.
- **Fix:** Retry `REGISTER_POKI_TAB` with a short backoff when `chrome.runtime.lastError` is returned.

### 19. [Low] Unescaped `game.title` / `game.thumbnail` in `innerHTML`
- **Location:** `extension/content/content-top.js` (lines 473–495), `server/public/index.html` (lines 238–246)
- **Details:** Game metadata is interpolated directly into HTML template strings without escaping, creating an XSS vector if `games.json` is ever untrusted.

### 20. [Low] Missing `http://127.0.0.1:3000/*` in `host_permissions`
- **Location:** `extension/manifest.json` (line 17)
- **Details:** `content-top.js` (line 286) explicitly checks for `127.0.0.1`, but `manifest.json` only grants `http://localhost:3000/*`.

---

## 6. Mobile PWA Controller (`server/public/controller/transport.js`, `app.js`, `gyro.js`, `index.html`)

### 21. [High] `_applyRemoteState()` leaks previous game properties into subsequent games
- **Location:** `server/public/controller/transport.js` (lines 464–466)
- **Details:** `{ ...this.state.game, ...nextState.game }` merges the old game config into the new one. Switching from *Stickman Hook* (`holdMode: true`) to any game that omits `holdMode` leaves `holdMode: true` enabled.
- **Fix:** Replace `this.state.game` with `nextState.game` instead of shallow-merging it with the previous game.

### 22. [High] Socket.IO reconnect tears down working WebRTC P2P connection
- **Location:** `server/public/controller/transport.js` (lines 88–99)
- **Details:** When Socket.IO reconnects, `connect` automatically calls `this.joinRoom(this.roomCode)`, which triggers `controller:connected` on the host (`offscreen.js:158`) and forces `startWebRTCOffer()`, closing the active `RTCPeerConnection` and `RTCDataChannel`.
- **Fix:** Skip re-initiating `startWebRTCOffer()` on the host (or avoid tearing down `pc`) if `dataChannel.readyState === 'open'`.

### 23. [High] `bindHoldableKeyButton()` lacks pointer capture & `pointerId` tracking
- **Location:** `server/public/controller/app.js` (lines 533–568)
- **Details:** Sliding a thumb slightly off a D-Pad/Action button triggers `pointerleave` and immediately sends `keyUp` while the finger is still down, and multi-touch interactions can interfere without `e.pointerId` checks.
- **Fix:** Call `element.setPointerCapture(e.pointerId)`, track `activePointerId`, and ignore events from other pointers.

### 24. [Medium] `sendInput()` and `_sendPing()` emit to server before pairing
- **Location:** `server/public/controller/transport.js` (lines 410, 428–441)
- **Details:** `sendInput()` checks `this.roomCode` instead of `this.isPaired`, and `_startPingLoop()` sends `relay:ping` with `roomCode: ''` every 2 seconds while sitting on the pairing screen.
- **Fix:** Require `this.isPaired` before emitting `relay:input` or `relay:ping`.

### 25. [Medium] Pairing modal has no Close/Cancel button when opened from `lobbyRoomBadge`
- **Location:** `server/public/controller/app.js` (lines 396–402), `server/public/controller/index.html` (lines 331–365)
- **Details:** Tapping the room badge opens `#pairing-backdrop` with no way to dismiss it without re-entering a room code or entering Demo Mode.
- **Fix:** Add a Cancel/Close button when `transport.isPaired` is already true.

### 26. [Medium] `gyro.js` lacks `[-180, 180]` angle wrap-around in `_processTilt()`
- **Location:** `server/public/controller/gyro.js` (line 127)
- **Details:** `rawDeg - this.zeroOffsetDeg` can jump to ±360° if `beta` wraps across ±180°.
- **Fix:** Normalize `delta = ((delta + 180) % 360 + 360) % 360 - 180`.

### 27. [Low] `renderArenaCanvas()` runs an infinite `requestAnimationFrame` loop in all views
- **Location:** `server/public/controller/app.js` (lines 696–779)
- **Details:** Runs continuously even when in Lobby or Gyro views, draining mobile battery.
- **Fix:** Only schedule `requestAnimationFrame` when `view-playing` with `swipe-arena` is active (or when particles are active).
