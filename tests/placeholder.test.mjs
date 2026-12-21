import test from 'node:test';
import assert from 'node:assert/strict';
import { placeholder } from '../src/renderer/js/lib/placeholder.js';

const svg = (uri) => decodeURIComponent(uri.replace('data:image/svg+xml,', ''));
const titles = ['Tum Hi Ho', 'Starboy', 'Clocks', 'Ye Tune Kya Kiya', 'Kesariya', 'Shape of You', 'Heat Waves', 'Zeher', 'Ranjha', 'Attention', 'Espresso', 'Company'];

test('a song always gets the same placeholder, and a list gets a mix', () => {
  assert.equal(placeholder('Tum Hi Ho'), placeholder(' tum hi ho '));
  assert.ok(new Set(titles.map((t) => placeholder(t))).size >= 4);
});

test('placeholders are complete images in white, with or without a title', () => {
  for (const uri of [placeholder(), placeholder(null), ...titles.map((t) => placeholder(t))]) {
    assert.match(uri, /^data:image\/svg\+xml,/);
    assert.match(svg(uri), /^<svg [^>]*viewBox="0 0 96 96">.*<path .*<\/svg>$/);
    assert.ok(!/currentColor|undefined|NaN/.test(svg(uri)));
  }
});

test('disc placeholders ring the hole with six icons', () => {
  assert.equal(svg(placeholder('Clocks', { disc: true })).match(/rotate\(/g).length, 6);
  assert.notEqual(placeholder('Clocks', { disc: true }), placeholder('Clocks'));
});
