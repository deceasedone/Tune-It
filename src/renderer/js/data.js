/** User data kept by Tune it itself: likes, playlists (any mix of sources) and history. */
import { store, debounce } from './lib/core.js';

let data = { likes: [], playlists: [], history: [] };
const persist = debounce(() => window.tune.invoke('store:set', 'data', data), 500);

// Keep only what's needed to play and display a track again.
const slim = (t) => ({
  id: t.id,
  source: t.source,
  title: t.title,
  artist: t.artist,
  artists: t.artists,
  album: t.album,
  duration: t.duration,
  artwork: t.artwork,
  explicit: t.explicit,
  ref: t.ref,
});

function commit() {
  store.set('data', data);
  persist();
}

export async function loadData() {
  const saved = (await window.tune.invoke('store:get', 'data')) || {};
  data = { likes: saved.likes || [], playlists: saved.playlists || [], history: saved.history || [] };
  store.set('data', data);
}

export const getData = () => data;
export const isLiked = (t) => !!t && data.likes.some((x) => x.id === t.id);

export function toggleLike(t) {
  if (!t) return false;
  if (isLiked(t)) data = { ...data, likes: data.likes.filter((x) => x.id !== t.id) };
  else data = { ...data, likes: [{ ...slim(t), likedAt: Date.now() }, ...data.likes] };
  commit();
  return isLiked(t);
}

export function addHistory(t) {
  if (store.get('incognito')) return;
  if (!t) return;
  const history = [{ ...slim(t), playedAt: Date.now() }, ...data.history.filter((x, i) => i < 600)];
  data = { ...data, history };
  commit();
}

export function recentUnique(n = 12) {
  const seen = new Set();
  const out = [];
  for (const t of data.history) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
    if (out.length >= n) break;
  }
  return out;
}

export function createPlaylist(name, tracks = []) {
  const p = { id: `pl_${Date.now().toString(36)}`, name: name || 'New playlist', tracks: tracks.map(slim), createdAt: Date.now() };
  data = { ...data, playlists: [p, ...data.playlists] };
  commit();
  return p;
}

export function addToPlaylist(id, tracks) {
  data = {
    ...data,
    playlists: data.playlists.map((p) => {
      if (p.id !== id) return p;
      const have = new Set(p.tracks.map((t) => t.id));
      return { ...p, tracks: [...p.tracks, ...tracks.filter((t) => !have.has(t.id)).map(slim)] };
    }),
  };
  commit();
}

export function removeFromPlaylist(id, trackId) {
  data = { ...data, playlists: data.playlists.map((p) => (p.id === id ? { ...p, tracks: p.tracks.filter((t) => t.id !== trackId) } : p)) };
  commit();
}

export function renamePlaylist(id, name) {
  data = { ...data, playlists: data.playlists.map((p) => (p.id === id ? { ...p, name } : p)) };
  commit();
}

export function deletePlaylist(id) {
  data = { ...data, playlists: data.playlists.filter((p) => p.id !== id) };
  commit();
}

export function clearHistory() {
  data = { ...data, history: [] };
  commit();
}
