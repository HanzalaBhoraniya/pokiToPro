/**
 * Poki to Pro — Extension Configuration
 * Shared across Service Worker (background.js), Offscreen Document (offscreen.js),
 * and Top-Frame Content Script (content-top.js).
 * Wrapped in an IIFE to avoid top-level lexical const collisions during importScripts().
 */
(function (root) {
  const serverUrl = 'https://pokitopro.onrender.com';
  const config = {
    DEFAULT_SERVER_URL: serverUrl,
    SERVER_URL: serverUrl
  };

  if (root) {
    root.POKI_PRO_CONFIG = config;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
