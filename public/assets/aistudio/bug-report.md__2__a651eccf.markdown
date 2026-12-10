# Poki to Pro (`pokiToPro`) — Comprehensive Bug & Edge-Case Audit Report

**Repository:** `https://github.com/HanzalaBhoraniya/pokiToPro`  
**Audited Commit:** `da9713a` (`feat: add FPS Claw controller support and mouse delta packets`)  
**Total Bugs & Edge Cases Identified:** **27** (across Controller App, Transport/WebRTC, MV3 Extension, Content Injection, Gyro Engine, and Signaling Server)

---

## Executive Summary: Your 3 Reported Issues

| # | Reported Symptom | Root Cause(s) | Severity |
|---|---|---|---|
| **1** | **Controller doesn't respond after turning it on** | **3 compounding causes:** (a) `app.js:2924` calls `transport.init()` which **does not exist** (`TypeError`), and `app.js:2780` calls `transport.connectToRoom()` instead of `joinRoom()`, breaking manual room entry; (b) `manifest.json:45-51` only injects `content-frames.js` into 5 Poki domains—games hosted on any other CDN iframe receive **zero inputs**; (c) `background.js:363-403` enables `consoleModeEnabled = true` from a non-Poki tab without reloading the existing Poki tab, leaving `content-top.js` unmounted. | **CRITICAL** |
| **2** | **Latency numbers are stuck / not changing** | **5 compounding causes:** (a) `app.js:883` and `content-top.js:498,689` hardcode `'4ms'` whenever `rttMs` is `null` (and `app.js:887` shows `Relay • 4ms` even while `'connecting'`); (b) `offscreen.js` has **no periodic ping loop**—it only pings in reply to phone `OP_PING`, and drops updates inside a `450ms` `lastBroadcastTelemetryTs` throttle (`offscreen.js:206`); (c) `rttSamples` (7-sample P50 median) is **never cleared** on `p2p ↔ relay` fallback (`offscreen.js:494,542`, `transport.js:505,530`), freezing the median on old `3–4ms` P2P values for 6+ seconds; (d) `pingFrame`/`pongFrame` `Uint8Array(2)` buffers are mutated in-place before async `dataChannel.send()`. | **HIGH** |
| **3** | **Swiping arrow once passes twice (losing Subway Surfers)** | **2 compounding causes:** (a) `app.js:1409-1433` (`attachSwipePad`) fires `key` as soon as finger movement hits `28px` and **immediately resets `anchorX/anchorY` without locking the gesture or adding a cooldown**—a normal 60–120px thumb swipe triggers **2–4 arrow keys** in one swipe; (b) `background.js:815` only deduplicates dual-path (P2P + Socket.IO Relay) packets for `450ms`—if the Socket.IO relay copy arrives `>= 450ms` after P2P (common on Render/congested Wi-Fi), `isDuplicateDualPathInput` returns `false` and **re-executes the same arrow key a second time**. | **CRITICAL** |

---

## Detailed Bug Catalog (All 27 Bugs & Edge Cases)

### Category A: Controller App & UI (`server/public/controller/app.js`)

#### Bug #1 — Uncaught `TypeError: transport.init is not a function` on Boot
- **File:** `server/public/controller/app.js:2924` (vs `server/public/controller/transport.js:167-210`)
- **Description:** The final line of `app.js` calls `transport.init()`, but `ControllerTransport` initializes in `constructor()` and has **no `init()` method**.
- **Impact:** Throws an uncaught `TypeError` on every controller page load.

#### Bug #2 — Manual Room Code Pairing Crashes (`transport.connectToRoom is not a function`)
- **File:** `server/public/controller/app.js:2780` (vs `server/public/controller/transport.js:387`)
- **Description:** Clicking **CONNECT** in the "Pair with TV" modal calls `transport.connectToRoom(code)`, whereas `ControllerTransport` only defines `joinRoom(rawCode, callback)`.
- **Impact:** Manually typing a 4-letter Room Code and tapping **CONNECT** throws a `TypeError` and never connects.

#### Bug #3 — Swipe Pad Fires Multiple Arrow Keys per Single Swipe (Subway Surfers Double-Lane Bug)
- **File:** `server/public/controller/app.js:1409-1433`
- **Description:** `attachSwipePad` checks `dist >= 28` (`swipeThresholdPx`) in `pointermove`, sends `{ type: 'key', key: keyToFire }`, and immediately resets `swipeState.anchorX = x; swipeState.anchorY = y;` without setting a gesture lock or cooldown.
- **Impact:** A single 60–120px thumb swipe fires `ArrowLeft`/`ArrowRight`/`ArrowUp`/`ArrowDown` **2 to 4 times**, causing double lane switches and immediate crashes in Subway Surfers and Tomb of the Mask.

