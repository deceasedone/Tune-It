/**
 * Visualizer modes. Each factory returns { draw(ctx, W, H, f, o) } where
 *   f = analysis frame (bands, wave, bass, mid, treble, energy, beat)
 *   o = { dpr, color(u, a), glow, density, thickness, anchor, now, dt, style }
 * anchor = { x, y, w, h, round } in canvas pixels (the cover art), or null.
 */

const TAU = Math.PI * 2;

export function sample(bands, u) {
  const x = Math.max(0, Math.min(1, u)) * (bands.length - 1);
  const i = Math.floor(x);
  const t = x - i;
  return bands[i] * (1 - t) + (bands[Math.min(bands.length - 1, i + 1)] || 0) * t;
}

/** Point + unit normal at distance d along a rounded rectangle, clockwise from top-centre. */
function contourPoint(r, rr, d) {
  const { x, y, w, h } = r;
  const segs = [
    ['line', w / 2 - rr, x + w / 2, y, 1, 0, 0, -1],
    ['arc', (Math.PI * rr) / 2, x + w - rr, y + rr, -Math.PI / 2],
    ['line', h - 2 * rr, x + w, y + rr, 0, 1, 1, 0],
    ['arc', (Math.PI * rr) / 2, x + w - rr, y + h - rr, 0],
    ['line', w - 2 * rr, x + w - rr, y + h, -1, 0, 0, 1],
    ['arc', (Math.PI * rr) / 2, x + rr, y + h - rr, Math.PI / 2],
    ['line', h - 2 * rr, x, y + h - rr, 0, -1, -1, 0],
    ['arc', (Math.PI * rr) / 2, x + rr, y + rr, Math.PI],
    ['line', w / 2 - rr, x + rr, y, 1, 0, 0, -1],
  ];
  for (const s of segs) {
    if (d <= s[1] || s === segs[segs.length - 1]) {
      if (s[0] === 'line') return { px: s[2] + s[4] * d, py: s[3] + s[5] * d, nx: s[6], ny: s[7] };
      const a = s[4] + (rr ? d / rr : 0);
      return { px: s[2] + Math.cos(a) * rr, py: s[3] + Math.sin(a) * rr, nx: Math.cos(a), ny: Math.sin(a) };
    }
    d -= s[1];
  }
  return { px: x, py: y, nx: 0, ny: -1 };
}
const contourLength = (r, rr) => 2 * (r.w + r.h) - 8 * rr + TAU * rr;

/** Closed path through points, smoothed with quadratic curves between midpoints. */
function smoothClosed(pts) {
  const p = new Path2D();
  const n = pts.length;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const m0 = mid(pts[n - 1], pts[0]);
  p.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) {
    const c = pts[i];
    const m = mid(c, pts[(i + 1) % n]);
    p.quadraticCurveTo(c[0], c[1], m[0], m[1]);
  }
  p.closePath();
  return p;
}

/**
 * Flowing waves along a rounded contour. dir -1 = inward (screen edges), +1 = outward (cover).
 * startOffset puts the bass at a pole; the spectrum mirrors so both sides match.
 */
function waveLayers(ctx, rect, rr, dir, startOffset, gap, maxLen, f, o, { fillTo = null } = {}) {
  const L = contourLength(rect, rr);
  const n = Math.max(80, Math.round(L / (20 * o.dpr)));
  const t = o.now / 1000;
  const layers = [
    { amp: 1, k: 6, speed: 1.1, u: 0.12, fill: 0.16, line: 0.85, width: 2 },
    { amp: 0.72, k: 11, speed: -0.75, u: 0.65, fill: 0.09, line: 0.45, width: 1.4 },
  ];
  ctx.lineJoin = 'round';
  for (const ly of layers) {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const tt = u <= 0.5 ? u * 2 : (1 - u) * 2;
      const v = sample(f.bands, tt);
      const swell = 0.6 + 0.4 * Math.sin(u * TAU * ly.k + t * ly.speed * 2);
      const len = gap + (0.08 + 0.92 * v) * maxLen * ly.amp * swell;
      const p = contourPoint(rect, rr, (startOffset + u * L) % L);
      pts.push([p.px + p.nx * dir * len, p.py + p.ny * dir * len]);
    }
    const path = smoothClosed(pts);
    if (fillTo) {
      const region = new Path2D();
      region.addPath(fillTo);
      region.addPath(path);
      ctx.fillStyle = o.color(ly.u, ly.fill * (0.55 + f.energy * 0.8));
      ctx.fill(region, 'evenodd');
    }
    if (o.glow > 0) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = o.color(ly.u, 0.14 * o.glow);
      ctx.lineWidth = 9 * o.dpr;
      ctx.stroke(path);
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.strokeStyle = o.color(ly.u, ly.line);
    ctx.lineWidth = ly.width * o.dpr;
    ctx.stroke(path);
  }
}

