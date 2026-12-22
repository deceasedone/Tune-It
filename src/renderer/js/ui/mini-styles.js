/**
 * Mini player styles beside the strip:
 *   card  the cover dissolves into coloured dots behind the controls; a dot-matrix seek bar that
 *         doubles as an equalizer; play and pause morph dot by dot.
 *         (Inspired by the "Dither music player" design on 21st.dev.)
 *   disc  a spinning half disc over a 10 × 10 dot mixer, with minimal controls.
 *         (Inspired by the "Music player widget" design on 21st.dev.)
 * Both are written for Tune it from scratch and run on its own player and audio analyser.
 */
import { h, icon, iconButton, setCover } from '../lib/dom.js';
import { store, ticker, fmtTime } from '../lib/core.js';
import { player } from '../player/player.js';
import { frame } from '../player/analysis.js';
import { settings, updateSetting, applyTitleBar } from '../settings.js';

export const MINI_STYLES = [
  ['strip', 'Strip', { width: 460, height: 112 }],
  ['card', 'Card', { width: 380, height: 372 }],
  ['disc', 'Disc', { width: 340, height: 470 }],
];

const styleNow = () => (settings.mini && settings.mini.style) || 'strip';
export const miniSize = (style = styleNow()) => (MINI_STYLES.find(([id]) => id === style) || MINI_STYLES[0])[2];
const isMini = () => document.body.classList.contains('mini');
const showing = (style) => isMini() && styleNow() === style;

export function nextMiniStyle() {
  const i = MINI_STYLES.findIndex(([id]) => id === styleNow());
  const next = MINI_STYLES[(i + 1) % MINI_STYLES.length][0];
  updateSetting('mini.style', next);
  if (isMini()) window.tune.invoke('win:miniSize', miniSize(next));
}

/** Average of a slice of the analyser's 64 bands, 0..1. */
const bandAvg = (a, b) => {
  let s = 0;
  for (let k = a; k < b; k++) s += frame.bands[k] || 0;
  return s / Math.max(1, b - a);
};

/** The draggable title strip both styles share (Windows draws its own buttons on the right). */
function topBar(onExit) {
  return h(
    'div',
    { class: 'mx-top' },
    iconButton('expand', 'Back to the full window', onExit, { size: 16 }),
    iconButton('layout', 'Mini player style', nextMiniStyle, { size: 16 }),
  );
}

/* ================================================================== card style: dots */

const VERT = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';
// Ordered (Bayer 4 × 4) dithering of the cover into round dots, brighter where the cover is
// bright, fading out toward the controls. A new cover dissolves in from the artwork outward.
const FRAG = `
precision mediump float;
uniform vec2 u_res;
uniform float u_cell, u_bias, u_mix, u_hasA, u_hasB;
uniform vec2 u_origin;
uniform sampler2D u_a, u_b;
float b2(vec2 q) { q = mod(floor(q), 2.0); return mod(2.0 * q.x + 3.0 * q.y, 4.0); }
float bayer4(vec2 p) { return (4.0 * b2(p) + b2(p * 0.5) + 0.5) / 16.0; }
void main() {
  vec2 fragPos = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);
  vec2 cell = floor(fragPos / u_cell);
  vec2 ctr = (cell + 0.5) * u_cell;
  vec2 uv = ctr / u_res;
  float fade = 1.0 - smoothstep(0.22, 0.8, uv.y);
  if (fade <= 0.0) { gl_FragColor = vec4(0.0); return; }
  vec2 tuv = clamp(vec2(uv.x, uv.y * u_res.y / u_res.x), 0.0, 1.0);
  vec3 ca = texture2D(u_a, tuv).rgb;
  vec3 cb = texture2D(u_b, tuv).rgb;
  float th = bayer4(cell);
  float reach = clamp(length(ctr - u_origin) / length(u_res) * 1.2, 0.0, 1.0);
  float edge = 0.7 * reach + 0.3 * th;
  float m = u_hasB > 0.5 ? smoothstep(edge - 0.08, edge + 0.08, u_mix) : 1.0;
  vec3 c = u_hasA > 0.5 ? mix(cb, ca, m) : vec3(0.6);
  float lum = clamp((dot(c, vec3(0.2126, 0.7152, 0.0722)) - 0.5) * 1.3 + 0.5, 0.0, 1.0);
  float r = 0.46 * u_cell * smoothstep(-0.08, 0.08, lum + u_bias - th);
  float d = length(fragPos - ctr);
  float alpha = (1.0 - smoothstep(r - 0.7, r + 0.7, d)) * fade * (u_hasA > 0.5 ? 0.45 : 0.08);
  float grey = dot(c, vec3(0.299, 0.587, 0.114));
  vec3 col = clamp(mix(vec3(grey), c, 1.3), 0.0, 1.0);
  gl_FragColor = vec4(col * alpha, alpha);
}`;

