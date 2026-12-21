/**
 * Refresh the page you're on (Ctrl+R, F5, Home's Refresh chip): drop cached data, then render the
 * current view again. Music keeps playing. Views register what to drop with onRefresh().
 */
import { route, currentRoute } from './router.js';
import { toast } from './ui/toast.js';

const hooks = new Set();

export function onRefresh(fn) {
  hooks.add(fn);
  return () => hooks.delete(fn);
}

export function refreshPage({ quiet = false } = {}) {
  for (const fn of hooks) {
    try {
      fn();
    } catch (err) {
      console.error(err);
    }
  }
  route.emit('change', currentRoute());
  if (!quiet) toast('Refreshed', { ms: 1200 });
}
