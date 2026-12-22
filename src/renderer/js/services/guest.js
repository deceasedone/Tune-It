/**
 * Embedded streaming sites. Each lives in a <webview> that normally sits off-screen
 * and plays audio; the browse panes move it on-screen when the user wants the full site.
 */
import { Emitter, withTimeout } from '../lib/core.js';

const SITES = {
  ytm: { url: 'https://music.youtube.com/', partition: 'persist:ytmusic', name: 'YouTube Music' },
  spotify: { url: 'https://open.spotify.com/', partition: 'persist:spotify', name: 'Spotify' },
};

class GuestSite extends Emitter {
  constructor(id) {
    super();
    this.id = id;
    this.cfg = SITES[id];
    this.wv = null;
    this.ready = false;
    this.loggedIn = false;
    this.snap = null;
    this.waiters = [];
    this.url = this.cfg.url;
    this.seq = 0;
    this.pending = new Map();
    this.usedAt = 0; // last time something asked for the page
  }

  get created() {
    return !!this.wv;
  }

  /** The browser session this site runs in: its own saved one, or a throwaway one (incognito). */
  get partition() {
    return this.altPartition || this.cfg.partition;
  }

  /**
   * Move the site to another session (null = its normal one). A webview can't change session
   * once loaded, so it is rebuilt in place, keeping its position on screen.
   */
  switchPartition(partition) {
    if ((partition || null) === (this.altPartition || null)) return;
    this.altPartition = partition || null;
    if (!this.wv) return;
    const style = this.wv.getAttribute('style');
    const shown = this.wv.classList.contains('shown');
    this.rejectPending(`${this.cfg.name} restarted. Try again.`);
    this.wv.remove();
    this.wv = null;
    this.ready = false;
    this.snap = null;
    this.setLoggedIn(false);
    const wv = this.ensure();
    if (style) wv.setAttribute('style', style);
    wv.classList.toggle('shown', shown);
  }

  ensure() {
    if (this.wv) return this.wv;
    this.usedAt = Date.now();
    const wv = document.createElement('webview');
    wv.setAttribute('partition', this.partition);
    if (this.altPartition) wv.dataset.private = '1';
    wv.setAttribute('allowpopups', '');
    wv.setAttribute('webpreferences', 'backgroundThrottling=no');
    wv.className = 'guest';
    wv.dataset.site = this.id;
    wv.setAttribute('src', this.cfg.url);
    wv.addEventListener('ipc-message', (e) => {
      if (e.channel === 'tune') this.onMessage(e.args[0], e.args[1]);
    });
    wv.addEventListener('did-navigate', (e) => {
      this.url = e.url;
      this.ready = false;
      this.rejectPending(`${this.cfg.name} reloaded. Try again.`);
      this.emit('nav', e.url);
    });
    wv.addEventListener('did-navigate-in-page', (e) => {
      if (e.isMainFrame) {
        this.url = e.url;
        this.emit('nav', e.url);
      }
    });
    wv.addEventListener('did-fail-load', (e) => {
      if (e.isMainFrame && e.errorCode !== -3) this.emit('load-error', e.errorDescription || 'Failed to load');
    });
    document.getElementById('guests').append(wv);
    this.wv = wv;
    this.emit('created');
    return wv;
  }

  /**
   * Close the page to free its memory (a couple of hundred MB). It opens again by itself the next time
   * it's needed, still signed in, so `loggedIn` is kept.
   */
  suspend() {
    if (!this.wv) return;
    this.rejectPending(`${this.cfg.name} closed. Try again.`);
    this.wv.remove();
    this.wv = null;
    this.ready = false;
    this.snap = null;
  }

  onMessage(type, data) {
    if (type === 'result') {
      const p = data && this.pending.get(data.id);
      if (p) {
        if (data.ok) p.resolve(data.value);
        else p.reject(new Error(data.error));
      }
      return;
    }
    if (type === 'ready') {
      this.ready = true;
      this.setLoggedIn(!!(data && data.loggedIn));
      const w = this.waiters;
      this.waiters = [];
      w.forEach((fn) => fn());
      this.tellShown();
      this.emit('ready', data);
      return;
    }
    if (type === 'snap') {
      this.snap = data;
      this.setLoggedIn(!!data.loggedIn);
    }
    this.emit(type, data);
  }

  setLoggedIn(v) {
    if (v === this.loggedIn) return;
    this.loggedIn = v;
    this.emit('login', v);
  }

  whenReady(ms = 30000) {
    this.ensure();
    if (this.ready) return Promise.resolve();
    return withTimeout(new Promise((r) => this.waiters.push(r)), ms, `${this.cfg.name} didn’t finish loading. Check your internet connection.`);
  }

  async call(fn, ...args) {
    this.usedAt = Date.now();
    await this.whenReady();
    const id = ++this.seq;
    const p = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.wv.send('tune-call', id, fn, args);
    try {
      return await withTimeout(p, 30000, `${this.cfg.name} didn’t answer. Check your internet connection.`);
    } finally {
      this.usedAt = Date.now();
      this.pending.delete(id);
    }
  }

  rejectPending(message) {
    for (const p of this.pending.values()) p.reject(new Error(message));
    this.pending.clear();
  }

  /** Fire-and-forget command; ignored until the bridge is up. */
  cmd(fn, ...args) {
    if (!this.ready || !this.wv) return;
    this.wv.send('tune-call', 0, fn, args);
  }

  setMuted(m) {
    try {
      if (this.wv) this.wv.setAudioMuted(!!m);
    } catch {
      /* webview not attached yet */
    }
  }

  reload() {
    if (!this.wv) return;
    this.ready = false;
    this.wv.reload();
  }

  goHome() {
    if (!this.wv) return this.ensure();
    this.ready = false;
    this.wv.loadURL(this.cfg.url);
  }

  /** Let the page skip drawing its own interface while nobody can see it. */
  tellShown() {
    if (this.ready && this.wv) this.wv.send('tune-shown', this.wv.classList.contains('shown'));
  }

  /** Place the webview over a rect of the window (browse pane) or park it off-screen. */
  place(rect) {
    const wv = this.ensure();
    if (!rect) {
      wv.classList.remove('shown');
      this.tellShown();
      Object.assign(wv.style, { left: '-12000px', top: '0px', width: '1180px', height: '780px' });
      return;
    }
    wv.classList.add('shown');
    this.tellShown();
    Object.assign(wv.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  }
}

export const guests = {
  ytm: new GuestSite('ytm'),
  spotify: new GuestSite('spotify'),
};