#### Bug #4 — Trackpad "LEFT CLICK" Button Double-Clicks on Every Quick Tap
- **File:** `server/public/controller/app.js:2050-2075`
- **Description:** `btnTrackpadLeftClick` sends `leftDown` on `pointerdown`. On `pointerup`, it sends `leftUp` (which dispatches `pointerup` + `mouseup` + `click` in `content-frames.js:549`) **AND** if `elapsed < 240ms`, it **also** sends `leftClick` (which dispatches a second `mousedown` + `mouseup` + `click`).
- **Impact:** Every quick tap on the Trackpad's LEFT CLICK button registers as a **double-click**.

#### Bug #5 — Temple Run 2 (`tilt-swipe`) Buttons Fire Jump/Slide Before Swipe-Turning
- **File:** `server/public/controller/app.js:1609-1639`
- **Description:** `bindTiltPadButton` dispatches `ArrowDown` or `ArrowUp` immediately on `pointerdown` before checking whether the user is swiping horizontally (`pointermove`) to turn left/right. Also lacks a `pointercancel` listener, leaving `startPt` stuck if the OS cancels the touch.
- **Impact:** Trying to swipe-turn on the Tilt+Pad buttons always triggers an unintended Jump or Slide first.

#### Bug #6 — One-Button Pad Multi-Touch Strands `Space` Key Down Forever
- **File:** `server/public/controller/app.js:1530-1601`
- **Description:** `attachOneButtonPad` stores a single `state` object per pad without checking if a second finger is already active. A second `pointerdown` overwrites `state`, stranding the first pointer's `keyDown` without a matching `keyUp`.

#### Bug #7 — Gyro Dial Drag Gets Stuck if `pointercancel` Fires
- **File:** `server/public/controller/app.js:1176-1199`
- **Description:** `gyroDialCircle` and `racerDialCircle` listen to `window` `pointermove` and `pointerup`, but **not** `pointercancel`. If an incoming notification or OS gesture cancels the pointer, `draggingDial` remains `true` indefinitely.

#### Bug #8 — FPS Claw Fire/Scope Buttons Ignore `pointerId` on Multi-Touch
- **File:** `server/public/controller/app.js:1925-1950, 1968-1992`
- **Description:** `bindMouseFireButton` and `btnFpsScope` use boolean `firing`/`scoping` flags instead of tracking `e.pointerId`. A secondary pointer event or cancel can prematurely release or miss release.

#### Bug #9 — HUD Editor Drag Clamping Ignores CSS `scale()` Transform
- **File:** `server/public/controller/app.js:2346-2356`
- **Description:** `hudEditorCanvas` drag bounds use unscaled `itemEl.offsetWidth`/`offsetHeight`, while `dragOffsetX`/`dragOffsetY` come from scaled `getBoundingClientRect()`. Scaled HUD items (e.g. `150%`) can be clipped or jump when dragged.

#### Bug #10 — Hardcoded `'4ms'` Fallback Masks Disconnected / Unmeasured Latency
- **File:** `server/public/controller/app.js:883-890`, `extension/content/content-top.js:498,689`
- **Description:** When `rttMs` is `null` or `transportMode === 'connecting'`, the UI renders `'4ms'` (and `app.js:887` renders `Relay • 4ms` while still connecting). Users see a fake `4ms` that never changes until real pongs arrive.

---

### Category B: Transport, WebRTC & Latency Telemetry (`transport.js`, `offscreen.js`)

#### Bug #11 — `offscreen.js` Has No Periodic Ping Loop & Throttles Telemetry at `450ms`
- **File:** `extension/offscreen.js:201-220, 653, 833-846`
- **Description:** `offscreen.js` never runs a `setInterval` ping timer; it only calls `sendDataChannelPing(false)` when it receives `OP_PING` from the phone, and `broadcastTelemetry(false)` silently drops updates within `450ms` of the previous broadcast. If the phone's ping loop stalls or `450ms` throttling collides with `400ms` `HOST_PING_THROTTLE_MS`, the PC HUD latency stops updating.

#### Bug #12 — `rttSamples` Median Buffer Is Not Cleared on `p2p ↔ relay` Transitions
- **File:** `extension/offscreen.js:494,542,588`, `server/public/controller/transport.js:505,530,536`
- **Description:** The 7-sample Rolling Median (`P50`) `rttSamples` array is only cleared on full disconnect, never when falling back from P2P to Relay (or upgrading Relay to P2P).
- **Impact:** After falling back to Relay, the HUD stays stuck displaying old `3–4ms` P2P median values for 4+ relay pings (~6+ seconds).

