/**
 * Living background: several slowly rotating copies of the cover art drawn into a tiny
 * canvas, then scaled up and blurred by CSS. Cheap, and it reads like a mesh gradient.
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
let ctx = null;
let cur = null;
let prev = null;
let fadeAt = 0;
let last = 0;
let t = 0;
let paletteToken = 0;
let coverPalette = null; // the latest palette taken from a cover, kept for when the theme goes back to "From the song"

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
  if (img === cur) return;
  prev = cur;
  cur = img;
  fadeAt = performance.now();
  store.set('cover', img);
}

function drawCopies(img, alpha, pulse) {
  if (!img || alpha <= 0) return;
  const S = Math.max(W, H);
  for (let k = 0; k < 4; k++) {
    const ang = t * (k % 2 ? -1 : 1) * (0.05 + k * 0.025) + k * 1.7;
    const cx = W * (0.5 + 0.32 * Math.cos(t * (0.031 + k * 0.012) + k * 2.1));
    const cy = H * (0.5 + 0.38 * Math.sin(t * (0.027 + k * 0.01) + k * 1.3));
    const size = S * (0.75 + k * 0.22) * (1 + pulse * 0.08);
    ctx.save();
    ctx.globalAlpha = alpha * (k === 0 ? 1 : 0.75);
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    ctx.drawImage(img, -size / 2, -size / 2, size, size);
    ctx.restore();
  }
}

function drawAurora(p) {
  const cols = [p.accentRgb, p.accent2Rgb, p.accent3Rgb, p.accentRgb];
  for (let k = 0; k < 4; k++) {
    const x = W * (0.5 + 0.4 * Math.cos(t * (0.05 + k * 0.02) + k * 1.9));
    const y = H * (0.5 + 0.45 * Math.sin(t * (0.04 + k * 0.015) + k * 1.1));
    const r = Math.max(W, H) * (0.45 + 0.1 * Math.sin(t * 0.3 + k));
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const c = cols[k];
    g.addColorStop(0, `rgba(${c[0]},${c[1]},${c[2]},0.75)`);
    g.addColorStop(1, `rgba(${c[0]},${c[1]},${c[2]},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
}

function draw(now, dt) {
  const style = settings.background.style;
  const motion = settings.background.motion;
  t += dt * (0.6 + frame.energy * 0.8) * motion;
  if (style === 'solid' || (style === 'blur' && now - fadeAt > 1500 && now - last < 1000)) return;
  if (now - last < 33) return; // ~30 fps is plenty for a blurred backdrop
  last = now;
  const p = store.get('palette') || DEFAULT_PALETTE;
  ctx.globalAlpha = 1;
  ctx.fillStyle = p.base;
  ctx.fillRect(0, 0, W, H);
  // A fixed theme paints its own colour wash rather than the cover.
  if (style === 'aurora' || fixedTheme() || (!cur && !prev)) {
    drawAurora(p);
    return;
  }
  const fade = Math.min(1, (now - fadeAt) / 1400);
  const pulse = settings.immersive.beatPulse ? frame.bass * motion : 0;
  if (style === 'blur') {
    const S = Math.max(W, H) * 1.1;
    if (prev && fade < 1) {
      ctx.globalAlpha = 1 - fade;
      ctx.drawImage(prev, (W - S) / 2, (H - S) / 2, S, S);
    }
    ctx.globalAlpha = fade;
    if (cur) ctx.drawImage(cur, (W - S) / 2, (H - S) / 2, S, S);
    ctx.globalAlpha = 1;
    return;
  }
  drawCopies(prev, 1 - fade, pulse);
  drawCopies(cur, fade, pulse);
  ctx.globalAlpha = 1;
}

export function initBackground(canvas) {
  const size = () => {
    H = Math.max(36, Math.round((W * innerHeight) / Math.max(1, innerWidth)));
    canvas.width = W;
    canvas.height = H;
  };
  size();
  addEventListener('resize', size);
  ctx = canvas.getContext('2d');
  refreshPalette();
  bus.on('track', onTrack);
  store.on('settings', refreshPalette);
  ticker.add(draw);
}
