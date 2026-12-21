'use strict';
/**
 * Google sign-in window: Firefox has no navigator.userAgentData, so hide Chromium's before any
 * page script runs. A user agent that says Firefox next to Chromium's client hints looks like an
 * embedded browser to Google, which then refuses to sign in.
 */
const { contextBridge, webFrame } = require('electron');

function hideClientHints() {
  try {
    Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => undefined, configurable: true });
  } catch {
    /* already gone */
  }
}

if (typeof contextBridge.executeInMainWorld === 'function') contextBridge.executeInMainWorld({ func: hideClientHints });
else webFrame.executeJavaScript(`(${hideClientHints.toString()})()`);
