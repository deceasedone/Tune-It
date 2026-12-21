/**
 * Fuzzy matching between a track from one service and candidates from another
 * (used to play Spotify tracks through YouTube Music when needed).
 */
const VERSION_WORDS = /\b(live|karaoke|instrumental|cover|remix|sped ?up|slowed|reverb|8d|nightcore|acoustic|piano version|tribute)\b/i;

export function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s*[([](?:feat|ft|with|prod)[^)\]]*[)\]]/g, ' ')
    .replace(/\s*[([][^)\]]*(?:official|video|audio|lyrics?|visuali[sz]er|remaster(?:ed)?|explicit|clean)[^)\]]*[)\]]/g, ' ')
    .replace(/\s+-\s+(?:\d{4}\s+)?remaster(?:ed)?.*$/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const tokens = (s) => new Set(normalize(s).split(' ').filter(Boolean));

function dice(a, b) {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const t of A) if (B.has(t)) both += 1;
  return (2 * both) / (A.size + B.size);
}

/** 0..1 confidence that `cand` is the same recording as `target`. */
export function scoreMatch(target, cand) {
  const title = dice(target.title, cand.title);
  const tArtists = (target.artists && target.artists.length ? target.artists : [target.artist]).filter(Boolean);
  const cArtist = [cand.artist, ...(cand.artists || [])].join(' ');
  const artist = tArtists.length ? Math.max(...tArtists.map((a) => dice(a, cArtist))) : 0.5;
  let duration = 0.5;
  if (target.duration && cand.duration) duration = Math.max(0, 1 - Math.abs(target.duration - cand.duration) / 12);
  let score = title * 0.5 + artist * 0.3 + duration * 0.2;
  const tv = VERSION_WORDS.exec(target.title || '');
  const cv = VERSION_WORDS.exec(cand.title || '');
  if (cv && (!tv || tv[1].toLowerCase() !== cv[1].toLowerCase())) score -= 0.35;
  return Math.max(0, Math.min(1, score));
}

export function bestMatch(target, candidates, threshold = 0.55) {
  let best = null;
  let bestScore = threshold;
  for (const c of candidates) {
    const s = scoreMatch(target, c);
    if (s > bestScore) {
      best = c;
      bestScore = s;
    }
  }
  return best ? { track: best, score: bestScore } : null;
}
