/**
 * Living background: several slowly rotating copies of the cover art drawn into a tiny
 * canvas, blurred there and scaled up. Cheap, and it reads like a mesh gradient. (Blurring it
 * with CSS instead makes the graphics card blur the whole window on every frame.)
 * Also derives the accent palette from each new cover.
 */
import { store, bus, ticker } from '../lib/core.js';
import { proxied } from '../lib/dom.js';
import { paletteFromImage, toHex } from '../services/palette.js';
import { frame } from '../player/analysis.js';
import { settings } from '../settings.js';
import { themePalette } from '../themes.js';

const W = 128;
let H = 72;
let ctx = null; // the canvas on screen
let pic = null; // the picture before blurring
let fade = null; // see makeFade
let source = null; // the cover's image
let cur = null; // the cover, shrunk (see thumb)
let prev = null;
let fadeAt = 0;
let last = 0;
let t = 0;
let paletteToken = 0;
let coverPalette = null; // the latest palette taken from a cover, kept for when the theme goes back to "From the song"

// Small canvases on the CPU: quicker than the graphics card at this size, and no graphics memory.
function small(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d', { willReadFrequently: true });
}

/** The cover at the size it's drawn, so each frame doesn't shrink the full picture again. */
function thumb(img) {
  const c = small(W, W);
  c.imageSmoothingQuality = 'high';
  c.drawImage(img, 0, 0, W, W);
  return c.canvas;
}

const DEFAULT_PALETTE = {
  base: '#15131C',
  accent: '#FFB547',
  accent2: '#F2789F',
  accent3: '#7CC8FF',
  onAccent: '#1A1307',
  accentRgb: [255, 181, 71],
  accent2Rgb: [242, 120, 159],
  accent3Rgb: [124, 200, 255],
  baseRgb: [21, 19, 28],
};

/** The active fixed theme's palette, or null while colours come from the song. */
const fixedTheme = () => themePalette(settings.themePreset);

function refreshPalette() {
  const t = fixedTheme();
  const root = document.documentElement.style;
  if (t && settings.theme !== 'light') {
    root.setProperty('--ink', t.ink);
    root.setProperty('--ink-rgb', t.baseRgb.join(','));
  } else {
    root.removeProperty('--ink');
    root.removeProperty('--ink-rgb');
  }
  applyPalette(t || coverPalette || DEFAULT_PALETTE);
}

function applyPalette(p) {
  const root = document.documentElement.style;
  root.setProperty('--base', p.base);
  root.setProperty('--accent-2', p.accent2);
  root.setProperty('--accent-3', p.accent3);
  root.setProperty('--base-rgb', p.baseRgb.join(','));
  root.setProperty('--accent2-rgb', p.accent2Rgb.join(','));
  if (settings.accentMode !== 'custom') {
    root.setProperty('--accent', p.accent);
    root.setProperty('--on-accent', p.onAccent);
    root.setProperty('--accent-rgb', p.accentRgb.join(','));
  }
  store.set('palette', p);
}

async function onTrack(track) {
  const my = ++paletteToken;
  const url = track && track.artwork;
  if (!url) {
    coverPalette = null;
    refreshPalette();
    setCover(null);
    return;
  }
  const { palette, image } = await paletteFromImage(proxied(url));
  if (my !== paletteToken) return;
  if (palette) {
    coverPalette = {
      base: toHex(palette.base),
      accent: toHex(palette.accent),
      accent2: toHex(palette.accent2),
      accent3: toHex(palette.accent3),
      onAccent: toHex(palette.onAccent),
      accentRgb: palette.accent,
      accent2Rgb: palette.accent2,
      accent3Rgb: palette.accent3,
      baseRgb: palette.base,
    };
  } else coverPalette = null;
  refreshPalette();
  setCover(image);
}

function setCover(img) {
  if (img === source) return;
  source = img;
  prev = cur;
  cur = img ? thumb(img) : null;
  fadeAt = performance.now();
}

function drawCopies(img, alpha, pulse) {
  if (!img || alpha <= 0) return;
  const S = Math.max(W, H);
  for (let k = 0; k < 4; k++) {
    const ang = t * (k % 2 ? -1 : 1) * (0.05 + k * 0.025) + k * 1.7;
    const cx = W * (0.5 + 0.32 * Math.cos(t * (0.031 + k * 0.012) + k * 2.1));
    const cy = H * (0.5 + 0.38 * Math.sin(t * (0.027 + k * 0.01) + k * 1.3));
    const size = S * (0.75 + k * 0.22) * (1 + pulse * 0.08);
    pic.save();
    pic.globalAlpha = alpha * (k === 0 ? 1 : 0.75);
    pic.translate(cx, cy);
    pic.rotate(ang);
    pic.drawImage(img, -size / 2, -size / 2, size, size);
    pic.restore();
  }
}

