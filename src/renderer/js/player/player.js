/**
 * Player controller: one queue across all sources, picks an engine per track,
 * resolves tracks to YouTube Music when their own service isn't available,
 * and publishes state to the store ('player', 'queue').
 */
import { store, bus, Emitter } from '../lib/core.js';
import { Queue } from './queue.js';
import { LocalEngine, PreviewEngine, YtmEngine, SpotifyConnectEngine, WebAppEngine } from './engines.js';
import * as analysis from './analysis.js';
import { settings, updateSetting } from '../settings.js';
import { addHistory } from '../data.js';
import { resolveToYtm } from '../services/resolver.js';
import { guests } from '../services/guest.js';
import * as ytm from '../services/ytmusic.js';
import { isConnected as spotifyConnected } from '../services/spotify.js';
import { spotifySignedIn } from '../services/spotify-home.js';
import { toast } from '../ui/toast.js';

class Player extends Emitter {
  constructor() {
    super();
    this.queue = new Queue();
    this.engines = {};
    this.engine = null;
    this.engineId = null;
    this.loadToken = 0;
    this.radioSeed = null;
    this.sleep = null;
    this.s = {
      track: null,
      playable: null,
      engine: null,
      playing: false,
      buffering: false,
      time: 0,
      duration: 0,
      at: performance.now(),
      volume: settings.playback.volume,
      muted: false,
      shuffle: false,
      repeat: 'off',
      ad: false,
      status: '',
    };
    this.publish();
    setInterval(() => this.checkSleep(), 1000);
  }

  // ---------------------------------------------------------------- engines
  get(id) {
    if (this.engines[id]) return this.engines[id];
    const make = {
      local: () => new LocalEngine(),
      preview: () => new PreviewEngine(),
      ytm: () => new YtmEngine(),
      spotifyConnect: () => new SpotifyConnectEngine(),
      spotifyWeb: () => new WebAppEngine('spotify'),
    }[id];
    const e = make();
    e.on('time', (t, d) => {
      if (this.engine !== e) return;
      this.s.time = t;
      this.s.at = performance.now();
      if (d && Number.isFinite(d)) this.s.duration = d;
      this.publish('time');
    });
    e.on('state', (st) => {
      if (this.engine !== e) return;
      if (st.playing !== this.s.playing) this.s.at = performance.now();
      this.s.playing = st.playing;
      this.s.buffering = st.buffering;
      analysis.setPlaying(st.playing);
      this.publish();
    });
    e.on('ended', () => this.engine === e && this.next({ auto: true }));
    e.on('error', (err) => {
      if (this.engine !== e) return;
      toast(err.message || String(err), { type: 'error' });
    });
    e.on('ad', (on) => {
      this.s.ad = on;
      this.publish();
    });
    e.on('external', (track) => {
      if (this.engine !== e) return;
      this.s.track = track;
      this.s.playable = track;
      this.s.time = 0;
      this.s.duration = track.duration || 0;
      addHistory(track);
      this.publish();
      bus.emit('track', track);
    });
    e.on('foreign', (track) => this.adoptForeign(id, track));
    if (id === 'local' || id === 'ytm') e.setEq && e.setEq(settings.playback.eq);
    this.engines[id] = e;
    return e;
  }

  /** The user started something inside an embedded site's own UI: follow it. */
  adoptForeign(id, track) {
    if (this.engineId === id) return;
    const visible = document.body.dataset.pane === (id === 'ytm' ? 'ytm' : 'spotify');
    if (!visible) return;
    if (this.engine) this.engine.deactivate();
    this.engine = this.engines[id];
    this.engineId = id;
    this.engine.active = true;
    if (track) {
      this.engine.expect = track.ref.videoId || null;
      this.s.track = track;
      this.s.playable = track;
      addHistory(track);
      bus.emit('track', track);
    }
    this.s.engine = id;
    analysis.setMode(this.engine.analysisMode);
    if (id === 'ytm') this.engine.setSpectrum(settings.viz.ytmTap);
    this.publish();
  }