function makeDither(canvas) {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
  if (!gl) return null;
  const shader = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn('[mini] shader:', gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  };
  const vs = shader(gl.VERTEX_SHADER, VERT);
  const fs = shader(gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = {};
  for (const n of ['u_res', 'u_cell', 'u_bias', 'u_mix', 'u_hasA', 'u_hasB', 'u_origin', 'u_a', 'u_b']) U[n] = gl.getUniformLocation(prog, n);
  const tex = () => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    return t;
  };
  let texA = tex(); // incoming cover
  let texB = tex(); // outgoing cover
  let hasA = false;
  let hasB = false;
  let mixT = 1;
  let token = 0;
  gl.uniform1i(U.u_a, 0);
  gl.uniform1i(U.u_b, 1);

  return {
    async setImage(url) {
      const my = ++token;
      if (!url) return;
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const bmp = await createImageBitmap(img, { resizeWidth: 128, resizeHeight: 128, resizeQuality: 'medium' });
        if (my !== token) return bmp.close();
        [texA, texB] = [texB, texA];
        hasB = hasA;
        gl.bindTexture(gl.TEXTURE_2D, texA);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
        bmp.close();
        hasA = true;
        mixT = 0;
      } catch {
        /* cover failed to load: keep the last one */
      }
    },
    draw(dt, bias, origin) {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const hgt = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== hgt) {
        canvas.width = w;
        canvas.height = hgt;
      }
      if (mixT < 1) mixT = Math.min(1, mixT + dt / 0.8);
      gl.viewport(0, 0, w, hgt);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texA);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texB);
      const ease = mixT * mixT * (3 - 2 * mixT);
      gl.uniform2f(U.u_res, w, hgt);
      gl.uniform1f(U.u_cell, 3 * dpr);
      gl.uniform1f(U.u_bias, bias);
      gl.uniform1f(U.u_mix, ease);
      gl.uniform1f(U.u_hasA, hasA ? 1 : 0);
      gl.uniform1f(U.u_hasB, hasB ? 1 : 0);
      gl.uniform2f(U.u_origin, origin.x * dpr, origin.y * dpr);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      return mixT < 1;
    },
  };
}

/* dot glyphs on a 2 px grid */
const inTri = (px, py, [ax, ay], [bx, by], [cx, cy]) => {
  const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const u = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / d;
  const v = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / d;
  return u >= 0 && v >= 0 && u + v <= 1;
};
function glyphDots(kind) {
  const out = [];
  const n = kind === 'play' || kind === 'pause' ? 20 : 16;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const x = c + 0.5;
      const y = r + 0.5;
      let on = false;
      if (kind === 'play') on = inTri(x, y, [4, 1.5], [4, 18.5], [17.5, 10]);
      else if (kind === 'pause') on = r >= 2 && r <= 17 && ((c >= 4 && c <= 7) || (c >= 12 && c <= 15));
      else if (kind === 'next') on = (c >= 12 && c <= 13 && r >= 2 && r <= 13) || inTri(x, y, [2, 2.2], [2, 13.8], [10.8, 8]);
      else if (kind === 'prev') on = (c >= 2 && c <= 3 && r >= 2 && r <= 13) || inTri(x, y, [14, 2.2], [14, 13.8], [5.2, 8]);
      if (on) out.push({ x: x * 2, y: y * 2 });
    }
  }
  return out;
}

