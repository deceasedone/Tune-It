/**
 * Synced lyrics renderer. Lines glide with a slight cascade, the active line grows to full size
 * and plays the chosen word effect (lyric-fx.js), distant lines shrink and blur, the active line
 * glows a little with the bass, long gaps show breathing dots, clicking a line seeks, and
 * scrolling pauses auto-follow.
 */
import { h } from '../lib/dom.js';
import { store, ticker } from '../lib/core.js';
import { lineIndexAt, wordTimings } from '../services/lrc.js';
import { player } from '../player/player.js';
import { frame } from '../player/analysis.js';
import { settings } from '../settings.js';
import { load as reloadLyrics } from '../services/lyrics.js';
import { buildWords, paintWords } from './lyric-fx.js';

const GAP = 6; // seconds of silence that earn an interlude marker

export class LyricsPanel {
  constructor(host, { anchor = 0.38, empty = true } = {}) {
    this.host = host;
    this.anchor = anchor;
    this.showEmpty = empty;
    this.root = h('div', { class: 'lyr' });
    this.track = h('div', { class: 'lyr-track' });
    this.root.append(this.track);
    host.append(this.root);
    this.lines = [];
    this.els = [];
    this.active = -2;
    this.words = [];
    this.spans = [];
    this.fx = null;
    this.userScroll = 0;
    this.manual = 0;
    this.offs = [
      store.watch('lyrics', (l) => this.render(l)),
      ticker.add(() => this.tick()),
    ];
    this.root.addEventListener('wheel', (e) => {
      if (this.mode !== 'synced') return;
      this.userScroll = performance.now();
      this.manual -= e.deltaY;
      this.layout(true);
    }, { passive: true });
    this.root.addEventListener('click', (e) => {
      const el = e.target.closest('.lyr-line');
      if (!el || el.dataset.t === undefined) return;
      player.seek(+el.dataset.t + 0.01);
      this.userScroll = 0;
      this.manual = 0;
    });
    this.ro = new ResizeObserver(() => this.layout(true));
    this.ro.observe(this.root);
  }

  render(l) {
    this.track.replaceChildren();
    this.els = [];
    this.lines = [];
    this.active = -2;
    this.words = [];
    this.spans = [];
    this.manual = 0;
    this.mode = l ? l.status : 'none';
    this.root.dataset.mode = this.mode;
    if (!l || l.status === 'loading') {
      this.track.append(h('div', { class: 'lyr-msg' }, l && l.trackId ? 'Looking for lyrics…' : ''));
      return;
    }
    if (l.status === 'synced') {
      const lines = [];
      l.lines.forEach((line, i) => {
        const next = l.lines[i + 1];
        if (!line.text) {
          // Blank lines in the LRC only earn the breathing dots when the pause is long.
          const until = next ? next.time : line.time + 5;
          if (until - line.time >= GAP) lines.push({ ...line, gap: true, until });
          return;
        }
        lines.push(line);
        const end = line.time + Math.max(1.5, line.text.length * 0.07 + 1);
        if (next && next.time - end > GAP && line.text) lines.push({ time: end, text: '', gap: true, until: next.time });
      });
      if (lines.length && lines[0].time > GAP) lines.unshift({ time: 0, text: '', gap: true, until: lines[0].time });
      this.lines = lines;
      for (const line of lines) {
        const el = h('div', { class: `lyr-line${line.gap || !line.text ? ' gap' : ''}`, dataset: { t: String(line.time) } });
        if (line.gap || !line.text) el.append(h('span', { class: 'dots' }, h('i'), h('i'), h('i')));
        else el.append(h('span', { class: 'lyr-text' }, line.text));
        this.els.push(el);
        this.track.append(el);
      }
      requestAnimationFrame(() => this.layout(true));
      return;
    }
    this.track.style.transform = '';
    if (l.status === 'plain') {
      this.track.append(h('div', { class: 'lyr-plain' }, ...l.plain.split(/\n/).map((s) => h('p', {}, s || ' '))), h('div', { class: 'lyr-src' }, `Lyrics from ${l.source || 'the web'} · not synced`));
      return;
    }
    if (!this.showEmpty) return;
    const msg = {
      instrumental: 'Instrumental. Enjoy the music.',
      none: 'No lyrics found for this song.',
      error: 'Couldn’t reach the lyrics service.',
    }[l.status];
    // (Node.append turns null into the text "null", so only append the button when there is one.)
    this.track.append(h('div', { class: 'lyr-msg' }, msg || ''));
    if (l.status === 'error') this.track.append(h('button', { class: 'btn ghost small', onclick: () => reloadLyrics(store.get('player').track) }, 'Try again'));
  }

