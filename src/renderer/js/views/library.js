import { h, icon } from '../lib/dom.js';
import { store } from '../lib/core.js';
import { player } from '../player/player.js';
import { navigate } from '../router.js';
import { trackList } from '../ui/tracklist.js';
import { card, emptyState } from '../ui/cards.js';
import { viewHead, openItem, playButtons, spinner } from './common.js';
import { getData, createPlaylist, clearHistory } from '../data.js';
import { promptText } from '../ui/menu.js';
import { toast } from '../ui/toast.js';
import { guests } from '../services/guest.js';
import * as ytm from '../services/ytmusic.js';
import * as spotify from '../services/spotify.js';

const TABS = [
  ['playlists', 'Playlists'],
  ['liked', 'Liked songs'],
  ['local', 'On this PC'],
  ['history', 'History'],
];

export function render(main, route) {
  const tab = route.args[0] || 'playlists';
  const body = h('div', { class: 'lib-body' });
  main.append(
    h(
      'div',
      { class: 'view library' },
      viewHead('Library'),
      h('div', { class: 'chips', role: 'tablist' }, ...TABS.map(([id, label]) => h('button', { class: `chip${tab === id ? ' on' : ''}`, role: 'tab', 'aria-selected': String(tab === id), onclick: () => navigate(`library/${id}`) }, label))),
      body,
    ),
  );
  const offs = [];
  if (tab === 'playlists') playlists(body);
  if (tab === 'liked') navigate('collection/liked/me', { replace: true });
  if (tab === 'local') offs.push(local(body));
  if (tab === 'history') history(body);
  return () => offs.forEach((f) => f && f());
}

function playlists(body) {
  const own = getData().playlists;
  const grid = h(
    'div',
    { class: 'grid' },
    card({
      title: 'New playlist',
      subtitle: 'Mix songs from any source',
      artwork: '',
      badge: h('span', { class: 'card-plus' }, icon('plus', 34)),
      onOpen: async () => {
        const name = await promptText('Name the playlist', { placeholder: 'Sunday morning' });
        if (name) navigate(`collection/playlist/${createPlaylist(name).id}`);
      },
    }),
    card({ title: 'Liked songs', subtitle: `${getData().likes.length} songs`, artwork: getData().likes[0] && getData().likes[0].artwork, onOpen: () => navigate('collection/liked/me') }),
    ...own.map((p) => card({ title: p.name, subtitle: `${p.tracks.length} songs`, artwork: p.tracks[0] && p.tracks[0].artwork, onOpen: () => navigate(`collection/playlist/${p.id}`), onPlay: () => player.playList(p.tracks, 0) })),
  );
  body.append(grid);

  if (guests.ytm.loggedIn) {
    const host = h('section', { class: 'section' }, h('h2', { class: 'section-title' }, 'YouTube Music library'), spinner());
    body.append(host);
    ytm
      .libraryPlaylists()
      .then((items) => host.lastChild.replaceWith(items.length ? h('div', { class: 'grid' }, ...items.map((it) => card({ title: it.title, subtitle: it.subtitle, artwork: it.artwork, onOpen: () => openItem(it) }))) : h('p', { class: 'muted' }, 'No saved playlists on YouTube Music.')))
      .catch((err) => host.lastChild.replaceWith(h('p', { class: 'muted' }, err.message)));
  }
  if (spotify.isConnected()) {
    const host = h('section', { class: 'section' }, h('h2', { class: 'section-title' }, 'Spotify'), spinner());
    body.append(host);
    spotify
      .playlists()
      .then((items) => host.lastChild.replaceWith(h('div', { class: 'grid' }, ...items.map((it) => card({ title: it.title, subtitle: it.subtitle, artwork: it.artwork, onOpen: () => openItem(it) })))))
      .catch((err) => host.lastChild.replaceWith(h('p', { class: 'muted' }, err.message)));
  }
}

