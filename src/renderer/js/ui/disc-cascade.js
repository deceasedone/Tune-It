/**
 * Disc cascade: a row of albums shown as printed CDs on a slanted line that climbs toward you.
 * The chosen disc sits in the middle; earlier ones shrink away down to the left, the next one looms
 * large up to the right. Moving through them, the line slides, every disc rolls like a wheel and
 * swings into its new pose a beat behind. Two springs drive it: a stiff one for the slide and a
 * looser one for depth, turn and roll. Drag, flick, sideways swipe, arrow keys and the shelf
 * arrows all just move the target. Frames are only drawn while something is moving.
 *
 * Inspired by the "Disc Cascade Carousel" design (21st.dev); written for Tune it from scratch.
 */
import { h, setCover } from '../lib/dom.js';

export const POSE = { spacing: 1.02, rise: 0.24, depth: 0.42, yaw: 22, fan: -10, tilt: -6, roll: 110 };

/** A disc's pose. dx: distance from the sliding line; d: distance from the trailing (swing) spring. */
export function discPose(dx, d, c = POSE) {
  return {
    x: dx * c.spacing,
    y: -dx * c.rise,
    // Discs coming toward you stop approaching a couple of steps out, so perspective can't explode.
    z: Math.min(d, 2.2) * c.depth,
    yaw: c.yaw + d * c.fan,
    roll: d * c.roll,
    zIndex: 100 + Math.round(d * 10),
    opacity: d < -2.5 ? Math.max(0, 1 - (-d - 2.5) / 1.2) : 1,
    hidden: dx < -4 || dx > 2.8,
  };
}

/** Past either end the line follows a drag at a third of the speed. */
export const rubber = (pos, n) => (pos < 0 ? pos / 3 : pos > n - 1 ? n - 1 + (pos - (n - 1)) / 3 : pos);

/** Where a released drag settles: about a fifth of a second of the flick, at most three discs on. */
export function releaseTarget(pos, velocity, n) {
  const here = Math.round(pos);
  const t = Math.min(Math.max(Math.round(pos + velocity * 0.2), here - 3), here + 3);
  return Math.min(Math.max(t, 0), n - 1);
}

/** One damped-spring step, sub-stepped so a long frame can't blow it up. Returns [x, v]. */
export function springStep(x, v, target, omega, zeta, dt) {
  const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
  const k = dt / steps;
  for (let i = 0; i < steps; i++) {
    v += (-omega * omega * (x - target) - 2 * zeta * omega * v) * k;
    x += v * k;
  }
  return [x, v];
}

const OMEGA = (2 * Math.PI) / 0.9;
const ZETA_SLIDE = 0.89;
const ZETA_SWING = 0.78;

/**
 * Build a disc cascade for `items` ({ title, subtitle, artwork, go }) inside `host`.
 * Returns { el, move(dir), destroy() }.
 */
