'use strict';
/**
 * Preload for embedded streaming sites. It injects a small "bridge" into the page's
 * main world (so it can reach the site's player objects), then relays the bridge's
 * window.postMessage events to the Tune it window via ipcRenderer.sendToHost.
 *
 * Each bridge function is serialized and run in the page, so it must be self-contained.
 * Bridges expose their commands as window.__tune; the host's calls reach them through rpcBridge.
 */
const { contextBridge, ipcRenderer, webFrame } = require('electron');

/* ------------------------------------------------------------------ YouTube Music */
function ytmBridge() {
  if (window.__tune) return;
  const post = (t, d) => window.postMessage({ __tuneGuest: 1, t, d }, '*');

  // --- Ad removal: strip ad slots from player responses before the player sees them.
  const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];
  const prune = (o) => {
    if (!o || typeof o !== 'object') return o;
    for (const k of AD_KEYS) if (k in o) delete o[k];
    if (o.playerResponse && typeof o.playerResponse === 'object') prune(o.playerResponse);
    return o;
  };
  const looksLikePlayer = (r) =>
    r && typeof r === 'object' && (r.adPlacements || r.playerAds || r.adSlots || (r.playerResponse && typeof r.playerResponse === 'object'));
  JSON.parse = new Proxy(JSON.parse, {
    apply(target, self, args) {
      const r = Reflect.apply(target, self, args);
      try {
        if (looksLikePlayer(r)) prune(r);
      } catch (e) {}
      return r;
    },
  });
  Response.prototype.json = new Proxy(Response.prototype.json, {
    apply(target, self, args) {
      return Reflect.apply(target, self, args).then((r) => {
        try {
          if (looksLikePlayer(r)) prune(r);
        } catch (e) {}
        return r;
      });
    },
  });
  try {
    let ipr;
    Object.defineProperty(window, 'ytInitialPlayerResponse', {
      configurable: true,
      get: () => ipr,
      set: (v) => (ipr = prune(v)),
    });
  } catch (e) {}

  const player = () => document.getElementById('movie_player');
  const video = () => document.querySelector('video');
  const isAd = () => {
    const p = player();
    return !!(p && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting')));
  };

  // --- Ads that slip through: mute, fast-forward, press skip.
  let inAd = false;
  function handleAd() {
    const v = video();
    if (!isAd()) {
      if (inAd) {
        inAd = false;
        if (v) {
          v.muted = false;
          v.playbackRate = 1;
        }
        post('ad', false);
      }
      return;
    }
    if (!inAd) {
      inAd = true;
      post('ad', true);
    }
    if (v) {
      v.muted = true;
      try {
        v.playbackRate = 16;
        if (isFinite(v.duration) && v.duration > 0) v.currentTime = v.duration;
      } catch (e) {}
    }
    document
      .querySelectorAll('.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, [id^="skip-button"] button')
      .forEach((b) => {
        try {
          b.click();
        } catch (e) {}
      });
  }

  // "Are you still listening?" pauses playback after a while; answer it.
  function dismissPrompts() {
    const r = document.querySelector('ytmusic-you-there-renderer');
    if (r && r.offsetParent !== null) {
      const b = r.querySelector('button, tp-yt-paper-button, yt-button-renderer');
      if (b) b.click();
    }
  }

  // --- Audio tap: element → preamp → 10-band EQ → analyser → speakers.
  const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  let ctx = null;
  let tapped = null;
  let analyser = null;
  let pre = null;
  let bands = [];
  let tapAllowed = true;
  let wantSpec = false;
  let eqState = { on: false, gains: EQ_FREQS.map(() => 0), preamp: 0 };

  function applyEq() {
    if (!bands.length) return;
    bands.forEach((n, i) => (n.gain.value = eqState.on ? eqState.gains[i] || 0 : 0));
    pre.gain.value = eqState.on ? Math.pow(10, (eqState.preamp || 0) / 20) : 1;
  }

  function ensureTap() {
    if (!tapAllowed) return;
    const v = video();
    if (!v || tapped === v) return;
    try {
      ctx = ctx || new AudioContext({ latencyHint: 'playback' });
      const src = ctx.createMediaElementSource(v);
      pre = ctx.createGain();
      bands = EQ_FREQS.map((f, i) => {
        const n = ctx.createBiquadFilter();
        n.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
        n.frequency.value = f;
        n.Q.value = 1.1;
        return n;
      });
      analyser = ctx.createAnalyser();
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
      tapped = v;
      applyEq();
      post('tap', true);
    } catch (e) {
      tapAllowed = false;
      post('tap', false);
    }
  }

  const freq = new Uint8Array(1024);
  const wave = new Uint8Array(2048);
  setInterval(() => {
    if (!wantSpec || !analyser) return;
    const v = video();
    if (!v || v.paused) return;
    if (ctx.state !== 'running') ctx.resume();
    analyser.getByteFrequencyData(freq);
    analyser.getByteTimeDomainData(wave);
    const w = new Uint8Array(256);
    for (let i = 0; i < 256; i++) w[i] = wave[i * 8];
    post('spec', { f: freq.slice(0, 512), w, sr: ctx.sampleRate });
  }, 25); // 40 a second: Tune it smooths between them

  // --- State snapshots.
  function snap() {
    const v = video();
    const p = player();
    const md = navigator.mediaSession && navigator.mediaSession.metadata;
    let vd = null;
    try {
      vd = p && p.getVideoData ? p.getVideoData() : null;
    } catch (e) {}
    const art = md && md.artwork && md.artwork.length ? md.artwork[md.artwork.length - 1].src : '';
    return {
      key: (vd && vd.video_id) || null,
      title: (md && md.title) || (vd && vd.title) || '',
      artist: (md && md.artist) || (vd && vd.author) || '',
      album: (md && md.album) || '',
      artwork: art,
      playing: !!v && !v.paused && !v.ended,
      time: v ? v.currentTime : 0,
      duration: v && isFinite(v.duration) ? v.duration : 0,
      ended: !!v && v.ended,
      ad: isAd(),
      loggedIn: !!(window.ytcfg && window.ytcfg.get && window.ytcfg.get('LOGGED_IN')),
    };
  }

  const bound = new WeakSet();
  function bindVideo() {
    const v = video();
    if (!v || bound.has(v)) return;
    bound.add(v);
    v.addEventListener('ended', () => post('ended', snap().key));
    v.addEventListener('play', () => {
      if (ctx && ctx.state !== 'running') ctx.resume();
      post('snap', snap());
    });
    v.addEventListener('pause', () => post('snap', snap()));
    v.addEventListener('seeked', () => post('snap', snap()));
  }

  let announced = false;
  setInterval(() => {
    handleAd();
    dismissPrompts();
    bindVideo();
    if (wantSpec) ensureTap();
    const ready = !!(window.ytcfg && window.ytcfg.get && window.ytcfg.get('INNERTUBE_CONTEXT'));
    if (ready && !announced) {
      announced = true;
      post('ready', { loggedIn: snap().loggedIn });
    }
    post('snap', snap());
  }, 250);

  // --- InnerTube API (same origin, signed-in when the user is).
  const cookie = (name) => {
    const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : null;
  };
  async function sha1(s) {
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function api(endpoint, body) {
    const cfg = window.ytcfg;
    if (!cfg || !cfg.get) throw new Error('YouTube Music is still loading');
    const headers = {
      'content-type': 'application/json',
      'x-origin': location.origin,
      'x-goog-authuser': '0',
      'x-youtube-client-name': String(cfg.get('INNERTUBE_CONTEXT_CLIENT_NAME') || 67),
      'x-youtube-client-version': String(cfg.get('INNERTUBE_CLIENT_VERSION') || ''),
    };
    const visitor = cfg.get('VISITOR_DATA');
    if (visitor) headers['x-goog-visitor-id'] = visitor;
    const sid = cookie('SAPISID') || cookie('__Secure-3PAPISID');
    if (sid) {
      const ts = Math.floor(Date.now() / 1000);
      headers.authorization = `SAPISIDHASH ${ts}_${await sha1(`${ts} ${sid} ${location.origin}`)}`;
    }
    const key = cfg.get('INNERTUBE_API_KEY');
    const url = `/youtubei/v1/${endpoint}?prettyPrint=false${key ? `&key=${key}` : ''}`;
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ context: cfg.get('INNERTUBE_CONTEXT'), ...body }),
    });
    if (!res.ok) throw new Error(`YouTube Music API ${res.status}`);
    return res.json();
  }

  window.__tune = {
    site: 'ytm',
    snap,
    load(id, startAt) {
      const p = player();
      if (p && typeof p.loadVideoById === 'function') {
        p.loadVideoById({ videoId: id, startSeconds: startAt || 0 });
        return 'api';
      }
      location.assign(`/watch?v=${encodeURIComponent(id)}`);
      return 'nav';
    },
    play() {
      const p = player();
      if (p && p.playVideo) p.playVideo();
      else if (video()) video().play();
    },
    pause() {
      const p = player();
      if (p && p.pauseVideo) p.pauseVideo();
      else if (video()) video().pause();
    },
    seek(t) {
      const p = player();
      if (p && p.seekTo) p.seekTo(t, true);
      else if (video()) video().currentTime = t;
    },
    volume(v) {
      const x = Math.max(0, Math.min(1, v));
      const p = player();
      if (p && p.setVolume) p.setVolume(Math.round(x * 100));
      if (p && p.unMute && x > 0) p.unMute();
      if (video()) video().volume = x;
    },
    spectrum(on) {
      wantSpec = !!on;
      if (on) ensureTap();
    },
    allowTap(on) {
      tapAllowed = !!on && tapAllowed;
    },
    eq(state) {
      eqState = { ...eqState, ...state };
      applyEq();
    },
    api,
    go(path) {
      location.assign(path);
    },
  };
}

