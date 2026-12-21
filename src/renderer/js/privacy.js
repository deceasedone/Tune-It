/**
 * Incognito: listen without leaving a trace.
 *  - Nothing goes into your listening history (Home's "Jump back in", "Last played").
 *  - Lyrics, covers and links are fetched without saving anything (main/incognito.js), and songs
 *    matched to YouTube Music aren't remembered.
 *  - YouTube Music plays in a throwaway, signed-out browser session that only lives in memory,
 *    so nothing reaches your YouTube account's history. It's wiped when incognito ends.
 * Likes and playlists still save: those are things you choose to keep.
 */
import { store } from './lib/core.js';
import { settings } from './settings.js';
import { player } from './player/player.js';
import { guests } from './services/guest.js';
import { toast } from './ui/toast.js';

export const isIncognito = () => !!store.get('incognito');

let privatePartition = null;

/** Playback carries on from the same spot in the new session. */
export async function setIncognito(on, { quiet = false } = {}) {
  on = !!on;
  if (on === isIncognito()) return;
  store.set('incognito', on);
  window.tune.invoke('app:incognito', on);
  document.documentElement.classList.toggle('incognito', on);

  const onYtm = player.engineId === 'ytm' && player.s.track;
  const track = player.s.track;
  const at = onYtm ? player.position() : 0;
  const wasPlaying = !!player.s.playing;

  const old = privatePartition;
  privatePartition = on ? `ytm-private-${Date.now()}` : null;
  guests.ytm.switchPartition(on ? privatePartition : null);
  if (old) window.tune.invoke('guest:forget', old).catch(() => {});

  if (onYtm && track) await player.playTrack(track, { autoplay: wasPlaying, startAt: at });
  if (!quiet) toast(on ? 'Incognito on: nothing you play is saved, here or on your YouTube account' : 'Incognito off');
}

export const toggleIncognito = () => setIncognito(!isIncognito());

export function initPrivacy() {
  store.set('incognito', false);
  if (settings.privacy && settings.privacy.startIncognito) setIncognito(true, { quiet: true });
  else window.tune.invoke('app:incognito', false); // the window may have reloaded while it was on
}
