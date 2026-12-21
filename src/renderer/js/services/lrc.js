/**
 * LRC parsing and lookup. Supports multiple timestamps per line, [offset:±ms],
 * [mm:ss.xx] / [mm:ss:xx] / [mm:ss], and enhanced word timing <mm:ss.xx>.
 */
const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;

const toSec = (m, s, frac) => {
  let f = 0;
  if (frac) f = frac.length === 3 ? +frac / 1000 : frac.length === 2 ? +frac / 100 : +frac / 10;
  return +m * 60 + +s + f;
};

export function parseLrc(text) {
  const lines = [];
  let offset = 0;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const off = /^\[offset:\s*([+-]?\d+)\s*\]/i.exec(raw);
    if (off) {
      offset = +off[1] / 1000;
      continue;
    }
    const stamps = [];
    let m;
    STAMP.lastIndex = 0;
    let last = 0;
    while ((m = STAMP.exec(raw)) && m.index === last) {
      stamps.push(toSec(m[1], m[2], m[3]));
      last = STAMP.lastIndex;
    }
    if (!stamps.length) continue;
    const body = raw.slice(last);
    let words = null;
    if (WORD.test(body)) {
      words = [];
      WORD.lastIndex = 0;
      const parts = body.split(WORD);
      // split() with 3 capture groups yields: text, m, s, frac, text, …
      for (let i = 1; i < parts.length; i += 4) {
        const t = toSec(parts[i], parts[i + 1], parts[i + 2]);
        const w = parts[i + 3] || '';
        if (w) words.push({ time: t, text: w });
      }
      if (parts[0].trim()) words.unshift({ time: stamps[0], text: parts[0] });
    }
    WORD.lastIndex = 0;
    const clean = body.replace(WORD, '').trim();
    for (const t of stamps) lines.push({ time: t, text: clean, words: words ? words.map((w) => ({ ...w })) : null });
  }
  lines.sort((a, b) => a.time - b.time);
  if (offset) {
    // Positive offset means lyrics should appear earlier.
    for (const l of lines) {
      l.time = Math.max(0, l.time - offset);
      if (l.words) for (const w of l.words) w.time = Math.max(0, w.time - offset);
    }
  }
  return lines;
}

/** Index of the last line whose time <= t, or -1 before the first line. */
export function lineIndexAt(lines, t) {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/**
 * Per-word { text, start, end } for line i. Uses real word timing when the LRC has it,
 * otherwise spreads the line's estimated sung time over its words by length.
 */
export function wordTimings(lines, i) {
  const line = lines[i];
  if (!line) return [];
  const next = lines[i + 1] ? lines[i + 1].time : line.time + 5;
  if (line.words && line.words.length) {
    return line.words
      .filter((w) => w.text.trim())
      .map((w, k, arr) => ({ text: w.text.trim(), start: w.time, end: k + 1 < arr.length ? arr[k + 1].time : Math.min(next, w.time + 1) }));
  }
  const words = line.text.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const sung = Math.min(next - line.time, Math.max(1.2, line.text.length * 0.065 + 0.8));
  const total = words.reduce((n, w) => n + w.length + 1, 0);
  let t = line.time;
  return words.map((w) => {
    const d = (sung * (w.length + 1)) / total;
    const r = { text: w, start: t, end: t + d };
    t += d;
    return r;
  });
}

/** Fraction 0..1 of how far the singer is through line i (estimated when no word timing). */
export function lineProgress(lines, i, t) {
  const line = lines[i];
  if (!line) return 0;
  if (line.words && line.words.length) {
    const words = line.words;
    const total = words.reduce((n, w) => n + w.text.length, 0) || 1;
    let done = 0;
    for (let k = 0; k < words.length; k++) {
      const w = words[k];
      const end = k + 1 < words.length ? words[k + 1].time : lines[i + 1] ? lines[i + 1].time : w.time + 0.6;
      if (t >= end) done += w.text.length;
      else if (t >= w.time) {
        done += w.text.length * Math.min(1, (t - w.time) / Math.max(0.05, end - w.time));
        break;
      } else break;
    }
    return Math.min(1, done / total);
  }
  const next = lines[i + 1] ? lines[i + 1].time : line.time + 5;
  const sung = Math.max(1.2, line.text.length * 0.065 + 0.8);
  const dur = Math.min(next - line.time, sung);
  return dur > 0 ? Math.max(0, Math.min(1, (t - line.time) / dur)) : 1;
}