/* ------------------------------------------------------------------ Spotify Web */
function spotifyBridge() {
  if (window.__tune) return;
  const post = (t, d) => window.postMessage({ __tuneGuest: 1, t, d }, '*');
  const q = (s) => document.querySelector(s);
  const tid = (id) => q(`[data-testid="${id}"]`);

  // Like SpotX does inside the desktop app: switch off the ad, upsell and tracking experiments in the
  // remote config the player loads, and its adsEnabled flag. Only flags whose names say ads, sponsored
  // content, in-app upsell messages, surveys, impression logging or fraud signals; nothing paid is unlocked.
  const OFF = /(Ads|Ad[A-Z]|Sponsor|InAppMessaging|Survey|Impression|Fraud|EFlag|Upsell)/;
  const tame = (o) => {
    if (!o || typeof o !== 'object') return o;
    if (o.adsEnabled === true) o.adsEnabled = false;
    const list = Array.isArray(o.assignedValues) ? o.assignedValues : Array.isArray(o.flags) ? o.flags : null;
    if (list) {
      for (const f of list) {
        const name = (f && ((f.propertyId && f.propertyId.name) || f.name)) || '';
        if (!OFF.test(name)) continue;
        if (f.boolValue && typeof f.boolValue === 'object') f.boolValue.value = false;
        if (typeof f.value === 'boolean') f.value = false;
      }
    }
    return o;
  };
  const looksLikeConfig = (r) => r && typeof r === 'object' && ('adsEnabled' in r || Array.isArray(r.assignedValues) || Array.isArray(r.flags));
  const origParse = JSON.parse;
  JSON.parse = function (...args) {
    const r = origParse.apply(this, args);
    try {
      if (looksLikeConfig(r)) tame(r);
    } catch {
      /* never break the page */
    }
    return r;
  };
  const origJson = Response.prototype.json;
  Response.prototype.json = function (...args) {
    return origJson.apply(this, args).then((r) => {
      try {
        if (looksLikeConfig(r)) tame(r);
      } catch {
        /* never break the page */
      }
      return r;
    });
  };

  // Spotify's Home feed: the page asks Spotify for it (a "home" query) when it starts. Keep the answer,
  // and the request, so Tune it can show the same rows and ask again for a fresh copy.
  let homeJson = null;
  let homeBody = null;
  let pfUrl = null;
  let pfHeaders = null;
  let homeAsked = false;
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const p = origFetch.apply(this, arguments);
    if (url.includes('/pathfinder/')) {
      try {
        if (init && init.headers) {
          pfHeaders = init.headers instanceof Headers ? Object.fromEntries(init.headers) : { ...init.headers };
          pfUrl = url;
        }
        const body = init && typeof init.body === 'string' ? init.body : '';
        if (body && origParse(body).operationName === 'home') homeBody = body;
      } catch {
        /* never break the page */
      }
      p.then((res) => {
        if (res.ok) res.clone().json().then((j) => { if (j && j.data && j.data.home) homeJson = j; }, () => {});
      }, () => {});
    }
    return p;
  };
  async function fetchHome() {
    if (!homeBody || !pfUrl || !pfHeaders) return false;
    let body = homeBody;
    try {
      const b = origParse(homeBody);
      // Ask for fuller rows than the page shows by default.
      if (b.variables && typeof b.variables.sectionItemsLimit === 'number') b.variables.sectionItemsLimit = Math.max(b.variables.sectionItemsLimit, 20);
      body = JSON.stringify(b);
    } catch {
      /* send it as it was */
    }
    try {
      const res = await origFetch(pfUrl, { method: 'POST', headers: pfHeaders, body });
      if (!res.ok) return false;
      const j = await res.json();
      if (j && j.data && j.data.home) homeJson = j;
      return true;
    } catch {
      return false;
    }
  }

  // Fallback when there's no "home" data (signed out, or it loaded before Tune it could see it):
  // read the rows on Spotify's Home page. Each card is labelled with its Spotify id.
  function homeFromPage() {
    const out = [];
    for (const sec of document.querySelectorAll('section[data-testid="component-shelf"]')) {
      const h2 = sec.querySelector('h2');
      const title = h2 ? h2.textContent.trim() : '';
      const items = [];
      for (const c of sec.querySelectorAll('[data-encore-id="card"]')) {
        const m = /card-title-(spotify:[a-z]+:[A-Za-z0-9]+)/.exec(c.getAttribute('aria-labelledby') || '');
        if (!m) continue;
        const t = c.querySelector('[data-encore-id="cardTitle"]');
        const sub = c.querySelector('[id^="card-subtitle-"], [data-encore-id="cardSubtitle"]');
        const img = c.querySelector('img[data-testid="card-image"]');
        items.push({ uri: m[1], title: (t && (t.getAttribute('title') || t.textContent)) || '', subtitle: sub ? sub.textContent : '', image: img ? img.src : '' });
      }
      if (title && items.length) out.push({ title, items });
    }
    return out;
  }

  // Remember the media element Spotify plays through (it isn't always in the DOM).
  let media = null;
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    media = this;
    return origPlay.apply(this, args);
  };

  const clock = (s) => {
    const parts = String(s || '').trim().split(':').map(Number);
    if (!parts.length || parts.some((n) => isNaN(n))) return 0;
    return parts.reduce((a, b) => a * 60 + b, 0);
  };
  function progress() {
    if (media && isFinite(media.duration) && media.duration > 0) return { time: media.currentTime, duration: media.duration };
    const input = q('[data-testid="playback-progressbar"] input[type="range"]');
    if (input && +input.max > 0) return { time: +input.value / 1000, duration: +input.max / 1000 };
    return { time: clock(tid('playback-position')?.textContent), duration: clock(tid('playback-duration')?.textContent) };
  }
  function isAd() {
    const md = navigator.mediaSession && navigator.mediaSession.metadata;
    return !!(tid('context-item-info-ad-title') || q('[data-testid="ad-type"]') || (md && /advertisement/i.test(md.title || '')));
  }
  function trackId() {
    const a = q('[data-testid="now-playing-widget"] a[href*="/track/"], [data-testid="context-item-link"]');
    const m = a && /\/track\/([A-Za-z0-9]+)/.exec(a.getAttribute('href') || '');
    return m ? m[1] : null;
  }
  function snap() {
    const md = navigator.mediaSession && navigator.mediaSession.metadata;
    const btn = tid('control-button-playpause');
    const label = (btn && btn.getAttribute('aria-label')) || '';
    const playing = media ? !media.paused : /pause/i.test(label);
    const p = progress();
    const art = md && md.artwork && md.artwork.length ? md.artwork[md.artwork.length - 1].src : '';
    return {
      key: trackId() || (md ? `${md.title}|${md.artist}` : null),
      title: (md && md.title) || '',
      artist: (md && md.artist) || '',
      album: (md && md.album) || '',
      artwork: art,
      playing,
      time: p.time,
      duration: p.duration,
      ended: false,
      ad: isAd(),
      loggedIn: !q('[data-testid="login-button"]'),
    };
  }
  const click = (id) => {
    const b = tid(id);
    if (b) b.click();
    return !!b;
  };
  function setRange(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const wait = (fn, ms = 8000) =>
    new Promise((resolve) => {
      const t0 = Date.now();
      const tick = () => {
        const r = fn();
        if (r || Date.now() - t0 > ms) return resolve(r);
        setTimeout(tick, 150);
      };
      tick();
    });

  let announced = false;
  setInterval(() => {
    if (!announced && document.readyState === 'complete') {
      announced = true;
      post('ready', { loggedIn: snap().loggedIn });
    }
    post('snap', snap());
  }, 250);

  window.__tune = {
    site: 'spotify',
    snap,
    play() {
      if (!snap().playing) click('control-button-playpause');
    },
    pause() {
      if (snap().playing) click('control-button-playpause');
    },
    next: () => click('control-button-skip-forward'),
    prev: () => click('control-button-skip-back'),
    seek(t) {
      const input = q('[data-testid="playback-progressbar"] input[type="range"]');
      if (input) setRange(input, Math.round(t * 1000));
      else if (media) media.currentTime = t;
    },
    volume(v) {
      const input = q('[data-testid="volume-bar"] input[type="range"]');
      if (input) setRange(input, Math.max(0, Math.min(1, v)) * (+input.max || 1));
      else if (media) media.volume = v;
    },
    /**
     * Spotify's Home rows for this account. `fresh` asks Spotify again; `goHome` lets the page go
     * back to its Home (only when its pane is hidden) so the on-page fallback has rows to read.
     */
    async home({ fresh = false, goHome = false } = {}) {
      await wait(() => homeBody || homeJson || document.querySelector('section[data-testid="component-shelf"]'), 10000);
      if (homeBody && (fresh || !homeAsked)) {
        homeAsked = true;
        await fetchHome();
      }
      if (homeJson) return { json: homeJson, loggedIn: snap().loggedIn };
      if (location.pathname !== '/' && goHome) {
        history.pushState({}, '', '/');
        window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
      }
      const rows = location.pathname === '/' ? await wait(() => { const r = homeFromPage(); return r.length ? r : null; }, 8000) : null;
      return { dom: rows || [], loggedIn: snap().loggedIn };
    },
    /** Search Spotify's songs on its own search page (works without the developer connection). */
    async search(query) {
      const firstHref = () => {
        const a = q('[data-testid="tracklist-row"] a[href^="/track/"]');
        return a ? a.getAttribute('href') : null;
      };
      const before = firstHref();
      const path = `/search/${encodeURIComponent(query)}/tracks`;
      if (location.pathname !== path) {
        history.pushState({}, '', path);
        window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
      }
      const t0 = Date.now();
      await wait(() => {
        const href = firstHref();
        return href && (href !== before || Date.now() - t0 > 2500);
      }, 10000);
      return [...document.querySelectorAll('[data-testid="tracklist-row"]')]
        .slice(0, 50)
        .map((row) => {
          const a = row.querySelector('a[href^="/track/"]');
          const m = a && /\/track\/([A-Za-z0-9]+)/.exec(a.getAttribute('href') || '');
          if (!m) return null;
          const album = row.querySelector('a[href^="/album/"]');
          const length = [...row.querySelectorAll('[data-encore-id="text"]')].map((x) => x.textContent.trim()).find((t) => /^\d+:\d{2}$/.test(t));
          const img = row.querySelector('img');
          return {
            id: m[1],
            title: a.textContent.trim(),
            artists: [...row.querySelectorAll('a[href^="/artist/"]')].map((x) => x.textContent.trim()).filter(Boolean),
            album: album ? album.textContent.trim() : '',
            duration: clock(length),
            image: img ? img.src : '',
          };
        })
        .filter(Boolean);
    },
    async playTrack(id) {
      history.pushState({}, '', `/track/${id}`);
      window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
      const btn = await wait(() => q('[data-testid="action-bar-row"] [data-testid="play-button"]'));
      if (!btn) return false;
      btn.click();
      return true;
    },
    go(path) {
      location.assign(path);
    },
  };
}


