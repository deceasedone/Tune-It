/** YouTube Music data through the embedded site's InnerTube API. */
import { guests } from './guest.js';
import * as P from './ytm-parse.js';

const site = guests.ytm;

// Search filters (protobuf params used by the YouTube Music web client).
const PARAMS = {
  songs: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D',
  videos: 'EgWKAQIQAWoKEAkQChAFEAMQBA%3D%3D',
  albums: 'EgWKAQIYAWoKEAkQChAFEAMQBA%3D%3D',
  artists: 'EgWKAQIgAWoKEAkQChAFEAMQBA%3D%3D',
  playlists: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
};

const api = (endpoint, body) => site.call('api', endpoint, body);

export async function search(query, filter = 'songs') {
  const json = await api('search', { query, ...(PARAMS[filter] ? { params: PARAMS[filter] } : {}) });
  return P.parseSearch(json);
}

export async function radio(videoId) {
  const json = await api('next', {
    videoId,
    playlistId: `RDAMVM${videoId}`,
    isAudioOnly: true,
    enablePersistentPlaylistPanel: true,
    tunerSettingValue: 'AUTOMIX_SETTING_NORMAL',
  });
  return P.parseNext(json).filter((t) => t.ref.videoId !== videoId);
}

/**
 * Home shelves. The first page has about six; YouTube Music sends the rest in further pages as you
 * scroll, so fetch up to `pages` of those too (without duplicating a shelf).
 */
export async function home({ pages = 5 } = {}) {
  let json = await api('browse', { browseId: 'FEmusic_home' });
  const shelves = P.parseShelves(json);
  const seen = new Set(shelves.map((s) => s.title));
  for (let i = 0; i < pages; i++) {
    const token = P.nextContinuation(json);
    if (!token) break;
    try {
      json = await api('browse', { continuation: token });
    } catch {
      break;
    }
    for (const s of P.parseShelves(json)) {
      if (seen.has(s.title)) continue;
      seen.add(s.title);
      shelves.push(s);
    }
  }
  return shelves;
}

export async function browse(browseId) {
  return P.parseBrowse(await api('browse', { browseId }));
}

export async function libraryPlaylists() {
  const json = await api('browse', { browseId: 'FEmusic_liked_playlists' });
  return P.findAll(json, 'musicTwoRowItemRenderer')
    .map(P.parseTwoRow)
    .filter((x) => x && x.browseId);
}

export async function lyrics(videoId) {
  const next = await api('next', { videoId });
  const id = P.parseLyricsBrowseId(next);
  if (!id) return null;
  return P.parseLyrics(await api('browse', { browseId: id }));
}

export function trackFromSnap(s) {
  return P.makeTrack({
    videoId: s.key,
    title: s.title,
    artists: s.artist ? s.artist.split(/\s*(?:,|&)\s*/) : [],
    album: s.album,
    artwork: P.upscaleThumb(s.artwork),
  });
}