/** Bars around a contour; mirror-symmetric so bass and treble meet at the two poles. */
function contourBars(ctx, rect, rr, dir, startOffset, count, maxLen, f, o, buckets = 10) {
  const L = contourLength(rect, rr);
  const step = L / count;
  const lw = Math.max(1.2 * o.dpr, step * 0.3 * o.thickness);
  const paths = Array.from({ length: buckets }, () => new Path2D());
  const inner = [];
  for (let i = 0; i < count; i++) {
    const u = (i + 0.5) / count;
    const t = u <= 0.5 ? u * 2 : (1 - u) * 2;
    const v = sample(f.bands, t);
    const len = Math.max(lw * 0.5, v * maxLen);
    const p = contourPoint(rect, rr, (startOffset + u * L) % L);
    const ox = p.px + p.nx * dir * 2 * o.dpr;
    const oy = p.py + p.ny * dir * 2 * o.dpr;
    const ex = ox + p.nx * dir * len;
    const ey = oy + p.ny * dir * len;
    const b = Math.min(buckets - 1, Math.floor(t * buckets));
    paths[b].moveTo(ox, oy);
    paths[b].lineTo(ex, ey);
    inner.push([ex, ey]);
  }
  return { paths, lw, inner };
}

function strokeBuckets(ctx, paths, lw, o) {
  ctx.lineCap = 'round';
  ctx.globalCompositeOperation = 'lighter';
  paths.forEach((p, b) => {
    const u = (b + 0.5) / paths.length;
    if (o.glow > 0) {
      ctx.strokeStyle = o.color(u, 0.07 * o.glow);
      ctx.lineWidth = lw * 3.4;
      ctx.stroke(p);
    }
    ctx.strokeStyle = o.color(u, 0.7);
    ctx.lineWidth = lw;
    ctx.stroke(p);
  });
  ctx.globalCompositeOperation = 'source-over';
}

/* ------------------------------------------------------------ edge (screen frame) */
export function edge() {
  let phase = 0;
  return {
    draw(ctx, W, H, f, o) {
      const maxLen = Math.min(W, H) * 0.07 * o.thickness;
      const rect = { x: 0, y: 0, w: W, h: H };
      phase += o.dt * (0.045 + f.energy * 0.2 + f.beat * 0.12) * (o.speed || 1);
      if (o.style === 'glow') return edgeGlow(ctx, W, H, f, o, maxLen);
      if (o.style === 'moving') return edgeMoving(ctx, W, H, f, o, phase);
      if (o.style === 'corners') return edgeCorners(ctx, W, H, f, o, maxLen);
      if (o.style === 'sides') return edgeSides(ctx, W, H, f, o, maxLen, phase);
      if (!o.style || o.style === 'wave') {
        const rr = Math.min(W, H) * 0.05;
        const outer = new Path2D();
        outer.rect(0, 0, W, H);
        return waveLayers(ctx, rect, rr, -1, contourLength(rect, rr) / 2, 2 * o.dpr, maxLen, f, o, { fillTo: outer });
      }
      const count = Math.round(130 * o.density);
      const L = contourLength(rect, 0);
      const { paths, lw, inner } = contourBars(ctx, rect, 0, -1, L / 2, count, maxLen, f, o, 12);
      if (o.style === 'line') {
        const path = new Path2D();
        inner.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
        path.closePath();
        const fill = new Path2D();
        fill.rect(0, 0, W, H);
        fill.addPath(path);
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = o.color(0.3, 0.16 * (0.5 + f.energy));
        ctx.fill(fill, 'evenodd');
        ctx.lineJoin = 'round';
        ctx.strokeStyle = o.color(0.5, 0.18 * o.glow);
        ctx.lineWidth = 9 * o.dpr;
        ctx.stroke(path);
        ctx.strokeStyle = o.color(0.2, 0.95);
        ctx.lineWidth = 2 * o.dpr;
        ctx.stroke(path);
        ctx.globalCompositeOperation = 'source-over';
        return;
      }
      strokeBuckets(ctx, paths, lw, o);
    },
  };
}

