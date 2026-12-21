/**
 * Word-by-word lyrics for the desktop overlay: one line at a time, using the shared word
 * effects (lyric-fx.js). Some styles are also a layout:
 *   terminal  monospace, typed out behind a cursor
 *   pill      a compact capsule at the top of the screen with the cover
 */
import { h, setCover } from '../lib/dom.js';
import { lineIndexAt, wordTimings } from '../services/lrc.js';
import { buildWords, paintWords } from './lyric-fx.js';

const STYLE_FX = { karaoke: 'fill', glow: 'glow', drift: 'rise', bounce: 'bounce', wave: 'wave', lens: 'lens', terminal: 'type', pill: 'fill' };

export class LyricOverlay {
  constructor(host) {
    this.art = h('img', { class: 'lo-art', alt: '' });
    this.prev = h('div', { class: 'lo-prev' });
    this.cur = h('div', { class: 'lo-cur' });
    this.next = h('div', { class: 'lo-next' });
    this.el = h('div', { class: 'lo idle' }, this.art, h('div', { class: 'lo-lines' }, this.prev, this.cur, this.next));
    host.append(this.el);
    this.lines = [];
    this.idx = -2;
    this.words = [];
    this.spans = [];
    this.style = 'karaoke';
    this.fx = 'fill';
  }

  setLines(lines) {
    this.lines = lines || [];
    this.idx = -2;
    this.cur.replaceChildren();
    this.prev.textContent = '';
    this.next.textContent = '';
    this.el.classList.add('idle');
  }

  setArtwork(src, title) {
    setCover(this.art, src, title);
  }

  configure({ style, pos, size, font, nextLine }) {
    this.style = STYLE_FX[style] ? style : 'karaoke';
    this.fx = STYLE_FX[this.style];
    this.el.dataset.style = this.style;
    this.el.dataset.fx = this.fx;
    this.el.dataset.pos = pos;
    this.el.classList.toggle('with-next', !!nextLine);
    this.el.style.setProperty('--lo-size', String(size));
    this.el.style.setProperty('--lo-font', font);
    this.idx = -2; // rebuild with the new style
  }

  build(i) {
    const line = this.lines[i];
    this.prev.textContent = (this.lines[i - 1] && this.lines[i - 1].text) || '';
    this.next.textContent = (this.lines[i + 1] && this.lines[i + 1].text) || '';
    this.words = wordTimings(this.lines, i);
    if (!line || !line.text) {
      this.spans = [];
      this.cur.replaceChildren(h('span', { class: 'lo-note' }, '♪'));
    } else {
      this.spans = buildWords(this.cur, this.words, this.fx);
    }
    this.cur.classList.remove('in');
    void this.cur.offsetWidth;
    this.cur.classList.add('in');
  }

  tick(t, visible) {
    const lines = this.lines;
    if (!visible || !lines.length) {
      this.el.classList.add('idle');
      return;
    }
    const i = lineIndexAt(lines, t);
    if (i !== this.idx) {
      this.idx = i;
      this.build(i);
    }
    const line = lines[i];
    // Fade out during long instrumental gaps and before the first line.
    const lastEnd = this.words.length ? this.words[this.words.length - 1].end : line ? line.time + 2 : 0;
    const nextT = lines[i + 1] ? lines[i + 1].time : Infinity;
    const idle = i < 0 ? lines[0].time - t > 3 : t - lastEnd > 4 && nextT - t > 2.5;
    this.el.classList.toggle('idle', idle);
    paintWords(this.spans, this.words, t, this.fx);
  }
}
