import { h, icon, iconButton, art, setCover } from '../lib/dom.js';
import { store, ticker, greeting } from '../lib/core.js';
import { player } from '../player/player.js';
import { recentUnique, getData } from '../data.js';
import { navigate } from '../router.js';
import { card, shelf, record, emptyState, skeletonShelf } from '../ui/cards.js';
import { trackMenu } from '../ui/menu.js';
import { openImmersive, openFullscreen } from '../ui/immersive.js';
import { lineIndexAt } from '../services/lrc.js';
import { openItem, errorBox } from './common.js';
import * as ytm from '../services/ytmusic.js';
import { guests } from '../services/guest.js';
import { refreshPage } from '../refresh.js';
import { isSpoken } from '../services/ytm-parse.js';
import { settings, updateSetting } from '../settings.js';
import { spotifyHome, spotifyAvailable } from '../services/spotify-home.js';
import * as spotify from '../services/spotify.js';

// Recommendations from each service, kept 10 minutes so Home opens instantly. `signedIn` records
// the sign-in state they were fetched under: when that changes they're fetched again.
const cache = { ytm: null, spotify: null };
const FRESH_MS = 10 * 60 * 1000;
let askFresh = false; // the next Spotify fetch should ask Spotify again (after a refresh)

export function invalidateHome(site = null) {
  if (!site || site === 'ytm') cache.ytm = null;
  if (!site || site === 'spotify') {
    cache.spotify = null;
    askFresh = true;
  }
}

export const homeStaleFor = (site, signedIn) => !!cache[site] && cache[site].signedIn !== !!signedIn;

const fresh = (site) => cache[site] && Date.now() - cache[site].at < FRESH_MS;
const homeSource = () => (settings.home && settings.home.source) || 'mix';
const SOURCE_LABEL = { ytm: 'YouTube Music', spotify: 'Spotify' };

/** Now playing (or last played) panel beside the greeting, with the live lyric line. */
function hero() {
  const img = h('img', { class: 'hero-art', alt: '', draggable: false });
  const stateText = h('span');
  const state = h('div', { class: 'hero-state' }, h('span', { class: 'tnow' }, h('i'), h('i'), h('i')), stateText);
  const title = h('div', { class: 'hero-title' });
  const artist = h('div', { class: 'hero-artist' });
  const line = h('div', { class: 'hero-line' });
  const fill = h('div', { class: 'hero-fill' });
  const play = h('button', { class: 'play-btn', type: 'button', 'aria-label': 'Play' });
  const disc = record('');
  const el = h(
    'section',
    { class: 'hero', 'aria-label': 'Now playing', hidden: true },
    h('div', { class: 'sleeve hero-sleeve' }, disc, h('button', { class: 'hero-art-btn', type: 'button', 'aria-label': 'Open the player', onclick: () => (resume ? player.playList([resume], 0) : openImmersive()) }, img)),
    h('div', { class: 'hero-body' }, state, title, artist, line, h('div', { class: 'hero-bar' }, fill), h('div', { class: 'hero-actions' }, play, iconButton('expand', 'Fullscreen player', () => openFullscreen(), { size: 18 }), iconButton('lyrics', 'Lyrics', () => navigate('lyrics'), { size: 18 }))),
  );
  let resume = null;
  let lastLine = null;

  play.addEventListener('click', () => (resume ? player.playList([resume], 0) : player.toggle()));

  const draw = (p) => {
    let t = p.track;
    resume = null;
    if (!t) {
      resume = recentUnique(1)[0] || null;
      t = resume;
    }
    el.hidden = !t;
    if (!t) return;
    el.classList.toggle('is-playing', !resume && !!p.playing);
    el.classList.toggle('is-resume', !!resume);
    stateText.textContent = resume ? 'Last played' : p.buffering ? 'Loading…' : p.playing ? 'Playing now' : 'Paused';
    title.textContent = t.title;
    artist.textContent = t.artist;
    setCover(img, t.artwork, t.title, { size: 180 });
    disc.setArtwork(t.artwork, t.title);
    play.replaceChildren(icon(!resume && p.playing ? 'pause' : 'play', 20));
    play.setAttribute('aria-label', !resume && p.playing ? 'Pause' : 'Play');
  };

  // The record turns and the sleeve glows from here, not from CSS animations: those redraw the
  // window on every screen refresh (144 times a second on some screens).
  const face = disc.querySelector('.disc-face');
  let turn = 0;
  let filled = -1;
  let onScreen = false;
  const seen = new IntersectionObserver(([e]) => (onScreen = e.isIntersecting));
  seen.observe(el);
  const tick = (now, dt) => {
    if (!el.isConnected || el.hidden) return;
    const d = player.s.duration || 0;
    const part = resume || !d ? 0 : Math.round(Math.min(1, player.position() / d) * 600) / 600;
    if (part !== filled) fill.style.transform = `scaleX(${(filled = part)})`;
    if (!resume && player.s.playing && onScreen) {
      turn = (turn + dt * 100) % 360;
      face.style.transform = `rotate(${turn.toFixed(1)}deg)`;
    }
    const l = store.get('lyrics');
    let text = '';
    if (!resume && l && l.status === 'synced') {
      const i = lineIndexAt(l.lines, player.position());
      text = i >= 0 ? l.lines[i].text : '';
    }
    if (text !== lastLine) {
      lastLine = text;
      line.classList.add('swap');
      setTimeout(() => {
        line.textContent = text || '\u00a0';
        line.classList.remove('swap');
      }, 160);
    }
  };

  return { el, offs: [store.watch('player', draw), ticker.add(tick), () => seen.disconnect()] };
}

