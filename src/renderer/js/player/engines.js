/**
 * Playback engines. Common interface:
 *   load(track, { autoplay, startAt })  play()  pause()  seek(sec)  setVolume(0..1)  deactivate()
 *   analysisMode: 'local' | 'guest' | 'system'
 * Events: 'time' (t, dur), 'state' ({ playing, buffering }), 'ended', 'error' (Error),
 *         'external' (track: the source switched tracks by itself), 'ad' (bool)
 */
import { Emitter } from '../lib/core.js';
import { guests } from '../services/guest.js';
import { trackFromSnap } from '../services/ytmusic.js';
import * as spotify from '../services/spotify.js';
import { attachLocal, pushGuest } from './analysis.js';
import { EQ_BANDS } from '../settings.js';

/* ---------------------------------------------------------------- local files */
export class LocalEngine extends Emitter {
  constructor() {
    super();
    this.analysisMode = 'local';
    this.audio = new Audio();
    this.audio.crossOrigin = 'anonymous';
    this.audio.preload = 'auto';
    this.graph = null;
    this.eq = { on: false, gains: EQ_BANDS.map(() => 0), preamp: 0 };
    const a = this.audio;
    a.addEventListener('timeupdate', () => this.emit('time', a.currentTime, a.duration || 0));
    a.addEventListener('playing', () => this.emit('state', { playing: true, buffering: false }));
    a.addEventListener('pause', () => this.emit('state', { playing: false, buffering: false }));
    a.addEventListener('waiting', () => this.emit('state', { playing: !a.paused, buffering: true }));
    a.addEventListener('ended', () => this.emit('ended'));
    a.addEventListener('error', () => {
      if (a.getAttribute('src')) this.emit('error', new Error('This file can’t be played. It may have moved or use an unsupported format.'));
    });
  }

  buildGraph() {
    if (this.graph) return;
    const ctx = new AudioContext({ latencyHint: 'playback' });
    const src = ctx.createMediaElementSource(this.audio);
    const pre = ctx.createGain();
    const bands = EQ_BANDS.map((f, i) => {
      const n = ctx.createBiquadFilter();
      n.type = i === 0 ? 'lowshelf' : i === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking';
      n.frequency.value = f;
      n.Q.value = 1.1;
      return n;
    });
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.55;
    let node = src;
    node.connect(pre);
    node = pre;
    for (const b of bands) {
      node.connect(b);
      node = b;
    }
    node.connect(analyser);
    analyser.connect(ctx.destination);
    this.graph = { ctx, pre, bands, analyser };
    attachLocal(analyser);
    this.applyEq();
  }

  setEq(state) {
    this.eq = { ...this.eq, ...state };
    this.applyEq();
  }

  applyEq() {
    if (!this.graph) return;
    this.graph.bands.forEach((n, i) => (n.gain.value = this.eq.on ? this.eq.gains[i] || 0 : 0));
    this.graph.pre.gain.value = this.eq.on ? Math.pow(10, (this.eq.preamp || 0) / 20) : 1;
  }

  async load(track, { autoplay = true, startAt = 0 } = {}) {
    this.buildGraph();
    if (this.graph.ctx.state !== 'running') await this.graph.ctx.resume();
    this.audio.src = track.ref.url;
    if (startAt) this.audio.currentTime = startAt;
    this.emit('state', { playing: false, buffering: true });
    if (autoplay) await this.audio.play().catch((e) => this.emit('error', e));
  }
  play() {
    if (this.graph && this.graph.ctx.state !== 'running') this.graph.ctx.resume();
    this.audio.play().catch(() => {});
  }
  pause() {
    this.audio.pause();
  }
  seek(t) {
    this.audio.currentTime = t;
  }
  setVolume(v) {
    this.audio.volume = v;
  }
  deactivate() {
    this.audio.pause();
  }
}

