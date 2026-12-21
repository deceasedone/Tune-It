/**
 * Word-level lyric effects, shared by the lyrics page, the player and the desktop overlay. CSS in
 * lyric-fx.css does most of the drawing; this file only builds the word spans and tells each one
 * where the singer is.
 */
import { h } from '../lib/dom.js';

export const EFFECTS = [
  ['fill', 'Fill'],
  ['glow', 'Neon'],
  ['bounce', 'Bounce'],
  ['rise', 'Blur in'],
  ['wave', 'Ripple'],
  ['lens', 'Lens'],
  ['type', 'Typewriter'],
  ['line', 'Plain'],
];

/** A held word: long enough that it gets the lift-and-glow emphasis. */
export const LONG_WORD = 0.9;

/** 'todo' | 'now' | 'sung', and how far through the word the singer is (0..1). */
export function wordState(w, t) {
  if (t >= w.end) return { state: 'sung', p: 1 };
  if (t >= w.start) return { state: 'now', p: Math.min(1, (t - w.start) / Math.max(0.05, w.end - w.start)) };
  return { state: 'todo', p: 0 };
}

/** Lens magnification for word k when the singer is at `focus` words into the line. */
export const lensScale = (k, focus) => 1 + 0.42 * Math.max(0, 1 - Math.abs(k + 0.5 - focus) / 2.2);

/**
 * Lens layout: how much to magnify each word and how far to slide it sideways so magnified
 * words don't run into their neighbours. `boxes` are the words' unscaled { w, top, left }
 * (top tells the visual rows apart). Each row stays anchored at its left edge, or at its middle
 * when the text is centred, and a row with little room to spare magnifies less, so nothing
 * spills out of `bounds` ({ left, right }, in the same coordinates as the boxes).
 */
export function lensLayout(boxes, focus, { center = false, bounds = { left: -Infinity, right: Infinity } } = {}) {
  const scales = boxes.map((_, k) => lensScale(k, focus));
  const shifts = new Array(boxes.length).fill(0);
  const rows = new Map();
  boxes.forEach((b, k) => {
    if (!rows.has(b.top)) rows.set(b.top, []);
    rows.get(b.top).push(k);
  });
  for (const ks of rows.values()) {
    const rowLeft = Math.min(...ks.map((k) => boxes[k].left));
    const rowRight = Math.max(...ks.map((k) => boxes[k].left + boxes[k].w));
    const room = center ? 2 * Math.max(0, Math.min(rowLeft - bounds.left, bounds.right - rowRight)) : Math.max(0, bounds.right - rowRight);
    let extra = ks.map((k) => (scales[k] - 1) * boxes[k].w);
    const total = extra.reduce((a, b) => a + b, 0);
    if (total > room) {
      const f = room / total;
      ks.forEach((k) => (scales[k] = 1 + (scales[k] - 1) * f));
      extra = extra.map((e) => e * f);
    }
    const used = Math.min(total, room);
    let before = 0;
    ks.forEach((k, i) => {
      shifts[k] = before + extra[i] / 2 - (center ? used / 2 : 0);
      before += extra[i];
    });
  }
  return { scales, shifts };
}

/** Fill `host` with one span per word (and per letter for Ripple). Returns the word spans. */
export function buildWords(host, words, fx) {
  host.replaceChildren();
  const spans = words.map((w) => {
    const long = w.end - w.start >= LONG_WORD;
    const span = h('span', { class: `w todo${long ? ' long' : ''}` });
    span.style.setProperty('--d', `${Math.min(2.5, Math.max(0.12, w.end - w.start)).toFixed(2)}s`);
    if (fx === 'wave') [...w.text].forEach((ch, i) => span.append(h('span', { class: 'ch', style: `--i:${i}` }, ch)));
    // Typewriter keeps the untyped letters in place but hidden, so the line never re-wraps while it types.
    else if (fx === 'type') span.append(h('span', { class: 'typed' }), h('span', { class: 'rest' }, w.text));
    else span.textContent = w.text;
    return span;
  });
  spans.forEach((s, k) => {
    if (k) host.append(' ');
    host.append(s);
  });
  return spans;
}

/** Update every word for time t. Cheap: class and style writes only happen on change. */
export function paintWords(spans, words, t, fx) {
  let focus = -1;
  for (let k = 0; k < words.length; k++) {
    const s = spans[k];
    if (!s) continue;
    const { state, p } = wordState(words[k], t);
    if (s._state !== state) {
      s._state = state;
      s.classList.remove('todo', 'now', 'sung');
      s.classList.add(state);
    }
    if (state === 'now') {
      s.style.setProperty('--p', p.toFixed(3));
      focus = k + p;
    }
    if (fx === 'type' && s.firstChild) {
      const n = Math.round(words[k].text.length * p);
      if (s.firstChild.textContent.length !== n) {
        s.firstChild.textContent = words[k].text.slice(0, n);
        s.lastChild.textContent = words[k].text.slice(n);
      }
    }
  }
  if (fx === 'lens') {
    if (focus < 0) {
      const next = words.findIndex((w) => t < w.end);
      focus = next < 0 ? words.length : next;
    }
    if (!spans._boxes && spans[0]) {
      // Measure once per line: unscaled word boxes, the room inside the container, and alignment.
      spans._boxes = spans.map((s) => ({ w: s.offsetWidth, top: s.offsetTop, left: s.offsetLeft }));
      const box = spans[0].offsetParent;
      const cs = box ? getComputedStyle(box) : null;
      spans._bounds = box ? { left: parseFloat(cs.paddingLeft) || 0, right: box.clientWidth - (parseFloat(cs.paddingRight) || 0) } : undefined;
      spans._center = getComputedStyle(spans[0].parentElement).textAlign === 'center';
    }
    const { scales, shifts } = lensLayout(spans._boxes || [], focus, { center: spans._center, bounds: spans._bounds });
    spans.forEach((s, k) => (s.style.transform = `translateX(${shifts[k].toFixed(1)}px) scale(${scales[k].toFixed(3)})`));
  }
  return focus;
}
