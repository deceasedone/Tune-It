/**
 * Parsers for YouTube Music InnerTube responses. They walk the JSON for known
 * renderer types instead of following exact paths, so small layout changes on
 * YouTube's side don't break them.
 */

export const text = (o) => {
  if (!o) return '';
  if (typeof o === 'string') return o;
  if (o.simpleText) return o.simpleText;
  return (o.runs || []).map((r) => r.text).join('');
};

export function parseDuration(s) {
  const m = /^(\d+(?::\d{1,2}){1,2})$/.exec(String(s || '').trim());
  if (!m) return 0;
  return m[1].split(':').reduce((a, b) => a * 60 + +b, 0);
}

export function upscaleThumb(url, size = 544) {
  if (!url) return '';
  if (/googleusercontent\.com|ggpht\.com/.test(url)) {
    return url.replace(/=w\d+-h\d+[^/]*$/, `=w${size}-h${size}-l90-rj`).replace(/=s\d+[^/]*$/, `=s${size}`);
  }
  if (/i\.ytimg\.com/.test(url)) return url.replace(/\/(default|mqdefault|sddefault)\.jpg/, '/hqdefault.jpg');
  return url;
}

export function findAll(obj, key, out = [], depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 40) return out;
  if (Array.isArray(obj)) {
    for (const v of obj) findAll(v, key, out, depth + 1);
    return out;
  }
  for (const k of Object.keys(obj)) {
    if (k === key) out.push(obj[k]);
    else findAll(obj[k], key, out, depth + 1);
  }
  return out;
}

const findFirst = (obj, key) => findAll(obj, key)[0];

function bestThumb(obj) {
  const lists = findAll(obj, 'thumbnails');
  let best = null;
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const t of list) if (t && t.url && (!best || (t.width || 0) > (best.width || 0))) best = t;
  }
  return best ? upscaleThumb(best.url) : '';
}

const pageType = (run) =>
  run &&
  run.navigationEndpoint &&
  run.navigationEndpoint.browseEndpoint &&
  run.navigationEndpoint.browseEndpoint.browseEndpointContextSupportedConfigs &&
  run.navigationEndpoint.browseEndpoint.browseEndpointContextSupportedConfigs.browseEndpointContextMusicConfig &&
  run.navigationEndpoint.browseEndpoint.browseEndpointContextSupportedConfigs.browseEndpointContextMusicConfig.pageType;

const TYPE_LABELS = new Set(['song', 'video', 'episode', 'album', 'single', 'ep', 'playlist', 'artist', 'podcast', 'profile']);

/** Split subtitle runs into groups separated by " • ". */
function groups(runs) {
  const out = [[]];
  for (const r of runs || []) {
    if (r.text === ' • ' || r.text === ' · ') out.push([]);
    else out[out.length - 1].push(r);
  }
  return out.filter((g) => g.length);
}

function describeRuns(runs) {
  const gs = groups(runs);
  let artists = [];
  let album = '';
  let albumId = null;
  let duration = 0;
  let typeLabel = '';
  gs.forEach((g, gi) => {
    const joined = g.map((r) => r.text).join('');
    if (gi === 0 && g.length === 1 && TYPE_LABELS.has(joined.toLowerCase()) && !pageType(g[0])) {
      typeLabel = joined.toLowerCase();
      return;
    }
    const albumRun = g.find((r) => pageType(r) === 'MUSIC_PAGE_TYPE_ALBUM');
    if (albumRun) {
      album = albumRun.text;
      albumId = albumRun.navigationEndpoint.browseEndpoint.browseId;
      return;
    }
    if (parseDuration(joined)) {
      duration = parseDuration(joined);
      return;
    }
    if (!artists.length && (g.some((r) => pageType(r) === 'MUSIC_PAGE_TYPE_ARTIST' || pageType(r) === 'MUSIC_PAGE_TYPE_USER_CHANNEL') || gi <= 1)) {
      if (/\b(views|plays|subscribers|monthly audience)\b/i.test(joined)) return;
      artists = g.filter((r) => !/^\s*(,|&|and)\s*$/.test(r.text)).map((r) => r.text.trim()).filter(Boolean);
      if (artists.length === 1 && /,|&/.test(artists[0]) && !pageType(g[0])) artists = artists[0].split(/\s*(?:,|&)\s*/);
    }
  });
  return { artists, album, albumId, duration, typeLabel };
}

