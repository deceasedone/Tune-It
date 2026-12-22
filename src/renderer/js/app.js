import { h, icon, $ } from './lib/dom.js';
import { store, bus, ticker } from './lib/core.js';
import { loadSettings, settings, updateSetting, replaceSettings, wavesOf, applyTitleBar } from './settings.js';
import { initEqBars } from './ui/eq-bars.js';
import { initMiniStyles, miniSize } from './ui/mini-styles.js';
import { initPrivacy, toggleIncognito } from './privacy.js';
import { loadData } from './data.js';
import { route, startRouter, navigate, currentRoute } from './router.js';
import { refreshPage, onRefresh } from './refresh.js';
import { spotifySignedIn } from './services/spotify-home.js';
import { initIdlePages } from './services/idle-pages.js';
import { player } from './player/player.js';
import * as analysis from './player/analysis.js';
import { guests } from './services/guest.js';
import { refreshStatus } from './services/spotify.js';
import { initLyrics } from './services/lyrics.js';
import { initBackground } from './ui/background.js';
import { initPlayerBar } from './ui/playerbar.js';
import { initImmersive, openImmersive, openFullscreen, closeImmersive, isImmersive, isFullPlayer, setFull, toggleImmersive, cycleViz } from './ui/immersive.js';
import { Visualizer } from './viz/visualizer.js';
import { closeMenu, openMenu } from './ui/menu.js';
import { toast } from './ui/toast.js';

import * as home from './views/home.js';
import * as search from './views/search.js';
import * as library from './views/library.js';
import * as collection from './views/collection.js';
import * as queue from './views/queue.js';
import * as lyricsView from './views/lyrics.js';
import * as browse from './views/browse.js';
import * as accounts from './views/accounts.js';
import * as settingsView from './views/settings.js';

const VIEWS = { home, search, library, collection, queue, lyrics: lyricsView, browse, accounts, settings: settingsView };

const NAV = [
  ['home', 'home', 'Home'],
  ['search', 'search', 'Search'],
  ['library', 'library', 'Library'],
  ['queue', 'queue', 'Queue'],
  ['lyrics', 'lyrics', 'Lyrics'],
];
const SITES = [
  ['browse/ytm', 'ytm', 'YouTube Music'],
  ['browse/spotify', 'spotify', 'Spotify'],
];

function buildTopbar() {
  const tab = (path, label) => h('a', { class: 'nav-tab', href: `#/${path}`, dataset: { path } }, label);
  const sources = h(
    'button',
    {
      class: 'nav-tab nav-menu',
      type: 'button',
      'aria-haspopup': 'menu',
      onclick: (e) => {
        const r = e.currentTarget.getBoundingClientRect();
        openMenu(r.left, r.bottom + 8, [
          ...SITES.map(([p, , l]) => ({ label: `Browse ${l}`, icon: 'globe', run: () => navigate(p) })),
          'sep',
          { label: 'Accounts', icon: 'plug', run: () => navigate('accounts') },
        ]);
      },
    },
    'Sources',
    icon('chevronDown', 14),
  );
  const search = h('button', { class: 'nav-search', type: 'button', onclick: () => navigate('search') }, icon('search', 16), h('span', {}, 'Search songs, artists, or paste a link'), h('kbd', {}, 'Ctrl K'));
  // Incognito: an icon when off; a labelled pill when on, so it's obvious nothing is being saved.
  const incog = h('button', { class: 'top-incog', type: 'button', onclick: () => toggleIncognito() }, icon('incognito', 18), h('span', {}, 'Incognito'));
  store.watch('incognito', (on) => {
    incog.classList.toggle('on', !!on);
    incog.dataset.tip = on ? 'Incognito is on. Click to turn off (Ctrl+Shift+N)' : 'Incognito (Ctrl+Shift+N)';
    incog.setAttribute('aria-label', on ? 'Turn off incognito' : 'Turn on incognito');
    incog.setAttribute('aria-pressed', String(!!on));
  });
  const bar = h(
    'header',
    { class: 'topbar' },
    h('a', { class: 'brand', href: '#/home', 'aria-label': 'Tune it home' }, logo(), h('span', { class: 'brand-name' }, 'Tune it')),
    h('nav', { class: 'nav', 'aria-label': 'Main' }, ...NAV.filter(([p]) => p !== 'search').map(([p, , l]) => tab(p, l)), sources),
    search,
    incog,
    h('a', { class: 'ibtn top-settings', href: '#/settings', 'aria-label': 'Settings', 'data-tip': 'Settings', dataset: { path: 'settings' } }, icon('settings', 20)),
  );
  route.on('change', (r) => {
    // Your own playlists and liked songs belong to Library; albums opened from search or Home don't.
    const key = r.name === 'collection' && ['liked', 'playlist'].includes(r.args[0]) ? 'library' : r.name;
    for (const a of bar.querySelectorAll('[data-path]')) a.classList.toggle('on', a.dataset.path === key);
    sources.classList.toggle('on', r.name === 'browse' || r.name === 'accounts');
    search.classList.toggle('on', r.name === 'search');
  });
  return bar;
}

