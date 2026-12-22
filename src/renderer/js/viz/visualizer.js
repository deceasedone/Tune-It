/** A full-size canvas that draws up to three visualizer layers (background, edge, centre). */
import { ticker, store } from '../lib/core.js';
import { frame } from '../player/analysis.js';
import { settings } from '../settings.js';
import { MODES } from './modes.js';

function parseHex(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return [255, 181, 71];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Returns color(u, alpha) for the current palette / color mode. */
export function colorFn(now = performance.now(), mode = settings.viz.color) {
  const p = store.get('palette') || {};
  if (mode === 'rainbow') {
    const shift = (now / 80) % 360;
    return (u, a) => `hsla(${(u * 300 + shift) % 360}, 90%, 64%, ${a})`;
  }
  if (mode === 'mono') return (u, a) => `rgba(255,255,255,${a})`;
  let stops;
  if (mode === 'custom') {
    const c = parseHex(settings.viz.customColor);
    stops = [c, mix(c, [255, 255, 255], 0.35), c];
  } else {
    stops = [p.accentRgb || [255, 181, 71], p.accent2Rgb || [255, 120, 160], p.accent3Rgb || [120, 200, 255]];
  }
  return (u, a) => {
    const x = Math.max(0, Math.min(1, u)) * (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(x));
    const c = mix(stops[i], stops[i + 1], x - i);
    return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  };
}

export class Visualizer {
  /**
   * @param canvas  canvas element filling its container
   * @param getLayers () => [{ mode, style }]
   * @param getAnchor () => DOMRect-like of the cover (viewport coords) or null
   */
  constructor(canvas, { getLayers, getAnchor = () => null, anchorRound = () => false, anchorRadius = () => 0.04, intensity = 1, speed = () => 1, colorMode = () => settings.viz.color, maxDpr = 1.5 }) {
    this.canvas = canvas;
    this.intensity = typeof intensity === 'function' ? intensity : () => intensity;
    this.speed = speed;
    this.colorMode = colorMode;
    this.maxDpr = maxDpr;
    this.ctx = canvas.getContext('2d');
    this.getLayers = getLayers;
    this.getAnchor = getAnchor;
    this.anchorRound = anchorRound;
    this.anchorRadius = anchorRadius;
    this.instances = new Map();
    this.dpr = 1;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.off = null;
    this.anchorCache = null;
    this.anchorAt = 0;
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    this.canvas.width = Math.max(1, Math.round(r.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * this.dpr));
    this.rect = r;
  }

  start() {
    if (this.off) return;
    this.resize();
    this.off = ticker.add((now, dt) => this.draw(now, dt));
  }

  stop() {
    if (this.off) this.off();
    this.off = null;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  anchor(now) {
    if (now - this.anchorAt > 250) {
      this.anchorAt = now;
      const a = this.getAnchor();
      const c = this.rect;
      this.anchorCache =
        a && c && a.width
          ? { x: (a.left - c.left) * this.dpr, y: (a.top - c.top) * this.dpr, w: a.width * this.dpr, h: a.height * this.dpr, round: this.anchorRound(), radius: this.anchorRadius() }
          : null;
    }
    return this.anchorCache;
  }

  draw(now, dt) {
    const layers = this.getLayers().filter((l) => l && l.mode && l.mode !== 'none' && MODES[l.mode]);
    const { ctx, canvas } = this;
    if (canvas.width < 2) return; // hidden: resize() has shrunk it to nothing
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!layers.length) return;
    const v = settings.viz;
    const k = this.intensity();
    const base = { dpr: this.dpr, color: colorFn(now, this.colorMode()), glow: v.glow * k, density: v.density, thickness: v.thickness * k, speed: this.speed(), anchor: this.anchor(now), now, dt };
    for (const l of layers) {
      const key = `${l.slot}:${l.mode}`;
      let inst = this.instances.get(key);
      if (!inst) {
        inst = MODES[l.mode]();
        this.instances.set(key, inst);
      }
      inst.draw(ctx, canvas.width, canvas.height, frame, { ...base, style: l.style });
    }
  }
}
