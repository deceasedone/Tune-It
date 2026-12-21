import { h, icon } from '../lib/dom.js';
import { store, debounce, SOURCE_NAMES } from '../lib/core.js';
import { player } from '../player/player.js';
import { navigate } from '../router.js';
import { trackList } from '../ui/tracklist.js';
import { card, shelf, emptyState } from '../ui/cards.js';
import { openItem, openTemp, spinner } from './common.js';
import { settings } from '../settings.js';
import * as ytm from '../services/ytmusic.js';
import * as spotify from '../services/spotify.js';
import { spotifyPageSearch } from '../services/spotify-home.js';
import { guests } from '../services/guest.js';

const FILTERS = [
  ['all', 'Everything'],
  ['ytm', 'YouTube Music'],
  ['spotify', 'Spotify'],
  ['local', 'On this PC'],
];

const isLink = (q) => /^https?:\/\//i.test(q.trim());

function localSearch(q) {
  const lib = store.get('library') || { tracks: [] };
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return lib.tracks.filter((t) => {
    const hay = `${t.title} ${t.artist} ${t.album}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function render(main, route) {
  let q = route.query.get('q') || '';
  let filter = route.query.get('f') || 'all';
  let token = 0;
  const input = h('input', { class: 'search-input', type: 'search', placeholder: 'Songs, artists, albums, or paste a link', value: q, 'aria-label': 'Search', autocomplete: 'off', spellcheck: false });
  const chips = h('div', { class: 'chips', role: 'tablist' });
  const results = h('div', { class: 'results' });

  const drawChips = () =>
    chips.replaceChildren(
      ...(settings.service === 'spotify' ? [FILTERS[0], FILTERS[2], FILTERS[1], ...FILTERS.slice(3)] : FILTERS).map(([id, label]) =>
        h('button', { class: `chip${filter === id ? ' on' : ''}`, role: 'tab', 'aria-selected': String(filter === id), onclick: () => ((filter = id), drawChips(), run()) }, label),
      ),
    );

  const block = (title, source, loader, { tracks = true } = {}) => {
    const host = h('section', { class: 'section' }, h('h2', { class: 'section-title' }, title), spinner());
    loader()
      .then((r) => {
        if (!host.isConnected) return;
        const list = tracks ? r.tracks || r : [];
        host.lastChild.remove();
        if (!list.length) {
          host.append(h('p', { class: 'muted' }, `No matches on ${SOURCE_NAMES[source] || title}.`));
          return;
        }
        host.append(trackList(list.slice(0, filter === 'all' ? 8 : 50), { onPlay: (i) => player.playList(list, i) }));
        if (filter === 'all' && list.length > 8) host.append(h('button', { class: 'btn ghost small more', onclick: () => ((filter = source), drawChips(), run()) }, `More from ${SOURCE_NAMES[source]}`));
        if (r.collections && r.collections.length) {
          host.after(shelf(`${title}: albums & playlists`, r.collections.slice(0, 16).map((c) => card({ title: c.title, subtitle: c.subtitle, artwork: c.artwork, round: c.kind === 'artist', onOpen: () => openItem(c) }))));
        }
      })
      .catch((err) => {
        if (!host.isConnected) return;
        host.lastChild.replaceWith(h('p', { class: 'muted' }, err.message));
      });
    return host;
  };

  async function run() {
    const my = ++token;
    q = input.value.trim();
    navigate(`search?q=${encodeURIComponent(q)}${filter !== 'all' ? `&f=${filter}` : ''}`, { replace: true, silent: true });
    results.replaceChildren();
    if (!q) {
      results.append(
        emptyState({
          title: 'Find anything',
          text: 'One search covers YouTube Music, your Spotify and music on this PC. Paste a Spotify or YouTube link to play it here.',
        }),
      );
      return;
    }
    if (isLink(q)) {
      results.append(spinner('Opening link…'));
      try {
        const r = await window.tune.invoke('import:link', q);
        if (my !== token) return;
        if (r.kind === 'ytm-link') {
          if (r.playlistId) return navigate(`collection/ytm/VL${encodeURIComponent(r.playlistId)}`);
          if (r.videoId) {
            const { tracks } = await ytm.search(r.videoId, 'videos');
            const t = tracks.find((x) => x.ref.videoId === r.videoId) || tracks[0];
            results.replaceChildren();
            if (t) player.playList([t], 0);
            else results.append(h('p', { class: 'muted' }, 'That video wasn’t found.'));
            return;
          }
        }
        openTemp({ header: { title: r.title, subtitle: `${r.subtitle ? `${r.subtitle} · ` : ''}from ${SOURCE_NAMES[r.source]}`, artwork: r.artwork }, tracks: r.tracks, link: r.link });
      } catch (err) {
        if (my === token) results.replaceChildren(h('p', { class: 'muted' }, err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')));
      }
      return;
    }
    const want = (id) => filter === 'all' || filter === id;
    if (want('local')) {
      const local = localSearch(q);
      if (local.length || filter === 'local') results.append(block('On this PC', 'local', async () => ({ tracks: local })));
    }
    const ytmBlock = () => block('YouTube Music', 'ytm', () => ytm.search(q, 'songs').then(async (r) => ({ ...r, collections: (await ytm.search(q, 'albums').catch(() => ({ collections: [] }))).collections })));
    // Spotify: its API with the developer connection, otherwise its own search page inside Tune it.
    // "Everything" includes it when Spotify is part of your main service and you're signed in there.
    const spotifyBlock = () => {
      if (spotify.isConnected()) return block('Spotify', 'spotify', () => spotify.search(q));
      if (filter === 'spotify' || (settings.service !== 'ytm' && guests.spotify.loggedIn)) return block('Spotify', 'spotify', () => spotifyPageSearch(q));
      return null;
    };
    const order = settings.service === 'spotify' ? ['spotify', 'ytm'] : ['ytm', 'spotify'];
    for (const id of order) {
      if (!want(id)) continue;
      const b = id === 'ytm' ? ytmBlock() : spotifyBlock();
      if (b) results.append(b);
    }
  }

  const debounced = debounce(run, 380);
  input.addEventListener('input', () => (isLink(input.value) ? run() : debounced()));
  input.addEventListener('keydown', (e) => e.key === 'Enter' && run());

  main.append(h('div', { class: 'view search' }, h('div', { class: 'search-bar' }, icon('search', 22), input), chips, results));
  drawChips();
  run();
  requestAnimationFrame(() => input.focus());
}