function tiles(tracks) {
  return h(
    'div',
    { class: 'tiles' },
    ...tracks.map((t, i) =>
      h(
        'button',
        {
          class: 'tile',
          type: 'button',
          dataset: { id: t.id },
          onclick: () => player.playList(tracks, i),
          oncontextmenu: (e) => (e.preventDefault(), trackMenu(t, { x: e.clientX, y: e.clientY })),
        },
        art(t.artwork, { size: 56, cls: 'tile-art', seed: t.title }),
        h('span', { class: 'tile-text' }, h('span', { class: 'tile-title' }, t.title), h('span', { class: 'tile-sub' }, t.artist)),
        h('span', { class: 'tile-play' }, icon('play', 16)),
      ),
    ),
  );
}

/** Four-row scrolling grid for song-heavy shelves (like "Quick picks"). */
function songGrid(title, tracks, source = null) {
  const grid = h(
    'div',
    { class: 'song-grid' },
    ...tracks.map((t, i) =>
      h(
        'button',
        {
          class: 'song-cell',
          type: 'button',
          dataset: { id: t.id },
          onclick: () => player.playList(tracks, i),
          oncontextmenu: (e) => (e.preventDefault(), trackMenu(t, { x: e.clientX, y: e.clientY })),
        },
        art(t.artwork, { size: 48, cls: 'cell-art', seed: t.title }),
        h('span', { class: 'tile-text' }, h('span', { class: 'tile-title' }, t.title), h('span', { class: 'tile-sub' }, t.artist)),
      ),
    ),
  );
  return shelf(title, [], { source, row: grid, fan: () => tracks.map((t, i) => card({ title: t.title, subtitle: t.artist, artwork: t.artwork, onPlay: () => player.playList(tracks, i) })) });
}

function recShelf(s, showSource) {
  const source = showSource ? s.source : null;
  const songs = s.items.filter((x) => x.kind === 'song');
  if (songs.length >= 4 && songs.length >= s.items.length * 0.6) return songGrid(s.title, songs.map((x) => x.track), source);
  return shelf(
    s.title,
    s.items.slice(0, 20).map((it) =>
      it.kind === 'song'
        ? card({ title: it.title, subtitle: it.subtitle, artwork: it.artwork, onPlay: () => player.playList(songs.map((x) => x.track), songs.indexOf(it)) })
        : card({ title: it.title, subtitle: it.subtitle, artwork: it.artwork, round: it.kind === 'artist', onOpen: () => openItem(it) }),
    ),
    { source },
  );
}

