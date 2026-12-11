# Privacy Policy — Poki to Pro (Smart TV Console)

**Effective Date:** December 10, 2026  
**Extension Name:** Poki to Pro — Smart TV Console

## 1. Overview
**Poki to Pro** is a browser extension that transforms Poki.com into a couch-play Smart TV console experience controlled by a smartphone over a local or peer-to-peer connection. We are committed to protecting user privacy through a strict zero-data-collection architecture.

## 2. No Personal Data Collection
**Poki to Pro does NOT collect, log, store, share, or sell:**
- Personal information (names, email addresses, phone numbers, or identifiers)
- Browsing history, search queries, or activity outside of Poki.com game sessions
- Account credentials, passwords, cookies, or payment details
- Analytics, telemetry profiles, advertising identifiers, or tracking beacons

## 3. How the Extension Works & Ephemeral Data Transmission
To pair your smartphone controller with your desktop browser tab on Poki.com:
1. **Temporary 4-Letter Room Code:** When Console Mode is active on Poki.com, the extension requests a temporary, randomly generated 4-letter session code from our signaling server (`https://pokitopro.onrender.com`) so your phone can discover and pair with your browser tab via QR code.
2. **Ephemeral Controller Inputs:** Button presses, D-Pad directions, trackpad cursor movements, and gyroscope steering angles from your phone are transmitted directly between your phone and browser over an encrypted peer-to-peer **WebRTC DataChannel** (or forwarded in-memory through the WebSocket relay if peer-to-peer UDP is blocked by your router).
3. **Zero Persistent Storage on Servers:** No controller inputs, room codes, or session states are ever written to a database or persisted to disk on our servers. All room state exists solely in volatile memory for the duration of your active gaming session and is immediately discarded when the tab or connection closes.

## 4. Local Browser Storage & Permissions
The extension uses least-privilege Chromium Manifest V3 permissions solely to operate the console interface:
- **`storage`:** Stores your local Console Mode toggle (`ON` / `OFF`), cached game catalog metadata, and active tab session state locally inside your own browser (`chrome.storage.local` and `chrome.storage.session`). This data never leaves your device.
- **`offscreen`:** Maintains the persistent WebRTC peer-to-peer data channel when navigating between the Poki.com TV Lobby and individual game pages.
- **`tabs`:** Ensures Single-Tab Console Lock on Poki.com and allows your phone controller to launch games, mute tab audio, or return to the Poki.com lobby.
- **Host Permissions (`poki.com`, `*.poki-cdn.com`, `*.poki-gdn.com`, `*.poki.io`, `*.onrender.com`):** Required strictly to display the Smart TV Lobby overlay on Poki.com, inject your phone controller's keystrokes into the active game canvas iframe, and connect to the pairing server.

## 5. Third-Party Services
Poki to Pro operates as an independent companion controller layer on top of Poki.com. Games played on Poki.com are governed by Poki's own terms and privacy policies. Poki to Pro does not embed any third-party analytics, ad networks, or external tracking scripts.

## 6. Changes to This Policy
If we make updates to this Privacy Policy, the revised policy will be posted in this file with an updated effective date.

## 7. Contact
For questions or concerns regarding this Privacy Policy or the Poki to Pro extension, please open an issue in the official project repository.
