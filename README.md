# Poki to Pro — Smart TV Console & WebRTC P2P Smartphone Controller

**Poki to Pro** transforms `https://poki.com` into a hands-free, 10-foot Smart TV gaming console controlled entirely by a smartphone over ultra-low-latency **WebRTC P2P** (`RTCDataChannel` with `{ ordered: false, maxRetransmits: 0 }`) and an automatic 2.5-second **Socket.IO WebSocket Relay** fallback.

- **Zero Game Hosting / Zero DMCA:** All games stream directly from Poki's official servers in the user's browser.
- **Persistent MV3 Offscreen WebRTC Host:** Navigating between `poki.com` (TV Lobby) and `poki.com/en/g/*` (Fullscreen Game Stage) never disconnects the paired smartphone.
- **3 Adaptive Mobile Controller Profiles:**
  - `swipe-4way` (Portrait 28px Instant Swipe Arena + Double-Tap `Space`): *Subway Surfers*, *Temple Run 2*, *Tomb of the Mask*
  - `gyro-steer` (Landscape `844×390` Racing-Wheel Cockpit with live attitude dial & `RECENTER`): *Tunnel Rush*
  - `dpad` (Portrait Tactile Arcade D-Pad with discrete or continuous `holdMode` `keyDown`/`keyUp`): *Crossy Road*, *Stickman Hook*, *Jetpack Joyride*, *Geometry Dash*

---

## 1. Local Testing Guide (PC + Smartphone on Same Wi-Fi)

### Step 1: Boot the Signaling & Controller Server
From the repository root, install dependencies and start the server on port `3000`:

```bash
npm install
npm start
```

- Server status & 8-game catalog preview: `http://localhost:3000`
- Live game catalog JSON: `http://localhost:3000/games.json`
- Smart Wi-Fi LAN IP discovery: `http://localhost:3000/api/network-info`
- Standalone Mobile PWA Controller: `http://localhost:3000/controller`

### Step 2: Load the Manifest V3 Chrome Extension
1. Open Google Chrome on your PC and navigate to `chrome://extensions`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** and select the `extension/` folder inside this repository.
4. Confirm **"Poki to Pro — Smart TV Console"** appears with zero errors.

### Step 3: Launch Console Mode & Pair Your Phone
1. Click the **Poki to Pro** extension icon in your Chrome toolbar (or open `https://poki.com` directly).
2. `poki.com` immediately transforms into the **Obsidian & Electric Cyan Smart TV Console Launcher** with a 4-character Room Code (`ROOM: ABCD`) and scannable QR code in the top-right dock.
3. Click anywhere once on the TV screen to unlock **TV Fullscreen & Audio**.
4. Connect your smartphone to the **same Wi-Fi network** as your PC and scan the QR code on the TV screen using your phone's camera:
   - Because `extension/content/content-top.js` queries `GET /api/network-info`, the QR code automatically encodes your PC's Wi-Fi LAN IP (`http://192.168.x.x:3000/controller/?room=ABCD`) so your phone connects immediately without typing URLs.
5. Use the phone's **D-Pad** to highlight any of the 8 games and tap **OK / PLAY** to launch!

---

## 2. Production Deployment on Render (Singapore Region)

### Step 1: Deploy the Node.js Signaling & Controller Server
1. Push this repository to GitHub.
2. In your [Render Dashboard](https://dashboard.render.com), click **New +** → **Web Service** and connect your repository.
3. Configure the Render service settings:
   - **Name:** `poki-to-pro-relay`
   - **Region:** `Singapore (Southeast Asia)` (or closest region to your players for minimum WebSocket relay RTT)
   - **Runtime:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
4. Click **Create Web Service** and copy your deployed HTTPS URL (e.g. `https://poki-to-pro-relay.onrender.com`).

### Step 2: Point the Chrome Extension to Your Render URL
1. Open `extension/config.js` and update `SERVER_URL` to your deployed Render URL (no trailing slash):

```javascript
const POKI_PRO_CONFIG = {
  SERVER_URL: 'https://poki-to-pro-relay.onrender.com'
};
```

2. In Chrome (`chrome://extensions`), click the **Reload** icon on the **Poki to Pro** extension card.
3. Open `https://poki.com`—the QR Pairing Dock will now encode `https://poki-to-pro-relay.onrender.com/controller/?room=XXXX`, enabling any smartphone (even over 5G/LTE or strict guest Wi-Fi) to pair with the PC over WebRTC P2P or automatic WebSocket Relay.
