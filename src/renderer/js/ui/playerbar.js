/** Bottom dock: now playing, transport, seek bar, volume, mini spectrum and shortcuts. */
import { h, icon, iconButton, setCover } from '../lib/dom.js';
import { store, ticker, fmtTime, SOURCE_NAMES } from '../lib/core.js';
import { player } from '../player/player.js';
import { frame } from '../player/analysis.js';
import { isLiked, toggleLike } from '../data.js';
import { navigate } from '../router.js';
import { trackMenu } from './menu.js';

/** Scrubbable bar. onSeek(fraction) fires on release; onPreview(fraction|null) while dragging. */
export function seekBar({ onSeek, onPreview, cls = '' }) {
  const fill = h('div', { class: 'seek-fill' });
  const thumb = h('div', { class: 'seek-thumb' });
  const tip = h('div', { class: 'seek-tip' });
  const bar = h('div', { class: `seek ${cls}`.trim(), role: 'slider', tabindex: 0, 'aria-label': 'Seek' }, h('div', { class: 'seek-rail' }, fill), thumb, tip);
  let dragging = false;
  const frac = (e) => {
    const r = bar.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  bar.addEventListener('pointerdown', (e) => {
    dragging = true;
    bar.setPointerCapture(e.pointerId);
    bar.classList.add('drag');
    onPreview && onPreview(frac(e));
    set(frac(e));
  });
  bar.addEventListener('pointermove', (e) => {
    const f = frac(e);
    tip.style.left = `${f * 100}%`;
    tip.textContent = bar._fmt ? bar._fmt(f) : '';
    if (dragging) {
      set(f);
      onPreview && onPreview(f);
    }
  });
  bar.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    bar.classList.remove('drag');
    onPreview && onPreview(null);
    onSeek(frac(e));
  });
  bar.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.stopPropagation();
      onSeek(null, e.key === 'ArrowLeft' ? -5 : 5);
    }
  });
  let shown = -1;
  function set(f) {
    f = Math.round(f * 1500) / 1500; // finer steps than this can't be seen, and each one repaints
    if (f === shown) return;
    shown = f;
    fill.style.transform = `scaleX(${f})`;
    thumb.style.left = `${f * 100}%`;
  }
  bar.set = (f) => !dragging && set(f);
  bar.isDragging = () => dragging;
  return bar;
}

export function transport({ big = false } = {}) {
  const size = big ? 26 : 20;
  const shuffle = iconButton('shuffle', 'Shuffle', () => player.toggleShuffle(), { size: big ? 22 : 18, cls: 'tog' });
  const prev = iconButton('prev', 'Previous', () => player.prev(), { size });
  const play = h('button', { class: 'play-btn', 'aria-label': 'Play', onclick: () => player.toggle(), type: 'button' }, icon('play', big ? 30 : 22));
  const next = iconButton('next', 'Next', () => player.next(), { size });
  const repeat = iconButton('repeat', 'Repeat', () => player.cycleRepeat(), { size: big ? 22 : 18, cls: 'tog' });
  const el = h('div', { class: `transport${big ? ' big' : ''}` }, shuffle, prev, play, next, repeat);
  let lastPlaying = null;
  store.watch('player', (p) => {
    if (p.playing !== lastPlaying) {
      lastPlaying = p.playing;
      play.replaceChildren(icon(p.playing ? 'pause' : 'play', big ? 30 : 22));
      play.setAttribute('aria-label', p.playing ? 'Pause' : 'Play');
    }
    play.classList.toggle('busy', !!p.buffering && !!p.track);
    shuffle.classList.toggle('on', !!p.shuffle);
    repeat.classList.toggle('on', p.repeat !== 'off');
    repeat.replaceChildren(icon(p.repeat === 'one' ? 'repeatOne' : 'repeat', big ? 22 : 18));
    repeat.dataset.tip = p.repeat === 'one' ? 'Repeat one' : p.repeat === 'all' ? 'Repeat all' : 'Repeat';
  });
  return el;
}

export function progressRow({ cls = '' } = {}) {
  const cur = h('span', { class: 'time' }, '0:00');
  const dur = h('span', { class: 'time' }, '0:00');
  let preview = null;
  const bar = seekBar({
    onSeek: (f, delta) => {
      const d = player.s.duration;
      if (delta) return player.seekBy(delta);
      if (d) player.seek(f * d);
    },
    onPreview: (f) => (preview = f),
  });
  bar._fmt = (f) => fmtTime(f * (player.s.duration || 0));
  let lastText = '';
  ticker.add(() => {
    if (!bar.isConnected) return;
    const d = player.s.duration || 0;
    const t = preview !== null ? preview * d : player.position();
    bar.set(d ? t / d : 0);
    const txt = `${fmtTime(t)}|${fmtTime(d)}`;
    if (txt !== lastText) {
      lastText = txt;
      cur.textContent = fmtTime(t);
      dur.textContent = d ? fmtTime(d) : '–:––';
    }
  });
  return h('div', { class: `progress ${cls}`.trim() }, cur, bar, dur);
}