export function makeDiscs(items, { start = Math.min(1, items.length - 1) } = {}) {
  const n = items.length;
  const title = h('div', { class: 'dz-title' });
  const sub = h('div', { class: 'dz-sub' });
  const count = h('div', { class: 'dz-count' });
  const info = h('div', { class: 'dz-info', 'aria-live': 'polite' }, title, sub, count);
  const stage = h('div', { class: 'dz-stage' });
  const el = h('div', { class: 'dz', tabindex: 0, role: 'region', 'aria-roledescription': 'carousel', 'aria-label': 'Albums as discs' }, info, stage, h('div', { class: 'dz-hint', 'aria-hidden': 'true' }, 'Drag, swipe or use ← →'));

  const slides = items.map((it, i) => {
    const img = h('img', { alt: '', draggable: false, loading: 'lazy', decoding: 'async' });
    setCover(img, it.artwork, it.title, { disc: true });
    const roll = h('span', { class: 'dz-roll' }, h('span', { class: 'dz-idle' }, img));
    const btn = h(
      'button',
      { type: 'button', class: 'dz-slide', tabindex: -1, 'aria-label': `${i + 1} of ${n}: ${it.title}` },
      h('span', { class: 'dz-tilt' }, h('span', { class: 'dz-shade' }), h('span', { class: 'dz-edge' }), h('span', { class: 'dz-disc' }, roll, h('span', { class: 'dz-hub' }), h('span', { class: 'dz-sheen' }))),
    );
    btn._roll = roll;
    btn.addEventListener('click', () => {
      if (dragged) return;
      if (i === active) it.go && it.go();
      else goTo(i);
    });
    stage.append(btn);
    return btn;
  });

  let a = start; // sliding line
  let va = 0;
  let b = start; // trailing swing
  let vb = 0;
  let target = start;
  let active = -1;
  let raf = 0;
  let last = 0;
  let drag = null;
  let dragged = false;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const paint = () => {
    for (let i = 0; i < n; i++) {
      const p = discPose(i - a, i - b);
      const s = slides[i];
      s.style.transform = `translate3d(calc(${p.x.toFixed(4)} * var(--dz-s)), calc(${p.y.toFixed(4)} * var(--dz-s)), calc(${p.z.toFixed(4)} * var(--dz-s))) rotateZ(${POSE.tilt}deg) rotateY(${p.yaw.toFixed(2)}deg) rotateX(8deg)`;
      s.style.zIndex = String(p.zIndex);
      s.style.opacity = p.opacity < 1 ? p.opacity.toFixed(3) : '';
      s.style.visibility = p.hidden || p.opacity <= 0 ? 'hidden' : '';
      s._roll.style.transform = `rotate(${p.roll.toFixed(1)}deg)`;
    }
  };

  const showActive = () => {
    const i = Math.min(Math.max(Math.round(drag ? a : target), 0), n - 1);
    if (i === active) return;
    if (slides[active]) slides[active].classList.remove('on');
    active = i;
    slides[i].classList.add('on');
    title.textContent = items[i].title || '';
    sub.textContent = items[i].subtitle || '';
    count.textContent = `${String(i + 1).padStart(2, '0')} / ${String(n).padStart(2, '0')}`;
    info.classList.remove('in');
    void info.offsetWidth;
    info.classList.add('in');
  };

  const frame = (now) => {
    const dt = Math.min((now - (last || now)) / 1000, 1 / 20);
    last = now;
    if (reduced && !drag) {
      a = b = target;
      va = vb = 0;
    } else {
      if (!drag) [a, va] = springStep(a, va, target, OMEGA, ZETA_SLIDE, dt);
      [b, vb] = springStep(b, vb, a, OMEGA * 1.05, ZETA_SWING, dt);
    }
    paint();
    const settled = !drag && Math.abs(a - target) < 1e-3 && Math.abs(va) < 1e-2 && Math.abs(b - a) < 1e-3 && Math.abs(vb) < 1e-2;
    if (settled) {
      a = b = target;
      va = vb = 0;
      paint();
      raf = 0;
      last = 0;
      return;
    }
    raf = requestAnimationFrame(frame);
  };
  const kick = () => {
    if (!raf) raf = requestAnimationFrame(frame);
  };
  const setTarget = (t) => {
    target = Math.min(Math.max(t, 0), n - 1);
    showActive();
    kick();
  };
  const goTo = (i) => setTarget(i);
  const move = (dir) => setTarget(Math.round(target) + dir);

  // drag and flick
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    drag = { id: e.pointerId, x0: e.clientX, pos0: a, moved: false, samples: [{ t: e.timeStamp, x: e.clientX }] };
    dragged = false;
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x0;
    if (!drag.moved) {
      if (Math.abs(dx) < 6) return;
      drag.moved = true;
      drag.x0 = e.clientX;
      drag.pos0 = a;
      va = 0;
      el.setPointerCapture(e.pointerId);
      el.classList.add('dragging');
    }
    const size = stage.offsetWidth || 220;
    a = rubber(drag.pos0 - (e.clientX - drag.x0) / (size * POSE.spacing), n);
    drag.samples.push({ t: e.timeStamp, x: e.clientX });
    if (drag.samples.length > 6) drag.samples.shift();
    showActive();
    kick();
  });
  const release = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const d = drag;
    drag = null;
    el.classList.remove('dragging');
    if (!d.moved) return;
    dragged = true;
    setTimeout(() => (dragged = false), 0);
    const first = d.samples[0];
    const lastS = d.samples[d.samples.length - 1];
    const ms = Math.max(lastS.t - first.t, 1);
    const size = stage.offsetWidth || 220;
    const v = e.type === 'pointercancel' ? 0 : (-(lastS.x - first.x) / ms / (size * POSE.spacing)) * 1000;
    va = v;
    setTarget(releaseTarget(a, v, n));
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);

  // sideways trackpad swipes (or Shift + wheel); a plain wheel still scrolls the page
  let wheel = 0;
  let wheelAt = 0;
  let stepAt = 0;
  el.addEventListener(
    'wheel',
    (e) => {
      const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
      if (!dx) return;
      e.preventDefault();
      const now = performance.now();
      if (now - wheelAt > 160) wheel = 0;
      wheelAt = now;
      wheel += dx;
      if (Math.abs(wheel) > 50 && now - stepAt > 300) {
        move(Math.sign(wheel));
        wheel = 0;
        stepAt = now;
      }
    },
    { passive: false },
  );
  el.addEventListener('keydown', (e) => {
    const k = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (k) {
      e.preventDefault();
      move(k);
    } else if (e.key === 'Home') goTo(0);
    else if (e.key === 'End') goTo(n - 1);
    else if (e.key === 'Enter' && items[active]) items[active].go && items[active].go();
  });
  // the glint follows the mouse
  el.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || (drag && drag.moved)) return;
    const r = stage.getBoundingClientRect();
    el.style.setProperty('--dz-px', Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / r.width)).toFixed(3));
    el.style.setProperty('--dz-py', Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / r.height)).toFixed(3));
  });

  showActive();
  paint();
  return {
    el,
    move,
    destroy() {
      cancelAnimationFrame(raf);
      el.remove();
    },
  };
}
