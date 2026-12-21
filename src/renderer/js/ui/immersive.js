/**
 * The player, inside the window or filling the screen. Controls fade away after a few seconds,
 * leaving only the cover, the title and the lyrics.
 */
import { h, icon, iconButton, setCover } from '../lib/dom.js';
import { store, ticker } from '../lib/core.js';
import { player } from '../player/player.js';
import { frame } from '../player/analysis.js';
import { settings, updateSetting, wavesOf } from '../settings.js';
import { EFFECTS } from './lyric-fx.js';
import { Visualizer } from '../viz/visualizer.js';
import { LyricsPanel } from './lyrics-panel.js';
import { transport, progressRow, volumeControl } from './playerbar.js';
import { toast } from './toast.js';
import { openMenu } from './menu.js';

export const VIZ_PRESETS = [
  { name: 'Waves', edge: 'edge', edgeStyle: 'wave', center: 'none', back: 'none' },
  { name: 'Waves and halo', edge: 'edge', edgeStyle: 'wave', center: 'halo', back: 'none' },
  { name: 'Bar frame', edge: 'edge', edgeStyle: 'bars', center: 'halo', back: 'none' },
  { name: 'Glowing frame', edge: 'edge', edgeStyle: 'line', center: 'ripples', back: 'none' },
  { name: 'Aurora', edge: 'edge', edgeStyle: 'glow', center: 'halo', back: 'aurora' },
  { name: 'Spectrum', edge: 'none', edgeStyle: 'bars', center: 'halo', back: 'bars' },
  { name: 'Waveform', edge: 'edge', edgeStyle: 'glow', center: 'ripples', back: 'wave' },
  { name: 'Calm', edge: 'none', edgeStyle: 'glow', center: 'none', back: 'none' },
];

const LAYOUTS = [
  ['split', 'Cover and lyrics'],
  ['center', 'Cover with one line'],
  ['lyrics', 'Lyrics only'],
  ['cover', 'Cover only'],
];

const menuAt = (btn, items) => {
  const r = btn.getBoundingClientRect();
  openMenu(r.right - 200, r.bottom + 8, items);
};

let root;
let viz;
let lyrics;
let idleTimer;
let open = false;
let full = false; // true while the player fills the screen, false while it sits inside the window
let spin = 0;
let fullBtn;

export const isImmersive = () => open;

const SHAPES = [
  ['rounded', 'Rounded cover'],
  ['square', 'Square cover'],
  ['circle', 'Round cover'],
  ['vinyl', 'Vinyl record'],
  ['cd', 'CD'],
];
const ROUND_SHAPES = ['vinyl', 'circle', 'cd'];
const spins = () => ROUND_SHAPES.includes(settings.immersive.cover) && settings.immersive.spin;

