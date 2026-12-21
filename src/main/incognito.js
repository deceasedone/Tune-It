'use strict';
/**
 * Whether incognito is on, for the main process. Anything that looks up a song on the web goes
 * through fetch() here, so in incognito it leaves nothing in the disk cache or the cookies.
 */
const { net } = require('electron');

let on = false;

module.exports = {
  set: (value) => (on = !!value),
  isOn: () => on,
  fetch: (url, options = {}) => net.fetch(url, on ? { ...options, cache: 'no-store', credentials: 'omit' } : options),
};