function interleave(a, b) {
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i]) out.push(a[i]);
    if (b[i]) out.push(b[i]);
  }
  return out;
}

function withoutPodcasts(all) {
  if (!(settings.home && settings.home.hidePodcasts)) return all;
  return all
    .filter((s) => !/podcast|episode|audiobook/i.test(s.title))
    .map((s) => ({ ...s, items: s.items.filter((it) => !isSpoken(it)) }))
    .filter((s) => s.items.length);
}

/**
 * "For you": recommendations from YouTube Music and, when you're signed in there, Spotify. A switch
 * picks Mix (both, alternating, each row tagged with its service) or one service.
 */
function forYou(view, onRendered) {
  const head = h('div', { class: 'rec-head' }, h('h2', { class: 'section-title' }, 'For you'));
  const host = h('div', { class: 'rec-shelves' });
  view.append(head, host);
  const state = { ytm: cache.ytm ? 'ok' : 'loading', spotify: 'off', ytmErr: null };
  let spotifyOn = false;
  // Set when you leave Home. (Not host.isConnected: Home is built before it's put on screen, and
  // saved rows draw straight away.)
  let gone = false;

  const sw = h('div', { class: 'seg rec-switch', role: 'radiogroup', 'aria-label': 'Recommendations from' });
  const drawSwitch = () => {
    const cur = homeSource();
    sw.replaceChildren(
      ...[
        ['mix', 'Mix'],
        ['ytm', 'YouTube Music'],
        ['spotify', 'Spotify'],
      ].map(([v, label]) =>
        h('button', { type: 'button', role: 'radio', 'aria-checked': String(cur === v), class: cur === v ? 'on' : '', onclick: () => {
          if (homeSource() === v) return;
          updateSetting('home.source', v);
          drawSwitch();
          draw();
        } }, v === 'mix' ? null : h('span', { class: 'src', dataset: { src: v } }), label),
      ),
    );
  };

  const draw = () => {
    if (gone) return;
    const src = spotifyOn ? homeSource() : 'ytm';
    const want = (site) => src === 'mix' || src === site;
    const y = want('ytm') && cache.ytm ? withoutPodcasts(cache.ytm.shelves).map((s) => ({ ...s, source: 'ytm' })) : [];
    const sp = want('spotify') && cache.spotify ? cache.spotify.shelves : [];
    const rows = src === 'mix' ? interleave(y, sp) : src === 'ytm' ? y : sp;
    const out = rows.map((s) => recShelf(s, src === 'mix'));
    if (want('ytm') && state.ytm === 'error') out.push(errorBox(state.ytmErr, () => { state.ytm = 'loading'; draw(); loadYtm(); }));
    if (want('spotify') && state.spotify === 'error')
      out.push(h('p', { class: 'muted small rec-note' }, 'Spotify’s rows didn’t load. Press Ctrl+R to try again, or open Spotify from the top bar.'));
    if (want('spotify') && state.spotify === 'ok' && !sp.length)
      out.push(h('p', { class: 'muted small rec-note' }, 'Spotify didn’t share any rows. Open Spotify from the top bar to check you’re signed in, then press Ctrl+R.'));
    const loading = (want('ytm') && state.ytm === 'loading') || (want('spotify') && state.spotify === 'loading');
    if (loading) out.push(skeletonShelf(), ...(rows.length ? [] : [skeletonShelf()]));
    host.replaceChildren(...out);
    onRendered();
  };

  function loadYtm() {
    if (fresh('ytm')) {
      state.ytm = 'ok';
      return draw();
    }
    state.ytm = 'loading';
    ytm
      .home()
      .then((shelves) => {
        cache.ytm = { shelves, at: Date.now(), signedIn: !!guests.ytm.loggedIn };
        state.ytm = 'ok';
        draw();
      })
      .catch((err) => {
        state.ytm = 'error';
        state.ytmErr = err;
        draw();
      });
  }

  function loadSpotify() {
    if (fresh('spotify')) {
      state.spotify = 'ok';
      return draw();
    }
    state.spotify = 'loading';
    draw();
    const again = askFresh;
    askFresh = false;
    spotifyHome({ fresh: again })
      .then(({ shelves, signedIn }) => {
        cache.spotify = { shelves, at: Date.now(), signedIn };
        state.spotify = 'ok';
        draw();
      })
      .catch(() => {
        state.spotify = 'error';
        draw();
      });
  }

  draw();
  loadYtm();
  spotifyAvailable().then((on) => {
    if (!on || gone) return;
    spotifyOn = true;
    drawSwitch();
    head.append(sw);
    loadSpotify();
  });
  return () => {
    gone = true;
  };
}

