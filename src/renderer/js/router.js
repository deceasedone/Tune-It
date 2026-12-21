/** Hash router: #/view/arg?query */
import { Emitter } from './lib/core.js';

export const route = new Emitter();
let current = { name: 'home', args: [], query: new URLSearchParams() };

export function parse(hash = location.hash) {
  const raw = hash.replace(/^#\/?/, '') || 'home';
  const [path, qs] = raw.split('?');
  const [name, ...args] = path.split('/').map(decodeURIComponent);
  return { name: name || 'home', args, query: new URLSearchParams(qs || '') };
}

export const currentRoute = () => current;

export function navigate(path, { replace = false, silent = false } = {}) {
  const hash = `#/${path}`;
  if (silent) {
    // Update the address (so back/forward and restarts land here) without re-rendering.
    history.replaceState(null, '', hash);
    current = parse(hash);
    return;
  }
  if (location.hash === hash) return route.emit('change', current);
  if (replace) history.replaceState(null, '', hash);
  else location.hash = hash;
  if (replace) onChange();
}

function onChange() {
  current = parse();
  route.emit('change', current);
}

addEventListener('hashchange', onChange);
export function startRouter() {
  onChange();
}