export function initImmersive() {
  const cover = h('img', { class: 'imm-cover', alt: '', draggable: false });
  // The disc turns (vinyl and round covers); the sheen stays still on top, like light on a record.
  const disc = h('div', { class: 'imm-disc' }, cover);
  const coverWrap = h('div', { class: 'imm-cover-wrap' }, disc, h('div', { class: 'imm-sheen', 'aria-hidden': 'true' }));
  const title = h('h1', { class: 'imm-title' });
  const artist = h('p', { class: 'imm-artist' });
  const lyricHost = h('div', { class: 'imm-lyrics' });
  const clock = h('div', { class: 'imm-clock', 'aria-hidden': 'true' });
  const canvas = h('canvas', { class: 'imm-viz', 'aria-hidden': 'true' });

  const fxBtn = iconButton('lyrics', 'Lyric effect', (e) =>
    menuAt(e.currentTarget, EFFECTS.map(([id, label]) => ({ label, icon: settings.lyrics.effect === id ? 'check' : null, run: () => updateSetting('lyrics.effect', id) }))),
  );
  const layoutBtn = iconButton('layout', 'Layout and cover', (e) =>
    menuAt(e.currentTarget, [
      ...LAYOUTS.map(([id, label]) => ({ label, icon: settings.immersive.layout === id ? 'check' : null, run: () => updateSetting('immersive.layout', id) })),
      'sep',
      ...SHAPES.map(([id, label]) => ({ label, icon: settings.immersive.cover === id ? 'check' : null, run: () => updateSetting('immersive.cover', id) })),
      'sep',
      { label: 'Bigger cover', icon: 'plus', run: () => updateSetting('immersive.coverSize', Math.min(1.3, +(settings.immersive.coverSize + 0.1).toFixed(2))) },
      { label: 'Smaller cover', icon: 'minimize', run: () => updateSetting('immersive.coverSize', Math.max(0.5, +(settings.immersive.coverSize - 0.1).toFixed(2))) },
    ]),
  );
  const vizBtn = iconButton('spark', 'Visualizer style (V)', () => cycleViz());
  fullBtn = iconButton('expand', 'Fill the screen (F)', () => setFull(!full));
  const exitBtn = iconButton('chevronDown', 'Close the player (Esc)', () => closeImmersive());

  const controls = h('div', { class: 'imm-ctl chrome' }, progressRow({ cls: 'imm-progress' }), transport({ big: true }), h('div', { class: 'imm-vol' }, volumeControl()));

  root = h(
    'section',
    { id: 'immersive', class: 'imm', 'aria-label': 'Fullscreen player', hidden: true },
    canvas,
    h('div', { class: 'imm-stage' }, h('div', { class: 'imm-now' }, coverWrap, h('div', { class: 'imm-meta' }, title, artist), controls), lyricHost),
    h('div', { class: 'imm-top chrome' }, clock, h('div', { class: 'imm-actions' }, fxBtn, layoutBtn, vizBtn, fullBtn, exitBtn)),
  );
  document.body.append(root);

  viz = new Visualizer(canvas, {
    getLayers: () => {
      const v = settings.viz.immersive;
      return [
        { slot: 'back', mode: v.back },
        { slot: 'center', mode: settings.immersive.layout === 'lyrics' ? 'none' : v.center },
        { slot: 'edge', mode: wavesOf(settings) === 'off' ? 'none' : v.edge, style: v.edgeStyle },
      ];
    },
    getAnchor: () => (settings.immersive.layout === 'lyrics' ? null : cover.getBoundingClientRect()),
    anchorRound: () => ROUND_SHAPES.includes(settings.immersive.cover),
    anchorRadius: () => (settings.immersive.cover === 'square' ? 0 : 0.035),
  });

  // A CD has a hole where a placeholder's icon would sit.
  const drawCover = (t) => setCover(cover, t && t.artwork, t ? t.title : '', { disc: settings.immersive.cover === 'cd' });
  let lastCover = null;
  store.watch('player', (p) => {
    const t = p.track;
    title.textContent = t ? t.title : 'Nothing playing';
    artist.textContent = t ? t.artist : '';
    artist.title = t && t.album ? t.album : '';
    const key = t ? t.artwork || t.title : '';
    if (key !== lastCover) {
      lastCover = key;
      cover.classList.add('swap');
      setTimeout(() => {
        drawCover(player.s.track);
        cover.classList.remove('swap');
      }, 180);
    }
    root.classList.toggle('playing', !!p.playing);
  });

  store.watch('settings', (s) => {
    root.dataset.layout = s.immersive.layout;
    root.dataset.cover = s.immersive.cover;
    drawCover(player.s.track);
    root.style.setProperty('--cover-scale', String(s.immersive.coverSize || 1));
    root.classList.toggle('show-clock', !!s.immersive.clock);
  });
  store.watch('lyrics', (l) => root.classList.toggle('no-lyrics', !l || !['synced', 'plain'].includes(l.status)));

  ticker.add((now, dt) => {
    if (!open) return;
    const beat = frame.bass * 0.6 + frame.beat * 0.5;
    root.style.setProperty('--beat', beat.toFixed(3));
    const p = settings.immersive.beatPulse ? 1 + frame.beat * 0.018 + frame.bass * 0.01 : 1;
    // A record turns at 33⅓ rpm, 200°/s; slowed to a third so the cover stays readable.
    if (spins() && player.s.playing) spin = (spin + dt * 66) % 360;
    coverWrap.style.transform = `scale(${p.toFixed(4)})`;
    disc.style.transform = spins() ? `rotate(${spin.toFixed(2)}deg)` : '';
    if (settings.immersive.clock && Math.floor(now / 1000) !== root._sec) {
      root._sec = Math.floor(now / 1000);
      clock.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }
  });

  root.addEventListener('pointermove', wake);
  root.addEventListener('pointerdown', wake);
  root.addEventListener('dblclick', (e) => {
    if (!e.target.closest('button, .seek, .lyr, input, .imm-ctl')) closeImmersive();
  });
  lyrics = new LyricsPanel(lyricHost, { anchor: 0.4 });

  window.tune.on('win:state', (s) => {
    if (open && full && !s.fullscreen && !s.mini) {
      // Fullscreen ended outside the app (F11, a Windows shortcut): keep playing in the window.
      showMode(false);
    }
  });
}