/** Two comets of light chasing each other around the screen; faster and fatter when it's loud. */
function edgeMoving(ctx, W, H, f, o, phase) {
  const width = (6 + 16 * f.bass + 8 * f.beat) * o.dpr * o.thickness;
  const inset = Math.max(3 * o.dpr, width * 0.45);
  const rect = { x: inset, y: inset, w: W - inset * 2, h: H - inset * 2 };
  const rr = Math.min(W, H) * 0.02;
  const L = contourLength(rect, rr);
  const segs = 90;
  const tail = 0.28;
  ctx.lineCap = 'round';
  ctx.strokeStyle = o.color(0.5, 0.1 + f.energy * 0.12);
  ctx.lineWidth = 1.5 * o.dpr;
  ctx.strokeRect(inset, inset, W - inset * 2, H - inset * 2);
  for (let c = 0; c < 2; c++) {
    const head = (phase + c * 0.5) % 1;
    const u0 = c ? 0.85 : 0.1;
    let prev = contourPoint(rect, rr, head * L);
    for (let i = 1; i <= segs; i++) {
      const u = (((head - (i / segs) * tail) % 1) + 1) % 1;
      const p = contourPoint(rect, rr, u * L);
      const k = 1 - i / segs;
      ctx.beginPath();
      ctx.moveTo(prev.px, prev.py);
      ctx.lineTo(p.px, p.py);
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = o.color(u0, k * 0.22 * o.glow);
      ctx.lineWidth = width * 4 * k + 2;
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = o.color(u0, 0.15 + k * 0.85);
      ctx.lineWidth = Math.max(1, width * k);
      ctx.stroke();
      prev = p;
    }
  }
}

/** Light blooming from the four corners, each corner on its own part of the spectrum. */
function edgeCorners(ctx, W, H, f, o, maxLen) {
  ctx.globalCompositeOperation = 'lighter';
  const R = maxLen * 4.4 * (0.5 + f.bass * 0.8 + f.beat * 0.35);
  const corners = [
    [0, 0, 0.1, f.bass],
    [W, 0, 0.45, f.mid],
    [W, H, 0.75, f.treble * 1.5],
    [0, H, 0.95, f.mid],
  ];
  for (const [x, y, u, v] of corners) {
    const r = R * (0.7 + v * 0.6);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, o.color(u, Math.min(0.9, 0.75 * o.glow * (0.35 + v))));
    g.addColorStop(0.35, o.color(u, 0.22 * o.glow * (0.35 + v)));
    g.addColorStop(1, o.color(u, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.globalCompositeOperation = 'source-over';
}

/** Glowing left and right sides, with a bright band sliding along each one. */
function edgeSides(ctx, W, H, f, o, maxLen, phase) {
  ctx.globalCompositeOperation = 'lighter';
  const depth = maxLen * 2.4 * (0.45 + f.energy * 0.9 + f.beat * 0.3);
  for (const side of [0, 1]) {
    const x0 = side ? W : 0;
    const u = side ? 0.8 : 0.15;
    const g = ctx.createLinearGradient(x0, 0, side ? W - depth : depth, 0);
    g.addColorStop(0, o.color(u, Math.min(0.85, 0.55 * o.glow * (0.4 + f.energy))));
    g.addColorStop(1, o.color(u, 0));
    ctx.fillStyle = g;
    ctx.fillRect(side ? W - depth : 0, 0, depth, H);
    const cy = H * (0.5 + 0.42 * Math.sin(phase * TAU * (side ? 1 : -1)));
    const r = depth * 1.7;
    const rg = ctx.createRadialGradient(x0, cy, 0, x0, cy, r);
    rg.addColorStop(0, o.color(u, 0.6 * (0.4 + f.bass)));
    rg.addColorStop(1, o.color(u, 0));
    ctx.fillStyle = rg;
    ctx.fillRect(side ? W - r : 0, cy - r, r, r * 2);
  }
  ctx.globalCompositeOperation = 'source-over';
}

function edgeGlow(ctx, W, H, f, o, maxLen) {
  ctx.globalCompositeOperation = 'lighter';
  const depth = maxLen * 2.6;
  const side = (x0, y0, x1, y1, v, u, rx, ry, rw, rh) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, o.color(u, Math.min(0.75, 0.12 + v * 0.75) * o.glow));
    g.addColorStop(1, o.color(u, 0));
    ctx.fillStyle = g;
    ctx.fillRect(rx, ry, rw, rh);
  };
  side(0, H, 0, H - depth, f.bass + f.beat * 0.3, 0.05, 0, H - depth, W, depth);
  side(0, 0, depth, 0, f.mid, 0.4, 0, 0, depth, H);
  side(W, 0, W - depth, 0, f.mid, 0.6, W - depth, 0, depth, H);
  side(0, 0, 0, depth, f.treble * 1.3, 0.95, 0, 0, W, depth);
  ctx.globalCompositeOperation = 'source-over';
}

