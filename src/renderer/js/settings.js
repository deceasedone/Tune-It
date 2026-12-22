import { store, debounce } from './lib/core.js';

export const EQ_BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'bass boost': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  'bass & treble': [5, 4, 2, 0, -1, -1, 0, 2, 4, 5],
  vocal: [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1],
  treble: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  loudness: [5, 3, 0, -1, -2, -1, 0, 2, 4, 3],
  electronic: [5, 4, 1, 0, -2, 1, 0, 1, 4, 5],
  acoustic: [3, 3, 2, 1, 1, 1, 2, 2, 2, 1],
  rock: [4, 3, -1, -2, -1, 1, 3, 4, 4, 4],
  'lo-fi night': [3, 2, 1, 0, -1, -2, -3, -4, -5, -6],
};

const VERSION = 4;

/** Where the music-synced waves are drawn: around the whole screen, around the app window, or nowhere. */
export const wavesOf = (s) => (s && s.waves) || (s && s.overlay && s.overlay.glow ? 'screen' : 'app');

export const DEFAULTS = {
  v: VERSION,
  theme: 'dark',
  accentMode: 'cover',
  accentColor: '#FFB547',
  displayFont: 'bricolage',
  uiFont: 'system',
  corners: 'soft',
  themePreset: 'cover',
  waves: 'app',
  background: { style: 'fluid', dim: 0.5, motion: 1 },
  viz: {
    sensitivity: 1,
    smoothing: 0.7,
    color: 'palette',
    customColor: '#7CE0FF',
    glow: 0.7,
    density: 1,
    thickness: 1,
    loopback: true,
    ytmTap: true,
    app: { edge: 'edge', edgeStyle: 'wave', back: 'none' },
    immersive: { edge: 'edge', edgeStyle: 'wave', center: 'none', back: 'none' },
  },
  lyrics: { size: 1, align: 'left', blur: true, effect: 'fill', colors: 'theme', offset: 0 },
  home: { hidePodcasts: false, source: 'mix' }, // source: where "For you" comes from (mix | ytm | spotify)
  immersive: { open: 'window', layout: 'split', cover: 'rounded', coverSize: 1, clock: false, autohide: 3, beatPulse: true, spin: true },
  playback: {
    volume: 0.8,
    autoplay: true,
    eq: { on: false, preset: 'flat', gains: EQ_PRESETS.flat.slice(), preamp: 0 },
    previews: false,
  },
  // Main service: where songs play and what Home and search start with (ytm | spotify | hybrid).
  service: 'hybrid',
  overlay: {
    glow: false,
    glowStyle: 'wave',
    intensity: 1,
    speed: 1,
    lyrics: false,
    lyricStyle: 'karaoke',
    lyricPos: 'bottom',
    lyricSize: 1,
    lyricFont: 'bricolage',
    nextLine: false,
    color: 'cover',
    colors: ['#7CE0FF', '#FF6FD8', '#FFD36E'],
    display: 'primary',
    external: true,
    keepAwake: true,
  },
  adblock: { enabled: true },
  ui: { shelves: 'row', cardHover: 'vinyl' },
  mini: { style: 'strip' },
  privacy: { startIncognito: false },
  // Draw without the graphics card: a lot less memory, more processor use. Read at launch by main.js.
  performance: { lowMemory: false },
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(base, over) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  if (!isObj(over)) return out;
  for (const [k, v] of Object.entries(over)) {
    if (isObj(v) && isObj(base[k])) out[k] = merge(base[k], v);
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

export let settings = merge(DEFAULTS, {});

const persist = debounce(() => window.tune.invoke('store:set', 'settings', settings), 300);

export async function loadSettings() {
  const saved = await window.tune.invoke('store:get', 'settings');
  settings = merge(DEFAULTS, saved || {});
  if (saved && (saved.v || 1) < VERSION) {
    if ((saved.v || 1) < 2) {
      // v2: waves at the screen edges by default, in the main window and fullscreen.
      settings.viz = { ...settings.viz, app: { ...DEFAULTS.viz.app } };
      settings.background = { ...settings.background, dim: DEFAULTS.background.dim };
    }
    if ((saved.v || 1) < 3) {
      // v3: one choice for where waves go (they used to show on the screen and the window at once),
      // a calmer fullscreen player, and lyric effects instead of the on/off word fill.
      settings.waves = saved.overlay && saved.overlay.glow ? 'screen' : settings.viz.app.edge === 'none' ? 'off' : 'app';
      settings.viz = { ...settings.viz, immersive: { ...DEFAULTS.viz.immersive } };
      settings.lyrics = { ...settings.lyrics, effect: saved.lyrics && saved.lyrics.sweep === false ? 'line' : 'fill' };
      delete settings.lyrics.sweep;
    }
    if ((saved.v || 1) < 4) {
      // v4: one "Main service" choice replaces the Spotify playback options.
      settings.service = saved.sources && saved.sources.spotifyMode === 'youtube' ? 'ytm' : 'hybrid';
      delete settings.sources;
    }
    settings.v = VERSION;
    persist();
  }
  store.set('settings', settings);
  applySettings();
  return settings;
}

// What Home's "For you" opens on for each main service.
const SERVICE_HOME = { ytm: 'ytm', spotify: 'spotify', hybrid: 'mix' };

export function setService(service) {
  if (!SERVICE_HOME[service]) return;
  updateSetting('service', service);
  updateSetting('home.source', SERVICE_HOME[service]);
}

/** updateSetting('viz.immersive.edge', 'bars') */
export function updateSetting(path, value) {
  const keys = path.split('.');
  const next = merge(settings, {});
  let o = next;
  for (let i = 0; i < keys.length - 1; i++) {
    o[keys[i]] = isObj(o[keys[i]]) ? { ...o[keys[i]] } : {};
    o = o[keys[i]];
  }
  o[keys[keys.length - 1]] = value;
  settings = next;
  store.set('settings', settings);
  applySettings();
  persist();
}

export function getSetting(path) {
  return path.split('.').reduce((o, k) => (o ? o[k] : undefined), settings);
}

export function resetSettings() {
  settings = merge(DEFAULTS, {});
  store.set('settings', settings);
  applySettings();
  persist();
}

/** Settings changed elsewhere (tray menu, another window): adopt them without saving back. */
export function replaceSettings(saved) {
  settings = merge(DEFAULTS, saved || {});
  store.set('settings', settings);
  applySettings();
}

/** Lyric colour themes: the line being sung, the lines around it, and the glow colour (r, g, b). */
export const LYRIC_COLORS = {
  theme: null,
  mint: { name: 'Mint', on: '#EFFFF7', off: 'rgba(150, 240, 200, 0.34)', glow: '61, 220, 151' },
  ocean: { name: 'Ocean', on: '#EAF7FF', off: 'rgba(130, 195, 255, 0.36)', glow: '71, 160, 255' },
  royal: { name: 'Royal', on: '#F6EEFF', off: 'rgba(190, 150, 255, 0.38)', glow: '160, 110, 255' },
  sunset: { name: 'Sunset', on: '#FFF3E8', off: 'rgba(255, 170, 120, 0.4)', glow: '255, 122, 89' },
  rose: { name: 'Rose', on: '#FFF0F6', off: 'rgba(255, 150, 195, 0.38)', glow: '255, 110, 170' },
  mono: { name: 'Mono', on: '#FFFFFF', off: 'rgba(255, 255, 255, 0.22)', glow: '255, 255, 255' },
};

export const FONTS = {
  bricolage: '"Bricolage Grotesque Variable", "Segoe UI Variable Display", system-ui, sans-serif',
  fraunces: '"Fraunces Variable", Georgia, serif',
  unbounded: '"Unbounded Variable", "Segoe UI Variable Display", system-ui, sans-serif',
  system: '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif',
};

export function applySettings() {
  if (window.__tuneOverlay) return;
  const root = document.documentElement;
  const s = settings;
  root.dataset.theme = s.theme;
  root.dataset.corners = s.corners;
  root.dataset.bg = s.background.style;
  root.dataset.lyrAlign = s.lyrics.align;
  root.dataset.cardHover = (s.ui && s.ui.cardHover) || 'vinyl';
  root.classList.toggle('lyr-blur', !!s.lyrics.blur);
  root.style.setProperty('--font-display', FONTS[s.displayFont] || FONTS.bricolage);
  root.style.setProperty('--font-ui', s.uiFont === 'bricolage' ? FONTS.bricolage : '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif');
  root.style.setProperty('--bg-dim', String(s.background.dim));
  root.style.setProperty('--lyr-scale', String(s.lyrics.size));
  const lc = LYRIC_COLORS[s.lyrics.colors];
  for (const [k, v] of Object.entries({ '--lyr-c-on': lc && lc.on, '--lyr-c-off': lc && lc.off, '--lyr-c-glow': lc && lc.glow })) {
    if (v) root.style.setProperty(k, v);
    else root.style.removeProperty(k);
  }
  root.classList.toggle('accent-custom', s.accentMode === 'custom');
  if (s.accentMode === 'custom') {
    root.style.setProperty('--accent', s.accentColor);
  }
  applyTitleBar();
}

/**
 * Colour of Windows' own title-bar buttons: dark on the light theme, light otherwise. (In every mini
 * style those buttons sit over dark art or a dark card, so light symbols stay readable there too.)
 */
export function applyTitleBar() {
  if (window.__tuneOverlay) return;
  const mini = document.body.classList.contains('mini');
  window.tune.invoke('win:overlay', { symbolColor: settings.theme === 'light' && !mini ? '#1B1A22' : '#ECE7F4' });
}
