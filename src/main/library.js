'use strict';
/** Local music library: folder scanning, tag reading and embedded cover extraction. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app } = require('electron');
const store = require('./store');
const { allowMedia, mediaUrl } = require('./protocol');

const EXTS = new Set(['.mp3', '.flac', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav', '.webm']);
const STORE = 'library';
let mm = null;
let scanning = null;

const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
const coversDir = () => path.join(app.getPath('userData'), 'covers');

function state() {
  return store.read(STORE, { folders: [], files: {} });
}

async function metadataLib() {
  if (!mm) mm = await import('music-metadata');
  return mm;
}

async function walk(dir, out, depth = 0) {
  if (depth > 12) return;
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, out, depth + 1);
    else if (EXTS.has(path.extname(e.name).toLowerCase())) out.push(full);
  }
}

async function saveCover(picture, key) {
  if (!picture || !picture.data) return '';
  const name = `${hash(key)}.jpg`;
  const file = path.join(coversDir(), name);
  try {
    await fs.promises.access(file);
  } catch {
    await fs.promises.mkdir(coversDir(), { recursive: true });
    await fs.promises.writeFile(file, Buffer.from(picture.data));
  }
  return `tune://app/__cover/${name}`;
}

async function readTrack(file, stat) {
  const { parseFile } = await metadataLib();
  let common = {};
  let format = {};
  try {
    const meta = await parseFile(file, { duration: false, skipCovers: false });
    common = meta.common || {};
    format = meta.format || {};
  } catch {
    /* unreadable tags: fall back to the file name */
  }
  const artist = common.artist || common.albumartist || (common.artists && common.artists.join(', ')) || 'Unknown artist';
  const album = common.album || '';
  const artwork = await saveCover(common.picture && common.picture[0], `${common.albumartist || artist}|${album || file}`);
  return {
    id: `local:${hash(file)}`,
    source: 'local',
    title: common.title || path.basename(file, path.extname(file)),
    artist,
    artists: common.artists && common.artists.length ? common.artists : [artist],
    album,
    year: common.year || null,
    trackNo: (common.track && common.track.no) || null,
    duration: Math.round(format.duration || 0),
    artwork,
    addedAt: Math.round(stat.mtimeMs),
    ref: { path: file, url: mediaUrl(file) },
  };
}

function list() {
  const s = state();
  const tracks = Object.values(s.files).map((f) => f.track);
  for (const t of tracks) allowMedia(t.ref.path);
  return { folders: s.folders, tracks, scanning: !!scanning };
}

async function scan(onProgress = () => {}) {
  if (scanning) return scanning;
  scanning = (async () => {
    const s = state();
    const found = [];
    for (const folder of s.folders) await walk(folder, found);
    const next = {};
    let done = 0;
    const queue = [...found];
    const worker = async () => {
      while (queue.length) {
        const file = queue.shift();
        try {
          const stat = await fs.promises.stat(file);
          const prev = s.files[file];
          next[file] =
            prev && prev.mtime === stat.mtimeMs && prev.size === stat.size
              ? prev
              : { mtime: stat.mtimeMs, size: stat.size, track: await readTrack(file, stat) };
        } catch {
          /* file vanished mid-scan */
        }
        done += 1;
        if (done % 25 === 0 || done === found.length) onProgress({ done, total: found.length });
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    store.write(STORE, { folders: s.folders, files: next });
    return list();
  })();
  try {
    return await scanning;
  } finally {
    scanning = null;
  }
}

function addFolder(folder) {
  const s = state();
  if (!s.folders.includes(folder)) s.folders.push(folder);
  store.write(STORE, s);
}

function removeFolder(folder) {
  const s = state();
  s.folders = s.folders.filter((f) => f !== folder);
  for (const file of Object.keys(s.files)) if (file.startsWith(folder)) delete s.files[file];
  store.write(STORE, s);
  return list();
}

/** Read tags for loose files (drag & drop / open dialog) without adding them to the library. */
async function probe(files) {
  const out = [];
  for (const file of files) {
    if (!EXTS.has(path.extname(file).toLowerCase())) continue;
    try {
      const stat = await fs.promises.stat(file);
      allowMedia(file);
      out.push(await readTrack(file, stat));
    } catch {
      /* skip unreadable */
    }
  }
  return out;
}

module.exports = { list, scan, addFolder, removeFolder, probe, EXTS };
