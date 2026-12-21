'use strict';
/**
 * tune://app/…  — one privileged, same-origin scheme for everything the UI loads:
 *   /src/…, /node_modules/…   static app files (fonts come from node_modules)
 *   /__media/<b64url path>    local audio with HTTP range support
 *   /__cover/<file>           cached cover art from local files
 *   /__img?u=<https url>      remote image proxy (same-origin, so canvas can read pixels)
 */
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { protocol, app } = require('electron');
const { parseRange } = require('./range');
const incognito = require('./incognito');

const ROOT = path.resolve(__dirname, '..', '..');
const allowedMedia = new Set();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
  '.webm': 'audio/webm',
};

function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'tune',
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, codeCache: true },
    },
  ]);
}

const notFound = () => new Response('Not found', { status: 404 });

function allowMedia(filePath) {
  allowedMedia.add(path.resolve(filePath).toLowerCase());
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function serveStatic(rel) {
  const file = path.resolve(ROOT, '.' + rel);
  if (!isInside(file, ROOT)) return notFound();
  try {
    const buf = await fs.promises.readFile(file);
    return new Response(buf, {
      headers: {
        'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        // App code must never be served stale after an update; fonts never change.
        'cache-control': rel.startsWith('/node_modules/') ? 'max-age=31536000, immutable' : 'no-store',
      },
    });
  } catch {
    return notFound();
  }
}

async function serveMedia(encoded, request) {
  let file;
  try {
    file = Buffer.from(encoded, 'base64url').toString('utf8');
  } catch {
    return notFound();
  }
  if (!allowedMedia.has(path.resolve(file).toLowerCase())) return new Response('Forbidden', { status: 403 });
  let stat;
  try {
    stat = await fs.promises.stat(file);
  } catch {
    return notFound();
  }
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const base = {
    'content-type': type,
    'accept-ranges': 'bytes',
    'access-control-allow-origin': '*',
    'cache-control': 'no-store',
  };
  const header = request.headers.get('range');
  if (header) {
    const r = parseRange(header, stat.size);
    if (!r) return new Response(null, { status: 416, headers: { ...base, 'content-range': `bytes */${stat.size}` } });
    const stream = Readable.toWeb(fs.createReadStream(file, { start: r.start, end: r.end }));
    return new Response(stream, {
      status: 206,
      headers: { ...base, 'content-length': String(r.end - r.start + 1), 'content-range': `bytes ${r.start}-${r.end}/${stat.size}` },
    });
  }
  const stream = Readable.toWeb(fs.createReadStream(file));
  return new Response(stream, { status: 200, headers: { ...base, 'content-length': String(stat.size) } });
}

// Small in-memory LRU for proxied images (covers are requested by palette, background and UI).
const imgCache = new Map();
const IMG_CACHE_MAX = 120;

async function serveImage(u) {
  let url;
  try {
    url = new URL(u);
  } catch {
    return notFound();
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return notFound();
  const key = url.href;
  let hit = imgCache.get(key);
  if (!hit) {
    try {
      const res = await incognito.fetch(key, { headers: { accept: 'image/avif,image/webp,image/*,*/*;q=0.8' } });
      if (!res.ok) return new Response(null, { status: res.status });
      hit = { type: res.headers.get('content-type') || 'image/jpeg', buf: Buffer.from(await res.arrayBuffer()) };
      imgCache.set(key, hit);
      if (imgCache.size > IMG_CACHE_MAX) imgCache.delete(imgCache.keys().next().value);
    } catch {
      return new Response(null, { status: 502 });
    }
  } else {
    imgCache.delete(key);
    imgCache.set(key, hit);
  }
  return new Response(hit.buf, {
    headers: { 'content-type': hit.type, 'access-control-allow-origin': '*', 'cache-control': 'max-age=86400' },
  });
}

async function serveCover(name) {
  const dir = path.join(app.getPath('userData'), 'covers');
  const file = path.resolve(dir, name);
  if (!isInside(file, dir)) return notFound();
  try {
    return new Response(await fs.promises.readFile(file), {
      headers: { 'content-type': 'image/jpeg', 'cache-control': 'max-age=604800' },
    });
  } catch {
    return notFound();
  }
}

function installProtocol() {
  protocol.handle('tune', async (request) => {
    const url = new URL(request.url);
    if (url.host !== 'app') return notFound();
    const p = decodeURIComponent(url.pathname);
    if (p.startsWith('/__media/')) return serveMedia(p.slice('/__media/'.length), request);
    if (p.startsWith('/__cover/')) return serveCover(p.slice('/__cover/'.length));
    if (p === '/__img') return serveImage(url.searchParams.get('u') || '');
    if (p.startsWith('/src/') || p.startsWith('/node_modules/@fontsource-variable/')) return serveStatic(p);
    return notFound();
  });
}

const mediaUrl = (filePath) => `tune://app/__media/${Buffer.from(filePath, 'utf8').toString('base64url')}`;

module.exports = { registerScheme, installProtocol, allowMedia, mediaUrl };