/** A canvas button drawing a dot glyph. Play/pause morphs between its two dot sets. */
function dotButton(kind, label, onClick, size) {
  const canvas = h('canvas', { width: size, height: size, 'aria-hidden': 'true' });
  const btn = h('button', { type: 'button', class: `mc-btn mc-${kind}`, 'aria-label': label, onclick: onClick }, canvas);
  const ctx = canvas.getContext('2d');
  let from = glyphDots(kind === 'toggle' ? 'play' : kind);
  let to = from;
  let t = 1;
  let hover = false;
  btn.addEventListener('pointerenter', () => (hover = true));
  btn.addEventListener('pointerleave', () => (hover = false));
  const pair = (a, b) => {
    // Pair dots row by row; extras collapse into (or grow out of) their nearest partner.
    const sa = [...a].sort((p, q) => p.y - q.y || p.x - q.x);
    const sb = [...b].sort((p, q) => p.y - q.y || p.x - q.x);
    const n = Math.max(sa.length, sb.length);
    const near = (list, p) => list.reduce((best, q) => (Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y) ? q : best), list[0]);
    return Array.from({ length: n }, (_, i) => {
      const s = sa[i] || near(sa, sb[i]);
      const e = sb[i] || near(sb, sa[i]);
      return { sx: s.x, sy: s.y, ex: e.x, ey: e.y, sa: sa[i] ? 1 : 0, ea: sb[i] ? 1 : 0 };
    });
  };
  let pairs = pair(from, to);
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  return {
    el: btn,
    morph(nextKind) {
      const target = glyphDots(nextKind);
      from = pairs.map((p) => ({ x: p.sx + (p.ex - p.sx) * t, y: p.sy + (p.ey - p.sy) * t }));
      to = target;
      pairs = pair(from, to);
      t = 0;
    },
    draw(dt) {
      if (t < 1) t = Math.min(1, t + dt / 0.32);
      const e = 1 - (1 - t) ** 3;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);
      ctx.fillStyle = '#fff';
      ctx.globalAlpha = btn.disabled ? 0.25 : kind === 'toggle' ? 0.95 : hover ? 0.92 : 0.55;
      ctx.beginPath();
      const off = (size - (kind === 'toggle' ? 40 : 32)) / 2;
      for (const p of pairs) {
        const a = p.sa + (p.ea - p.sa) * e;
        const r = 0.6 * a * (1 + 0.25 * Math.sin(Math.PI * e));
        if (r < 0.08) continue;
        const arc = Math.sin(Math.PI * e) * 2.5;
        const x = off + p.sx + (p.ex - p.sx) * e + arc * 0.3;
        const y = off + p.sy + (p.ey - p.sy) * e;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.globalAlpha = 1;
    },
  };
}

/** Dot-matrix seek bar: played dots bright, columns around the playhead jump with the music. */
function makeDotBar(canvas) {
  const PITCH = 4;
  const ROWS = 11;
  const H = 60;
  const heights = new Float32Array(200);
  const vel = new Float32Array(200);
  const peaks = new Float32Array(200);
  const hold = new Float32Array(200);
  let dragging = false;
  let scrub = null;
  const fracAt = (x) => {
    const r = canvas.getBoundingClientRect();
    return Math.max(0, Math.min(1, (x - r.left) / r.width));
  };
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    canvas.setPointerCapture(e.pointerId);
    scrub = fracAt(e.clientX);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (dragging) scrub = fracAt(e.clientX);
    canvas.title = player.s.duration ? fmtTime(fracAt(e.clientX) * player.s.duration) : '';
  });
  const end = (e) => {
    if (!dragging) return;
    dragging = false;
    const f = fracAt(e.clientX);
    if (player.s.duration) player.seek(f * player.s.duration);
    scrub = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') player.seekBy(5);
    if (e.key === 'ArrowLeft') player.seekBy(-5);
  });
  return {
    scrubbing: () => scrub,
    draw(dt) {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const w = canvas.clientWidth || 300;
      if (canvas.width !== Math.round(w * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(H * dpr);
      }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, H);
      const cols = Math.min(200, Math.floor(w / PITCH));
      const d = player.s.duration || 0;
      const ratio = scrub !== null ? scrub : d ? Math.min(1, player.position() / d) : 0;
      const ph = ratio * (cols - 1);
      const playing = !!player.s.playing;
      const base = H - 4;
      const offX = (w - cols * PITCH) / 2 + PITCH / 2;
      const buckets = [[], [], [], [], [], []];
      const put = (x, y, r, a) => {
        if (r < 0.1 || a < 0.05) return;
        buckets[Math.max(0, Math.min(5, Math.round(((a - 0.2) / 0.75) * 5)))].push(x, y, r);
      };
      for (let c = 0; c < cols; c++) {
        let target = 0;
        const dist = Math.abs(c - ph);
        if (playing && dist <= 16) {
          const u = dist / 12.5;
          const fall = Math.exp(-(u * u * u * u));
          const band = Math.max(0.08, (frame.bands[(c * 7) % 64] || 0) * 0.7 + (frame.bands[(c * 13 + 5) % 64] || 0) * 0.3);
          target = Math.min(ROWS * 0.86, band * fall * ROWS);
        }
        vel[c] += ((target - heights[c]) * 260 - vel[c] * 20) * dt;
        heights[c] = Math.max(0, heights[c] + vel[c] * dt);
        if (heights[c] >= peaks[c]) {
          peaks[c] = heights[c];
          hold[c] = 0.2;
        } else if (hold[c] > 0) hold[c] -= dt;
        else peaks[c] = Math.max(heights[c], peaks[c] - 6 * dt);
        const x = offX + c * PITCH;
        put(x, base, c <= ph ? 1 : 0.8, c <= ph ? 0.95 : 0.22);
        const whole = Math.floor(heights[c]);
        for (let r = 1; r <= ROWS; r++) {
          const a = 0.95 - (r / ROWS) * 0.65;
          if (r <= whole) put(x, base - r * 4, 1.15, a);
          else if (r === whole + 1 && heights[c] - whole > 0.06) put(x, base - r * 4, 1.15 * (heights[c] - whole), a);
        }
        const pk = Math.round(peaks[c]);
        if (pk > whole + 1 && pk <= ROWS) put(x, base - pk * 4, 1.15, 0.95 - (pk / ROWS) * 0.65);
      }
      [0.22, 0.34, 0.48, 0.64, 0.8, 0.95].forEach((a, b) => {
        const list = buckets[b];
        if (!list.length) return;
        ctx.fillStyle = `rgba(255,255,255,${a})`;
        ctx.beginPath();
        for (let i = 0; i < list.length; i += 3) {
          ctx.moveTo(list[i] + list[i + 2], list[i + 1]);
          ctx.arc(list[i], list[i + 1], list[i + 2], 0, Math.PI * 2);
        }
        ctx.fill();
      });
    },
  };
}

