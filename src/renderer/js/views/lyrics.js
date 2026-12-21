import { h, setCover } from '../lib/dom.js';
import { store } from '../lib/core.js';
import { LyricsPanel } from '../ui/lyrics-panel.js';
import { settings, updateSetting } from '../settings.js';

export function render(main) {
  const img = h('img', { class: 'lv-cover', alt: '' });
  const title = h('h2', { class: 'lv-title' });
  const artist = h('p', { class: 'lv-artist' });
  const src = h('p', { class: 'lv-src muted small' });
  const offset = h('div', { class: 'lv-offset' });
  const panelHost = h('div', { class: 'lv-lyrics' });
  main.append(h('div', { class: 'view lyrics-view' }, h('aside', { class: 'lv-side' }, img, title, artist, src, offset), panelHost));
  const panel = new LyricsPanel(panelHost, { anchor: 0.4 });

  const drawOffset = () => {
    const o = settings.lyrics.offset || 0;
    offset.replaceChildren(
      h('span', { class: 'muted small' }, 'Timing'),
      h('button', { class: 'btn ghost small', onclick: () => updateSetting('lyrics.offset', +(o - 0.25).toFixed(2)), 'aria-label': 'Show lyrics earlier' }, '−0.25s'),
      h('span', { class: 'small' }, `${o > 0 ? '+' : ''}${o.toFixed(2)}s`),
      h('button', { class: 'btn ghost small', onclick: () => updateSetting('lyrics.offset', +(o + 0.25).toFixed(2)), 'aria-label': 'Show lyrics later' }, '+0.25s'),
    );
  };
  const offs = [
    store.watch('player', (p) => {
      const t = p.track;
      title.textContent = t ? t.title : 'Nothing playing';
      artist.textContent = t ? t.artist : '';
      setCover(img, t && t.artwork, t ? t.title : '');
    }),
    store.watch('lyrics', (l) => (src.textContent = l && l.source && l.status !== 'loading' ? `Lyrics: ${l.source}` : '')),
    store.watch('settings', drawOffset),
  ];
  return () => {
    offs.forEach((f) => f());
    panel.destroy();
  };
}
