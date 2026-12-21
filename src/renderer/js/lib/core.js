/** Tiny shared runtime: reactive store, event emitter, frame ticker, formatting. */

export class Emitter {
  constructor() {
    this._h = new Map();
  }
  on(evt, fn) {
    if (!this._h.has(evt)) this._h.set(evt, new Set());
    this._h.get(evt).add(fn);
    return () => this._h.get(evt) && this._h.get(evt).delete(fn);
  }
  emit(evt, ...args) {
    const set = this._h.get(evt);
    if (set) for (const fn of [...set]) {
      try {
        fn(...args);
      } catch (err) {
        console.error(`[${evt}]`, err);
      }
    }
  }
}

/** Keyed store: set('player', {...}) notifies on('player') subscribers. */
class Store extends Emitter {
  constructor() {
    super();
    this.s = {};
  }
  get(key) {
    return this.s[key];
  }
  set(key, value) {
    this.s[key] = value;
    this.emit(key, value);
  }
  patch(key, partial) {
    this.set(key, { ...(this.s[key] || {}), ...partial });
  }
  watch(key, fn) {
    const off = this.on(key, fn);
    if (this.s[key] !== undefined) fn(this.s[key]);
    return off;
  }
}

export const store = new Store();
export const bus = new Emitter();

/** One requestAnimationFrame loop shared by every animated thing. */
class Ticker {
  constructor() {
    this.subs = new Set();
    this.raf = 0;
    this.last = 0;
    this.loop = this.loop.bind(this);
  }
  add(fn) {
    this.subs.add(fn);
    if (!this.raf) this.raf = requestAnimationFrame(this.loop);
    return () => this.subs.delete(fn);
  }
  loop(now) {
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    for (const fn of this.subs) {
      try {
        fn(now, dt);
      } catch (err) {
        console.error('[ticker]', err);
      }
    }
    this.raf = this.subs.size ? requestAnimationFrame(this.loop) : 0;
    if (!this.raf) this.last = 0;
  }
}
export const ticker = new Ticker();

export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function withTimeout(promise, ms, message = 'Timed out') {
  let t;
  return Promise.race([promise, new Promise((_, rej) => (t = setTimeout(() => rej(new Error(message)), ms)))]).finally(() => clearTimeout(t));
}

export const SOURCE_NAMES = { ytm: 'YouTube Music', spotify: 'Spotify', apple: 'Apple Music' /* songs saved before Apple Music was removed */, local: 'Local file' };

export function greeting(d = new Date()) {
  const h = d.getHours();
  if (h < 5) return 'Up late';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}
