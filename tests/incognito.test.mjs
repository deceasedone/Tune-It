import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Stand-ins for Electron and the browser, so the real files can run here.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tune-incognito-'));
const requests = [];
const net = {
  fetch: async (url, options) => {
    requests.push({ url, options });
    return { ok: true, status: 200, json: async () => [{ id: 1, duration: 200, syncedLyrics: '[00:01.00] la' }] };
  },
};
const electronPath = require.resolve('electron');
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: { net, app: { getPath: () => dir } } };
const saved = {};
globalThis.localStorage = { getItem: (k) => saved[k] ?? null, setItem: (k, v) => (saved[k] = v) };

const incognito = require('../src/main/incognito.js');
const lyrics = require('../src/main/lyrics.js');
const store = require('../src/main/store.js');

const lyricsFile = () => {
  store.flushAll();
  const f = path.join(dir, 'lyrics-cache.json');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
};

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('incognito lyrics are found but not saved, whoever asks', async () => {
  incognito.set(true);
  const found = await lyrics.get({ title: 'Secret Song', artist: 'Someone', duration: 200 });
  assert.ok(found.synced);
  assert.ok(!/secret song/i.test(lyricsFile()));

  incognito.set(false);
  await lyrics.get({ title: 'Open Song', artist: 'Someone', duration: 200 });
  assert.match(lyricsFile(), /open song/);
  assert.ok(!/secret song/i.test(lyricsFile()), 'and it stays out once incognito ends');
});

test('a lookup started in incognito stays private if incognito ends first', async () => {
  incognito.set(true);
  const pending = lyrics.get({ title: 'Late Secret', artist: 'Someone', duration: 200 });
  incognito.set(false);
  await pending;
  assert.ok(!/late secret/i.test(lyricsFile()));
});

test('incognito requests skip the disk cache and cookies; normal ones are unchanged', async () => {
  requests.length = 0;
  incognito.set(true);
  await incognito.fetch('https://example.test/a', { headers: { accept: 'x' } });
  incognito.set(false);
  await incognito.fetch('https://example.test/b', { headers: { accept: 'x' } });
  assert.deepEqual(requests[0].options, { headers: { accept: 'x' }, cache: 'no-store', credentials: 'omit' });
  assert.deepEqual(requests[1].options, { headers: { accept: 'x' } });
});

test('song lookups never bypass incognito', () => {
  const src = path.join(import.meta.dirname, '..', 'src', 'main');
  const direct = fs.readdirSync(src).filter((f) => f.endsWith('.js') && /net\.fetch\(/.test(fs.readFileSync(path.join(src, f), 'utf8')));
  // spotify.js only signs in with it; its lookups use incognito.fetch.
  assert.deepEqual(direct.sort(), ['incognito.js', 'spotify.js']);
  assert.equal(fs.readFileSync(path.join(src, 'spotify.js'), 'utf8').match(/net\.fetch\(/g).length, 1);
});

test('songs matched to YouTube Music in incognito are not remembered', async () => {
  const { store: ui } = await import('../src/renderer/js/lib/core.js');
  const { guests } = await import('../src/renderer/js/services/guest.js');
  const { resolveToYtm } = await import('../src/renderer/js/services/resolver.js');
  const run = (text) => ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs: text.map((t) => ({ text: t })) } } });
  guests.ytm.call = async () => ({
    musicShelfRenderer: { contents: [{ musicResponsiveListItemRenderer: { flexColumns: [run(['Clocks']), run(['Coldplay', ' • ', '5:07'])], playlistItemData: { videoId: 'vid1' } } }] },
  });
  const song = (id) => ({ id, source: 'spotify', title: 'Clocks', artist: 'Coldplay', artists: ['Coldplay'], duration: 307 });

  ui.set('incognito', true);
  assert.equal((await resolveToYtm(song('spotify:secret'))).ref.videoId, 'vid1');
  ui.set('incognito', false);
  await resolveToYtm(song('spotify:open'));
  const kept = Object.keys(JSON.parse(saved['tune.resolve.v1']));
  assert.deepEqual(kept, ['spotify:open']);
});
