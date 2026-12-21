/** Spotify Web API (through the main process, which holds the tokens). */
import { store } from '../lib/core.js';

const call = async (method, path, opts) => {
  const r = await window.tune.invoke('spotify:api', method, path, opts);
  if (!r.ok) {
    const err = new Error(friendly(r));
    err.status = r.status;
    throw err;
  }
  return r.data;
};

function friendly(r) {
  if (r.status === 401) return 'Spotify sign-in expired. Reconnect it in Accounts.';
  if (r.status === 403) return 'Spotify refused that. Playback control needs Premium on the account that owns your Client ID.';
  if (r.status === 404 && /device/i.test(r.error || '')) return 'Open Spotify on this PC (or any device) so Tune it can play there.';
  if (r.status === 429) return 'Spotify is rate-limiting requests. Try again in a moment.';
  return r.error || `Spotify error ${r.status}`;
}

export async function refreshStatus() {
  const s = await window.tune.invoke('spotify:status');
  store.patch('accounts', { spotify: s });
  return s;
}

export const isConnected = () => !!(store.get('accounts') && store.get('accounts').spotify && store.get('accounts').spotify.connected);

const bestImage = (imgs) => (imgs && imgs.length ? [...imgs].sort((a, b) => (b.width || 0) - (a.width || 0))[0].url : '');

export function toTrack(t) {
  if (!t || t.type !== 'track') return null;
  const artists = (t.artists || []).map((a) => a.name);
  return {
    id: `spotify:${t.id}`,
    source: 'spotify',
    title: t.name,
    artist: artists.join(', '),
    artists,
    album: t.album ? t.album.name : '',
    duration: Math.round((t.duration_ms || 0) / 1000),
    artwork: bestImage(t.album && t.album.images),
    explicit: !!t.explicit,
    ref: { uri: t.uri, id: t.id, preview: t.preview_url || '' },
  };
}

export async function search(q) {
  const data = await call('GET', '/search', { query: { q, type: 'track,album,playlist', limit: 10 } });
  return {
    tracks: ((data.tracks && data.tracks.items) || []).map(toTrack).filter(Boolean),
    collections: [
      ...((data.albums && data.albums.items) || []).filter(Boolean).map((a) => ({ kind: 'album', source: 'spotify', id: a.id, title: a.name, subtitle: (a.artists || []).map((x) => x.name).join(', '), artwork: bestImage(a.images) })),
      ...((data.playlists && data.playlists.items) || []).filter(Boolean).map((p) => ({ kind: 'playlist', source: 'spotify', id: p.id, title: p.name, subtitle: p.owner ? p.owner.display_name : '', artwork: bestImage(p.images) })),
    ],
  };
}

export async function playlists() {
  const data = await call('GET', '/me/playlists', { query: { limit: 50 } });
  return (data.items || []).filter(Boolean).map((p) => ({ kind: 'playlist', source: 'spotify', id: p.id, title: p.name, subtitle: p.owner ? p.owner.display_name : '', artwork: bestImage(p.images) }));
}

export async function playlistTracks(id) {
  const meta = await call('GET', `/playlists/${id}`);
  const out = [];
  let offset = 0;
  for (let page = 0; page < 10; page++) {
    const data = await call('GET', `/playlists/${id}/items`, { query: { limit: 50, offset } });
    for (const it of data.items || []) out.push(toTrack(it.item || it.track));
    if (!data.next) break;
    offset += 50;
  }
  return { header: { title: meta.name, subtitle: meta.owner ? meta.owner.display_name : '', artwork: bestImage(meta.images) }, tracks: out.filter(Boolean) };
}

export async function albumTracks(id) {
  const a = await call('GET', `/albums/${id}`);
  const art = bestImage(a.images);
  const tracks = ((a.tracks && a.tracks.items) || []).map((t) => toTrack({ ...t, type: 'track', album: { name: a.name, images: a.images } }));
  return { header: { title: a.name, subtitle: (a.artists || []).map((x) => x.name).join(', '), artwork: art }, tracks: tracks.filter(Boolean) };
}

export async function savedTracks() {
  const data = await call('GET', '/me/tracks', { query: { limit: 50 } });
  return (data.items || []).map((i) => toTrack(i.track)).filter(Boolean);
}

export async function recentlyPlayed() {
  const data = await call('GET', '/me/player/recently-played', { query: { limit: 30 } });
  return (data.items || []).map((i) => toTrack(i.track)).filter(Boolean);
}

// --- playback (Spotify Connect: plays on the user's Spotify app or another device)
export const player = () => call('GET', '/me/player');
export const devices = async () => ((await call('GET', '/me/player/devices')) || {}).devices || [];
export const pause = () => call('PUT', '/me/player/pause');
export const resume = (deviceId) => call('PUT', '/me/player/play', { query: { device_id: deviceId } });
export const seek = (ms) => call('PUT', '/me/player/seek', { query: { position_ms: Math.round(ms) } });
export const volume = (pct) => call('PUT', '/me/player/volume', { query: { volume_percent: Math.round(pct) } });

export async function playUris(uris, positionMs = 0) {
  let list = await devices();
  let device = list.find((d) => d.is_active) || list.find((d) => d.type === 'Computer') || list[0];
  if (!device) throw new Error('Open Spotify on this PC (or any device) so Tune it can play there.');
  await call('PUT', '/me/player/play', { query: { device_id: device.id }, body: { uris, position_ms: positionMs } });
  return device;
}
