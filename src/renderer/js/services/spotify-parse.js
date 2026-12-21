/** Parsing for Spotify's Home rows (see spotify-home.js). Pure functions, so they can be tested. */
const URI = /^spotify:(track|album|playlist|artist|episode|show|audiobook|user|collection|station)(?::([A-Za-z0-9]+))?/;

export function uriParts(uri) {
  const m = URI.exec(String(uri || ''));
  return m ? { type: m[1], id: m[2] || '' } : null;
}

function bestSource(sources) {
  if (!Array.isArray(sources) || !sources.length) return '';
  const sorted = [...sources].filter((s) => s && s.url).sort((a, b) => (b.width || 0) - (a.width || 0));
  return sorted.length ? sorted[0].url : '';
}

function imageOf(d) {
  if (!d) return '';
  return (
    bestSource(d.images && d.images.items && d.images.items[0] && d.images.items[0].sources) ||
    bestSource(d.coverArt && d.coverArt.sources) ||
    bestSource(d.visuals && d.visuals.avatarImage && d.visuals.avatarImage.sources) ||
    bestSource(d.albumOfTrack && d.albumOfTrack.coverArt && d.albumOfTrack.coverArt.sources) ||
    bestSource(d.image && d.image.sources) ||
    ''
  );
}

const strip = (s) =>
  String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

const artistNames = (d) => ((d && d.artists && d.artists.items) || []).map((a) => (a && a.profile && a.profile.name) || (a && a.name)).filter(Boolean);

function songItem(id, uri, title, artists, artwork, extra = {}) {
  const track = {
    id: `spotify:${id}`,
    source: 'spotify',
    title,
    artist: artists.join(', '),
    artists,
    album: extra.album || '',
    duration: extra.duration || 0,
    artwork,
    explicit: !!extra.explicit,
    ref: { uri, id },
  };
  return { kind: 'song', id, source: 'spotify', title, subtitle: track.artist, artwork, track };
}

/** One Spotify entity → a Tune it Home item, or null for what Tune it can't open (podcasts, Liked Songs). */
function toItem(type, id, { title, subtitle, artwork, artists = [], extra }) {
  if (!id || !title) return null;
  const uri = `spotify:${type}:${id}`;
  switch (type) {
    case 'playlist':
      return { kind: 'playlist', id, uri, source: 'spotify', title, subtitle: subtitle || 'Playlist', artwork };
    case 'album':
      return { kind: 'album', id, uri, source: 'spotify', title, subtitle: subtitle || artists.join(', ') || 'Album', artwork };
    case 'artist':
      return { kind: 'artist', id, uri, source: 'spotify', title, subtitle: 'Artist', artwork, round: true };
    case 'track':
      return songItem(id, uri, title, artists.length ? artists : String(subtitle || '').split(/,\s*/).filter(Boolean), artwork, extra);
    default:
      return null;
  }
}

function fromData(uri, d) {
  if (!d || typeof d !== 'object') return null;
  const u = uriParts(uri || d.uri);
  if (!u) return null;
  const artists = artistNames(d);
  const owner = d.ownerV2 && d.ownerV2.data && d.ownerV2.data.name;
  return toItem(u.type, u.id, {
    title: strip(d.name || (d.profile && d.profile.name)),
    subtitle: u.type === 'playlist' ? strip(d.description) || owner || '' : artists.join(', '),
    artwork: imageOf(d),
    artists,
    extra: {
      album: (d.albumOfTrack && d.albumOfTrack.name) || '',
      duration: Math.round(((d.duration && d.duration.totalMilliseconds) || (d.trackDuration && d.trackDuration.totalMilliseconds) || 0) / 1000),
      explicit: d.contentRating && d.contentRating.label === 'EXPLICIT',
    },
  });
}

function sectionTitle(data) {
  const t = data && data.title;
  const title = strip((t && (t.transformedLabel || t.text || t.originalLabel)) || (typeof t === 'string' ? t : ''));
  if (title) return title;
  return /short/i.test((data && data.__typename) || '') ? 'Your Spotify shortcuts' : '';
}

function dedupe(items) {
  const seen = new Set();
  return items.filter((it) => {
    const k = `${it.kind}:${it.id}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** A row from Spotify's search page → a Tune it track (with a 300px cover instead of the 64px one). */
export function trackFromRow(row) {
  if (!row || !row.id || !row.title) return null;
  const artists = Array.isArray(row.artists) ? row.artists : [];
  return songItem(row.id, `spotify:track:${row.id}`, strip(row.title), artists, String(row.image || '').replace('ab67616d00004851', 'ab67616d00001e02'), { album: row.album || '', duration: row.duration || 0 }).track;
}

/** The page's signed-in "home" data → shelves. */
export function parseHomeJson(json) {
  const sections = (json && json.data && json.data.home && json.data.home.sectionContainer && json.data.home.sectionContainer.sections && json.data.home.sectionContainer.sections.items) || [];
  const shelves = [];
  for (const s of sections) {
    const title = sectionTitle(s && s.data);
    const raw = (s && s.sectionItems && s.sectionItems.items) || [];
    const items = dedupe(raw.map((it) => fromData(it && it.uri, it && it.content && (it.content.data || it.content))).filter(Boolean));
    if (title && items.length) shelves.push({ title, items, source: 'spotify' });
  }
  return shelves;
}

/** Rows read off the Spotify page ({ title, items: [{ uri, title, subtitle, image }] }) → shelves. */
export function parseHomeDom(sections) {
  const shelves = [];
  for (const s of sections || []) {
    const items = dedupe(
      (s.items || [])
        .map((it) => {
          const u = uriParts(it.uri);
          return u && toItem(u.type, u.id, { title: strip(it.title), subtitle: strip(it.subtitle), artwork: it.image || '' });
        })
        .filter(Boolean),
    );
    if (s.title && items.length) shelves.push({ title: strip(s.title), items, source: 'spotify' });
  }
  return shelves;
}
