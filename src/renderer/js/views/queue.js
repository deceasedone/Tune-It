import { h, icon, art } from '../lib/dom.js';
import { store, fmtTime } from '../lib/core.js';
import { player } from '../player/player.js';
import { trackList } from '../ui/tracklist.js';
import { emptyState } from '../ui/cards.js';
import { viewHead } from './common.js';
import { settings, updateSetting } from '../settings.js';
import { openMenu } from '../ui/menu.js';
import { toast } from '../ui/toast.js';

function sleepMenu(e) {
  const r = e.currentTarget.getBoundingClientRect();
  const set = (v, label) => () => {
    player.setSleep(v);
    toast(v ? `Sleep timer: ${label}` : 'Sleep timer off');
  };
  openMenu(r.left, r.bottom + 6, [
    { label: 'In 15 minutes', run: set(15, 'in 15 minutes') },
    { label: 'In 30 minutes', run: set(30, 'in 30 minutes') },
    { label: 'In 1 hour', run: set(60, 'in 1 hour') },
    { label: 'At the end of this song', run: set('track', 'at the end of this song') },
    'sep',
    { label: 'Turn off', run: set(null) },
  ]);
}

export function render(main) {
  const body = h('div');
  const autoplay = h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: settings.playback.autoplay, onchange: (e) => updateSetting('playback.autoplay', e.target.checked) }), h('span', { class: 'switch-ui' }), 'Keep playing similar songs');
  const sleepLabel = h('span');
  const view = h(
    'div',
    { class: 'view queue' },
    viewHead('Queue', null, autoplay, h('button', { class: 'btn ghost small', onclick: sleepMenu }, icon('timer', 15), sleepLabel), h('button', { class: 'btn ghost small', onclick: () => { player.queue.clearUpcoming(); player.publishQueue(); } }, icon('trash', 15), 'Clear upcoming')),
    body,
  );
  main.append(view);

  const draw = () => {
    const q = store.get('queue') || { items: [], index: -1 };
    const cur = q.items[q.index];
    if (!cur) {
      body.replaceChildren(emptyState({ title: 'Your queue is empty', text: 'Play something, or use “Add to queue” on any song.' }));
      return;
    }
    const upcoming = q.items.slice(q.index + 1);
    body.replaceChildren(
      h('h2', { class: 'section-title' }, 'Now playing'),
      h('div', { class: 'now-card' }, art(cur.artwork, { size: 64, seed: cur.title }), h('div', {}, h('div', { class: 'now-title' }, cur.title), h('div', { class: 'muted' }, `${cur.artist}${cur.duration ? ` · ${fmtTime(cur.duration)}` : ''}`))),
      h('h2', { class: 'section-title' }, upcoming.length ? `Up next · ${upcoming.length}` : 'Up next'),
      upcoming.length
        ? trackList(upcoming, {
            onPlay: (i) => player.jump(q.index + 1 + i),
            reorder: (from, to) => {
              player.queue.move(q.index + 1 + from, q.index + 1 + to);
              player.publishQueue();
            },
            compact: true,
          })
        : h('p', { class: 'muted' }, settings.playback.autoplay ? 'Similar songs will follow when the queue ends.' : 'Nothing after this song.'),
    );
  };
  const sleep = (v) => (sleepLabel.textContent = v === 'track' ? 'Sleeps after this song' : typeof v === 'number' ? `Sleeps at ${new Date(v).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Sleep timer');
  const offs = [store.watch('queue', draw), store.watch('sleep', sleep)];
  sleep(store.get('sleep'));
  return () => offs.forEach((f) => f());
}