/* ------------------------------------------------------------------ RPC dispatcher
   Host calls arrive as { __tuneCall } messages; results go back as 'result' events. */
function rpcBridge() {
  if (window.__tuneRpc) return;
  window.__tuneRpc = true;
  window.addEventListener('message', async (e) => {
    const m = e.data;
    if (e.source !== window || !m || m.__tuneCall !== 1) return;
    const reply = (d) => window.postMessage({ __tuneGuest: 1, t: 'result', d: { id: m.id, ...d } }, '*');
    try {
      const api = window.__tune;
      if (!api || typeof api[m.fn] !== 'function') throw new Error(`Bridge not ready (${m.fn})`);
      const value = await api[m.fn](...(m.args || []));
      if (m.id) reply({ ok: true, value: value === undefined ? null : value });
    } catch (err) {
      if (m.id) reply({ ok: false, error: String((err && err.message) || err) });
    }
  });
}

/* ------------------------------------------------------------------ wiring */
const BRIDGES = {
  'music.youtube.com': ytmBridge,
  'open.spotify.com': spotifyBridge,
};

function inject(fn) {
  try {
    if (typeof contextBridge.executeInMainWorld === 'function') {
      contextBridge.executeInMainWorld({ func: fn });
      return;
    }
  } catch (e) {
    /* fall through */
  }
  webFrame.executeJavaScript(`(${fn.toString()})()`);
}