/* ---------------------------------------------- 30-second previews (no account) */
export class PreviewEngine extends Emitter {
  constructor() {
    super();
    this.analysisMode = 'system';
    this.audio = new Audio();
    const a = this.audio;
    a.addEventListener('timeupdate', () => this.emit('time', a.currentTime, a.duration || 30));
    a.addEventListener('playing', () => this.emit('state', { playing: true, buffering: false }));
    a.addEventListener('pause', () => this.emit('state', { playing: false, buffering: false }));
    a.addEventListener('ended', () => this.emit('ended'));
    a.addEventListener('error', () => a.getAttribute('src') && this.emit('error', new Error('Preview unavailable.')));
  }
  async load(track, { autoplay = true } = {}) {
    this.audio.src = track.ref.preview;
    if (autoplay) await this.audio.play().catch((e) => this.emit('error', e));
  }
  play() {
    this.audio.play().catch(() => {});
  }
  pause() {
    this.audio.pause();
  }
  seek(t) {
    this.audio.currentTime = t;
  }
  setVolume(v) {
    this.audio.volume = v;
  }
  deactivate() {
    this.audio.pause();
  }
}

/* --------------------------------------------------------------- YouTube Music */
export class YtmEngine extends Emitter {
  constructor() {
    super();
    this.analysisMode = 'guest';
    this.site = guests.ytm;
    this.active = false;
    this.expect = null;
    this.loadedAt = 0;
    this.site.on('snap', (s) => this.onSnap(s));
    this.site.on('ended', (key) => {
      if (this.active && key && key === this.expect) this.emit('ended');
    });
    this.site.on('spec', (d) => this.active && pushGuest(d));
    this.site.on('ad', (on) => this.active && this.emit('ad', on));
  }

  onSnap(s) {
    if (!this.active) {
      if (s.playing && s.key && !s.ad) this.emit('foreign', trackFromSnap(s));
      return;
    }
    if (s.ad) {
      this.emit('state', { playing: true, buffering: true });
      return;
    }
    if (this.expect && s.key && s.key !== this.expect) {
      if (Date.now() - this.loadedAt < 5000) return; // still switching tracks
      this.expect = s.key;
      this.emit('external', trackFromSnap(s));
      return;
    }
    if (s.key === this.expect) {
      const ps = this.pendingSeek;
      if (ps && (Date.now() > ps.until || s.time >= ps.t - 2)) this.pendingSeek = null;
      else if (ps && s.playing && s.duration > ps.t) {
        this.pendingSeek = null;
        this.seek(ps.t);
      }
      this.emit('time', s.time, s.duration);
      this.emit('state', { playing: s.playing, buffering: false });
    }
  }

  async load(track, { autoplay = true, startAt = 0 } = {}) {
    this.active = true;
    this.expect = track.ref.videoId;
    this.loadedAt = Date.now();
    this.emit('state', { playing: false, buffering: true });
    const how = await this.site.call('load', track.ref.videoId, startAt);
    // A freshly loaded page (e.g. a new incognito session) opens the song by URL, which starts at
    // 0:00: jump to the requested spot as soon as it's playing.
    this.pendingSeek = how === 'nav' && startAt > 2 ? { t: startAt, until: Date.now() + 20000 } : null;
    if (!autoplay) setTimeout(() => this.site.cmd('pause'), 600);
  }
  play() {
    this.site.cmd('play');
  }
  pause() {
    this.site.cmd('pause');
  }
  seek(t) {
    this.site.cmd('seek', t);
  }
  setVolume(v) {
    this.site.cmd('volume', v);
  }
  setSpectrum(on) {
    this.site.cmd('spectrum', on);
  }
  setEq(state) {
    this.site.cmd('eq', state);
  }
  deactivate() {
    this.active = false;
    this.site.cmd('pause');
  }
}

/* ------------------------------------------------ Spotify Connect (Web API) */
export class SpotifyConnectEngine extends Emitter {
  constructor() {
    super();
    this.analysisMode = 'system';
    this.active = false;
    this.timer = null;
    this.id = null;
    this.started = false;
    this.lastProgress = 0;
  }