/* ------------------------------------------------------------ halo (around cover) */
export function halo() {
  return {
    draw(ctx, W, H, f, o) {
      const a = o.anchor;
      if (!a) return;
      const cx = a.x + a.w / 2;
      const cy = a.y + a.h / 2;
      const size = Math.min(a.w, a.h);
      // Soft bloom behind the cover.
      ctx.globalCompositeOperation = 'lighter';
      const R = size * (0.62 + f.bass * 0.18 + f.beat * 0.06);
      const g = ctx.createRadialGradient(cx, cy, size * 0.25, cx, cy, R * 1.25);
      g.addColorStop(0, o.color(0.2, 0.22 * o.glow * (0.4 + f.energy)));
      g.addColorStop(1, o.color(0.2, 0));
      ctx.fillStyle = g;
      ctx.fillRect(cx - R * 1.3, cy - R * 1.3, R * 2.6, R * 2.6);
      ctx.globalCompositeOperation = 'source-over';
      // Soft wave rings hugging the cover (a circle when the cover is a vinyl).
      const maxLen = size * 0.11 * o.thickness;
      const rr = a.round ? size / 2 : Math.min(a.w, a.h) * (a.radius || 0.04);
      waveLayers(ctx, { x: a.x, y: a.y, w: a.w, h: a.h }, rr, 1, 0, 8 * o.dpr, maxLen, f, o);
    },
  };
}

