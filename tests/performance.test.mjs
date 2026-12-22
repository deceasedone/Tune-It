import test from 'node:test';
import assert from 'node:assert/strict';
import { paceFor } from '../src/renderer/js/lib/core.js';
import { sized } from '../src/renderer/js/lib/dom.js';
import { canClose, IDLE_MS } from '../src/renderer/js/services/idle-rule.js';

const fps = (hz, max) => Math.round(hz / paceFor(hz, max));

test('drawing is paced to about 60 a second on fast screens, and left alone on normal ones', () => {
  assert.equal(fps(60, 60), 60);
  assert.equal(fps(75, 60), 75);
  assert.equal(fps(120, 60), 60);
  assert.equal(fps(144, 60), 48);
  assert.equal(fps(240, 60), 60);
  for (const hz of [60, 75, 90, 100, 120, 144, 165, 240, 360]) assert.ok(fps(hz, 60) >= 40 && fps(hz, 60) <= 78, `${hz} Hz → ${fps(hz, 60)}`);
});

test('drawing is about half that in the background', () => {
  assert.equal(fps(60, 30), 30);
  assert.equal(fps(144, 30), 29);
});

test('covers are asked for near the size they are shown', () => {
  const url = 'https://yt3.googleusercontent.com/abc-DEF_1=w544-h544-l90-rj';
  globalThis.devicePixelRatio = 1.25;
  assert.equal(sized(url, 48), 'https://yt3.googleusercontent.com/abc-DEF_1=w60-h60-l90-rj');
  assert.equal(sized(url, 180), 'https://yt3.googleusercontent.com/abc-DEF_1=w226-h226-l90-rj');
  assert.equal(sized(url, 500), url, 'never larger than the original');
  assert.equal(sized(url, 0), url, 'no size: the original');
});

test('covers that are small already, not square, or from elsewhere are left alone', () => {
  globalThis.devicePixelRatio = 1;
  for (const url of [
    'https://lh3.googleusercontent.com/x=w60-h60-l90-rj',
    'https://lh3.googleusercontent.com/x=w1200-h480-p-l90-rj',
    'https://i.scdn.co/image/ab67616d00001e02aaaaaaaaaaaaaaaaaaaaaaaa',
    'https://evil.example/googleusercontent.com/x=w544-h544',
    'tune://app/__cover/a.jpg',
    '',
  ]) assert.equal(sized(url, 48), url);
});

const idle = { created: true, ready: true, pending: 0, onScreen: false, engine: 'ytm', snap: null, idleFor: IDLE_MS + 1 };

test('the Spotify page closes once nothing needs it', () => {
  assert.equal(canClose(idle), true);
  assert.equal(canClose({ ...idle, snap: { playing: true, title: '' } }), true, 'a silent video is not a song');
});

test('the Spotify page stays open while it is in use', () => {
  for (const change of [{ idleFor: 1000 }, { pending: 1 }, { onScreen: true }, { ready: false }, { created: false }, { engine: 'spotifyWeb' }, { snap: { playing: true, title: 'Clocks' } }]) {
    assert.equal(canClose({ ...idle, ...change }), false, JSON.stringify(change));
  }
});