  async load(track, { startAt = 0 } = {}) {
    this.active = true;
    this.id = track.ref.id;
    this.started = false;
    this.emit('state', { playing: false, buffering: true });
    await spotify.playUris([track.ref.uri], startAt * 1000);
    this.poll();
  }

  poll() {
    clearTimeout(this.timer);
    if (!this.active) return;
    this.timer = setTimeout(async () => {
      try {
        const p = await spotify.player();
        if (!this.active) return;
        if (p && p.item) {
          const t = (p.progress_ms || 0) / 1000;
          const d = (p.item.duration_ms || 0) / 1000;
          if (p.item.id === this.id) {
            this.started = true;
            this.emit('time', t, d);
            this.emit('state', { playing: !!p.is_playing, buffering: false });
            // Spotify stops at the end when nothing follows in its own context.
            if (!p.is_playing && this.lastProgress > d - 3 && t < 1) this.finish();
            this.lastProgress = t;
          } else if (this.started) {
            this.finish();
            return;
          }
        }
      } catch (e) {
        this.emit('error', e);
      }
      this.poll();
    }, 1000);
  }

  finish() {
    if (!this.active) return;
    this.started = false;
    this.emit('ended');
  }

  play() {
    spotify.resume().catch((e) => this.emit('error', e));
    this.emit('state', { playing: true, buffering: false });
  }
  pause() {
    spotify.pause().catch((e) => this.emit('error', e));
    this.emit('state', { playing: false, buffering: false });
  }
  seek(t) {
    spotify.seek(t * 1000).catch((e) => this.emit('error', e));
  }
  setVolume(v) {
    clearTimeout(this.volTimer);
    this.volTimer = setTimeout(() => spotify.volume(v * 100).catch(() => {}), 250);
  }
  deactivate() {
    this.active = false;
    clearTimeout(this.timer);
    spotify.pause().catch(() => {});
  }
}

/* ------------------------------------------ Spotify web player (DRM) */
export class WebAppEngine extends Emitter {
  constructor(siteId) {
    super();
    this.analysisMode = 'system';
    this.site = guests[siteId];
    this.siteId = siteId;
    this.active = false;
    this.expect = null;
    this.loadedAt = 0;
    this.seenOurs = false;
    this.inAd = false;
    this.site.on('snap', (s) => this.onSnap(s));
    this.site.on('ended', (key) => this.active && key === this.expect && this.emit('ended'));
  }

  onSnap(s) {
    if (s.ad !== this.inAd) {
      this.inAd = !!s.ad;
      this.site.setMuted(this.inAd);
      if (this.active) this.emit('ad', this.inAd);
    }
    if (!this.active) {
      if (s.playing && s.key && !s.ad) this.emit('foreign', null);
      return;
    }
    const ours =
      (s.key && String(s.key) === String(this.expect)) || (!!s.title && s.title.trim().toLowerCase() === this.expectTitle);
    if (ours) this.seenOurs = true;
    else if (this.seenOurs && s.key && Date.now() - this.loadedAt > 4000) {
      // The site moved on by itself: that's the end of our track.
      this.seenOurs = false;
      this.site.cmd('pause');
      this.emit('ended');
      return;
    }
    this.emit('time', s.time, s.duration);
    this.emit('state', { playing: s.playing, buffering: !ours });
  }

  async load(track) {
    this.active = true;
    this.expect = track.ref.id;
    this.expectTitle = String(track.title || '').trim().toLowerCase();
    this.seenOurs = false;
    this.loadedAt = Date.now();
    this.emit('state', { playing: false, buffering: true });
    const ok = await this.site.call('playTrack', track.ref.id);
    if (!ok) throw new Error(`${this.site.cfg.name} couldn’t start that track. Open its pane to check you’re signed in.`);
  }
  play() {
    this.site.cmd('play');
  }
  pause() {
    this.site.cmd('pause');
  }
  seek(t) {
    this.site.cmd('seek', t);
  }
  setVolume(v) {
    this.site.cmd('volume', v);
  }
  deactivate() {
    this.active = false;
    this.site.cmd('pause');
  }
}