#### Bug #13 — Shared `pingFrame` / `pongFrame` `Uint8Array` Buffers Mutated In-Place
- **File:** `extension/offscreen.js:102-103, 650-651, 843-844`, `server/public/controller/transport.js:184-187, 593-594, 862-863`
- **Description:** Both sides reuse a single 2-byte `Uint8Array` for `pingFrame` and `pongFrame`, mutating `frame[1] = seqByte` before `dataChannel.send(frame)`. If the browser's WebRTC stack reads the buffer asynchronously when queuing, a subsequent ping/pong overwrites `seqByte` in flight.

#### Bug #14 — `pingTimestamps[seqByte]` Is Never Cleared After `OP_PONG`
- **File:** `extension/offscreen.js:658-665`, `server/public/controller/transport.js:597-605`
- **Description:** `pingTimestamps[seqByte]` is left populated after receiving `OP_PONG`. A duplicate/reordered `OP_PONG` or a missed pong across a 256-packet wrap computes a stale/inflated RTT.

#### Bug #15 — Early WebRTC ICE Candidates Are Wiped When Offer Arrives Late
- **File:** `extension/offscreen.js:510`, `server/public/controller/transport.js:486`
- **Description:** Both `startWebRTCOffer()` and `_handleWebRTCOffer()` reset `pendingIceCandidates = []` *after* `cleanupPeerConnection()`, wiping any ICE candidates that arrived before `webrtc:offer` was processed.

#### Bug #16 — `cleanupPeerConnection()` Triggers Stale `dataChannel.onclose` / `onconnectionstatechange`
- **File:** `extension/offscreen.js:506, 541, 848-866`, `server/public/controller/transport.js:481, 529, 934-952`
- **Description:** Closing an old `RTCPeerConnection` / `RTCDataChannel` during renegotiation can fire `onclose` / `onconnectionstatechange` asynchronously after the new connection is assigned, causing the old event handler to downgrade `transportMode` to `'relay'` or tear down the new peer.

---

### Category C: MV3 Extension & Input Injection (`background.js`, `content-top.js`, `content-frames.js`, `manifest.json`)

#### Bug #17 — Cross-Origin Game Iframes Outside 5 Poki Domains Receive Zero Inputs
- **File:** `extension/manifest.json:45-51`, `extension/content/content-frames.js:197-207`
- **Description:** `content-frames.js` is only injected into `poki.com`, `*.poki.com`, `*.poki-cdn.com`, `*.poki-gdn.com`, and `*.poki.io`. Any Poki game embedded from another CDN (e.g., `cloudfront.net`, `gamedistribution.com`, `appspot.com`, etc.) never runs `content-frames.js`, while the top frame skips dispatching (`if (!canvas && primaryChildFrame) return;`).
- **Impact:** Controller pairs and shows green P2P, but the game does not respond at all.

#### Bug #18 — Dual-Path Relay Copy Executes Twice When Relay Latency Exceeds `450ms`
- **File:** `extension/background.js:805-826`
- **Description:** `isDuplicateDualPathInput` only remembers `seqByte` signatures for `450ms`. Because `transport.js` sends every discrete key over **both** WebRTC P2P and Socket.IO Relay, if the Relay copy arrives `>= 450ms` after P2P (very common on Render free-tier cold starts or congested Wi-Fi), `background.js` treats it as a new keypress and **executes the arrow/action a second time**.

#### Bug #19 — Enabling Console Mode From a Non-Poki Tab Leaves Existing Poki Tab Unmounted
- **File:** `extension/background.js:363-403`
- **Description:** Clicking the extension icon on a non-Poki tab sets `consoleModeEnabled = true` and focuses an existing `pokiTabs[0]` **without reloading it**. If `content-top.js` previously booted while `consoleModeEnabled` was `false`, it already tore down its UI and never mounts until manual refresh.

#### Bug #20 — `resolveGameForUrl` Retains Previous Game Config on Unknown `/g/<slug>` URLs
- **File:** `extension/background.js:241-266, 574, 622`
- **Description:** `resolveGameForUrl(currentUrl, hostSessionState.game)` returns `fallbackGame` (`hostSessionState.game`) if the new game slug isn't in `games.json`. Navigating from `mr-racer` to an unlisted Poki game keeps `mr-racer`'s controller profile active.

#### Bug #21 — `postFastGameInput` + `content-top.js` + `content-frames.js` Sends Up to 4x Duplicate IPCs
- **File:** `extension/background.js:35-66`, `extension/content/content-top.js:772-784`, `extension/content/content-frames.js:61-79, 752-761`
- **Description:** `postFastGameInput` falls back to `chrome.tabs.sendMessage` whenever no `frameId > 0` port is registered, which hits both `content-top.js` and `content-frames.js` across all frames, and both scripts then `postMessage` down to child iframes. Meanwhile `content-frames.js` only caches `MAX_SIGNATURE_CACHE = 64` signatures—at 60–120Hz `mouseDelta` / gyro rates, the cache flushes in ~0.5s.

