/** Stand-in covers: a music icon on a transparent square (the colour behind it comes from .art-empty). */
import { ICONS } from './icons.js';

const NAMES = ['note', 'guitar', 'headphones', 'piano', 'mic', 'drum'];
const made = new Map();

function pick(seed) {
  let n = 0;
  for (const c of String(seed || '').trim().toLowerCase()) n = (n * 31 + c.codePointAt(0)) >>> 0;
  return n % NAMES.length;
}

/**
 * An image address for something without a cover. The same `seed` (a title) always gets the same
 * icon; no seed gives the note. `disc` puts icons around the edge, clear of a disc's centre hole.
 */
export function placeholder(seed = '', { disc = false } = {}) {
  const first = pick(seed);
  const key = `${first}${disc}`;
  if (!made.has(key)) {
    const body = disc
      ? NAMES.map((_, i) => `<g transform="rotate(${i * 60} 48 48) translate(38 6) scale(.83)">${ICONS[NAMES[(first + i) % NAMES.length]]}</g>`).join('')
      : `<g transform="translate(25 25) scale(1.92)">${ICONS[NAMES[first]]}</g>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><g opacity=".82">${body.replaceAll('currentColor', '#fff')}</g></svg>`;
    made.set(key, `data:image/svg+xml,${encodeURIComponent(svg)}`);
  }
  return made.get(key);
}
