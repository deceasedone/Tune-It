import { h, icon, art, setCover } from '../lib/dom.js';
import { SOURCE_NAMES } from '../lib/core.js';
import { settings } from '../settings.js';
import { openMenu } from './menu.js';
import { makeDiscs } from './disc-cascade.js';

/**
 * A record that lives behind a cover, like a sleeve: it slides out and turns on hover (cards),
 * peeks out (album pages) or spins half out while playing (Home). The cover is the centre label.
 * Returns the record element; put it before the cover inside a `.sleeve` wrapper.
 */
export function record(artwork, seed) {
  // Sized like the cover it sits behind, so both use the same picture.
  const label = art(artwork, { size: 180, cls: 'disc-label', seed });
  const el = h('div', { class: 'disc', 'aria-hidden': 'true' }, h('div', { class: 'disc-face' }, label));
  el.setArtwork = (url, title) => setCover(label, url, title, { size: 180 });
  return el;
}

/** Square cover card. onPlay shows a play button on hover; onOpen handles the card itself. */
export function card({ title, subtitle, artwork, onOpen, onPlay, round = false, badge = null }) {
  const cover = h('div', { class: 'card-art' }, art(artwork, { size: 180, seed: title }), onPlay ? h('button', { class: 'card-play', 'aria-label': `Play ${title}`, type: 'button', onclick: (e) => (e.stopPropagation(), onPlay()) }, icon('play', 20)) : null, badge);
  const el = h(
    'div',
    { class: `card${round ? ' round' : ''}`, tabindex: 0, role: 'button', 'aria-label': title },
    round ? cover : h('div', { class: 'card-media sleeve' }, record(artwork, title), cover),
    h('div', { class: 'card-title' }, title),
    subtitle ? h('div', { class: 'card-sub' }, subtitle) : null,
  );
  const go = () => (onOpen ? onOpen() : onPlay && onPlay());
  el.addEventListener('click', go);
  el.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  // Other views of the same row (the disc carousel) rebuild the item from this.
  el._item = { title, subtitle, artwork, round, go };
  return el;
}

/**
 * Fan a row of cards out like a hand of playing cards: the front card is lifted and captioned,
 * the rest arc away to both sides. Swipe, drag, use the arrows or click a card to bring it forward.
 */
function makeCarousel(row, cards) {
  let idx = Math.min(2, cards.length - 1);
  let dragX = null;
  let dragged = false;
  const paint = () => {
    cards.forEach((c, i) => {
      const d = i - idx;
      const a = Math.abs(d);
      const front = d === 0;
      c.style.transform = front
        ? 'translateX(-50%) translateY(-16px) scale(1.07)'
        : `translateX(calc(-50% + ${d * 52}%)) translateY(${(a * a * 2.2).toFixed(1)}px) rotate(${d * 4}deg) scale(${(1 - Math.min(a, 5) * 0.035).toFixed(3)})`;
      c.style.zIndex = String(50 - a);
      c.style.opacity = a > 5 ? '0' : '';
      c.style.visibility = a > 5 ? 'hidden' : '';
      c.tabIndex = front ? 0 : -1;
      c.classList.toggle('is-front', front);
    });
  };
  const move = (dir) => {
    const next = Math.max(0, Math.min(cards.length - 1, idx + dir));
    if (next !== idx) {
      idx = next;
      paint();
    }
  };
  // Clicking a card that isn't in front brings it forward instead of opening it.
  const onClick = (e) => {
    const c = e.target.closest('.card');
    if (!c) return;
    const i = cards.indexOf(c);
    if (dragged || (i >= 0 && i !== idx)) {
      e.stopPropagation();
      e.preventDefault();
      if (!dragged && i >= 0) {
        idx = i;
        paint();
      }
    }
    dragged = false;
  };
  let wheelAcc = 0;
  const onWheel = (e) => {
    // Sideways swipes only (or Shift + wheel): plain wheel still scrolls the page.
    const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
    if (!dx) return;
    e.preventDefault();
    wheelAcc += dx;
    if (Math.abs(wheelAcc) > 50) {
      move(Math.sign(wheelAcc));
      wheelAcc = 0;
    }
  };
  const onDown = (e) => {
    dragX = e.clientX;
    dragged = false;
  };
  const onMove = (e) => {
    if (dragX === null || !(e.buttons & 1)) return;
    const dx = e.clientX - dragX;
    if (Math.abs(dx) > 60) {
      move(dx < 0 ? 1 : -1);
      dragX = e.clientX;
      dragged = true;
    }
  };
  const onUp = () => (dragX = null);
  const onKey = (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      move(e.key === 'ArrowLeft' ? -1 : 1);
      cards[idx].focus();
    }
  };
  row.classList.add('carousel');
  row.addEventListener('click', onClick, true);
  row.addEventListener('wheel', onWheel, { passive: false });
  row.addEventListener('pointerdown', onDown);
  row.addEventListener('pointermove', onMove);
  addEventListener('pointerup', onUp);
  row.addEventListener('keydown', onKey);
  paint();
  return {
    move,
    destroy() {
      row.classList.remove('carousel');
      row.removeEventListener('click', onClick, true);
      row.removeEventListener('wheel', onWheel);
      row.removeEventListener('pointerdown', onDown);
      row.removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      row.removeEventListener('keydown', onKey);
      for (const c of cards) {
        for (const p of ['transform', 'zIndex', 'opacity', 'visibility']) c.style[p] = '';
        c.tabIndex = 0;
        c.classList.remove('is-front');
      }
    },
  };
}

