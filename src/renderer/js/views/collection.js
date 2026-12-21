import { h, icon, art } from '../lib/dom.js';
import { store } from '../lib/core.js';
import { player } from '../player/player.js';
import { navigate } from '../router.js';
import { trackList } from '../ui/tracklist.js';
import { card, shelf, record, emptyState } from '../ui/cards.js';
import { openItem, getTemp, errorBox, spinner, playButtons } from './common.js';
import { getData, createPlaylist, renamePlaylist, deletePlaylist } from '../data.js';
import { promptText } from '../ui/menu.js';
import { toast } from '../ui/toast.js';
import * as ytm from '../services/ytmusic.js';
import * as spotify from '../services/spotify.js';

/**
 * A Spotify playlist, album or artist. With the Spotify developer connection, playlists and albums
 * come from Spotify's API; otherwise (and for Spotify's own mixes, which that API doesn't share)
 * from Spotify's public page for it.
 */
async function spotifyCollection(kind, id) {
  if (kind !== 'artist' && spotify.isConnected()) {
    try {
      return kind === 'album' ? await spotify.albumTracks(id) : await spotify.playlistTracks(id);
    } catch {
      /* fall back to the public page */
    }
  }
  const r = await window.tune.invoke('import:link', `https://open.spotify.com/${kind}/${id}`);
  return { header: { title: r.title, subtitle: kind === 'artist' ? 'Top songs on Spotify' : r.subtitle, artwork: r.artwork }, tracks: r.tracks || [] };
}

async function load(type, id) {
  switch (type) {
    case 'ytm':
      return ytm.browse(id);
    case 'spotify-playlist':
    case 'spotify-album':
    case 'spotify-artist':
      return spotifyCollection(type.slice('spotify-'.length), id);
    case 'liked': {
      const likes = getData().likes;
      return { header: { title: 'Liked songs', subtitle: `${likes.length} songs from every source`, artwork: likes[0] && likes[0].artwork }, tracks: likes, own: 'liked' };
    }
    case 'playlist': {
      const p = getData().playlists.find((x) => x.id === id);
      if (!p) throw new Error('That playlist no longer exists.');
      return { header: { title: p.name, subtitle: `${p.tracks.length} songs · Tune it playlist`, artwork: p.tracks[0] && p.tracks[0].artwork }, tracks: p.tracks, own: p.id };
    }
    case 'temp': {
      const c = getTemp(id);
      if (!c) throw new Error('This list was only kept until the app closed. Paste the link again.');
      return c;
    }
    default:
      throw new Error('Unknown collection');
  }
}

export function render(main, route) {
  const [type, rawId] = route.args;
  const id = decodeURIComponent(rawId || '');
  const view = h('div', { class: 'view collection' }, spinner());
  main.append(view);

  const draw = (c) => {
    const tracks = c.tracks || [];
    const actions = [...playButtons(async () => tracks)];
    if (c.own && c.own !== 'liked') {
      actions.push(
        h('button', { class: 'ibtn', 'aria-label': 'Rename playlist', 'data-tip': 'Rename', onclick: async () => {
          const name = await promptText('Rename playlist', { value: c.header.title });
          if (name) {
            renamePlaylist(c.own, name);
            navigate(`collection/playlist/${c.own}`, { replace: true });
          }
        } }, icon('settings', 18)),
        h('button', { class: 'ibtn', 'aria-label': 'Delete playlist', 'data-tip': 'Delete playlist', onclick: () => {
          deletePlaylist(c.own);
          toast(`Deleted “${c.header.title}”`);
          navigate('library/playlists');
        } }, icon('trash', 18)),
      );
    } else if (!c.own && tracks.length) {
      actions.push(
        h('button', { class: 'btn ghost', type: 'button', onclick: () => {
          const p = createPlaylist(c.header.title || 'Saved playlist', tracks);
          toast(`Saved “${p.name}” to your library`, { action: { label: 'Open', run: () => navigate(`collection/playlist/${p.id}`) } });
        } }, icon('plus', 18), 'Save to library'),
      );
    }
    const total = tracks.reduce((n, t) => n + (t.duration || 0), 0);
    // Sources often put the song count and length in the subtitle already: only add what's missing.
    const sub = c.header.subtitle || '';
    const meta = [sub, tracks.length && !/\d+\s+songs?/i.test(sub) ? `${tracks.length} songs` : '', total && !/\b(min|minutes?|hours?)\b/i.test(sub) ? `${Math.round(total / 60)} min` : ''].filter(Boolean).join(' · ');
    view.replaceChildren(
      h(
        'header',
        { class: 'coll-head' },
        h('div', { class: 'sleeve peek coll-sleeve' }, record(c.header.artwork, c.header.title), art(c.header.artwork, { size: 220, cls: 'coll-art', seed: c.header.title })),
        h('div', { class: 'coll-info' }, h('h1', { class: 'view-title' }, c.header.title || 'Untitled'), h('p', { class: 'view-sub' }, meta), h('div', { class: 'view-actions' }, ...actions)),
      ),
      tracks.length
        ? trackList(tracks, {
            onPlay: (i) => player.playList(tracks, i),
            numbered: true,
            context: { playlistId: c.own && c.own !== 'liked' ? c.own : null },
          })
        : emptyState({ title: c.own === 'liked' ? 'No liked songs yet' : 'Nothing here yet', text: c.own ? 'Use the heart or “Add to playlist” on any song.' : '' }),
      ...(c.shelves || []).slice(0, 4).map((s) => shelf(s.title, s.items.slice(0, 16).map((it) => (it.kind === 'song' ? card({ title: it.title, subtitle: it.subtitle, artwork: it.artwork, onPlay: () => player.playList([it.track], 0) }) : card({ title: it.title, subtitle: it.subtitle, artwork: it.artwork, round: it.kind === 'artist', onOpen: () => openItem(it) }))))),
    );
  };

  const go = () => {
    view.replaceChildren(spinner());
    load(type, id)
      .then((c) => view.isConnected && draw(c))
      .catch((err) => view.isConnected && view.replaceChildren(errorBox(err, go)));
  };
  go();
  if (type === 'liked' || type === 'playlist') {
    const off = store.on('data', () => view.isConnected && load(type, id).then(draw).catch(() => {}));
    return off;
  }
}
