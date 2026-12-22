/**
 * The Spotify page is only needed while it's playing, on screen, or answering Home and Search. The rest
 * of the time it's closed to free its memory. (YouTube Music stays open: most songs play through it.)
 */
import { guests } from './guest.js';
import { player } from '../player/player.js';
import { canClose } from './idle-rule.js';

export function initIdlePages() {
  const site = guests.spotify;
  setInterval(() => {
    const state = {
      created: site.created,
      ready: site.ready,
      pending: site.pending.size,
      onScreen: document.body.dataset.pane === 'spotify',
      engine: player.engineId,
      snap: site.snap,
      idleFor: Date.now() - site.usedAt,
    };
    if (state.onScreen) site.usedAt = Date.now();
    if (canClose(state)) site.suspend();
  }, 15000);
}
