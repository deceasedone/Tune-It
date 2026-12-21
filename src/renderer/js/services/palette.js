/**
 * Cover-art palette. Pure functions (tested) plus one browser helper that loads
 * an image through the same-origin proxy and samples it.
 */

export function rgbToHsl([r, g, b]) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}

export function hslToRgb([h, s, l]) {
  if (s === 0) return [l, l, l].map((x) => Math.round(x * 255));
  const hue = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)].map((x) => Math.round(x * 255));
}

export function luminance([r, g, b]) {
  const f = (c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Move fg's lightness away from bg until the contrast ratio is reached. */
export function ensureContrast(fg, bg, ratio = 4.5) {
  if (contrast(fg, bg) >= ratio) return fg;
  const [h, s, l0] = rgbToHsl(fg);
  const lighten = luminance(bg) < 0.25;
  let l = l0;
  for (let i = 0; i < 60; i++) {
    l = lighten ? Math.min(1, l + 0.02) : Math.max(0, l - 0.02);
    const c = hslToRgb([h, s, l]);
    if (contrast(c, bg) >= ratio || l <= 0 || l >= 1) return c;
  }
  return lighten ? [255, 255, 255] : [0, 0, 0];
}

export const toHex = (rgb) => '#' + rgb.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');

function kmeans(points, k, iters = 10) {
  if (!points.length) return [];
  // Deterministic farthest-point initialisation.
  const centers = [points[Math.floor(points.length / 2)].slice()];
  while (centers.length < k) {
    let far = null;
    let farD = -1;
    for (const p of points) {
      let d = Infinity;
      for (const c of centers) d = Math.min(d, (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2);
      if (d > farD) {
        farD = d;
        far = p;
      }
    }
    if (farD <= 0) break;
    centers.push(far.slice());
  }
  let counts = [];
  for (let it = 0; it < iters; it++) {
    const sums = centers.map(() => [0, 0, 0]);
    counts = centers.map(() => 0);
    for (const p of points) {
      let best = 0;
      let bd = Infinity;
      centers.forEach((c, i) => {
        const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      sums[best][0] += p[0];
      sums[best][1] += p[1];
      sums[best][2] += p[2];
      counts[best] += 1;
    }
    centers.forEach((c, i) => {
      if (counts[i]) {
        c[0] = sums[i][0] / counts[i];
        c[1] = sums[i][1] / counts[i];
        c[2] = sums[i][2] / counts[i];
      }
    });
  }
  return centers.map((c, i) => ({ rgb: c.map(Math.round), count: counts[i] || 0 })).filter((c) => c.count > 0);
}

const hueDist = (a, b) => {
  const d = Math.abs(a - b);
  return Math.min(d, 1 - d);
};

/**
 * RGBA pixel data → { base, accent, accent2, accent3, onAccent } as [r,g,b] triples.
 * `base` is a deep shade for backgrounds; accents are readable against it.
 */
export function extractPalette(data) {
  const pts = [];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    pts.push([data[i], data[i + 1], data[i + 2]]);
  }
  const clusters = kmeans(pts, 6).sort((a, b) => b.count - a.count);
  if (!clusters.length) return null;
  const total = clusters.reduce((n, c) => n + c.count, 0);
  const scored = clusters.map((c) => {
    const [h, s, l] = rgbToHsl(c.rgb);
    const share = c.count / total;
    // Prefer vivid mid-tones (the "pop" of a cover) over large dark or washed-out areas.
    const lightness = Math.max(0.08, 1 - Math.abs(l - 0.55) * 1.25);
    return { ...c, h, s, l, share, score: (0.1 + s) * Math.pow(share, 0.25) * lightness };
  });
  const dominant = scored[0];
  const baseRgb = hslToRgb([dominant.h, Math.min(dominant.s, 0.45), 0.11]);
  const vivid = [...scored].sort((a, b) => b.score - a.score);
  const pick = vivid[0];
  const second = vivid.find((c) => c !== pick && hueDist(c.h, pick.h) > 0.08) || null;
  const third = vivid.find((c) => c !== pick && c !== second && (!second || hueDist(c.h, second.h) > 0.05)) || null;
  const boost = (c, fallbackShift) => {
    if (!c) {
      const [h, s] = rgbToHsl(pick.rgb);
      return hslToRgb([(h + fallbackShift) % 1, Math.max(0.45, s), 0.62]);
    }
    const [h, s, l] = rgbToHsl(c.rgb);
    return hslToRgb([h, Math.max(s, c.s > 0.12 ? 0.55 : s), Math.min(Math.max(l, 0.55), 0.78)]);
  };
  const accent = ensureContrast(boost(pick, 0), baseRgb, 4.5);
  const accent2 = ensureContrast(boost(second, 0.12), baseRgb, 3);
  const accent3 = ensureContrast(boost(third, 0.88), baseRgb, 3);
  const onAccent = contrast(accent, [255, 255, 255]) >= 4.5 ? [255, 255, 255] : [16, 14, 20];
  return { base: baseRgb, accent, accent2, accent3, onAccent, tints: scored.slice(0, 4).map((c) => c.rgb) };
}

/** Browser-only: load an image URL (proxied to be same-origin) and extract its palette. */
export function paletteFromImage(src, size = 48) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, size, size);
        resolve({ palette: extractPalette(ctx.getImageData(0, 0, size, size).data), image: img });
      } catch {
        resolve({ palette: null, image: img });
      }
    };
    img.onerror = () => resolve({ palette: null, image: null });
    img.src = src;
  });
}
