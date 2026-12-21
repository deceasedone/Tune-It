/** Track rows with play, like, menu, drag-to-reorder and incremental rendering. */
import { h, icon, art } from '../lib/dom.js';
import { store, fmtTime, SOURCE_NAMES } from '../lib/core.js';
import { isLiked, toggleLike } from '../data.js';
import { trackMenu } from './menu.js';

const CHUNK = 120;

export function sourceBadge(source) {
  return h('span', { class: 'src', dataset: { src: source }, 'data-tip': SOURCE_NAMES[source] || source, 'aria-label': SOURCE_NAMES[source] || source });
}

export function trackList(tracks, opts = {}) {
  const { onPlay, context = {}, numbered = false, showAlbum = true, showArt = true, reorder = null, compact = false } = opts;
  const list = h('div', { class: `tlist${compact ? ' compact' : ''}${showAlbum ? '' : ' no-album'}`, role: 'list' });
  let rendered = 0;

  const row = (t, i) => {
    const liked = isLiked(t);
    const r = h(
      'div',
      { class: 'trow', role: 'listitem', tabindex: 0, dataset: { i: String(i), id: t.id }, draggable: !!reorder },
      h('div', { class: 'tnum' }, numbered ? h('span', { class: 'n' }, String(i + 1)) : null, h('button', { class: 'tplay', 'aria-label': `Play ${t.title}`, type: 'button' }, icon('play', 16)), h('span', { class: 'tnow' }, h('i'), h('i'), h('i'))),
      showArt ? art(t.artwork, { size: 40, cls: 'tart', seed: t.title }) : null,
      h('div', { class: 'tmain' }, h('div', { class: 'ttitle' }, h('span', {}, t.title), t.explicit ? h('span', { class: 'explicit', 'aria-label': 'Explicit' }, 'E') : null), h('div', { class: 'tartist' }, t.artist)),
      showAlbum ? h('div', { class: 'talbum' }, t.album || '') : null,
      sourceBadge(t.source),
      h('button', { class: `tlike${liked ? ' on' : ''}`, 'aria-label': liked ? 'Remove from liked' : 'Like', type: 'button' }, icon(liked ? 'heartFill' : 'heart', 17)),
      h('div', { class: 'tdur' }, t.duration ? fmtTime(t.duration) : ''),
      h('button', { class: 'tmore', 'aria-label': 'More actions', type: 'button' }, icon('more', 18)),
    );
    return r;
  };

  const more = () => {
    const end = Math.min(tracks.length, rendered + CHUNK);
    const frag = document.createDocumentFragment();
    for (let i = rendered; i < end; i++) frag.append(row(tracks[i], i));
    list.append(frag);
    rendered = end;
    markPlaying();
    if (rendered < tracks.length) io.observe(list.lastElementChild);
  };
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) {
        io.unobserve(e.target);
        more();
      }
    }
  });

  const indexOf = (el) => +el.closest('.trow').dataset.i;
  list.addEventListener('click', (e) => {
    const r = e.target.closest('.trow');
    if (!r) return;
    const i = indexOf(r);
    const t = tracks[i];
    if (e.target.closest('.tplay')) onPlay && onPlay(i, t);
    else if (e.target.closest('.tlike')) {
      const on = toggleLike(t);
      const b = r.querySelector('.tlike');
      b.classList.toggle('on', on);
      b.replaceChildren(icon(on ? 'heartFill' : 'heart', 17));
    } else if (e.target.closest('.tmore')) {
      const b = e.target.closest('.tmore').getBoundingClientRect();
      trackMenu(t, { x: b.left - 180, y: b.bottom + 4, context });
    }
  });
  list.addEventListener('dblclick', (e) => {
    const r = e.target.closest('.trow');
    if (r && !e.target.closest('button')) onPlay && onPlay(indexOf(r), tracks[indexOf(r)]);
  });
  list.addEventListener('keydown', (e) => {
    const r = e.target.closest('.trow');
    if (r && e.key === 'Enter') onPlay && onPlay(indexOf(r), tracks[indexOf(r)]);
  });
  list.addEventListener('contextmenu', (e) => {
    const r = e.target.closest('.trow');
    if (!r) return;
    e.preventDefault();
    trackMenu(tracks[indexOf(r)], { x: e.clientX, y: e.clientY, context });
  });

  if (reorder) {
    let from = -1;
    list.addEventListener('dragstart', (e) => {
      const r = e.target.closest('.trow');
      from = r ? indexOf(r) : -1;
      e.dataTransfer.effectAllowed = 'move';
      r && r.classList.add('dragging');
    });
    list.addEventListener('dragover', (e) => {
      if (from < 0) return;
      e.preventDefault();
      const r = e.target.closest('.trow');
      list.querySelectorAll('.drop-above').forEach((x) => x.classList.remove('drop-above'));
      if (r) r.classList.add('drop-above');
    });
    list.addEventListener('drop', (e) => {
      e.preventDefault();
      const r = e.target.closest('.trow');
      if (r && from >= 0) reorder(from, indexOf(r));
      from = -1;
    });
    list.addEventListener('dragend', () => {
      from = -1;
      list.querySelectorAll('.dragging, .drop-above').forEach((x) => x.classList.remove('dragging', 'drop-above'));
    });
  }

  function markPlaying() {
    const p = store.get('player');
    const id = p && p.track && p.track.id;
    for (const r of list.children) {
      const on = r.dataset.id === id;
      r.classList.toggle('playing', on);
      r.classList.toggle('paused', on && !(p && p.playing));
    }
  }
  const off = store.on('player', markPlaying);
  list._cleanup = () => {
    off();
    io.disconnect();
  };

  if (!tracks.length) return list;
  more();
  return list;
}