  /** Is the Spotify page signed in? Loads it first if you're signed in but it isn't open yet. */
  async spotifyPageReady() {
    if (guests.spotify.loggedIn) return true;
    if (guests.spotify.created || !(await spotifySignedIn())) return false;
    this.s.status = 'Opening Spotify…';
    this.publish();
    guests.spotify.ensure();
    try {
      await guests.spotify.whenReady(20000);
    } catch {
      return false;
    }
    return guests.spotify.loggedIn;
  }

  async route(track) {
    const src = track.source;
    if (src === 'local') return { id: 'local', playable: track };
    if (src === 'ytm') return { id: 'ytm', playable: track };
    const drm = store.get('app') && store.get('app').drm && store.get('app').drm.ready;
    // Spotify Connect first, then the Spotify page; otherwise it's matched on YouTube Music below.
    if (src === 'spotify' && settings.service !== 'ytm') {
      if (spotifyConnected()) return { id: 'spotifyConnect', playable: track };
      if (drm && track.ref && track.ref.id && (await this.spotifyPageReady())) return { id: 'spotifyWeb', playable: track };
    }
    if (settings.playback.previews && track.ref && track.ref.preview) return { id: 'preview', playable: track };
    this.s.status = 'Finding it on YouTube Music…';
    this.publish();
    return { id: 'ytm', playable: await resolveToYtm(track) };
  }

  // ---------------------------------------------------------------- playback
  async playTrack(track, { autoplay = true, startAt = 0 } = {}) {
    if (!track) return;
    const token = ++this.loadToken;
    this.s = { ...this.s, track, playable: null, time: startAt, duration: track.duration || 0, at: performance.now(), buffering: true, ad: false, status: '' };
    this.publish();
    bus.emit('track', track);
    let id;
    let playable;
    try {
      ({ id, playable } = await this.route(track));
    } catch (err) {
      if (token !== this.loadToken) return;
      this.s.status = '';
      this.s.buffering = false;
      this.publish();
      toast(err.message, { type: 'error' });
      return;
    }
    if (token !== this.loadToken) return;
    const engine = this.get(id);
    if (this.engine && this.engine !== engine) this.engine.deactivate();
    this.engine = engine;
    this.engineId = id;
    this.s.engine = id;
    this.s.playable = playable;
    this.s.status = '';
    if (!track.duration && playable.duration) this.s.duration = playable.duration;
    this.publish();
    analysis.setMode(engine.analysisMode);
    if (id === 'ytm') engine.setSpectrum(settings.viz.ytmTap);
    if (playable.source === 'ytm') this.radioSeed = playable.ref.videoId;
    try {
      engine.setVolume(this.s.muted ? 0 : this.s.volume);
      await engine.load(playable, { autoplay, startAt });
      engine.setVolume(this.s.muted ? 0 : this.s.volume);
      addHistory(track);
    } catch (err) {
      if (token !== this.loadToken) return;
      this.s.buffering = false;
      this.publish();
      toast(err.message || 'Playback failed', { type: 'error' });
    }
  }

  playList(tracks, index = 0, { shuffle } = {}) {
    if (!tracks || !tracks.length) return;
    if (typeof shuffle === 'boolean') this.queue.setShuffle(shuffle);
    if (shuffle) index = Math.floor(Math.random() * tracks.length);
    const t = this.queue.set(tracks, index);
    this.s.shuffle = this.queue.shuffle;
    this.publishQueue();
    this.playTrack(t);
  }

  playNow(track) {
    if (!this.queue.items.length) return this.playList([track], 0);
    this.queue.insertNext(track);
    this.queue.next();
    this.publishQueue();
    this.playTrack(this.queue.current);
  }

  enqueue(tracks) {
    const list = Array.isArray(tracks) ? tracks : [tracks];
    const wasEmpty = !this.queue.current;
    this.queue.add(list);
    this.publishQueue();
    if (wasEmpty) this.playTrack(this.queue.current);
    toast(list.length === 1 ? `Added “${list[0].title}” to the queue` : `Added ${list.length} songs to the queue`);
  }

  playNext(tracks) {
    const list = Array.isArray(tracks) ? tracks : [tracks];
    const wasEmpty = !this.queue.current;
    this.queue.insertNext(list);
    this.publishQueue();
    if (wasEmpty) this.playTrack(this.queue.current);
    toast(list.length === 1 ? `“${list[0].title}” plays next` : `${list.length} songs play next`);
  }

