import { h } from '../lib/dom.js';

let host = null;

export function toast(message, { type = 'info', action = null, ms = 3800 } = {}) {
  if (!host) {
    host = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(host);
  }
  const el = h(
    'div',
    { class: `toast toast-${type}` },
    h('span', { class: 'toast-text' }, message),
    action ? h('button', { class: 'toast-action', onclick: () => (action.run(), dismiss()) }, action.label) : null,
  );
  const dismiss = () => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 250);
  };
  host.append(el);
  while (host.children.length > 4) host.firstChild.remove();
  setTimeout(dismiss, type === 'error' ? ms + 2500 : ms);
  return dismiss;
}