export function volumeControl() {
  const btn = iconButton('volume', 'Mute', () => player.toggleMute(), { size: 19 });
  const range = h('input', { type: 'range', min: 0, max: 1, step: 0.01, class: 'range vol', 'aria-label': 'Volume' });
  range.addEventListener('input', () => player.setVolume(+range.value));
  range.addEventListener('wheel', (e) => {
    e.preventDefault();
    player.setVolume(player.s.volume - Math.sign(e.deltaY) * 0.05);
  }, { passive: false });
  store.watch('player', (p) => {
    const v = p.muted ? 0 : p.volume;
    if (document.activeElement !== range) range.value = v;
    range.style.setProperty('--val', `${v * 100}%`);
    btn.replaceChildren(icon(v === 0 ? 'mute' : v < 0.5 ? 'volumeLow' : 'volume', 19));
  });
  return h('div', { class: 'volume' }, btn, range);
}

/** The bar is covered by the full player, and drawn differently in the mini player. */
const dockVisible = () => !document.body.classList.contains('in-immersive') && !document.body.classList.contains('mini');

function miniSpectrum() {
  const c = h('canvas', { class: 'dock-spec', width: 44, height: 28, 'aria-hidden': 'true' });
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const n = 7;
  let color = '';
  let drawn = '';
  store.watch('palette', () => (color = ''));
  store.watch('settings', () => (color = ''));
  ticker.add(() => {
    if (!dockVisible()) return;
    const playing = player.s.playing;
    const heights = Array.from({ length: n }, (_, i) => Math.round(Math.max(3, (playing ? frame.bands[Math.floor((i / n) * 40) + 2] : 0.08) * 26) * 2) / 2);
    color ||= getComputedStyle(c).color;
    const key = `${color}|${heights}`;
    if (key === drawn) return;
    drawn = key;
    ctx.clearRect(0, 0, 44, 28);
    ctx.fillStyle = color;
    for (let i = 0; i < n; i++) {
      const hgt = heights[i];
      ctx.beginPath();
      ctx.roundRect(i * 6.3 + 1, 28 - hgt, 3.6, hgt, 1.8);
      ctx.fill();
    }
  });
  return c;
}

export function initPlayerBar(host, { openImmersive, openFullscreen, toggleMini }) {
  const img = h('img', { class: 'dock-cover', alt: '', draggable: false });
  const artBtn = h('button', { class: 'dock-art', 'aria-label': 'Open the player', 'data-tip': 'Now playing', onclick: () => openImmersive(), type: 'button' }, img, h('span', { class: 'dock-art-hint' }, icon('chevronDown', 18)));
  const title = h('div', { class: 'dock-title' });
  const artist = h('div', { class: 'dock-artist' });
  const status = h('div', { class: 'dock-status' });
  const like = iconButton('heart', 'Like', () => {
    const t = player.s.track;
    if (t) toggleLike(t);
  }, { size: 18, cls: 'dock-like' });
  const meta = h('div', { class: 'dock-meta' }, title, artist, status);
  meta.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (player.s.track) trackMenu(player.s.track, { x: e.clientX, y: e.clientY - 260 });
  });
  const via = h('span', { class: 'via' });
  const lyricsBtn = iconButton('lyrics', 'Lyrics (L)', () => navigate(location.hash === '#/lyrics' ? 'home' : 'lyrics'), { size: 19 });
  const queueBtn = iconButton('queue', 'Queue (Q)', () => navigate(location.hash === '#/queue' ? 'home' : 'queue'), { size: 19 });
  const miniBtn = iconButton('mini', 'Mini player', toggleMini, { size: 19 });
  const fullBtn = iconButton('expand', 'Fullscreen player (F)', () => openFullscreen(), { size: 19 });

  const glow = h('div', { class: 'dock-glow', 'aria-hidden': 'true' });
  const dock = h(
    'footer',
    { class: 'dock', 'aria-label': 'Player' },
    glow,
    h('div', { class: 'dock-now' }, artBtn, meta, like),
    h('div', { class: 'dock-center' }, transport(), progressRow()),
    h('div', { class: 'dock-right' }, miniSpectrum(), via, lyricsBtn, queueBtn, volumeControl(), miniBtn, fullBtn),
  );
  host.replaceWith(dock);

  // The rim breathes with the bass. Only the glow's opacity changes, so nothing is repainted.
  let level = 0;
  let shown = -1;
  ticker.add((now, dt) => {
    if (!dockVisible()) return;
    const target = player.s.playing ? Math.min(1, frame.bass * 0.65 + frame.beat * 0.45) : 0;
    level += (target - level) * Math.min(1, dt * (target > level ? 18 : 5));
    const o = Math.round(level * 40) / 40;
    if (o !== shown) glow.style.opacity = shown = o;
  });

  const refreshLike = () => {
    const on = isLiked(player.s.track);
    like.classList.toggle('on', on);
    like.replaceChildren(icon(on ? 'heartFill' : 'heart', 18));
  };
  store.watch('player', (p) => {
    const t = p.track;
    dock.classList.toggle('is-empty', !t);
    title.textContent = t ? t.title : 'Nothing playing';
    artist.textContent = t ? t.artist : 'Search for a song, or open a playlist';
    setCover(img, t && t.artwork, t ? t.title : '', { size: 64 });
    status.textContent = p.ad ? 'Skipping an ad…' : p.status || '';
    status.hidden = !status.textContent;
    let viaText = '';
    if (t && p.playable && p.playable.source !== t.source) viaText = `${SOURCE_NAMES[t.source]} · via ${SOURCE_NAMES[p.playable.source]}`;
    else if (t && p.engine) viaText = p.engine === 'spotifyConnect' ? 'Spotify Connect' : SOURCE_NAMES[t.source] || '';
    via.textContent = viaText;
    via.hidden = !viaText;
    refreshLike();
  });
  store.on('data', refreshLike);
  return dock;
}
