'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const INVOKE = /^(app|store|win|shell|lyrics|library|spotify|import|catalog|adblock|guest|np):[a-zA-Z]+$/;
const EVENTS = new Set(['win:state', 'media:key', 'library:progress', 'guest:login-done', 'adblock:stats', 'np:state', 'settings:changed', 'overlay:suppress']);

contextBridge.exposeInMainWorld('tune', {
  invoke(channel, ...args) {
    if (!INVOKE.test(channel)) return Promise.reject(new Error(`Blocked channel ${channel}`));
    return ipcRenderer.invoke(channel, ...args);
  },
  on(channel, fn) {
    if (!EVENTS.has(channel)) return () => {};
    const listener = (_e, ...args) => fn(...args);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  pathForFile(file) {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
});
