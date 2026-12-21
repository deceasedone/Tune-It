import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Queue } from '../src/renderer/js/player/queue.js';
import { parseLrc, lineIndexAt, lineProgress, wordTimings } from '../src/renderer/js/services/lrc.js';
import { scoreMatch, bestMatch, normalize } from '../src/renderer/js/services/match.js';
import { extractPalette, ensureContrast, contrast } from '../src/renderer/js/services/palette.js';

const require = createRequire(import.meta.url);
const { parseRange } = require('../src/main/range.js');
const { pkceChallenge, createVerifier } = require('../src/main/pkce.js');

const T = (n) => ({ id: `t${n}`, title: `Song ${n}` });

test('parseRange handles open, suffix, clamped and invalid ranges', () => {
  assert.deepEqual(parseRange('bytes=100-199', 1000), { start: 100, end: 199 });
  assert.deepEqual(parseRange('bytes=900-', 1000), { start: 900, end: 999 });
  assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999 });
  assert.deepEqual(parseRange('bytes=100-5000', 1000), { start: 100, end: 999 });
  assert.equal(parseRange('bytes=2000-', 1000), null);
  assert.equal(parseRange('items=1-2', 1000), null);
  assert.equal(parseRange('bytes=-', 1000), null);
});

test('PKCE S256 challenge equals base64url(SHA-256(verifier)) without padding', async () => {
  const v = createVerifier();
  assert.ok(v.length >= 43 && v.length <= 128);
  assert.match(v, /^[A-Za-z0-9_-]+$/);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
  assert.equal(pkceChallenge(v), Buffer.from(digest).toString('base64url'));
  assert.doesNotMatch(pkceChallenge(v), /[=+/]/);
});

test('queue: repeat modes on auto-advance', () => {
  const q = new Queue();
  q.set([T(1), T(2)], 0);
  assert.equal(q.next({ auto: true }).id, 't2');
  assert.equal(q.next({ auto: true }), null);
  q.repeat = 'all';
  assert.equal(q.next({ auto: true }).id, 't1');
  q.repeat = 'one';
  assert.equal(q.next({ auto: true }).id, 't1');
  assert.equal(q.next().id, 't2', 'manual next skips even with repeat one');
});

test('queue: shuffle keeps the current track first and restores order', () => {
  const q = new Queue();
  const list = [T(1), T(2), T(3), T(4), T(5), T(6)];
  q.set(list, 2);
  q.setShuffle(true);
  assert.equal(q.current.id, 't3');
  assert.equal(q.index, 2);
  assert.deepEqual([...q.items].map((t) => t.id).sort(), list.map((t) => t.id).sort());
  q.setShuffle(false);
  assert.deepEqual(q.items.map((t) => t.id), list.map((t) => t.id));
  assert.equal(q.current.id, 't3');
});

test('queue: insertNext, remove and move keep the index on the current track', () => {
  const q = new Queue();
  q.set([T(1), T(2), T(3)], 1);
  q.insertNext(T(9));
  assert.deepEqual(q.items.map((t) => t.id), ['t1', 't2', 't9', 't3']);
  q.remove(0);
  assert.equal(q.current.id, 't2');
  q.move(0, 2);
  assert.equal(q.current.id, 't2');
  assert.equal(q.index, 2);
  q.remove(2);
  assert.ok(q.current);
});

test('parseLrc: multi-timestamps, formats and offset', () => {
  const lines = parseLrc('[offset:+500]\n[00:01.00][00:05.50]Hello\n[00:03:25]World\n[00:07]Bye\nnot a line');
  assert.deepEqual(
    lines.map((l) => [l.time, l.text]),
    [
      [0.5, 'Hello'],
      [2.75, 'World'],
      [5, 'Hello'],
      [6.5, 'Bye'],
    ],
  );
});

