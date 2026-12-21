import { h, icon } from '../lib/dom.js';
import { store } from '../lib/core.js';
import { navigate } from '../router.js';
import { viewHead } from './common.js';
import { guests } from '../services/guest.js';
import { refreshStatus } from '../services/spotify.js';
import { toast } from '../ui/toast.js';
import { serviceChoice } from '../ui/service-choice.js';

const clean = (msg) => String(msg || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

function pill(on, yes, no) {
  return h('span', { class: `pill ${on ? 'ok' : ''}` }, on ? yes : no);
}

export function render(main) {
  const view = h('div', { class: 'view accounts' }, viewHead('Accounts', 'Connect what you have. Everything else still plays through YouTube Music.'));
  const grid = h('div', { class: 'acct-grid' });
  // Built once (not on every redraw) so the choice keeps its place while accounts update.
  view.append(h('section', { class: 'acct-service' }, h('h2', {}, 'Main service'), serviceChoice()));
  view.append(grid);
  main.append(view);

  const draw = () => {
    const app = store.get('app') || {};
    const drm = app.drm || {};
    const sp = (store.get('accounts') || {}).spotify || {};
    const ytmIn = guests.ytm.loggedIn;

    const ytmCard = h(
      'article',
      { class: 'acct', dataset: { src: 'ytm' } },
      h('header', {}, h('span', { class: 'src big', dataset: { src: 'ytm' } }), h('h2', {}, 'YouTube Music'), pill(ytmIn, 'Signed in', guests.ytm.ready ? 'Guest' : 'Loading')),
      h('p', {}, 'Plays inside Tune it with ads blocked. It works without an account. Sign in for your library, likes and personal mixes.'),
      h(
        'div',
        { class: 'acct-actions' },
        !ytmIn ? h('button', { class: 'btn', onclick: () => window.tune.invoke('guest:signin', 'ytm') }, 'Sign in with Google') : null,
        h('button', { class: 'btn ghost', onclick: () => navigate('browse/ytm') }, 'Open YouTube Music'),
        ytmIn ? h('button', { class: 'btn ghost', onclick: async () => { await window.tune.invoke('guest:signout', 'persist:ytmusic'); guests.ytm.reload(); toast('Signed out of YouTube Music'); } }, 'Sign out') : null,
      ),
    );

    const clientInput = h('input', { class: 'field', value: sp.clientId || '', placeholder: 'Spotify Client ID', 'aria-label': 'Spotify Client ID', spellcheck: false });
    const spotifyCard = h(
      'article',
      { class: 'acct', dataset: { src: 'spotify' } },
      h('header', {}, h('span', { class: 'src big', dataset: { src: 'spotify' } }), h('h2', {}, 'Spotify'), pill(sp.connected, 'Connected', 'Not connected')),
      h('p', {}, 'Without an account, Spotify links and playlists still play here: paste one into Search and Tune it plays the songs through YouTube Music.'),
      h('h3', {}, 'Control your Spotify app (Premium)'),
      h(
        'ol',
        { class: 'steps' },
        h('li', {}, 'Open ', h('a', { href: '#', onclick: (e) => (e.preventDefault(), window.tune.invoke('shell:open', 'https://developer.spotify.com/dashboard')) }, 'developer.spotify.com/dashboard'), ' and create an app. Tick “Web API”.'),
        h('li', {}, 'Add this Redirect URI: ', h('code', { class: 'copy', 'data-tip': 'Click to copy', onclick: () => (navigator.clipboard.writeText(app.redirectUri), toast('Copied')) }, app.redirectUri || 'http://127.0.0.1:8974/callback')),
        h('li', {}, 'Paste the app’s Client ID here, then connect.'),
      ),
      h(
        'div',
        { class: 'acct-row' },
        clientInput,
        h('button', { class: 'btn ghost', onclick: async () => { store.patch('accounts', { spotify: await window.tune.invoke('spotify:setClientId', clientInput.value) }); toast('Client ID saved'); } }, 'Save'),
      ),
      h(
        'div',
        { class: 'acct-actions' },
        sp.connected
          ? h('button', { class: 'btn ghost', onclick: async () => { await window.tune.invoke('spotify:logout'); await refreshStatus(); draw(); } }, 'Disconnect')
          : h('button', { class: 'btn', onclick: async (e) => {
              e.target.disabled = true;
              try {
                await window.tune.invoke('spotify:setClientId', clientInput.value);
                toast('Finish signing in to Spotify in your browser');
                await window.tune.invoke('spotify:login');
                await refreshStatus();
                toast('Spotify connected');
                draw();
              } catch (err) {
                toast(clean(err.message), { type: 'error' });
                e.target.disabled = false;
              }
            } }, 'Connect Spotify'),
      ),
      h('p', { class: 'muted small' }, 'Spotify’s rules since February 2026: a new developer app only works while its owner has Premium, and Spotify plays in the Spotify app, not inside Tune it. Lyrics and visualizers still follow along.'),
      h('h3', {}, 'Spotify web player inside Tune it'),
      h('p', {}, drm.ready ? 'This build has DRM support, so Spotify’s web player can run here, including on free accounts. Ads are muted.' : 'Needs a DRM-enabled build. Not available here.'),
      drm.ready ? h('div', { class: 'acct-actions' }, h('button', { class: 'btn ghost', onclick: () => navigate('browse/spotify') }, guests.spotify.loggedIn ? 'Open Spotify' : 'Sign in to Spotify')) : null,
      h('p', { class: 'muted small' }, 'Whether Spotify songs play on Spotify or through YouTube Music is set by Main service, at the top of this page.'),
    );

    const lib = store.get('library') || { folders: [], tracks: [] };
    const localCard = h(
      'article',
      { class: 'acct', dataset: { src: 'local' } },
      h('header', {}, h('span', { class: 'src big', dataset: { src: 'local' } }), h('h2', {}, 'Music on this PC'), pill(lib.folders.length > 0, `${lib.tracks.length} songs`, 'No folders')),
      h('p', {}, 'Your own files play with the equalizer and the most accurate visualizer.'),
      h('div', { class: 'acct-actions' }, h('button', { class: 'btn ghost', onclick: () => navigate('library/local') }, icon('folder', 16), 'Manage folders')),
    );

    const drmNote = h('p', { class: 'muted small' }, drm.supported ? (drm.ready ? `DRM: Widevine ${drm.widevine ? drm.widevine.version || drm.widevine.status : 'ready'}` : `DRM: not ready${drm.error ? ` (${drm.error})` : ''}`) : 'DRM: not included in this build');
    grid.replaceChildren(ytmCard, spotifyCard, localCard, drmNote);
  };
  draw();
  const offs = [guests.ytm.on('login', draw), guests.ytm.on('ready', draw), guests.spotify.on('login', draw), store.on('accounts', draw)];
  return () => offs.forEach((f) => f());
}
