/**
 * The Main service choice (Settings and Accounts): YouTube Music, Spotify or Hybrid. It sets where
 * Spotify songs play, what Home's "For you" opens on, and which results search shows first.
 */
import { h } from '../lib/dom.js';
import { store } from '../lib/core.js';
import { navigate } from '../router.js';
import { settings, setService } from '../settings.js';
import { guests } from '../services/guest.js';
import { isConnected } from '../services/spotify.js';
import { spotifySignedIn } from '../services/spotify-home.js';

export const SERVICES = [
  ['ytm', 'YouTube Music', 'Everything plays through YouTube Music and counts in your YouTube history. Home and search start with YouTube Music.'],
  ['spotify', 'Spotify', 'Spotify songs play on Spotify inside Tune it and count in your Spotify history. Home and search start with Spotify. Other songs play through YouTube Music.'],
  ['hybrid', 'Hybrid', 'Home mixes both. Each song plays on the service it came from, and YouTube Music fills the gaps.'],
];

const badge = (src) => h('span', { class: 'src', dataset: { src } });

export function serviceChoice() {
  const options = h('div', { class: 'svc-choice', role: 'radiogroup', 'aria-label': 'Main service' });
  const note = h('div', { class: 'svc-note' });
  const el = h('div', { class: 'svc' }, options, note);

  // Spotify or Hybrid only reach Spotify when you're signed in to it here (or have the developer
  // connection) and this build can run Spotify's player: say so when that's missing.
  const drawNote = async () => {
    note.replaceChildren();
    if (settings.service === 'ytm' || isConnected()) return;
    const drm = store.get('app') && store.get('app').drm && store.get('app').drm.ready;
    if (!drm) {
      note.append(h('p', { class: 'muted small' }, 'This build can’t run Spotify’s player, so Spotify songs play through YouTube Music.'));
      return;
    }
    if (await spotifySignedIn()) return;
    note.append(
      h('p', { class: 'muted small' }, 'Sign in to Spotify inside Tune it for this to work. Until then, Spotify songs play through YouTube Music.'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => navigate('browse/spotify') }, 'Sign in to Spotify'),
    );
  };

  const draw = () => {
    options.replaceChildren(
      ...SERVICES.map(([id, name, text]) => {
        const on = settings.service === id;
        return h(
          'button',
          {
            type: 'button',
            role: 'radio',
            'aria-checked': String(on),
            class: `svc-opt${on ? ' on' : ''}`,
            onclick: () => {
              if (settings.service === id) return;
              setService(id);
              if (id !== 'ytm') spotifySignedIn().then((yes) => yes && guests.spotify.ensure());
              draw();
            },
          },
          h('span', { class: 'svc-badges' }, ...(id === 'hybrid' ? [badge('ytm'), badge('spotify')] : [badge(id)])),
          h('strong', {}, name),
          h('small', {}, text),
        );
      }),
    );
    drawNote();
  };
  draw();
  return el;
}
