/**
 * Play queue. `items` is always the real play order; shuffle reorders the tracks
 * after the current one and remembers the original order so it can be restored.
 */
export class Queue {
  constructor() {
    this.items = [];
    this.index = -1;
    this.shuffle = false;
    this.repeat = 'off'; // 'off' | 'all' | 'one'
    this._original = null;
  }

  get current() {
    return this.items[this.index] || null;
  }

  get upcoming() {
    return this.items.slice(this.index + 1);
  }

  set(tracks, startIndex = 0) {
    this.items = tracks.slice();
    this.index = tracks.length ? Math.max(0, Math.min(startIndex, tracks.length - 1)) : -1;
    this._original = null;
    if (this.shuffle) this._shuffleAfterCurrent();
    return this.current;
  }

  /** Advance. `auto` is true when the previous track ended on its own. */
  next({ auto = false } = {}) {
    if (!this.items.length) return null;
    if (auto && this.repeat === 'one') return this.current;
    if (this.index < this.items.length - 1) {
      this.index += 1;
      return this.current;
    }
    if (this.repeat === 'all') {
      this.index = 0;
      return this.current;
    }
    return null;
  }

  prev() {
    if (!this.items.length) return null;
    if (this.index > 0) this.index -= 1;
    else if (this.repeat === 'all') this.index = this.items.length - 1;
    return this.current;
  }

  jump(i) {
    if (i < 0 || i >= this.items.length) return null;
    this.index = i;
    return this.current;
  }

  add(tracks) {
    const list = Array.isArray(tracks) ? tracks : [tracks];
    this.items.push(...list);
    if (this._original) this._original.push(...list);
    if (this.index < 0 && this.items.length) this.index = 0;
  }

  insertNext(tracks) {
    const list = Array.isArray(tracks) ? tracks : [tracks];
    this.items.splice(this.index + 1, 0, ...list);
    if (this._original) this._original.push(...list);
    if (this.index < 0 && this.items.length) this.index = 0;
  }

  remove(i) {
    if (i < 0 || i >= this.items.length) return;
    const [removed] = this.items.splice(i, 1);
    if (this._original) this._original = this._original.filter((t) => t !== removed);
    if (i < this.index) this.index -= 1;
    else if (i === this.index && this.index >= this.items.length) this.index = this.items.length - 1;
  }

  move(from, to) {
    if (from === to || from < 0 || to < 0 || from >= this.items.length || to >= this.items.length) return;
    const cur = this.current;
    const [t] = this.items.splice(from, 1);
    this.items.splice(to, 0, t);
    this.index = this.items.indexOf(cur);
  }

  clearUpcoming() {
    const removed = this.items.splice(this.index + 1);
    if (this._original) this._original = this._original.filter((t) => !removed.includes(t));
  }

  setShuffle(on) {
    if (on === this.shuffle) return;
    this.shuffle = on;
    if (on) this._shuffleAfterCurrent();
    else if (this._original) {
      const cur = this.current;
      this.items = this._original;
      this._original = null;
      this.index = Math.max(0, this.items.indexOf(cur));
    }
  }

  cycleRepeat() {
    this.repeat = this.repeat === 'off' ? 'all' : this.repeat === 'all' ? 'one' : 'off';
    return this.repeat;
  }

  _shuffleAfterCurrent(rand = Math.random) {
    this._original = this.items.slice();
    const head = this.items.slice(0, this.index + 1);
    const tail = this.items.slice(this.index + 1);
    for (let i = tail.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [tail[i], tail[j]] = [tail[j], tail[i]];
    }
    this.items = head.concat(tail);
  }
}
