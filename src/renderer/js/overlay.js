/**
 * Desktop overlay page: a transparent, click-through window over the whole screen.
 * Draws the music-synced edge glow and word-by-word lyrics for whatever is playing,
 * in Tune it or any other app (Spotify, browser…) via Windows media controls.
 */
import { store, ticker } from './lib/core.js';
import { proxied } from './lib/dom.js';
import { loadSettings, settings, replaceSettings, FONTS, wavesOf } from './settings.js';
import * as analysis from './player/analysis.js';
import { Visualizer } from './viz/visualizer.js';
import { paletteFromImage } from './services/palette.js';
import { parseLrc } from './services/lrc.js';
import { LyricOverlay } from './ui/lyric-overlay.js';

window.__tuneOverlay = true;
const primary = new URLSearchParams(location.search).get('primary') === '1';

let np = null;
let key = null;
let lyricToken = 0;
let paletteToken = 0;
let lyrics;
// Set by the main process while Tune it itself shows lyrics or edge waves, so they don't double up.
let suppress = { lyrics: false, glow: false };
const glowOn = () => wavesOf(settings) === 'screen';

const hexRgb = (hex) => {
  const n = parseInt(String(hex || '#ffffff').replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

function position() {
  if (!np) return 0;
  let t = np.position || 0;
  if (np.playing) t += (Date.now() - (np.positionAt || Date.now())) / 1000;
  return np.duration ? Math.min(t, np.duration) : t;
}

function setPalette(rgbs) {
  const [a, b, c] = rgbs;
  store.set('palette', { accentRgb: a, accent2Rgb: b || a, accent3Rgb: c || b || a });
  document.documentElement.style.setProperty('--c1', a.join(','));
  document.documentElement.style.setProperty('--c2', (b || a).join(','));
}

async function refreshPalette() {
  const my = ++paletteToken;
  const o = settings.overlay;
  if (o.color === 'custom' || !np || !np.artwork) return setPalette(o.colors.map(hexRgb));
  const { palette } = await paletteFromImage(proxied(np.artwork));
  if (my !== paletteToken) return;
  if (palette) setPalette([palette.accent, palette.accent2, palette.accent3]);
  else setPalette(o.colors.map(hexRgb));
}

async function refreshLyrics() {
  const my = ++lyricToken;
  lyrics.setLines([]);
  if (!np || !settings.overlay.lyrics || !primary) return;
  let r = null;
  try {
    r = await window.tune.invoke('lyrics:get', { title: np.title, artist: np.artist, album: np.album, duration: np.duration });
  } catch {
    r = null;
  }
  if (my !== lyricToken) return;
  lyrics.setLines(r && r.synced ? parseLrc(r.synced) : []);
}

function setNp(next) {
  np = next;
  analysis.setPlaying(!!(np && np.playing));
  const k = np ? np.key || `${np.title}|${np.artist}` : null;
  if (k !== key) {
    key = k;
    lyrics.setArtwork(np && np.artwork, np && np.title);
    refreshLyrics();
    refreshPalette();
  } else if (np && np.artwork) {
    // Thumbnails from other apps can arrive a moment after the title.
    lyrics.setArtwork(np.artwork, np.title);
    refreshPalette();
  }
}

function applyConfig() {
  const o = settings.overlay;
  lyrics.configure({ style: o.lyricStyle, pos: o.lyricPos, size: o.lyricSize, font: FONTS[o.lyricFont] || FONTS.bricolage, nextLine: o.nextLine });
  analysis.setMode(glowOn() && !suppress.glow ? 'system' : 'none');
}

async function boot() {
  await loadSettings();
  // It covers the whole screen, so every frame counts.
  ticker.maxFps = (await window.tune.invoke('app:info')).lowMemory ? 24 : 48;
  lyrics = new LyricOverlay(document.getElementById('lyrics'));
  applyConfig();
  setPalette(settings.overlay.colors.map(hexRgb));

  const viz = new Visualizer(document.getElementById('glow'), {
    getLayers: () => [{ slot: 'edge', mode: glowOn() && !suppress.glow && np && np.playing ? 'edge' : 'none', style: settings.overlay.glowStyle }],
    intensity: () => settings.overlay.intensity,
    speed: () => settings.overlay.speed,
    colorMode: () => 'palette',
    maxDpr: 1,
  });
  viz.start();
  ticker.add((now, dt) => analysis.update(now, dt));
  ticker.add(() => lyrics.tick(position(), settings.overlay.lyrics && primary && !!np && !suppress.lyrics));

  window.tune.on('np:state', setNp);
  window.tune.on('overlay:suppress', (s) => {
    suppress = s || { lyrics: false, glow: false };
    applyConfig();
  });
  window.tune.on('settings:changed', (s) => {
    const before = JSON.stringify([settings.overlay.lyrics, settings.overlay.color, settings.overlay.colors]);
    replaceSettings(s);
    applyConfig();
    if (JSON.stringify([settings.overlay.lyrics, settings.overlay.color, settings.overlay.colors]) !== before) {
      refreshLyrics();
      refreshPalette();
    }
  });
  setNp(await window.tune.invoke('np:get'));
}

boot();
