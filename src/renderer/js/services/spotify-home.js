/**
 * Spotify's own Home rows (Made For You, your mixes, recently played…) for Tune it's Home.
 * They come from the Spotify page inside Tune it: its "home" data when you're signed in there, or the
 * rows it shows on screen as a fallback. Items open and play through Spotify's public pages, so
 * this needs no Spotify developer connection.
 */
import { guests } from './guest.js';
import { isConnected } from './spotify.js';

import { parseHomeJson, parseHomeDom, trackFromRow } from './spotify-parse.js';

export { parseHomeJson, parseHomeDom };

/** Signed in to Spotify inside Tune it? Checked without loading the Spotify page when it isn't open. */
export async function spotifySignedIn() {
  if (guests.spotify.loggedIn) return true;
  try {
    return !!(await window.tune.invoke('guest:hasLogin', 'persist:spotify'));
  } catch {
    return false;
  }
}

export async function spotifyAvailable() {
  return isConnected() || (await spotifySignedIn());
}

/** Spotify's Home rows. `fresh` asks Spotify again instead of reusing what the page loaded. */
export async function spotifyHome({ fresh = false } = {}) {
  guests.spotify.ensure();
  const r = await guests.spotify.call('home', { fresh, goHome: document.body.dataset.pane !== 'spotify' });
  if (!r) return { shelves: [], signedIn: guests.spotify.loggedIn };
  const shelves = r.json ? parseHomeJson(r.json) : [];
  return { shelves: shelves.length ? shelves : parseHomeDom(r.dom), signedIn: !!r.loggedIn };
}

export async function spotifyPageSearch(query) {
  guests.spotify.ensure();
  const rows = await guests.spotify.call('search', query);
  return { tracks: (rows || []).map(trackFromRow).filter(Boolean) };
}