  layout(instant = false) {
    if (this.mode !== 'synced' || !this.els.length) return;
    const H = this.root.clientHeight;
    const i = Math.max(0, this.active);
    const target = this.els[i];
    if (!target) return;
    const follow = performance.now() - this.userScroll > 3500;
    if (follow) this.manual = 0;
    const base = H * this.anchor - target.offsetTop - target.offsetHeight / 2 + this.manual;
    const blur = settings.lyrics.blur;
    // Each line is its own layer, so ones far outside the panel aren't kept drawn.
    const near = this.els.map((el) => Math.abs(el.offsetTop + base - H / 2) < H * 1.25);
    this.els.forEach((el, k) => {
      const d = k - i;
      el.style.visibility = near[k] ? '' : 'hidden';
      const delay = instant ? 0 : Math.min(Math.abs(d), 8) * 28 + (d > 0 ? 40 : 0);
      el.style.transitionDelay = `${delay}ms`;
      el.style.transform = `translate3d(0, ${base}px, 0)`;
      el.style.setProperty('--blur', blur ? `${Math.min(Math.abs(d), 5) * 0.75}px` : '0px');
      el.classList.toggle('past', d < 0);
    });
  }

  /** Turn line i into word spans for the effect (and the previous active line back into text). */
  activate(i) {
    const old = this.els[this.active];
    if (old) {
      old.classList.remove('on');
      old.style.removeProperty('--beat');
      old._beat = null;
      const text = old.querySelector('.lyr-text');
      if (text) text.textContent = this.lines[this.active].text;
    }
    this.active = i;
    this.words = [];
    this.spans = [];
    const el = this.els[i];
    if (!el) return;
    el.classList.add('on');
    const text = el.querySelector('.lyr-text');
    if (text) {
      this.words = wordTimings(this.lines, i);
      this.spans = buildWords(text, this.words, this.fx);
    }
  }

  tick() {
    if (this.mode !== 'synced' || !this.lines.length || !this.root.isConnected) return;
    const t = player.position() + (settings.lyrics.offset || 0);
    const i = lineIndexAt(this.lines, t);
    const fx = settings.lyrics.effect || 'fill';
    if (fx !== this.fx) {
      this.fx = fx;
      this.root.dataset.fx = fx;
      if (this.els[this.active]) this.activate(this.active); // rebuild the words for the new effect
    }
    if (i !== this.active) {
      this.activate(i);
      this.layout();
    }
    const el = this.els[i];
    if (!el) return;
    const line = this.lines[i];
    if (line.gap) {
      const p = Math.min(1, (t - line.time) / Math.max(0.5, line.until - line.time));
      el.style.setProperty('--p', p.toFixed(3));
      return;
    }
    paintWords(this.spans, this.words, t, fx);
    const beat = (Math.round((frame.bass * 0.6 + frame.beat * 0.5) * 16) / 16).toFixed(3);
    if (beat !== el._beat) el.style.setProperty('--beat', (el._beat = beat));
  }

  destroy() {
    this.offs.forEach((f) => f());
    this.ro.disconnect();
    this.root.remove();
  }
}