/**
 * Horizontal shelf with a title and arrows. Every row can be shown three ways: a scrolling row,
 * a carousel (a fanned hand of cards) or discs (CDs on a rising line). Rows of cards switch as they
 * are; a custom row (like a song list) passes `fan`, which builds cards for the other two styles.
 */
const ROW_STYLES = [
  ['row', 'Scrolling row'],
  ['carousel', 'Carousel'],
  ['discs', 'Discs'],
];

export function shelf(title, cards, { action = null, row: customRow = null, fan: makeFanCards = null, source = null } = {}) {
  const row = customRow || h('div', { class: 'shelf-row' }, ...cards);
  let mode = 'row';
  let fan = null; // carousel controller
  let discs = null; // disc cascade controller
  let altRow = null; // cards built for a custom row
  const canSwitch = customRow ? typeof makeFanCards === 'function' : cards.length > 2;
  const cardList = () => {
    if (!customRow) return cards;
    if (!altRow) {
      const built = makeFanCards();
      altRow = h('div', { class: 'shelf-row' }, ...built);
      altRow._cards = built;
      altRow.style.display = 'none';
      customRow.after(altRow);
    }
    return altRow._cards;
  };
  const step = (dir) => (discs ? discs.move(dir) : fan ? fan.move(dir) : row.scrollBy({ left: dir * row.clientWidth * 0.8, behavior: 'smooth' }));
  const modeBtn = canSwitch ? h('button', { class: 'ibtn small shelf-mode', type: 'button', 'aria-haspopup': 'menu' }, icon('cards', 18)) : null;

  const setMode = (next) => {
    if (fan) {
      fan.destroy();
      fan = null;
    }
    if (discs) {
      discs.destroy();
      discs = null;
    }
    mode = next;
    const list = mode === 'row' ? null : cardList();
    // what's visible: the original row, the built cards (custom rows), or the discs
    const showBuilt = !!customRow && mode === 'carousel';
    row.style.display = mode === 'row' || (!customRow && mode === 'carousel') ? '' : 'none';
    if (altRow) altRow.style.display = showBuilt ? '' : 'none';
    if (mode === 'carousel') fan = makeCarousel(customRow ? altRow : row, list);
    if (mode === 'discs') {
      discs = makeDiscs(list.map((c) => c._item).filter(Boolean));
      (altRow || row).after(discs.el);
    }
    if (modeBtn) {
      modeBtn.classList.toggle('on', mode !== 'row');
      modeBtn.replaceChildren(icon(mode === 'discs' ? 'vinyl' : 'cards', 18));
      modeBtn.dataset.tip = `Row style: ${ROW_STYLES.find(([id]) => id === mode)[1]}`;
      modeBtn.setAttribute('aria-label', modeBtn.dataset.tip);
    }
  };
  if (modeBtn) {
    modeBtn.addEventListener('click', (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      openMenu(r.right - 200, r.bottom + 6, ROW_STYLES.map(([id, label]) => ({ label, icon: id === mode ? 'check' : null, run: () => setMode(id) })));
    });
  }
  if (canSwitch) {
    const want = (settings.ui && settings.ui.shelves) || 'row';
    if (want !== 'row') queueMicrotask(() => setMode(want)); // after the section is in the page
    else setMode('row');
  }
  return h(
    'section',
    { class: 'shelf' },
    h(
      'div',
      { class: 'shelf-head' },
      h('h2', {}, source ? h('span', { class: 'src', dataset: { src: source }, 'data-tip': SOURCE_NAMES[source] || '' }) : null, title),
      h('div', { class: 'shelf-tools' }, action, modeBtn, h('button', { class: 'ibtn small', 'aria-label': 'Previous', onclick: () => step(-1) }, icon('chevronLeft', 18)), h('button', { class: 'ibtn small', 'aria-label': 'Next', onclick: () => step(1) }, icon('chevronRight', 18))),
    ),
    row,
  );
}

export function section(title, ...children) {
  return h('section', { class: 'section' }, title ? h('h2', { class: 'section-title' }, title) : null, ...children);
}

export function emptyState({ title, text, actions = [] }) {
  return h('div', { class: 'empty' }, h('h3', {}, title), text ? h('p', {}, text) : null, actions.length ? h('div', { class: 'empty-actions' }, ...actions) : null);
}

export function skeletonShelf(n = 6) {
  return h('div', { class: 'shelf skeleton' }, h('div', { class: 'shelf-head' }, h('div', { class: 'sk sk-title' })), h('div', { class: 'shelf-row' }, ...Array.from({ length: n }, () => h('div', { class: 'card' }, h('div', { class: 'card-art sk' }), h('div', { class: 'sk sk-line' })))));
}
