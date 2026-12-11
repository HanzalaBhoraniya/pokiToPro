/**
 * Poki to Pro — Extension Configuration
 * Shared across Service Worker (background.js), Offscreen Document (offscreen.js),
 * and Top-Frame Content Script (content-top.js).
 */
const DEFAULT_SERVER_URL = 'https://pokitopro.onrender.com';

const POKI_PRO_CONFIG = {
  DEFAULT_SERVER_URL,
  SERVER_URL: DEFAULT_SERVER_URL
};

if (typeof globalThis !== 'undefined') {
  globalThis.DEFAULT_SERVER_URL = DEFAULT_SERVER_URL;
  globalThis.POKI_PRO_CONFIG = POKI_PRO_CONFIG;
}
