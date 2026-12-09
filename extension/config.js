/**
 * Poki to Pro — Extension Configuration
 * Shared across Service Worker (background.js), Offscreen Document (offscreen.js),
 * and Top-Frame Content Script (content-top.js).
 */
const POKI_PRO_CONFIG = {
  SERVER_URL: 'http://localhost:3000'
};

if (typeof globalThis !== 'undefined') {
  globalThis.POKI_PRO_CONFIG = POKI_PRO_CONFIG;
}