// The dot field for a song with no cover: colour only, since a shape would sit behind the title.
const WASH = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><defs><linearGradient id="g" x2="1" y2=".6"><stop stop-color="#8a5a1c"/><stop offset=".55" stop-color="#7a3550"/><stop offset="1" stop-color="#2c4c6e"/></linearGradient></defs><rect width="96" height="96" fill="url(#g)"/></svg>')}`;

function buildCard(onExit) {
  const canvas = h('canvas', { class: 'mc-dither', 'aria-hidden': 'true' });
  const art = h('img', { class: 'mc-art', alt: '', draggable: false });
  const title = h('div', { class: 'mc-title' });
  const artist = h('div', { class: 'mc-artist' });
  const barCanvas = h('canvas', { class: 'mc-dots', tabindex: 0, role: 'slider', 'aria-label': 'Seek' });
  const cur = h('span', { class: 'mc-time' }, '0:00');
  const dur = h('span', { class: 'mc-time end' }, '0:00');
  const prev = dotButton('prev', 'Previous', () => player.prev(), 32);
  const play = dotButton('toggle', 'Play', () => player.toggle(), 40);
  const next = dotButton('next', 'Next', () => player.next(), 32);
  const el = h(
    'section',
    { id: 'mini-card', class: 'mc', 'aria-label': 'Mini player' },
    canvas,
    topBar(onExit),
    h('div', { class: 'mc-body' }, h('div', { class: 'mc-head' }, art, h('div', { class: 'mc-meta' }, title, artist)), barCanvas, h('div', { class: 'mc-ctl' }, cur, h('div', { class: 'mc-btns' }, prev.el, h('div', { class: 'mc-playwrap' }, play.el), next.el), dur)),
  );
  document.body.append(el);
  // Made the first time this style is shown: a WebGL context holds graphics memory even when idle.
  let dither;
  const paintCover = () => dither && dither.setImage(art.classList.contains('art-empty') ? WASH : lastArt);
  const bar = makeDotBar(barCanvas);
  let lastArt = null;
  let lastPlaying = null;
  let bias = 0;
  let hover = false;
  el.addEventListener('pointerenter', () => (hover = true));
  el.addEventListener('pointerleave', () => (hover = false));
  store.watch('player', (p) => {
    const t = p.track;
    title.textContent = t ? t.title : 'Nothing playing';
    artist.textContent = t ? t.artist : '';
    setCover(art, t && t.artwork, t ? t.title : '', { size: 120 });
    if (art.src !== lastArt) {
      lastArt = art.src;
      paintCover();
    }
    if (!!p.playing !== lastPlaying) {
      lastPlaying = !!p.playing;
      play.morph(p.playing ? 'pause' : 'play');
      play.el.setAttribute('aria-label', p.playing ? 'Pause' : 'Play');
      play.el.classList.remove('ripple');
      void play.el.offsetWidth;
      play.el.classList.add('ripple');
    }
  });
  let acc = 0;
  ticker.add((now, dt) => {
    if (!showing('card')) return;
    if (dither === undefined) {
      dither = makeDither(canvas);
      paintCover();
    }
    const s = Math.min(dt, 0.05);
    prev.draw(s);
    play.draw(s);
    next.draw(s);
    bar.draw(s);
    const d = player.s.duration || 0;
    const sc = bar.scrubbing();
    cur.textContent = fmtTime(sc !== null ? sc * d : player.position());
    dur.textContent = d ? fmtTime(d) : '–:––';
    // The dot field breathes with the bass at ~30 fps; that's plenty for a background.
    acc += s;
    if (dither && acc >= 1 / 30) {
      const target = (player.s.playing ? (frame.bass || 0) * 0.07 : 0) + (hover ? 0.03 : 0);
      bias += (target - bias) * Math.min(1, acc / 0.12);
      const r = art.getBoundingClientRect();
      const box = canvas.getBoundingClientRect();
      dither.draw(acc, bias, { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 });
      acc = 0;
    }
  });
}