function logo() {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 32 32');
  s.setAttribute('width', '30');
  s.setAttribute('height', '30');
  s.innerHTML =
    '<circle cx="16" cy="16" r="14" fill="none" stroke="var(--accent)" stroke-width="2.4" opacity=".35"/>' +
    '<path d="M16 4.5a11.5 11.5 0 0 1 11.5 11.5" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round"/>' +
    '<rect x="9" y="12" width="2.6" height="8" rx="1.3" fill="var(--text)"/><rect x="14.7" y="9" width="2.6" height="14" rx="1.3" fill="var(--text)"/><rect x="20.4" y="13.5" width="2.6" height="5" rx="1.3" fill="var(--text)"/>';
  return s;
}

let cleanup = null;
function show(r) {
  const main = $('#main');
  if (cleanup) {
    try {
      cleanup();
    } catch (err) {
      console.error(err);
    }
    cleanup = null;
  }
  main.querySelectorAll('.tlist').forEach((l) => l._cleanup && l._cleanup());
  main.replaceChildren();
  main.scrollTop = 0;
  closeMenu();
  const view = VIEWS[r.name] || home;
  document.body.dataset.view = r.name;
  try {
    cleanup = view.render(main, r) || null;
  } catch (err) {
    console.error(err);
    main.append(h('div', { class: 'empty error' }, h('h3', {}, 'This page hit a problem'), h('p', {}, err.message)));
  }
}

function typing(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable) && t.type !== 'range' && t.type !== 'checkbox';
}

function shortcuts(e) {
  if (e.key === 'Escape') {
    // Esc steps back one level: full screen → player in the window → closed.
    if (isFullPlayer()) return setFull(false);
    if (isImmersive()) return closeImmersive();
    if (document.body.classList.contains('mini')) return toggleMini();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    return navigate('search');
  }
  if ((e.ctrlKey || e.metaKey) && e.key === ',') return navigate('settings');
  if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') || e.key === 'F5') {
    e.preventDefault();
    if (e.shiftKey) return window.tune.invoke('win:reload');
    return refreshPage();
  }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    return toggleIncognito();
  }
  if (typing(e) || e.altKey) return;
  const k = e.key;
  const ctrl = e.ctrlKey || e.metaKey;
  const handled = () => e.preventDefault();
  if (k === ' ') return handled(), player.toggle();
  if (k === 'ArrowRight') return handled(), ctrl ? player.next() : player.seekBy(5);
  if (k === 'ArrowLeft') return handled(), ctrl ? player.prev() : player.seekBy(-5);
  if (k === 'ArrowUp') return handled(), player.setVolume(player.s.volume + 0.05);
  if (k === 'ArrowDown') return handled(), player.setVolume(player.s.volume - 0.05);
  if (ctrl) return;
  const lower = k.toLowerCase();
  if (lower === 'f') return toggleImmersive();
  if (lower === 'v') return isImmersive() ? cycleViz() : (openImmersive(), undefined);
  if (lower === 'l') return navigate(location.hash === '#/lyrics' ? 'home' : 'lyrics');
  if (lower === 'q') return navigate(location.hash === '#/queue' ? 'home' : 'queue');
  if (lower === 'm') return player.toggleMute();
  if (lower === 's') return player.toggleShuffle();
  if (lower === 'r') return player.cycleRepeat();
  if (k === '/') return handled(), navigate('search');
}

async function toggleMini() {
  const on = !document.body.classList.contains('mini');
  if (on && isImmersive()) await closeImmersive();
  await window.tune.invoke('win:mini', on, miniSize());
}

function dragAndDrop() {
  let depth = 0;
  addEventListener('dragenter', (e) => {
    if (![...(e.dataTransfer.types || [])].includes('Files')) return;
    depth++;
    document.body.classList.add('dropping');
  });
  addEventListener('dragleave', () => {
    if (--depth <= 0) {
      depth = 0;
      document.body.classList.remove('dropping');
    }
  });
  addEventListener('dragover', (e) => [...(e.dataTransfer.types || [])].includes('Files') && e.preventDefault());
  addEventListener('drop', async (e) => {
    depth = 0;
    document.body.classList.remove('dropping');
    const files = [...(e.dataTransfer.files || [])];
    if (!files.length) return;
    e.preventDefault();
    const paths = files.map((f) => window.tune.pathForFile(f)).filter(Boolean);
    const tracks = await window.tune.invoke('library:probe', paths);
    if (!tracks.length) return toast('Those files aren’t audio Tune it can play.', { type: 'error' });
    player.playList(tracks, 0);
  });
}