const isExplicit = (r) => findAll(r, 'iconType').includes('MUSIC_EXPLICIT_BADGE');

export function makeTrack({ videoId, title, artists, album, albumId, duration, artwork, explicit }) {
  return {
    id: `ytm:${videoId}`,
    source: 'ytm',
    title: title || 'Untitled',
    artist: (artists || []).join(', ') || 'Unknown artist',
    artists: artists || [],
    album: album || '',
    albumId: albumId || null,
    duration: duration || 0,
    artwork: artwork || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    explicit: !!explicit,
    ref: { videoId },
  };
}

/** musicResponsiveListItemRenderer → track | collection item | null */
export function parseListItem(r) {
  if (!r || !r.flexColumns) return null;
  const col = (i) => r.flexColumns[i] && r.flexColumns[i].musicResponsiveListItemFlexColumnRenderer && r.flexColumns[i].musicResponsiveListItemFlexColumnRenderer.text;
  const title = text(col(0));
  const runs = [];
  for (let i = 1; i < r.flexColumns.length; i++) {
    const c = col(i);
    if (c && c.runs) {
      if (runs.length) runs.push({ text: ' • ' });
      runs.push(...c.runs);
    }
  }
  const info = describeRuns(runs);
  if (!info.duration && r.fixedColumns) {
    const fixed = text(r.fixedColumns[0] && r.fixedColumns[0].musicResponsiveListItemFixedColumnRenderer && r.fixedColumns[0].musicResponsiveListItemFixedColumnRenderer.text);
    info.duration = parseDuration(fixed);
  }
  const videoId =
    (r.playlistItemData && r.playlistItemData.videoId) ||
    (findFirst(r.overlay, 'watchEndpoint') || {}).videoId ||
    (findFirst(col(0), 'watchEndpoint') || {}).videoId;
  const artwork = bestThumb(r.thumbnail);
  if (videoId) {
    return makeTrack({ videoId, title, artists: info.artists, album: info.album, albumId: info.albumId, duration: info.duration, artwork, explicit: isExplicit(r) });
  }
  const browse = r.navigationEndpoint && r.navigationEndpoint.browseEndpoint;
  if (browse) {
    return {
      kind: kindOf(pageType({ navigationEndpoint: r.navigationEndpoint }), info.typeLabel),
      title,
      subtitle: groups(runs).map((g) => g.map((x) => x.text).join('')).join(' · '),
      artwork,
      browseId: browse.browseId,
    };
  }
  return null;
}

function kindOf(pt, label) {
  if (pt && /PODCAST/.test(pt)) return 'podcast';
  if (pt && /NON_MUSIC_AUDIO/.test(pt)) return 'episode';
  if (pt === 'MUSIC_PAGE_TYPE_ALBUM') return 'album';
  if (pt === 'MUSIC_PAGE_TYPE_ARTIST' || pt === 'MUSIC_PAGE_TYPE_USER_CHANNEL') return 'artist';
  if (pt === 'MUSIC_PAGE_TYPE_PLAYLIST') return 'playlist';
  return label || 'playlist';
}

/** musicTwoRowItemRenderer (home/carousel cards) */
export function parseTwoRow(r) {
  if (!r) return null;
  const title = text(r.title);
  const subtitle = text(r.subtitle);
  const artwork = bestThumb(r.thumbnailRenderer);
  const nav = r.navigationEndpoint || {};
  if (nav.watchEndpoint && nav.watchEndpoint.videoId) {
    const info = describeRuns(r.subtitle && r.subtitle.runs);
    return { kind: 'song', track: makeTrack({ videoId: nav.watchEndpoint.videoId, title, artists: info.artists, album: info.album, artwork }), title, subtitle, artwork };
  }
  if (nav.browseEndpoint) {
    return { kind: kindOf(pageType({ navigationEndpoint: nav })), title, subtitle, artwork, browseId: nav.browseEndpoint.browseId };
  }
  if (nav.watchPlaylistEndpoint) {
    return { kind: 'playlist', title, subtitle, artwork, browseId: `VL${nav.watchPlaylistEndpoint.playlistId}` };
  }
  return null;
}

