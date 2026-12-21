/** Context menus, track actions and a small text prompt. */
import { h, icon } from '../lib/dom.js';
import { player } from '../player/player.js';
import { getData, isLiked, toggleLike, createPlaylist, addToPlaylist, removeFromPlaylist } from '../data.js';
import { toast } from './toast.js';
import { navigate } from '../router.js';

let open = null;

export function closeMenu() {
  if (open) {
    open.remove();
    open = null;
  }
  document.body.classList.remove('menu-open');
}

/** items: [{ label, icon, run, danger, sub: items }] or 'sep' */
export function openMenu(x, y, items) {
  closeMenu();
  document.body.classList.add('menu-open');
  const el = h('div', { class: 'menu', role: 'menu' });
  const build = (list, parent) => {
    for (const it of list) {
      if (it === 'sep') {
        parent.append(h('div', { class: 'menu-sep' }));
        continue;
      }
      if (!it) continue;
      const btn = h(
        'button',
        { class: `menu-item${it.danger ? ' danger' : ''}`, role: 'menuitem', type: 'button', disabled: !!it.disabled },
        it.icon ? icon(it.icon, 17) : h('span', { class: 'menu-gap' }),
        h('span', { class: 'menu-label' }, it.label),
        it.sub ? icon('chevronRight', 15, 'menu-caret') : null,
      );
      if (it.sub) {
        const sub = h('div', { class: 'menu submenu', role: 'menu' });
        build(it.sub, sub);
        btn.append(sub);
        btn.classList.add('has-sub');
      } else {
        btn.addEventListener('click', () => {
          closeMenu();
          it.run && it.run();
        });
      }
      parent.append(btn);
    }
  };
  build(items, el);
  document.body.append(el);
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.min(x, innerWidth - r.width - 8)}px`;
  el.style.top = `${Math.min(y, innerHeight - r.height - 8)}px`;
  if (x > innerWidth - r.width * 2 - 20) el.classList.add('flip');
  open = el;
  const first = el.querySelector('.menu-item');
  if (first) first.focus({ preventScroll: true });
}

addEventListener('pointerdown', (e) => {
  if (open && !open.contains(e.target)) closeMenu();
});
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeMenu();
});
addEventListener('blur', closeMenu);
addEventListener('resize', closeMenu);

export function promptText(title, { value = '', placeholder = '', confirm = 'Save' } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { class: 'field', value, placeholder, 'aria-label': title });
    const done = (v) => {
      back.remove();
      resolve(v);
    };
    const back = h(
      'div',
      { class: 'modal-back', onclick: (e) => e.target === back && done(null) },
      h(
        'form',
        {
          class: 'modal',
          onsubmit: (e) => {
            e.preventDefault();
            done(input.value.trim() || null);
          },
        },
        h('h3', {}, title),
        input,
        h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn ghost', onclick: () => done(null) }, 'Cancel'), h('button', { type: 'submit', class: 'btn' }, confirm)),
      ),
    );
    document.body.append(back);
    input.focus();
    input.select();
  });
}

export function playlistSubmenu(tracks) {
  const lists = getData().playlists;
  return [
    {
      label: 'New playlist…',
      icon: 'plus',
      run: async () => {
        const name = await promptText('Name the playlist', { placeholder: 'Late-night drive' });
        if (!name) return;
        createPlaylist(name, tracks);
        toast(`Created “${name}”`);
      },
    },
    lists.length ? 'sep' : null,
    ...lists.map((p) => ({
      label: p.name,
      run: () => {
        addToPlaylist(p.id, tracks);
        toast(`Added to “${p.name}”`);
      },
    })),
  ];
}

export function trackMenu(track, { x, y, context = {} } = {}) {
  const liked = isLiked(track);
  const ytmId = (track.ref && track.ref.videoId) || null;
  openMenu(x, y, [
    { label: 'Play next', icon: 'queue', run: () => player.playNext(track) },
    { label: 'Add to queue', icon: 'plus', run: () => player.enqueue(track) },
    ytmId || track.source !== 'local'
      ? {
          label: 'Start radio',
          icon: 'radio',
          run: () => player.startRadio(track),
        }
      : null,
    'sep',
    { label: liked ? 'Remove from liked' : 'Like', icon: liked ? 'heartFill' : 'heart', run: () => toggleLike(track) },
    { label: 'Add to playlist', icon: 'library', sub: playlistSubmenu([track]) },
    context.playlistId
      ? { label: 'Remove from this playlist', icon: 'trash', danger: true, run: () => removeFromPlaylist(context.playlistId, track.id) }
      : null,
    'sep',
    track.artist ? { label: `Search “${track.artist.split(',')[0]}”`, icon: 'search', run: () => navigate(`search?q=${encodeURIComponent(track.artist.split(',')[0])}`) } : null,
    ytmId ? { label: 'Open on YouTube Music', icon: 'external', run: () => window.tune.invoke('shell:open', `https://music.youtube.com/watch?v=${ytmId}`) } : null,
    track.source === 'spotify' && track.ref.id ? { label: 'Open on Spotify', icon: 'external', run: () => window.tune.invoke('shell:open', `https://open.spotify.com/track/${track.ref.id}`) } : null,
  ]);
}