function drawAurora(p) {
  const cols = [p.accentRgb, p.accent2Rgb, p.accent3Rgb, p.accentRgb];
  for (let k = 0; k < 4; k++) {
    const x = W * (0.5 + 0.4 * Math.cos(t * (0.05 + k * 0.02) + k * 1.9));
    const y = H * (0.5 + 0.45 * Math.sin(t * (0.04 + k * 0.015) + k * 1.1));
    const r = Math.max(W, H) * (0.45 + 0.1 * Math.sin(t * 0.3 + k));
    const g = pic.createRadialGradient(x, y, 0, x, y, r);
    const c = cols[k];
    g.addColorStop(0, `rgba(${c[0]},${c[1]},${c[2]},0.75)`);
    g.addColorStop(1, `rgba(${c[0]},${c[1]},${c[2]},0)`);
    pic.fillStyle = g;
    pic.fillRect(0, 0, W, H);
  }
}

/** Copy the picture to the screen canvas, blurred. The player spreads it over more of the window. */
function show(base) {
  const player = document.body.classList.contains('in-immersive');
  const scale = (innerWidth * (player ? 1.24 : 1.16)) / W; // matches #bg's size in app.css and immersive.css
  ctx.filter = 'none';
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);
  ctx.filter = player ? `blur(${(80 / scale).toFixed(2)}px) saturate(1.7) brightness(0.92)` : `blur(${(34 / scale).toFixed(2)}px) saturate(1.9) brightness(1.08)`;
  ctx.drawImage(pic.canvas, 0, 0);
  if (player) return;
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(fade.canvas, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
}

/** The window's backdrop glows from the top and falls away towards the edges, like stage light. */
function makeFade() {
  const f = small(W, H);
  f.translate(W / 2, 0);
  f.scale(W * 1.1, H);
  const g = f.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0.25, '#000');
  g.addColorStop(0.55, 'rgba(0, 0, 0, 0.55)');
  g.addColorStop(0.85, 'transparent');
  f.fillStyle = g;
  f.fillRect(-1, 0, 2, 1);
  return f;
}

function draw(now, dt) {
  const style = settings.background.style;
  const motion = settings.background.motion;
  t += dt * (0.6 + frame.energy * 0.8) * motion;
  if (style === 'solid' || (style === 'blur' && now - fadeAt > 1500 && now - last < 1000)) return;
  // ~20 fps is plenty for a slow, blurred backdrop; less still when the processor draws the window.
  if (now - last < (store.get('app').lowMemory ? 120 : 45)) return;
  last = now;
  const p = store.get('palette') || DEFAULT_PALETTE;
  pic.globalAlpha = 1;
  pic.fillStyle = p.base;
  pic.fillRect(0, 0, W, H);
  // A fixed theme paints its own colour wash rather than the cover.
  if (style === 'aurora' || fixedTheme() || (!cur && !prev)) {
    drawAurora(p);
    return show(p.base);
  }
  const mix = Math.min(1, (now - fadeAt) / 1400);
  const pulse = settings.immersive.beatPulse ? frame.bass * motion : 0;
  if (style === 'blur') {
    const S = Math.max(W, H) * 1.1;
    if (prev && mix < 1) {
      pic.globalAlpha = 1 - mix;
      pic.drawImage(prev, (W - S) / 2, (H - S) / 2, S, S);
    }
    pic.globalAlpha = mix;
    if (cur) pic.drawImage(cur, (W - S) / 2, (H - S) / 2, S, S);
    pic.globalAlpha = 1;
    return show(p.base);
  }
  drawCopies(prev, 1 - mix, pulse);
  drawCopies(cur, mix, pulse);
  pic.globalAlpha = 1;
  show(p.base);
}

export function initBackground(canvas) {
  const size = () => {
    H = Math.max(36, Math.round((W * innerHeight) / Math.max(1, innerWidth)));
    canvas.width = W;
    canvas.height = H;
    pic.canvas.height = H;
    fade = makeFade();
    last = 0;
  };
  pic = small(W, H);
  ctx = canvas.getContext('2d', { willReadFrequently: true });
  size();
  addEventListener('resize', size);
  refreshPalette();
  bus.on('track', onTrack);
  store.on('settings', refreshPalette);
  ticker.add(draw);
}