#### Bug #22 — `dispatchCalibratedStartTap` Unconditionally Fires `Space` + `Enter` After Click
- **File:** `extension/content/content-frames.js:726-729`
- **Description:** Every `startTap` dispatches a mouse click **and** unconditionally fires `Space` followed by `Enter` 60ms later. In games where `Space`/`Enter` triggers pause, skip, or a second menu button, one tap performs two actions.

#### Bug #23 — `getPrimaryGameCanvas` Can Lock Onto a `1x1` Hidden Tracking Canvas
- **File:** `extension/content/content-frames.js:150`
- **Description:** `return maxArea >= 1000 ? bestCanvas : canvases[0] || null;` — during game boot before the WebGL canvas resizes, if a hidden `1x1` analytics/fingerprint `<canvas>` exists first in DOM order, `getPrimaryGameCanvas()` returns that hidden canvas instead of `null`.

#### Bug #24 — Virtual Cursor CSS `transform` Transition Adds 60ms Artificial Lag
- **File:** `extension/content/content-frames.js:326`
- **Description:** `#p2p-virtual-cursor` sets `transition: opacity 0.18s ease, transform 0.06s ease-out`. Interpolating `transform` over 60ms on every `mouseDelta` frame causes sluggish, rubber-banding cursor movement in Trackpad and FPS Claw modes.

---

### Category D: Gyroscope Engine (`server/public/controller/gyro.js`)

#### Bug #25 — FPS Gyro Aim Euler Angle Cross-Coupling / Gimbal Lock
- **File:** `server/public/controller/gyro.js:262-273`
- **Description:** `_processFpsGyroAim` combines raw Euler angles (`-alpha + sign * beta * 0.65` and `sign * gamma`) directly without quaternion/rotation-matrix delta math, causing axis cross-coupling and `> 25°` wrap spikes when tilting vertically.

#### Bug #26 — 3-Lane Tilt Stepping Fires Back-to-Back Keystrokes in Same Millisecond
- **File:** `server/public/controller/gyro.js:324-334`
- **Description:** When tilting rapidly from `-15°` (lane `-1`) to `+15°` (lane `+1`), the `while` loop emits two `ArrowRight` pulses in the exact same millisecond, which many games drop or coalesce into one lane move.

---

### Category E: Signaling & Relay Server (`server/server.js`)

#### Bug #27 — Nonexistent Room Codes Auto-Create Empty Rooms + Orphaned Room Memory Leak
- **File:** `server/server.js:261-280, 473-479`
- **Description:**
  1. `controller:join-room` creates a brand-new room with `hostSocketId: null` if the code doesn't exist, returning `ok: true` (`room:joined`) instead of an error when a user mistypes a room code.
  2. When a host disconnects, a 60s `cleanupTimer` is armed; if a controller joins that room during those 60s, line 263 clears `cleanupTimer` and never re-arms it if the host never returns—leaking the room in `rooms` Map permanently.
  3. If a new host reclaims an active `requestedCode` (lines 165-172), the old host socket is removed from `socketToRoom` without receiving any `room:error` notification.

---

## Recommended Fix Priority

1. **Immediate (Unblocks Controller & Gameplay):**
   - Remove `transport.init()` (`app.js:2924`) and fix `transport.connectToRoom(code)` → `transport.joinRoom(code)` (`app.js:2780`).
   - Add per-gesture lock / cooldown to `attachSwipePad` (`app.js:1409-1433`) so 1 swipe = 1 arrow key.
   - Increase `isDuplicateDualPathInput` window / use monotonic `seq` + `roomCode` in `background.js:815`.
   - Broaden `content-frames.js` `matches` in `manifest.json` (or inject via `chrome.scripting.executeScript` / `<all_urls>` optional/all_frames) so third-party game CDNs receive inputs.
2. **High (Fixes Latency Display & Stability):**
   - Clear `rttSamples` on `p2p ↔ relay` transitions, remove fake `'4ms'` fallback (show `'--'` until first pong), add host-side periodic ping or remove `450ms` telemetry drop, and allocate fresh 2-byte frames (or copy) instead of mutating shared `pingFrame`/`pongFrame`.
   - Fix `btnTrackpadLeftClick` double-click (`app.js:2067-2070`) and `bindTiltPadButton` swipe-vs-tap conflict (`app.js:1609-1639`).
3. **Medium/Low (Edge Cases & Server Hardening):**
   - Preserve early ICE candidates, guard stale `RTCPeerConnection` close events, fix `server.js` room-not-found & `cleanupTimer` leak, and remove the 60ms CSS `transform` transition on `#p2p-virtual-cursor`.
