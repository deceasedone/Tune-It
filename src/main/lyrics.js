'use strict';
/**
 * Lyrics from LRCLIB (free, community-run, time-synced LRC).
 * Requests go through the main process so we can send an honest User-Agent and cache results.
 */
const store = require('./store');
const incognito = require('./incognito');

const UA = 'TuneIt/0.1 (local desktop app)';
const API = 'https://lrclib.net/api';
const CACHE = 'lyrics-cache';
const CACHE_MAX = 1500;

function cleanTitle(s) {
  return String(s || '')
    .replace(/\s*[([](?:feat\.?|ft\.?|with|prod\.?)\s[^)\]]*[)\]]/gi, '')
    .replace(/\s*[([][^)\]]*(?:official|video|audio|lyrics?|visuali[sz]er|remaster(?:ed)?|explicit|clean|hd|4k|\bmv\b)[^)\]]*[)\]]/gi, '')
    .replace(/\s+-\s+(?:\d{4}\s+)?(?:digital\s+)?remaster(?:ed)?.*$/i, '')
    .replace(/\s+-\s+(?:official|lyric|from\s).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanArtist(s) {
  return String(s || '')
    .split(/\s*(?:,|&|\sx\s|\bfeat\.?|\bft\.?|\bwith\b)\s*/i)[0]
    .replace(/\s*-\s*topic$/i, '')
    .trim();
}

async function getJson(url) {
  const res = await incognito.fetch(url, { headers: { 'User-Agent': UA, 'Lrclib-Client': UA } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`LRCLIB HTTP ${res.status}`);
  return res.json();
}

function pick(list, duration) {
  if (!Array.isArray(list) || !list.length) return null;
  const scored = list
    .map((r) => {
      const dd = duration && r.duration ? Math.abs(r.duration - duration) : 0;
      return { r, dd, score: (r.syncedLyrics ? 0 : 20) + dd };
    })
    .filter((x) => !duration || !x.r.duration || x.dd <= 8)
    .sort((a, b) => a.score - b.score);
  return scored.length ? scored[0].r : null;
}

function shape(r) {
  if (!r) return null;
  return {
    id: r.id,
    synced: r.syncedLyrics || null,
    plain: r.plainLyrics || null,
    instrumental: !!r.instrumental,
    source: 'LRCLIB',
  };
}

async function get(q) {
  const keep = !incognito.isOn(); // decided now: incognito may end before the answer arrives
  const title = cleanTitle(q.title);
  const artist = cleanArtist(q.artist);
  const duration = Math.round(Number(q.duration) || 0);
  if (!title) return null;
  const key = `${artist}|${title}|${duration}`.toLowerCase();
  const cache = store.read(CACHE, {});
  if (cache[key] !== undefined) return cache[key];

  let result = null;
  try {
    if (artist && q.album && duration) {
      const p = new URLSearchParams({ track_name: title, artist_name: artist, album_name: q.album, duration: String(duration) });
      result = shape(await getJson(`${API}/get?${p}`));
    }
    if (!result || (!result.synced && !result.instrumental)) {
      const p = new URLSearchParams({ track_name: title });
      if (artist) p.set('artist_name', artist);
      const better = shape(pick(await getJson(`${API}/search?${p}`), duration));
      if (better && (!result || better.synced)) result = better;
    }
    if (!result) {
      const p = new URLSearchParams({ q: `${title} ${artist}`.trim() });
      result = shape(pick(await getJson(`${API}/search?${p}`), duration));
    }
  } catch (err) {
    // Network problems are not cached, so a later attempt can succeed.
    return { error: err.message };
  }

  if (!keep) return result;
  cache[key] = result;
  const keys = Object.keys(cache);
  if (keys.length > CACHE_MAX) for (const k of keys.slice(0, keys.length - CACHE_MAX)) delete cache[k];
  store.write(CACHE, cache);
  return result;
}

module.exports = { get, cleanTitle, cleanArtist };
