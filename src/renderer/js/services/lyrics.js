/** Loads lyrics for the current track into store 'lyrics'. Never shows a previous track's lyrics. */
import { store, bus } from '../lib/core.js';
import { parseLrc } from './lrc.js';
import * as ytm from './ytmusic.js';

let token = 0;

export function initLyrics() {
  bus.on('track', (t) => load(t));
}

export async function load(track, { retry = false } = {}) {
  const my = ++token;
  if (!track) return store.set('lyrics', { status: 'none', lines: [], trackId: null });
  store.set('lyrics', { status: 'loading', lines: [], trackId: track.id });
  const p = store.get('player');
  const duration = track.duration || (p && p.playable && p.playable.duration) || 0;
  let result = null;
  try {
    result = await window.tune.invoke('lyrics:get', { title: track.title, artist: track.artist, album: track.album, duration });
  } catch {
    result = null;
  }
  if (my !== token) return;
  if (result && result.synced) {
    const lines = parseLrc(result.synced);
    if (lines.length) return store.set('lyrics', { status: 'synced', lines, plain: result.plain, source: result.source, trackId: track.id });
  }
  if (result && result.instrumental) return store.set('lyrics', { status: 'instrumental', lines: [], trackId: track.id });
  if (result && result.plain) return store.set('lyrics', { status: 'plain', lines: [], plain: result.plain, source: result.source, trackId: track.id });

  // Fall back to YouTube Music's own (unsynced) lyrics.
  const videoId = (track.ref && track.ref.videoId) || (p && p.playable && p.playable.ref && p.playable.ref.videoId);
  if (videoId) {
    try {
      const y = await ytm.lyrics(videoId);
      if (my !== token) return;
      if (y && y.plain) return store.set('lyrics', { status: 'plain', lines: [], plain: y.plain, source: y.source, trackId: track.id });
    } catch {
      /* fall through */
    }
  }
  if (my !== token) return;
  if (result && result.error && !retry) return store.set('lyrics', { status: 'error', lines: [], error: result.error, trackId: track.id });
  store.set('lyrics', { status: 'none', lines: [], trackId: track.id });
}