const bridge = BRIDGES[location.hostname];
if (bridge) {
  // Ctrl+R / F5 reload the embedded site (the main process catches real key presses too; this
  // covers keys that arrive another way). Only the top frame, so embedded players don't reload.
  if (window === window.top) {
    window.addEventListener(
      'keydown',
      (e) => {
        if ((e.ctrlKey && !e.altKey && String(e.key).toLowerCase() === 'r') || e.key === 'F5') {
          e.preventDefault();
          location.reload();
        }
      },
      true,
    );
  }
  // YouTube Music plays off-screen most of the time: don't lay out and draw its pages then. (Its "still
  // listening?" prompt is outside this part, and Spotify is left alone because Tune it reads its rows.)
  if (window === window.top && location.hostname === 'music.youtube.com') {
    webFrame.insertCSS('html:not([data-tune-shown]) ytmusic-app-layout { content-visibility: hidden !important; }');
    ipcRenderer.on('tune-shown', (_e, on) => document.documentElement.toggleAttribute('data-tune-shown', !!on));
  }
  inject(rpcBridge);
  inject(bridge);
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.__tuneGuest !== 1) return;
    ipcRenderer.sendToHost('tune', e.data.t, e.data.d);
  });
  ipcRenderer.on('tune-call', (_e, id, fn, args) => {
    window.postMessage({ __tuneCall: 1, id, fn, args }, '*');
  });
}