export function render(main) {
  const recent = recentUnique(8);
  const lib = store.get('library') || { tracks: [] };
  const likes = getData().likes;
  const view = h('div', { class: 'view home' });
  const nowPlaying = hero();

  view.append(
    h(
      'header',
      { class: 'home-head' },
      h(
        'div',
        { class: 'home-hello' },
        h('h1', { class: 'hello' }, greeting()),
        h(
          'div',
          { class: 'quick' },
          h('button', { class: 'chip', onclick: () => navigate('search') }, icon('search', 16), 'Search'),
          likes.length ? h('button', { class: 'chip', onclick: () => navigate('collection/liked/me') }, icon('heartFill', 16), `Liked songs · ${likes.length}`) : null,
          h('button', { class: 'chip', onclick: () => navigate('browse/ytm') }, icon('globe', 16), 'Browse YouTube Music'),
          h('button', { class: 'chip', onclick: () => refreshPage(), 'data-tip': 'Ctrl+R or F5' }, icon('refresh', 16), 'Refresh'),
          lib.tracks.length ? h('button', { class: 'chip', onclick: () => navigate('library/local') }, icon('folder', 16), `On this PC · ${lib.tracks.length}`) : null,
        ),
      ),
      nowPlaying.el,
    ),
  );

  if (recent.length) {
    view.append(h('section', { class: 'section' }, h('h2', { class: 'section-title' }, 'Jump back in'), tiles(recent)));
  } else {
    view.append(
      emptyState({
        title: 'Start with a song',
        text: 'Search YouTube Music, paste a Spotify or YouTube link, or add a folder of music from this PC.',
        actions: [
          h('button', { class: 'btn', onclick: () => navigate('search') }, icon('search', 16), 'Search'),
          h('button', { class: 'btn ghost', onclick: () => navigate('library/local') }, icon('folder', 16), 'Add a music folder'),
        ],
      }),
    );
  }

  const markPlaying = () => {
    const p = store.get('player');
    const id = p && p.track && p.track.id;
    for (const el of view.querySelectorAll('.tile, .song-cell')) el.classList.toggle('playing', el.dataset.id === id);
  };

  const stopForYou = forYou(view, markPlaying);

  if (spotify.isConnected()) {
    const spHost = h('div');
    view.append(spHost);
    spotify
      .playlists()
      .then((pls) => pls.length && spHost.replaceChildren(shelf('Your Spotify playlists', pls.map((p) => card({ title: p.title, subtitle: p.subtitle, artwork: p.artwork, onOpen: () => openItem(p) })), { source: 'spotify' })))
      .catch(() => {});
  }

  if (lib.tracks.length) {
    const added = [...lib.tracks].sort((a, b) => b.addedAt - a.addedAt).slice(0, 16);
    view.append(shelf('Recently added on this PC', added.map((t, i) => card({ title: t.title, subtitle: t.artist, artwork: t.artwork, onPlay: () => player.playList(added, i) }))));
  }

  main.append(view);
  const offs = [...nowPlaying.offs, store.watch('player', markPlaying), stopForYou];
  return () => offs.forEach((f) => f());
}