  jump(i) {
    const t = this.queue.jump(i);
    this.publishQueue();
    if (t) this.playTrack(t);
  }

  async next({ auto = false } = {}) {
    if (auto && this.sleep === 'track') {
      this.sleep = null;
      this.pause();
      toast('Sleep timer: paused at the end of the song');
      return;
    }
    const t = this.queue.next({ auto });
    this.publishQueue();
    if (t) {
      if (auto && this.queue.repeat === 'one') return this.restart();
      return this.playTrack(t);
    }
    if (settings.playback.autoplay && this.radioSeed && (await this.extendWithRadio())) return this.next();
    this.pause();
  }

  async extendWithRadio() {
    try {
      const have = new Set(this.queue.items.map((t) => t.id));
      const more = (await ytm.radio(this.radioSeed)).filter((t) => !have.has(t.id)).slice(0, 25);
      if (!more.length) return false;
      this.queue.add(more);
      this.publishQueue();
      return true;
    } catch {
      return false;
    }
  }

  /** Play a track and fill the queue with similar songs from YouTube Music. */
  async startRadio(track) {
    this.playList([track], 0);
    try {
      const seed = track.ref.videoId || (await resolveToYtm(track)).ref.videoId;
      this.radioSeed = seed;
      if (await this.extendWithRadio()) toast(`Radio based on “${track.title}”`);
    } catch (err) {
      toast(err.message, { type: 'error' });
    }
  }

  restart() {
    this.seek(0);
    this.play();
  }

  prev() {
    if (this.position() > 4) return this.seek(0);
    const t = this.queue.prev();
    this.publishQueue();
    if (t) this.playTrack(t);
  }

  play() {
    if (!this.engine && this.s.track) return this.playTrack(this.s.track, { startAt: this.s.time });
    if (this.engine) this.engine.play();
  }
  pause() {
    if (this.engine) this.engine.pause();
  }
  toggle() {
    if (this.s.playing) this.pause();
    else this.play();
  }
  stop() {
    this.pause();
    this.seek(0);
  }
  seek(t) {
    if (!this.engine) return;
    const d = this.s.duration || 0;
    t = Math.max(0, d ? Math.min(t, d - 0.25) : t);
    this.engine.seek(t);
    this.s.time = t;
    this.s.at = performance.now();
    this.publish('time');
  }
  seekBy(dt) {
    this.seek(this.position() + dt);
  }

  setVolume(v) {
    v = Math.max(0, Math.min(1, v));
    this.s.volume = v;
    this.s.muted = v === 0;
    if (this.engine) this.engine.setVolume(v);
    this.publish();
    clearTimeout(this._volSave);
    this._volSave = setTimeout(() => updateSetting('playback.volume', v), 500);
  }
  toggleMute() {
    this.s.muted = !this.s.muted;
    if (this.engine) this.engine.setVolume(this.s.muted ? 0 : this.s.volume || 0.5);
    this.publish();
  }
  toggleShuffle() {
    this.queue.setShuffle(!this.queue.shuffle);
    this.s.shuffle = this.queue.shuffle;
    this.publishQueue();
    this.publish();
  }
  cycleRepeat() {
    this.s.repeat = this.queue.cycleRepeat();
    this.publish();
  }

  applyEq(eq) {
    for (const id of ['local', 'ytm']) if (this.engines[id] && this.engines[id].setEq) this.engines[id].setEq(eq);
  }

  setSleep(value) {
    this.sleep = value === 'track' ? 'track' : value ? Date.now() + value * 60000 : null;
    store.set('sleep', this.sleep);
  }
  checkSleep() {
    if (typeof this.sleep === 'number' && Date.now() >= this.sleep) {
      this.sleep = null;
      store.set('sleep', null);
      this.pause();
      toast('Sleep timer: playback paused');
    }
  }

  /** Current position, interpolated between engine updates. */
  position() {
    const s = this.s;
    let t = s.time;
    if (s.playing && !s.buffering) t += (performance.now() - s.at) / 1000;
    return s.duration ? Math.min(t, s.duration) : t;
  }

  publish(kind) {
    if (kind === 'time') bus.emit('time');
    else store.set('player', { ...this.s });
  }
  publishQueue() {
    store.set('queue', { items: this.queue.items, index: this.queue.index });
  }
}

export const player = new Player();
