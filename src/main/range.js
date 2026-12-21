'use strict';

/**
 * Parse a single HTTP Range header ("bytes=a-b", "bytes=a-", "bytes=-n").
 * Returns inclusive { start, end } clamped to the file, or null when unsatisfiable.
 */
function parseRange(header, size) {
  if (!header || !Number.isFinite(size) || size <= 0) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m) return null;
  const [, a, b] = m;
  if (a === '' && b === '') return null;
  let start;
  let end;
  if (a === '') {
    const n = parseInt(b, 10);
    if (!n) return null;
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = parseInt(a, 10);
    end = b === '' ? size - 1 : Math.min(parseInt(b, 10), size - 1);
  }
  if (start > end || start >= size) return null;
  return { start, end };
}

module.exports = { parseRange };
