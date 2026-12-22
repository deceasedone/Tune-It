import { ICONS } from './icons.js';
import { placeholder } from './placeholder.js';

/** h('div', { class: 'x', onclick, style: {…}, dataset: {…} }, ...children) */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'text') el.textContent = v;
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

const NS = 'http://www.w3.org/2000/svg';

export function icon(name, size = 20, cls = '') {
  const def = ICONS[name] || ICONS.dot;
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', size);
  s.setAttribute('height', size);
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', `ic ${cls}`.trim());
  s.innerHTML = def;
  return s;
}

export function iconButton(name, label, onclick, { size = 20, cls = '' } = {}) {
  return h('button', { class: `ibtn ${cls}`.trim(), 'aria-label': label, 'data-tip': label, onclick, type: 'button' }, icon(name, size));
}

/** Route remote images through the same-origin proxy so canvas can read them. */
export function proxied(url) {
  if (!url) return '';
  if (url.startsWith('tune:') || url.startsWith('data:') || url.startsWith('blob:')) return url;
  return `tune://app/__img?u=${encodeURIComponent(url)}`;
}

/**
 * Ask Google's image server (YouTube Music covers) for about the size shown, instead of 544 px for
 * a 48 px thumbnail. `size` is in CSS pixels; other servers' links are left alone.
 */
export function sized(url, size) {
  if (!url || !size || !/^https:\/\/[a-z0-9-]+\.(googleusercontent|ggpht)\.com\//.test(url)) return url;
  const want = size * Math.min(2, globalThis.devicePixelRatio || 1);
  const px = [60, 120, 226, 360, 544].find((n) => n >= want);
  if (!px) return url;
  return url.replace(/=w(\d+)-h(\d+)/, (m, w, h) => (+w > px && w === h ? `=w${px}-h${px}` : m));
}

/**
 * Show a cover, or a placeholder icon when there isn't one or it won't load. `seed` (the title)
 * decides which icon; `disc` is for covers with a hole in the middle. Cheap to call on every update.
 */
export function setCover(img, url, seed = '', { disc = false, size = 0 } = {}) {
  const key = `${url || ''}|${seed || ''}|${disc}`;
  if (img._cover === key) return;
  img._cover = key;
  const empty = () => {
    img.onerror = null;
    img.classList.add('art-empty');
    img.src = placeholder(seed, { disc });
  };
  if (!url) return empty();
  img.classList.remove('art-empty');
  img.onerror = empty;
  img.src = proxied(sized(url, size));
}

export function art(url, { size = 48, cls = '', alt = '', seed = '' } = {}) {
  const img = h('img', { class: `art ${cls}`.trim(), alt, loading: 'lazy', decoding: 'async', draggable: false, width: size, height: size });
  setCover(img, url, seed, { size });
  return img;
}