/* ================================================================== disc style */

const MIX_BANDS = [[0, 2], [2, 4], [4, 7], [7, 11], [11, 16], [16, 22], [22, 30], [30, 40], [40, 52], [52, 64]];

function buildDisc(onExit) {
  const cover = h('img', { class: 'md-cover', alt: '', draggable: false });
  const spin = h('div', { class: 'md-spin' }, cover);
  const disc = h('button', { type: 'button', class: 'md-disc', 'aria-label': 'Show the whole disc' }, spin, h('div', { class: 'md-hole' }, h('div', { class: 'md-hole-inner' })));
  const svgNS = 'http://www.w3.org/2000/svg';
  const scales = document.createElementNS(svgNS, 'svg');
  scales.setAttribute('viewBox', '0 0 100 100');
  scales.setAttribute('class', 'md-scales');
  scales.setAttribute('aria-hidden', 'true');
  const dots = [];
  for (let c = 0; c < 10; c++) {
    const col = document.createElementNS(svgNS, 'g');
    const list = [];
    for (let r = 0; r < 10; r++) {
      const dot = document.createElementNS(svgNS, 'circle');
      dot.setAttribute('cx', String(c * 10 + 5));
      dot.setAttribute('cy', String(r * 10 + 5));
      dot.setAttribute('r', '4.6');
      list.push(dot);
      col.append(dot);
    }
    scales.append(col);
    dots.push({ col, list });
  }
  const artist = h('p', { class: 'md-artist' });
  const title = h('h2', { class: 'md-title' });
  const fill = h('div', { class: 'md-fill' });
  const bar = h('div', { class: 'md-bar', role: 'slider', tabindex: 0, 'aria-label': 'Seek' }, fill);
  const cur = h('span', {}, '0:00');
  const dur = h('span', {}, '0:00');
  const shuffle = iconButton('shuffle', 'Shuffle', () => player.toggleShuffle(), { size: 15, cls: 'tog' });
  const repeat = iconButton('repeat', 'Repeat', () => player.cycleRepeat(), { size: 15, cls: 'tog' });
  const play = h('button', { type: 'button', class: 'md-play', 'aria-label': 'Play', onclick: () => player.toggle() }, icon('play', 18));
  const el = h(
    'section',
    { id: 'mini-disc', class: 'md', 'aria-label': 'Mini player' },
    topBar(onExit),
    disc,
    h(
      'div',
      { class: 'md-info' },
      scales,
      artist,
      title,
      bar,
      h('div', { class: 'md-time' }, cur, h('span', { class: 'sep' }, '/'), dur),
      h('div', { class: 'md-ctl' }, shuffle, iconButton('prev', 'Previous', () => player.prev(), { size: 17 }), play, iconButton('next', 'Next', () => player.next(), { size: 17 }), repeat),
    ),
  );
  document.body.append(el);
  disc.addEventListener('click', () => {
    el.classList.toggle('zoomed');
    disc.setAttribute('aria-label', el.classList.contains('zoomed') ? 'Back to the player' : 'Show the whole disc');
  });
  bar.addEventListener('click', (e) => {
    const r = bar.getBoundingClientRect();
    if (player.s.duration) player.seek(((e.clientX - r.left) / r.width) * player.s.duration);
  });
  bar.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') player.seekBy(5);
    if (e.key === 'ArrowLeft') player.seekBy(-5);
  });

  let lastId = null;
  let burst = 0;
  let lastPlaying = null;
  store.watch('player', (p) => {
    const t = p.track;
    title.textContent = t ? t.title : 'Nothing playing';
    artist.textContent = t ? t.artist : '';
    setCover(cover, t && t.artwork, t ? t.title : '', { disc: true });
    const id = t ? t.id : null;
    if (id !== lastId) {
      if (lastId !== null) burst = 1; // the disc whips round once on a track change
      lastId = id;
    }
    if (!!p.playing !== lastPlaying) {
      lastPlaying = !!p.playing;
      play.replaceChildren(icon(p.playing ? 'pause' : 'play', 18));
      play.setAttribute('aria-label', p.playing ? 'Pause' : 'Play');
    }
    shuffle.classList.toggle('on', !!p.shuffle);
    repeat.classList.toggle('on', p.repeat !== 'off');
    repeat.classList.toggle('one', p.repeat === 'one');
  });

  let rot = 0;
  let speed = 0;
  let t = 0;
  const levels = new Float32Array(10);
  ticker.add((now, dt) => {
    if (!showing('disc')) return;
    const s = Math.min(dt, 0.05);
    const playing = !!player.s.playing;
    // spin up to ~26 rpm while playing, coast to a stop when paused, settle upright when zoomed
    speed += ((playing ? 160 : 0) - speed) * Math.min(1, s * (playing ? 3 : 1.2));
    if (el.classList.contains('zoomed')) {
      const target = Math.round(rot / 360) * 360;
      rot += (target - rot) * Math.min(1, s * 5);
    } else rot += speed * s;
    let extra = 0;
    if (burst > 0) {
      burst = Math.max(0, burst - s / 0.62);
      extra = 360 * burst ** 3; // a whole turn that eases out (a full turn looks the same, so no jump)
    }
    spin.style.transform = `rotate(${(rot + extra).toFixed(2)}deg)`;
    // the dot mixer: each column is a band; lit dots rise from the bottom, columns bob on a wave
    if (playing) t += s;
    for (let c = 0; c < 10; c++) {
      const [a, b] = MIX_BANDS[c];
      const e = playing ? Math.sqrt(bandAvg(a, b)) : 0.12 + 0.06 * Math.sin(now / 900 + c * 0.6);
      levels[c] += (e - levels[c]) * Math.min(1, s * 10);
      const bob = Math.sin(t * 2.2 + c * 0.55) * (playing ? 3 + levels[c] * 4 : 1.5);
      dots[c].col.setAttribute('transform', `translate(0 ${bob.toFixed(2)})`);
      const lit = levels[c] * 10;
      for (let r = 0; r < 10; r++) {
        const fromBottom = 9 - r;
        const k = Math.max(0, Math.min(1, lit - fromBottom));
        dots[c].list[r].setAttribute('r', (1.1 + 3.6 * k).toFixed(2));
      }
    }
    const d = player.s.duration || 0;
    const pos = player.position();
    fill.style.transform = `scaleX(${d ? Math.min(1, pos / d) : 0})`;
    cur.textContent = fmtTime(pos);
    dur.textContent = d ? fmtTime(d) : '0:00';
  });
}

export function initMiniStyles({ toggleMini }) {
  buildCard(toggleMini);
  buildDisc(toggleMini);
  const stripBtn = h('button', { id: 'mini-style', class: 'ibtn', type: 'button', 'aria-label': 'Mini player style', 'data-tip': 'Style', onclick: nextMiniStyle }, icon('layout', 16));
  document.body.append(stripBtn);
  store.watch('settings', () => {
    document.body.dataset.mini = styleNow();
    applyTitleBar();
  });
}
