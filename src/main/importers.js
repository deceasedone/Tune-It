'use strict';
/**
 * Account-free imports:
 *  - Spotify links → public embed page (__NEXT_DATA__ JSON)
 * Imported tracks keep their source; the player resolves them to YouTube Music
 * when the matching account isn't connected.
 */
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

function bestImage(list) {
  if (!Array.isArray(list) || !list.length) return '';
  const sorted = [...list].sort((a, b) => (b.maxWidth || b.width || 0) - (a.maxWidth || a.width || 0));
  return sorted[0].url || '';
}

function parseSpotifyEmbed(html) {
  const m = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(html || '');
  if (!m) return null;
  let entity;
  try {
    entity = JSON.parse(m[1]).props.pageProps.state.data.entity;
  } catch {
    return null;
  }
  if (!entity) return null;
  const artwork = bestImage(entity.coverArt && entity.coverArt.sources) || bestImage(entity.visualIdentity && entity.visualIdentity.image);
  const toTrack = (t, fallbackArt) => {
    const id = String(t.uri || '').split(':').pop();
    const artists = Array.isArray(t.artists) ? t.artists.map((a) => a.name) : String(t.subtitle || '').split(/,\s*/).filter(Boolean);
    return {
      id: `spotify:${id}`,
      source: 'spotify',
      title: t.title || t.name || '',
      artist: artists.join(', '),
      artists,
      album: '',
      duration: Math.round((t.duration || 0) / 1000),
      artwork: fallbackArt || '',
      explicit: !!t.isExplicit,
      ref: { uri: t.uri, id, preview: (t.audioPreview && t.audioPreview.url) || '' },
    };
  };
  if (entity.type === 'track') {
    const track = toTrack(entity, artwork);
    return { kind: 'track', title: track.title, subtitle: track.artist, artwork, tracks: [track], source: 'spotify' };
  }
  const tracks = (entity.trackList || []).filter((t) => t.uri && t.uri.startsWith('spotify:track:')).map((t) => toTrack(t, entity.type === 'album' ? artwork : ''));
  return {
    kind: entity.type || 'playlist',
    title: entity.name || entity.title || 'Spotify',
    subtitle: entity.subtitle || (entity.authors || []).map((a) => a.name).join(', '),
    artwork,
    tracks,
    source: 'spotify',
  };
}

function classify(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '');
  if (host === 'open.spotify.com') {
    const m = /^\/(?:intl-[a-z-]+\/)?(track|album|playlist|artist)\/([A-Za-z0-9]+)/.exec(url.pathname);
    return m ? { service: 'spotify', type: m[1], id: m[2] } : null;
  }
  if (host === 'music.youtube.com' || host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
    const v = host === 'youtu.be' ? url.pathname.slice(1) : url.searchParams.get('v');
    const list = url.searchParams.get('list');
    return { service: 'ytm', videoId: v || null, playlistId: list || null };
  }
  return null;
}

async function fetchText(url) {
  const res = await require('./incognito').fetch(url, { headers: { 'user-agent': CHROME_UA, 'accept-language': 'en-US,en;q=0.9' } });
  if (!res.ok) throw new Error(`Couldn't open that link (HTTP ${res.status}).`);
  return res.text();
}

async function importLink(raw) {
  const c = classify(raw);
  if (!c) throw new Error('That link isn’t from Spotify or YouTube.');
  if (c.service === 'spotify') {
    const result = parseSpotifyEmbed(await fetchText(`https://open.spotify.com/embed/${c.type}/${c.id}`));
    if (!result) throw new Error('Spotify didn’t share the track list for that link.');
    return { ...result, link: raw };
  }
  return { kind: 'ytm-link', ...c, link: raw };
}

module.exports = { parseSpotifyEmbed, classify, importLink };