/** Reflect window or fullscreen mode in the page (no window changes). */
function showMode(isFull) {
  full = isFull;
  root.classList.toggle('windowed', !full);
  document.body.classList.toggle('imm-windowed', open && !full);
  root.setAttribute('aria-label', full ? 'Fullscreen player' : 'Player');
  if (fullBtn) {
    fullBtn.replaceChildren(icon(full ? 'collapse' : 'expand', 18));
    fullBtn.dataset.tip = full ? 'Back to the window (Esc)' : 'Fill the screen (F)';
    fullBtn.setAttribute('aria-label', fullBtn.dataset.tip);
  }
}

export async function setFull(on) {
  if (!open) return openImmersive({ fullscreen: on });
  showMode(on);
  await window.tune.invoke('win:fullscreen', on);
}

export const isFullPlayer = () => open && full;

function wake() {
  root.classList.remove('idle');
  clearTimeout(idleTimer);
  const secs = settings.immersive.autohide;
  if (secs > 0) idleTimer = setTimeout(() => !root.querySelector('.chrome:hover') && root.classList.add('idle'), secs * 1000);
}

/**
 * Open the player. By default it opens the way Settings says (inside the window, or filling the
 * screen); pass { fullscreen: true/false } to choose. Safe to use directly as a click handler.
 */
export async function openImmersive(opts) {
  const o = opts && typeof opts === 'object' && !(opts instanceof Event) ? opts : {};
  const wantFull = o.fullscreen ?? settings.immersive.open === 'fullscreen';
  if (open) return setFull(wantFull);
  open = true;
  root.hidden = false;
  document.body.classList.add('in-immersive');
  showMode(wantFull);
  viz.start();
  wake();
  if (wantFull) await window.tune.invoke('win:fullscreen', true);
}

export const openFullscreen = () => openImmersive({ fullscreen: true });

export async function closeImmersive() {
  if (!open) return;
  const wasFull = full;
  open = false;
  root.hidden = true;
  document.body.classList.remove('in-immersive', 'imm-windowed');
  viz.stop();
  clearTimeout(idleTimer);
  full = false;
  if (wasFull) await window.tune.invoke('win:fullscreen', false);
}

/** F key: open filling the screen, or switch an open player between screen and window. */
export function toggleImmersive() {
  return open ? setFull(!full) : openImmersive({ fullscreen: true });
}

export function cycleViz() {
  const cur = settings.viz.immersive;
  const i = VIZ_PRESETS.findIndex((p) => p.edge === cur.edge && p.edgeStyle === cur.edgeStyle && p.center === cur.center && p.back === cur.back);
  const next = VIZ_PRESETS[(i + 1) % VIZ_PRESETS.length];
  const { name, ...layers } = next;
  updateSetting('viz.immersive', layers);
  toast(`Visualizer: ${name}`, { ms: 1600 });
}