/** Keep the desktop overlay in step with Tune it's own player. */
function shareNowPlaying() {
  let last = null;
  const send = () => {
    const p = player.s;
    const t = p.track;
    const np = t
      ? { key: t.id, title: t.title, artist: t.artist, album: t.album, duration: p.duration || t.duration || 0, position: player.position(), positionAt: Date.now(), playing: !!p.playing && !p.buffering, artwork: t.artwork }
      : null;
    last = np;
    window.tune.invoke('np:update', np);
  };
  store.on('player', (p) => {
    const t = p.track;
    if (!last || !t || last.key !== t.id || last.playing !== (!!p.playing && !p.buffering)) send();
  });
  // Seeks: resend when the real position drifts from what the overlay is extrapolating.
  bus.on('time', () => {
    if (!last || !player.s.track) return;
    const expected = last.position + (last.playing ? (Date.now() - last.positionAt) / 1000 : 0);
    if (Math.abs(player.position() - expected) > 1.2) send();
  });
  setInterval(() => player.s.playing && send(), 5000);
}

/** Smooth while you're watching something play, half that when another app is in front or it's paused. */
function pace() {
  // Without the graphics card every frame is drawn by the processor, so there it's half again.
  const set = () => (ticker.maxFps = (player.s.playing && document.hasFocus() ? 60 : 30) / (store.get('app').lowMemory ? 2 : 1));
  addEventListener('focus', set);
  addEventListener('blur', set);
  store.watch('player', set);
}

async function boot() {
  await loadSettings();
  await loadData();
  const info = await window.tune.invoke('app:info');
  store.set('app', info);
  document.body.classList.toggle('drm', !!(info.drm && info.drm.ready));
  document.body.classList.toggle('low-memory', !!info.lowMemory);

  const appEl = $('#app');
  appEl.prepend(buildTopbar());
  initBackground($('#bg'));
  initPlayerBar($('#dock'), { openImmersive, openFullscreen, toggleMini });
  initMiniStyles({ toggleMini });
  initPrivacy();
  initImmersive();
  initLyrics();
  initEqBars();
  pace();
  ticker.add((now, dt) => analysis.update(now, dt));

  const appViz = new Visualizer($('#app-viz'), {
    getLayers: () => [
      { slot: 'back', mode: settings.viz.app.back },
      { slot: 'edge', mode: wavesOf(settings) === 'app' ? 'edge' : 'none', style: settings.viz.app.edgeStyle },
    ],
    intensity: 0.7,
    maxDpr: 1,
  });
  store.watch('settings', (s) => {
    const on = wavesOf(s) === 'app' || s.viz.app.back !== 'none';
    if (on) appViz.start();
    else appViz.stop();
  });

  window.tune.on('win:state', (s) => {
    document.body.classList.toggle('mini', !!s.mini);
    document.body.classList.toggle('fullscreen', !!s.fullscreen);
    applyTitleBar();
  });
  window.tune.on('media:key', (k) => ({ playpause: () => player.toggle(), next: () => player.next(), prev: () => player.prev(), stop: () => player.stop() })[k]?.());
  onRefresh(() => home.invalidateHome());
  onRefresh(() => refreshStatus().catch(() => {}));
  // Home's rows depend on who's signed in.
  for (const site of ['ytm', 'spotify']) {
    guests[site].on('login', (signedIn) => {
      if (!home.homeStaleFor(site, signedIn)) return;
      home.invalidateHome(site);
      if (currentRoute().name === 'home') refreshPage({ quiet: true });
    });
  }
  window.tune.on('guest:login-done', (which) => {
    if (which === 'ytm') {
      guests.ytm.reload();
      toast('Signed in to YouTube Music');
    }
  });
  window.tune.on('adblock:stats', (s) => store.set('adblock', s));
  window.tune.on('settings:changed', (s) => replaceSettings(s));
  shareNowPlaying();
  window.tune.invoke('adblock:status').then((s) => store.set('adblock', s));
  window.tune.on('library:progress', () => {});

  store.on('settings', (s) => player.applyEq(s.playback.eq));
  addEventListener('keydown', shortcuts);
  dragAndDrop();

  $('#mini-exit').addEventListener('click', toggleMini);

  // Start YouTube Music in the background: it's the engine most songs play through.
  guests.ytm.ensure();
  guests.ytm.on('load-error', (msg) => toast(`YouTube Music didn’t load: ${msg}`, { type: 'error' }));
  if (settings.service !== 'ytm') spotifySignedIn().then((on) => on && guests.spotify.ensure());
  initIdlePages();

  refreshStatus().catch(() => {});
  window.tune.invoke('library:list').then((lib) => store.set('library', lib));

  route.on('change', show);
  startRouter();
  player.setVolume(settings.playback.volume);
  bus.emit('track', null);
  // Let the startup animation play at least once through before fading it out.
  const shown = performance.now();
  if (shown < 1100) await new Promise((r) => setTimeout(r, 1100 - shown));
  document.body.classList.add('ready');
  setTimeout(() => document.getElementById('boot')?.remove(), 900);
}

boot().catch((err) => {
  console.error(err);
  document.body.classList.add('ready');
  document.body.append(h('pre', { class: 'fatal' }, `Tune it failed to start:\n${err.stack || err}`));
});
