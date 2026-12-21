/** Full embedded site (YouTube Music / Spotify) placed over the content area. */
import { h, icon, iconButton } from '../lib/dom.js';
import { store } from '../lib/core.js';
import { guests } from '../services/guest.js';
import { emptyState } from '../ui/cards.js';
import { navigate } from '../router.js';
import { settings, updateSetting } from '../settings.js';

const NAMES = { ytm: 'YouTube Music', spotify: 'Spotify' };

export function render(main, route) {
  const id = route.args[0] || 'ytm';
  const site = guests[id];
  if (!site) return navigate('home', { replace: true });
  const app = store.get('app') || {};
  const drm = app.drm && app.drm.ready;
  if (id !== 'ytm' && !drm) {
    main.append(
      h(
        'div',
        { class: 'view' },
        emptyState({
          title: `${NAMES[id]} needs DRM support`,
          text: `${NAMES[id]}’s web player uses Widevine DRM. This build of Tune it doesn’t have it, so songs from ${NAMES[id]} play through YouTube Music instead.`,
          actions: [h('button', { class: 'btn ghost', onclick: () => navigate('accounts') }, 'Accounts')],
        }),
      ),
    );
    return;
  }

  const status = h('span', { class: 'muted small' });
  const shield = h('span', { class: 'shield', 'data-tip': 'Ads and trackers blocked' }, icon('shield', 15), h('span'));
  const bar = h(
    'div',
    { class: 'browse-bar' },
    iconButton('chevronLeft', 'Back', () => site.wv && site.wv.canGoBack() && site.wv.goBack(), { size: 18 }),
    iconButton('chevronRight', 'Forward', () => site.wv && site.wv.canGoForward() && site.wv.goForward(), { size: 18 }),
    iconButton('refresh', 'Reload', () => site.reload(), { size: 18 }),
    iconButton('home', 'Home', () => site.goHome(), { size: 18 }),
    h('strong', { class: 'browse-name' }, NAMES[id]),
    status,
    h('span', { class: 'spacer' }),
    shield,
    id === 'ytm' ? h('button', { class: 'btn ghost small', onclick: () => window.tune.invoke('guest:signin', 'ytm') }, 'Sign in with Google') : null,
  );
  const slot = h('div', { class: 'browse-slot' });
  main.append(h('div', { class: 'view browse' }, bar, slot));
  document.body.dataset.pane = id;

  site.ensure();
  const place = () => site.place(slot.getBoundingClientRect());
  const ro = new ResizeObserver(place);
  ro.observe(slot);
  addEventListener('resize', place);
  requestAnimationFrame(place);

  const login = (v) => {
    status.textContent = v ? 'Signed in' : 'Not signed in';
    const btn = bar.querySelector('.btn');
    if (btn) btn.hidden = !!v;
  };
  const offs = [site.on('login', login), store.watch('adblock', (a) => (shield.lastChild.textContent = a && a.blocked ? a.blocked.toLocaleString() : '0'))];
  login(site.loggedIn);

  return () => {
    ro.disconnect();
    removeEventListener('resize', place);
    offs.forEach((f) => f());
    site.place(null);
    delete document.body.dataset.pane;
  };
}
