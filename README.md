# Poki to Pro — Smart TV Console & Smartphone Controller

**Poki to Pro** turns `https://poki.com` into a 10-foot Smart TV gaming console controlled directly by your smartphone over ultra-low-latency **WebRTC P2P** (`RTCDataChannel`) with automatic **WebSocket Relay** fallback.

---

## Download for Google Chrome (Free `.zip`)

### 👉 **[Download for Google Chrome (Free `.zip`)](https://github.com/HanzalaBhoraniya/pokiToPro/releases/latest/download/poki-to-pro-extension.zip)**

*(Works on **Google Chrome**, **Microsoft Edge**, **Brave**, **Opera**, **Vivaldi**, and **Arc** — no coding required.)*

### Quick 3-Step Install
1. **Download & Unzip:** Click the link above to download `poki-to-pro-extension.zip` and extract (unzip) the folder onto your computer.
2. **Enable Developer Mode:** Open `chrome://extensions` in Chrome (or `edge://extensions` in Edge) and switch **Developer mode** **ON** in the top-right corner.
3. **Load & Play:** Click **Load unpacked**, select the extracted folder, and open [`https://poki.com`](https://poki.com). Scan the QR code on your screen with your phone to start playing!

---

## Supported Games (10 Playable + 1 In Progress)

| # | Game | Controller Mode |
| --- | --- | --- |
| 1 | **Subway Surfers** | 4-Way Swipe Arena + Double-Tap Hoverboard |
| 2 | **Tunnel Rush** | Tactile Left/Right Arcade Steering + Gyro Option |
| 3 | **Temple Run 2** | 4-Way Swipe Arena + Tilt Steering |
| 4 | **Crossy Road** | 4-Way Directional D-Pad |
| 5 | **Stickman Hook** | Hold-to-Swing Arcade Trigger |
| 6 | **Jetpack Joyride** | Hold-to-Fly Arcade Trigger |
| 7 | **Neon Challenge Legends** | Precision Jump Arcade Trigger |
| 8 | **MR RACER - Car Racing** | Landscape Gyro Steering Wheel + Gas/Brake/Nitro Pedals |
| 9 | **Dino Game** | Instant Jump & Duck Controls |
| 10 | **Level Devil** | Multi-Touch Simultaneous D-Pad + Jump |
| 11 | **Blockheads** | *Under Construction* |

### Key Features
- **Zero Game Hosting / Zero DMCA:** Every game runs directly from Poki's official servers inside your browser.
- **Persistent MV3 Offscreen WebRTC Host:** Navigating between the Smart TV Lobby (`poki.com`) and Fullscreen Game Stage (`poki.com/en/g/*`) keeps your phone connected without re-pairing.
- **100% Landscape Handheld Controller + Trackpad Mode:** Switch to the built-in **Trackpad Virtual Cursor** at any time to click in-game menus, skip prompts, or pause screens from your couch.
- **15-Second Disconnect-to-Home Safety:** If a phone disconnects mid-game, the console automatically counts down and returns cleanly to the Smart TV Lobby.

---

## Developer Guide

### 1. Local Testing (PC + Smartphone on Same Wi-Fi)

From the repository root, install dependencies and boot the signaling/controller server on port `3000`:

```bash
npm install
npm start
```

- Server overview & catalog preview: `http://localhost:3000`
- Live game catalog JSON: `http://localhost:3000/games.json`
- Smart Wi-Fi LAN IP discovery: `http://localhost:3000/api/network-info`
- Mobile Landscape Controller: `http://localhost:3000/controller`

### 2. Packaging the Store-Ready Extension `.zip`

Validate `extension/manifest.json`, bundled game covers, icons, and production URL, then build `dist/poki-to-pro-extension.zip`:

```bash
npm run package:ext
```

### 3. Automated GitHub Releases

This repository includes `.github/workflows/release-extension.yml`, which automatically builds and attaches `dist/poki-to-pro-extension.zip` to the latest GitHub Release:
- **Auto-Release on Push:** Every commit pushed to `main` automatically builds and publishes a new versioned release (`v1.0.<run_number>`) marked as **Latest**.
- **One-Click Publish:** Open the **Actions** tab → **Release Poki to Pro Extension** → **Run workflow** (leave the tag blank to auto-version, or enter a custom tag like `v1.1.0`).
- **Tag Publish:** Push any version tag matching `v*` (e.g., `git tag v1.1.0 && git push origin v1.1.0`).

### 4. Production Server Deployment (Render)

1. Connect this repository in your [Render Dashboard](https://dashboard.render.com) as a **Web Service** (`npm install` / `npm start`).
2. Point `DEFAULT_SERVER_URL` in `extension/config.js` to your Render HTTPS URL (currently configured for `https://pokitopro.onrender.com`).
3. Run `npm run package:ext` or trigger the GitHub Release workflow to distribute the updated extension.