test('parseLrc: enhanced word timing', () => {
  const [line] = parseLrc('[00:10.00]<00:10.00>Hel<00:10.50>lo <00:11.00>you');
  assert.equal(line.text, 'Hello you');
  assert.deepEqual(line.words.map((w) => w.text), ['Hel', 'lo ', 'you']);
  assert.equal(line.words[1].time, 10.5);
});

test('lineIndexAt and lineProgress', () => {
  const lines = parseLrc('[00:01.00]a\n[00:04.00]bb\n[00:09.00]c');
  assert.equal(lineIndexAt(lines, 0.5), -1);
  assert.equal(lineIndexAt(lines, 1), 0);
  assert.equal(lineIndexAt(lines, 8.99), 1);
  assert.equal(lineIndexAt(lines, 100), 2);
  assert.equal(lineProgress(lines, 0, 1), 0);
  assert.ok(lineProgress(lines, 0, 1.6) > 0.4);
  assert.equal(lineProgress(lines, 0, 3.9), 1);
});

test('wordTimings uses real word times, else spreads by length within the line', () => {
  const real = wordTimings(parseLrc('[00:10.00]<00:10.00>Hel<00:10.50>lo <00:11.00>you\n[00:13.00]x'), 0);
  assert.deepEqual(real.map((w) => [w.text, w.start, w.end]), [['Hel', 10, 10.5], ['lo', 10.5, 11], ['you', 11, 12]]);
  const lines = parseLrc('[00:01.00]a long word\n[00:09.00]next');
  const est = wordTimings(lines, 0);
  assert.deepEqual(est.map((w) => w.text), ['a', 'long', 'word']);
  assert.equal(est[0].start, 1);
  assert.ok(est[1].end - est[1].start > est[0].end - est[0].start, 'longer words get more time');
  assert.ok(est[2].end <= 9, 'never runs into the next line');
  assert.deepEqual(wordTimings(lines, 5), []);
});

test('scoreMatch prefers the same recording and rejects other versions', () => {
  const target = { title: 'Blinding Lights', artist: 'The Weeknd', duration: 200 };
  const good = { title: 'Blinding Lights', artist: 'The Weeknd', duration: 201 };
  const live = { title: 'Blinding Lights (Live)', artist: 'The Weeknd', duration: 230 };
  const karaoke = { title: 'Blinding Lights (Karaoke Version)', artist: 'Sing King', duration: 200 };
  assert.ok(scoreMatch(target, good) > 0.9);
  assert.ok(scoreMatch(target, live) < scoreMatch(target, good) - 0.3);
  assert.equal(bestMatch(target, [karaoke, live, good]).track, good);
  assert.equal(bestMatch(target, [karaoke]), null);
  assert.equal(normalize('Song (feat. X) - 2011 Remaster'), 'song');
});

test('extractPalette gives readable accents on a dark base', () => {
  const px = [];
  for (let i = 0; i < 400; i++) px.push(...(i < 300 ? [20, 30, 120, 255] : [240, 60, 40, 255]));
  const p = extractPalette(new Uint8ClampedArray(px));
  assert.ok(p);
  assert.ok(contrast(p.accent, p.base) >= 4.5, 'accent readable on base');
  assert.ok(contrast(p.accent2, p.base) >= 3);
  const [r, , b] = p.accent;
  assert.ok(r > b, 'accent leans to the saturated red, not the dull blue');
});

test('extractPalette survives a flat grey cover', () => {
  const px = new Uint8ClampedArray(4 * 100).fill(128);
  const p = extractPalette(px);
  assert.ok(contrast(p.accent, p.base) >= 4.5);
});

test('ensureContrast lightens on dark and darkens on light', () => {
  assert.ok(contrast(ensureContrast([40, 40, 60], [10, 10, 10]), [10, 10, 10]) >= 4.5);
  assert.ok(contrast(ensureContrast([220, 220, 200], [250, 250, 250]), [250, 250, 250]) >= 4.5);
});
