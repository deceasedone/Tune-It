/**
 * The three little bars beside the song that's playing (lists and Home), moved by the music.
 * Done here rather than with CSS animations, which redraw the window on every screen refresh.
 */
import { ticker } from '../lib/core.js';
import { player } from '../player/player.js';
import { frame } from '../player/analysis.js';

const BANDS = [3, 14, 30];
const EVERY = 90; // ms

export function initEqBars() {
  let last = 0;
  ticker.add((now) => {
    if (!player.s.playing || now - last < EVERY) return;
    last = now;
    for (const el of document.querySelectorAll('.trow.playing .tnow, .hero.is-playing .tnow')) {
      BANDS.forEach((b, i) => el.children[i] && (el.children[i].style.transform = `scaleY(${(0.22 + 0.78 * frame.bands[b]).toFixed(2)})`));
    }
  });
}