function local(body) {
  let sort = 'recent';
  let filter = '';
  const folders = h('div', { class: 'folders' });
  const listHost = h('div');
  const progress = h('span', { class: 'muted small' });
  const search = h('input', { class: 'field small', type: 'search', placeholder: 'Filter', 'aria-label': 'Filter local music' });
  const sortSel = h(
    'select',
    { class: 'field small', 'aria-label': 'Sort', onchange: () => ((sort = sortSel.value), draw()) },
    ...[
      ['recent', 'Recently added'],
      ['title', 'Title'],
      ['artist', 'Artist'],
      ['album', 'Album'],
    ].map(([v, l]) => h('option', { value: v }, l)),
  );
  search.addEventListener('input', () => ((filter = search.value.toLowerCase()), draw()));

  const add = async () => {
    progress.textContent = 'Scanning…';
    const lib = await window.tune.invoke('library:addFolder');
    store.set('library', lib);
    progress.textContent = '';
  };

  function draw() {
    const lib = store.get('library') || { folders: [], tracks: [] };
    folders.replaceChildren(
      ...lib.folders.map((f) =>
        h('div', { class: 'folder' }, icon('folder', 16), h('span', { class: 'folder-path' }, f), h('button', { class: 'ibtn small', 'aria-label': `Remove ${f}`, 'data-tip': 'Remove folder', onclick: async () => store.set('library', await window.tune.invoke('library:removeFolder', f)) }, icon('close', 15))),
      ),
      h('button', { class: 'btn ghost small', onclick: add }, icon('plus', 15), 'Add a folder'),
      lib.folders.length ? h('button', { class: 'btn ghost small', onclick: async () => { progress.textContent = 'Scanning…'; store.set('library', await window.tune.invoke('library:rescan')); progress.textContent = ''; } }, icon('refresh', 15), 'Rescan') : null,
      h('button', { class: 'btn ghost small', onclick: async () => { const t = await window.tune.invoke('library:openFiles'); if (t.length) player.playList(t, 0); } }, icon('note', 15), 'Play files…'),
      progress,
    );
    let tracks = lib.tracks;
    if (filter) tracks = tracks.filter((t) => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(filter));
    const by = (k) => (a, b) => String(a[k] || '').localeCompare(String(b[k] || ''), undefined, { sensitivity: 'base' });
    tracks = [...tracks].sort(sort === 'recent' ? (a, b) => b.addedAt - a.addedAt : sort === 'album' ? (a, b) => by('album')(a, b) || (a.trackNo || 0) - (b.trackNo || 0) : by(sort));
    if (!lib.folders.length) {
      listHost.replaceChildren(emptyState({ title: 'Bring your own music', text: 'Add a folder and Tune it reads its tags and covers. MP3, FLAC, M4A, OGG, Opus and WAV all work. You can also drag files onto the window.', actions: [h('button', { class: 'btn', onclick: add }, icon('folder', 16), 'Add a music folder')] }));
      return;
    }
    listHost.replaceChildren(h('div', { class: 'view-actions' }, ...playButtons(async () => tracks), search, sortSel), trackList(tracks, { onPlay: (i) => player.playList(tracks, i) }));
  }

  body.append(folders, listHost);
  draw();
  const offProgress = window.tune.on('library:progress', (p) => (progress.textContent = `Scanning ${p.done} of ${p.total}…`));
  const offLib = store.on('library', draw);
  return () => {
    offProgress();
    offLib();
  };
}

function history(body) {
  const items = getData().history;
  if (!items.length) {
    body.append(emptyState({ title: 'Nothing played yet', text: 'Songs you play show up here.' }));
    return;
  }
  body.append(
    h('div', { class: 'view-actions' }, h('button', { class: 'btn ghost small', onclick: () => { clearHistory(); toast('History cleared'); navigate('library/history', { replace: true }); } }, icon('trash', 15), 'Clear history')),
    trackList(items, { onPlay: (i) => player.playList(items, i) }),
  );
}
