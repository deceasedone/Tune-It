/** Find a Spotify or imported track on YouTube Music so it can play without that account. */
import { store } from '../lib/core.js';
import * as ytm from './ytmusic.js';
import { bestMatch } from './match.js';

const KEY = 'tune.resolve.v1';
let cache = {};
try {
  cache = JSON.parse(localStorage.getItem(KEY) || '{}');
} catch {
  cache = {};
}

function remember(id, track) {
  if (store.get('incognito')) return;
  cache[id] = track;
  const keys = Object.keys(cache);
  if (keys.length > 2000) for (const k of keys.slice(0, keys.length - 2000)) delete cache[k];
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* storage full: keep in memory */
  }
}

export async function resolveToYtm(track) {
  if (track.source === 'ytm') return track;
  if (cache[track.id]) return cache[track.id];
  const lead = (track.artists && track.artists[0]) || track.artist || '';
  const q = `${track.title} ${lead}`.trim();
  let m = bestMatch(track, (await ytm.search(q, 'songs')).tracks);
  if (!m) m = bestMatch(track, (await ytm.search(q, 'videos')).tracks, 0.5);
  if (!m) throw new Error(`Couldn’t find “${track.title}” on YouTube Music.`);
  remember(track.id, m.track);
  return m.track;
}
