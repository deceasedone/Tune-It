'use strict';
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const cache = new Map();
const timers = new Map();

const fileFor = (name) => path.join(app.getPath('userData'), `${name}.json`);

function read(name, fallback = {}) {
  if (cache.has(name)) return cache.get(name);
  let data = fallback;
  try {
    data = JSON.parse(fs.readFileSync(fileFor(name), 'utf8'));
  } catch {
    /* first run or corrupt file: start from fallback */
  }
  cache.set(name, data);
  return data;
}

function writeNow(name) {
  const file = fileFor(name);
  const tmp = `${file}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(cache.get(name) ?? {}, null, 1));
    fs.renameSync(tmp, file);
  } catch (err) {
    console.error(`[store] failed to save ${name}:`, err.message);
  }
}

function write(name, data, { immediate = false } = {}) {
  cache.set(name, data);
  clearTimeout(timers.get(name));
  if (immediate) return writeNow(name);
  timers.set(name, setTimeout(() => writeNow(name), 400));
}

function flushAll() {
  for (const [name, t] of timers) {
    clearTimeout(t);
    writeNow(name);
  }
  timers.clear();
}

module.exports = { read, write, flushAll };