/* ------------------------------------------------------------ bars (bottom spectrum) */
export function bars() {
  const peaks = new Float32Array(256);
  return {
    draw(ctx, W, H, f, o) {
      const n = Math.round(56 * o.density);
      const gap = W / (n * 2);
      const bw = gap * 0.62;
      const maxH = H * 0.3 * o.thickness;
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < n; i++) {
        const u = i / n;
        const v = sample(f.bands, u);
        const hgt = Math.max(bw * 0.5, v * maxH);
        peaks[i] = Math.max(v, peaks[i] - o.dt * 0.45);
        for (const side of [1, -1]) {
          const x = W / 2 + side * (i + 0.5) * gap - bw / 2;
          const g = ctx.createLinearGradient(0, H, 0, H - hgt);
          g.addColorStop(0, o.color(u, 0.85));
          g.addColorStop(1, o.color(u, 0.15));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.roundRect(x, H - hgt, bw, hgt + bw, bw / 2);
          ctx.fill();
          ctx.fillStyle = o.color(u, 0.9);
          ctx.fillRect(x, H - peaks[i] * maxH - bw * 1.6, bw, bw * 0.55);
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    },
  };
}

/* ------------------------------------------------------------ wave (oscilloscope) */
export function wave() {
  return {
    draw(ctx, W, H, f, o) {
      const mid = H * 0.5;
      const amp = H * 0.17 * o.thickness * (0.45 + f.energy * 0.9);
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineJoin = 'round';
      const layers = [
        [0.1, 1, 0],
        [0.5, 0.7, 9],
        [0.9, 0.45, 18],
      ];
      for (const [u, k, shift] of layers) {
        ctx.beginPath();
        const N = f.wave.length;
        for (let i = 0; i < N; i++) {
          const x = (i / (N - 1)) * W;
          const env = Math.sin((i / (N - 1)) * Math.PI);
          const y = mid + f.wave[(i + shift) % N] * amp * k * env * 2.2;
          if (i) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.strokeStyle = o.color(u, 0.16 * o.glow);
        ctx.lineWidth = 10 * o.dpr;
        ctx.stroke();
        ctx.strokeStyle = o.color(u, 0.85 * k);
        ctx.lineWidth = 2.2 * o.dpr;
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
    },
  };
}

/* ------------------------------------------------------------ particles */
export function particles() {
  const P = [];
  let carry = 0;
  return {
    draw(ctx, W, H, f, o) {
      const a = o.anchor;
      const cx = a ? a.x + a.w / 2 : W / 2;
      const cy = a ? a.y + a.h / 2 : H / 2;
      const r0 = a ? Math.min(a.w, a.h) * 0.45 : 0;
      const max = Math.round(420 * o.density);
      carry += o.dt * (20 + f.energy * 140) * o.density;
      let spawn = Math.floor(carry);
      carry -= spawn;
      if (f.beat > 0.95) spawn += Math.round(26 * o.density);
      for (let i = 0; i < spawn && P.length < max; i++) {
        const ang = Math.random() * Math.PI * 2;
        const sp = (50 + Math.random() * 220) * o.dpr * (0.6 + f.bass);
        P.push({ x: cx + Math.cos(ang) * r0, y: cy + Math.sin(ang) * r0, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 1, decay: 0.3 + Math.random() * 0.45, s: (0.8 + Math.random() * 2.2) * o.dpr, u: Math.random() });
      }
      ctx.globalCompositeOperation = 'lighter';
      for (let i = P.length - 1; i >= 0; i--) {
        const p = P[i];
        p.x += p.vx * o.dt * (1 + f.energy);
        p.y += p.vy * o.dt * (1 + f.energy);
        p.vx *= 1 - o.dt * 0.25;
        p.vy *= 1 - o.dt * 0.25;
        p.life -= p.decay * o.dt;
        if (p.life <= 0 || p.x < -20 || p.y < -20 || p.x > W + 20 || p.y > H + 20) {
          P.splice(i, 1);
          continue;
        }
        ctx.fillStyle = o.color(p.u, p.life * 0.85);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.s * (0.6 + p.life * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    },
  };
}

/* ------------------------------------------------------------ aurora */
export function aurora() {
  let t = 0;
  return {
    draw(ctx, W, H, f, o) {
      t += o.dt * (0.35 + f.energy * 0.8);
      ctx.globalCompositeOperation = 'lighter';
      const step = Math.max(12, W / 90);
      for (let k = 0; k < 3; k++) {
        const v = k === 0 ? f.bass : k === 1 ? f.mid : f.treble * 1.4;
        const baseY = H * (0.16 + k * 0.09);
        const len = H * (0.22 + 0.25 * v) * o.thickness;
        const top = [];
        for (let x = -step; x <= W + step; x += step) {
          const y = baseY + Math.sin((x / W) * Math.PI * (2.2 + k * 0.7) + t * (0.8 + k * 0.3) + k * 2) * H * 0.05 + Math.sin((x / W) * 11 + t * 1.7) * H * 0.012 * (1 + v);
          top.push([x, y]);
        }
        const path = new Path2D();
        top.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
        for (let i = top.length - 1; i >= 0; i--) path.lineTo(top[i][0], top[i][1] + len);
        path.closePath();
        const g = ctx.createLinearGradient(0, baseY - H * 0.06, 0, baseY + len);
        g.addColorStop(0, o.color(k / 2, 0));
        g.addColorStop(0.18, o.color(k / 2, (0.16 + v * 0.3) * o.glow));
        g.addColorStop(1, o.color(k / 2, 0));
        ctx.fillStyle = g;
        ctx.fill(path);
      }
      ctx.globalCompositeOperation = 'source-over';
    },
  };
}

/* ------------------------------------------------------------ ripples */
export function ripples() {
  const rings = [];
  return {
    draw(ctx, W, H, f, o) {
      const a = o.anchor;
      const cx = a ? a.x + a.w / 2 : W / 2;
      const cy = a ? a.y + a.h / 2 : H / 2;
      const r0 = a ? Math.max(a.w, a.h) * 0.56 : Math.min(W, H) * 0.12;
      if (f.beat > 0.95) rings.push({ r: r0, life: 1, u: Math.random() });
      ctx.globalCompositeOperation = 'lighter';
      for (let i = rings.length - 1; i >= 0; i--) {
        const g = rings[i];
        g.r += o.dt * (160 + f.energy * 260) * o.dpr;
        g.life -= o.dt * 0.55;
        if (g.life <= 0) {
          rings.splice(i, 1);
          continue;
        }
        ctx.strokeStyle = o.color(g.u, g.life * 0.6);
        ctx.lineWidth = (1 + g.life * 3) * o.dpr * o.thickness;
        ctx.beginPath();
        ctx.arc(cx, cy, g.r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = o.color(0.2, 0.25 + f.bass * 0.4);
      ctx.lineWidth = 1.5 * o.dpr;
      ctx.beginPath();
      ctx.arc(cx, cy, r0 * (1 + f.bass * 0.05), 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    },
  };
}

export const MODES = { edge, halo, bars, wave, particles, aurora, ripples };

export const MODE_LABELS = {
  none: 'Off',
  edge: 'Screen edges',
  halo: 'Cover halo',
  bars: 'Spectrum bars',
  wave: 'Waveform',
  particles: 'Particles',
  aurora: 'Aurora',
  ripples: 'Beat ripples',
};
