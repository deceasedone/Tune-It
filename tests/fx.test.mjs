import test from 'node:test';
import assert from 'node:assert/strict';
import { wordState, lensScale, lensLayout, EFFECTS, LONG_WORD } from '../src/renderer/js/ui/lyric-fx.js';

test('wordState walks a word from todo through now to sung', () => {
  const w = { text: 'hello', start: 10, end: 12 };
  assert.deepEqual(wordState(w, 9.9), { state: 'todo', p: 0 });
  assert.deepEqual(wordState(w, 11), { state: 'now', p: 0.5 });
  assert.deepEqual(wordState(w, 12), { state: 'sung', p: 1 });
});

test('wordState never divides by a zero-length word', () => {
  const r = wordState({ text: 'a', start: 5, end: 5.01 }, 5.005);
  assert.equal(r.state, 'now');
  assert.ok(r.p >= 0 && r.p <= 1);
});

test('lens magnifies the sung word most and leaves far words alone', () => {
  assert.ok(lensScale(2, 2.5) > lensScale(1, 2.5));
  assert.equal(lensScale(0, 6), 1);
  assert.ok(lensScale(2, 2.5) <= 1.42 + 1e-9);
});

test('every effect has a label and held words are under a second', () => {
  assert.ok(EFFECTS.length >= 6 && EFFECTS.every(([id, label]) => id && label));
  assert.ok(LONG_WORD > 0 && LONG_WORD < 1.5);
});

test('lens slides neighbours aside so magnified words never overlap', () => {
  // Three words on one row, 100px wide with 10px gaps, plus one word on the next row.
  const boxes = [{ w: 100, top: 0, left: 0 }, { w: 100, top: 0, left: 110 }, { w: 100, top: 0, left: 220 }, { w: 100, top: 40, left: 0 }];
  const edges = ({ scales, shifts }) =>
    boxes.map((b, k) => {
      const c = b.left + b.w / 2 + shifts[k];
      return [c - (b.w * scales[k]) / 2, c + (b.w * scales[k]) / 2];
    });
  for (const center of [false, true]) {
    const e = edges(lensLayout(boxes, 1.5, { center }));
    assert.ok(e[1][0] - e[0][1] >= 10 - 1e-9, 'gap kept between words 0 and 1');
    assert.ok(e[2][0] - e[1][1] >= 10 - 1e-9, 'gap kept between words 1 and 2');
  }
  const left = lensLayout(boxes, 1.5);
  assert.ok(Math.abs(left.shifts[0] - (left.scales[0] - 1) * 50) < 1e-9, 'left-aligned rows keep their left edge');
  assert.ok(left.scales[1] > 1.3, 'the sung word is magnified when there is room');
});

test('lens magnifies less when a row has no room to grow', () => {
  const boxes = [{ w: 100, top: 0, left: 0 }, { w: 100, top: 0, left: 110 }, { w: 100, top: 0, left: 220 }];
  const tight = lensLayout(boxes, 1.5, { bounds: { left: 0, right: 340 } }); // 20px to spare
  const e = boxes.map((b, k) => b.left + b.w / 2 + tight.shifts[k] + (b.w * tight.scales[k]) / 2);
  assert.ok(Math.max(...e) <= 340 + 1e-9, 'stays inside the container');
  assert.ok(tight.scales[1] > 1, 'still magnifies a little');
  const none = lensLayout(boxes, 1.5, { bounds: { left: 0, right: 320 } });
  assert.ok(none.scales.every((x) => Math.abs(x - 1) < 1e-9), 'a full row is left as it is');
});

test('disc cascade poses: chosen disc centred, neighbours climb and recede, far ones hidden', async () => {
  const { discPose, rubber, releaseTarget, springStep, POSE } = await import('../src/renderer/js/ui/disc-cascade.js');
  const mid = discPose(0, 0);
  assert.equal(mid.x, 0);
  assert.equal(mid.yaw, POSE.yaw);
  const next = discPose(1, 1);
  assert.ok(next.x > 0 && next.y < 0 && next.z > 0, 'the next disc is right, higher and nearer');
  assert.ok(next.zIndex > mid.zIndex);
  assert.ok(discPose(5, 5).hidden && discPose(-5, -5).hidden);
  assert.ok(discPose(3, 3).z === discPose(9, 9).z, 'approach is capped');
  assert.equal(rubber(-3, 10), -1);
  assert.equal(rubber(4, 10), 4);
  assert.equal(releaseTarget(4.4, 0, 10), 4);
  assert.equal(releaseTarget(4.4, 100, 10), 7, 'a flick moves at most three discs');
  assert.equal(releaseTarget(0.2, -50, 10), 0);
  let x = 0;
  let v = 0;
  for (let i = 0; i < 240; i++) [x, v] = springStep(x, v, 1, (2 * Math.PI) / 0.9, 0.89, 1 / 60);
  assert.ok(Math.abs(x - 1) < 1e-3, 'the spring settles on its target');
});
