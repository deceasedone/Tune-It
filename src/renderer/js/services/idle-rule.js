/** When the hidden Spotify page can be closed (services/idle-pages.js). Kept apart so it can be tested. */
export const IDLE_MS = 90 * 1000;

export function canClose({ created, ready, pending, onScreen, engine, snap, idleFor }) {
  // Spotify's own Home plays silent, untitled videos: only something with a title is a song.
  const song = !!(snap && snap.playing && snap.title);
  return !!created && !!ready && !pending && !onScreen && engine !== 'spotifyWeb' && !song && idleFor > IDLE_MS;
}
