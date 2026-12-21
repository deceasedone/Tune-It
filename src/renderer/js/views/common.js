import { h, icon } from '../lib/dom.js';
import { navigate } from '../router.js';
import { player } from '../player/player.js';

const temp = new Map();

/** Keep an in-memory collection (e.g. an imported link) addressable by route. */
export function openTemp(collection) {
  const key = `c${Date.now().toString(36)}`;
  temp.set(key, collection);
  navigate(`collection/temp/${key}`);
}
export const getTemp = (key) => temp.get(key);

export function openItem(item) {
  if (!item) return;
  if (item.source === 'spotify') return navigate(`collection/spotify-${item.kind === 'album' || item.kind === 'artist' ? item.kind : 'playlist'}/${item.id}`);
  if (item.browseId) return navigate(`collection/ytm/${encodeURIComponent(item.browseId)}`);
}

export function viewHead(title, sub, ...actions) {
  return h('header', { class: 'view-head' }, h('div', {}, h('h1', { class: 'view-title' }, title), sub ? h('p', { class: 'view-sub' }, sub) : null), actions.length ? h('div', { class: 'view-actions' }, ...actions) : null);
}

export function playButtons(getTracks) {
  return [
    h('button', { class: 'btn', type: 'button', onclick: async () => player.playList(await getTracks(), 0, { shuffle: false }) }, icon('play', 18), 'Play'),
    h('button', { class: 'btn ghost', type: 'button', onclick: async () => player.playList(await getTracks(), 0, { shuffle: true }) }, icon('shuffle', 18), 'Shuffle'),
  ];
}

export function errorBox(err, retry) {
  return h('div', { class: 'empty error' }, h('h3', {}, 'Something didn’t load'), h('p', {}, err && err.message ? err.message : String(err)), retry ? h('div', { class: 'empty-actions' }, h('button', { class: 'btn ghost', onclick: retry }, icon('refresh', 16), 'Try again')) : null);
}

export const spinner = (label = 'Loading…') => h('div', { class: 'loading' }, h('span', { class: 'spin' }), label);