/** playlistPanelVideoRenderer (radio / up next) */
export function parsePanelVideo(r) {
  if (!r || !r.videoId) return null;
  const info = describeRuns(r.longBylineText && r.longBylineText.runs);
  return makeTrack({
    videoId: r.videoId,
    title: text(r.title),
    artists: info.artists,
    album: info.album,
    albumId: info.albumId,
    duration: parseDuration(text(r.lengthText)),
    artwork: bestThumb(r.thumbnail),
    explicit: isExplicit(r),
  });
}

const dedupe = (list) => {
  const seen = new Set();
  return list.filter((t) => {
    const k = t.id || t.browseId;
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

export function parseSearch(json) {
  const items = findAll(json, 'musicResponsiveListItemRenderer').map(parseListItem).filter(Boolean);
  return {
    tracks: dedupe(items.filter((i) => i.source === 'ytm')),
    collections: dedupe(items.filter((i) => !i.source)),
  };
}

export function parseNext(json) {
  return dedupe(findAll(json, 'playlistPanelVideoRenderer').map(parsePanelVideo).filter(Boolean));
}

/** The token for the next page of a browse response (old and new continuation shapes). */
export function nextContinuation(json) {
  const next = findFirst(json, 'nextContinuationData');
  if (next && next.continuation) return next.continuation;
  const item = findFirst(json, 'continuationItemRenderer');
  const cmd = item && findFirst(item, 'continuationCommand');
  return (cmd && cmd.token) || null;
}

export function parseShelves(json) {
  const shelves = [];
  for (const shelf of findAll(json, 'musicCarouselShelfRenderer')) {
    const header = shelf.header && (shelf.header.musicCarouselShelfBasicHeaderRenderer || {});
    const title = text(header.title);
    const items = [];
    for (const c of shelf.contents || []) {
      if (c.musicTwoRowItemRenderer) {
        const it = parseTwoRow(c.musicTwoRowItemRenderer);
        if (it) items.push(it);
      } else if (c.musicResponsiveListItemRenderer) {
        const it = parseListItem(c.musicResponsiveListItemRenderer);
        if (it && it.source) items.push({ kind: 'song', track: it, title: it.title, subtitle: it.artist, artwork: it.artwork });
        else if (it) items.push(it);
      }
    }
    if (title && items.length) shelves.push({ title, items });
  }
  return shelves;
}

export function parseBrowse(json) {
  const headerR =
    findFirst(json, 'musicResponsiveHeaderRenderer') ||
    findFirst(json, 'musicDetailHeaderRenderer') ||
    findFirst(json, 'musicImmersiveHeaderRenderer') ||
    findFirst(json, 'musicVisualHeaderRenderer') ||
    findFirst(json, 'musicEditablePlaylistDetailHeaderRenderer') ||
    {};
  const header = {
    title: text(headerR.title) || text(findFirst(headerR, 'title')),
    subtitle: [text(headerR.subtitle), text(headerR.straplineTextOne), text(headerR.secondSubtitle)].filter(Boolean).join(' · '),
    artwork: bestThumb(headerR.thumbnail || headerR.foregroundThumbnail || headerR),
  };
  const tracks = dedupe(findAll(json, 'musicResponsiveListItemRenderer').map(parseListItem).filter((t) => t && t.source));
  // Album pages don't repeat the cover or album name on each row.
  if (header.artwork) for (const t of tracks) if (/hqdefault/.test(t.artwork)) t.artwork = header.artwork;
  return { header, tracks, shelves: parseShelves(json) };
}

export function parseLyricsBrowseId(nextJson) {
  for (const tab of findAll(nextJson, 'tabRenderer')) {
    const id = tab && tab.endpoint && tab.endpoint.browseEndpoint && tab.endpoint.browseEndpoint.browseId;
    if (id && id.startsWith('MPLY')) return id;
  }
  return null;
}

export function parseLyrics(browseJson) {
  const shelf = findFirst(browseJson, 'musicDescriptionShelfRenderer');
  if (!shelf) return null;
  return { plain: text(shelf.description), source: text(shelf.footer) || 'YouTube Music' };
}

/** Podcasts, episodes and audiobooks (for "Hide podcasts on Home"). */
export function isSpoken(item) {
  if (!item) return false;
  if (item.kind === 'podcast' || item.kind === 'episode') return true;
  return /^(podcast|episode|audiobook)\b/i.test(String(item.subtitle || ''));
}
