import { h, icon, proxied } from '../lib/dom.js';
import { store } from '../lib/core.js';
import { viewHead } from './common.js';
import { settings, updateSetting, getSetting, resetSettings, wavesOf, LYRIC_COLORS, EQ_BANDS, EQ_PRESETS } from '../settings.js';
import { EFFECTS } from '../ui/lyric-fx.js';
import { THEMES, themePalette } from '../themes.js';
import { isIncognito, setIncognito } from '../privacy.js';
import { clearHistory } from '../data.js';
import { MODE_LABELS } from '../viz/modes.js';
import { player } from '../player/player.js';
import { openFullscreen } from '../ui/immersive.js';
import { toast } from '../ui/toast.js';
import { serviceChoice } from '../ui/service-choice.js';

const seg = (path, options) =>
  h(
    'div',
    { class: 'seg', role: 'radiogroup' },
    ...options.map(([v, label]) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(getSetting(path) === v), class: getSetting(path) === v ? 'on' : '', onclick: () => updateSetting(path, v) }, label),
    ),
  );

const select = (path, options) =>
  h('select', { class: 'field small', onchange: (e) => updateSetting(path, e.target.value) }, ...options.map(([v, l]) => h('option', { value: v, selected: getSetting(path) === v }, l)));

const toggle = (path) =>
  h('label', { class: 'switch solo' }, h('input', { type: 'checkbox', checked: !!getSetting(path), onchange: (e) => updateSetting(path, e.target.checked), 'aria-label': path }), h('span', { class: 'switch-ui' }));

function slider(path, min, max, step, fmt = (v) => v) {
  const out = h('output', {}, fmt(getSetting(path)));
  const r = h('input', { type: 'range', class: 'range', min, max, step, value: getSetting(path) });
  const paint = () => r.style.setProperty('--val', `${((r.value - min) / (max - min)) * 100}%`);
  r.addEventListener('input', () => {
    out.textContent = fmt(+r.value);
    paint();
    updateSetting(path, +r.value);
  });
  paint();
  return h('div', { class: 'slider' }, r, out);
}

const color = (path) => h('input', { type: 'color', class: 'color', value: getSetting(path), oninput: (e) => updateSetting(path, e.target.value), 'aria-label': 'Pick a color' });

const row = (label, hint, control) => h('div', { class: 'set-row' }, h('div', { class: 'set-label' }, h('span', {}, label), hint ? h('small', {}, hint) : null), h('div', { class: 'set-control' }, control));

const group = (id, title, ...rows) => h('section', { class: 'set-group', id: `set-${id}` }, h('h2', {}, title), ...rows);

const pct = (v) => `${Math.round(v * 100)}%`;

/** A full-width row: label on top, control underneath (for wide pickers). */
const wideRow = (label, hint, control) => h('div', { class: 'set-row wide' }, h('div', { class: 'set-label' }, h('span', {}, label), hint ? h('small', {}, hint) : null), control);

/** Theme swatches. "From the song" shows the cover that's playing. */
function themePicker() {
  const cur = settings.themePreset || 'cover';
  const t = player.s.track;
  return h(
    'div',
    { class: 'themes', role: 'radiogroup', 'aria-label': 'Theme' },
    ...Object.entries(THEMES).map(([id, theme]) => {
      const p = themePalette(id);
      const swatch = p
        ? h('span', { class: 'theme-sw', style: { background: `radial-gradient(90% 90% at 15% 20%, ${p.accent} 0 18%, transparent 60%), radial-gradient(90% 90% at 85% 80%, ${p.accent2} 0 14%, transparent 60%), radial-gradient(80% 80% at 90% 10%, ${p.accent3} 0 10%, transparent 55%), ${p.ink}` } })
        : h('span', { class: 'theme-sw song' }, t && t.artwork ? h('img', { src: proxied(t.artwork), alt: '' }) : icon('note', 22));
      return h(
        'button',
        { type: 'button', role: 'radio', 'aria-checked': String(cur === id), class: `theme${cur === id ? ' on' : ''}`, onclick: () => updateSetting('themePreset', id) },
        swatch,
        h('span', { class: 'theme-name' }, theme.name),
      );
    }),
  );
}
const LAYERS = (keys) => keys.map((k) => [k, MODE_LABELS[k]]);

function eqPanel() {
  const eq = settings.playback.eq;
  const sliders = EQ_BANDS.map((f, i) => {
    const r = h('input', { type: 'range', class: 'eq-band', min: -12, max: 12, step: 0.5, value: eq.gains[i], 'aria-label': `${f} Hz`, orient: 'vertical' });
    r.addEventListener('input', () => {
      const gains = settings.playback.eq.gains.slice();
      gains[i] = +r.value;
      updateSetting('playback.eq', { ...settings.playback.eq, gains, preset: 'custom', on: true });
      player.applyEq(settings.playback.eq);
    });
    return h('label', { class: 'eq-col' }, h('span', { class: 'eq-val' }, `${eq.gains[i] > 0 ? '+' : ''}${eq.gains[i]}`), r, h('span', { class: 'eq-f' }, f >= 1000 ? `${f / 1000}k` : String(f)));
  });
  const presets = h(
    'select',
    { class: 'field small', 'aria-label': 'Equalizer preset', onchange: (e) => {
      const g = EQ_PRESETS[e.target.value];
      if (!g) return;
      updateSetting('playback.eq', { ...settings.playback.eq, gains: g.slice(), preset: e.target.value, on: e.target.value !== 'flat' || settings.playback.eq.on });
      player.applyEq(settings.playback.eq);
    } },
    ...Object.keys(EQ_PRESETS).map((k) => h('option', { value: k, selected: eq.preset === k }, k[0].toUpperCase() + k.slice(1))),
    eq.preset === 'custom' ? h('option', { value: 'custom', selected: true }, 'Custom') : null,
  );
  const onToggle = h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: eq.on, onchange: (e) => { updateSetting('playback.eq', { ...settings.playback.eq, on: e.target.checked }); player.applyEq(settings.playback.eq); } }), h('span', { class: 'switch-ui' }), 'Equalizer on');
  return h('div', { class: 'eq' }, h('div', { class: 'eq-head' }, onToggle, presets), h('div', { class: `eq-bands${eq.on ? '' : ' off'}` }, ...sliders), h('p', { class: 'muted small' }, 'Applies to local files and YouTube Music. Spotify audio can’t be changed.'));
}

function adblockPanel() {
  const a = store.get('adblock') || {};
  return h(
    'div',
    { class: 'adb' },
    h('p', { class: 'adb-count' }, h('strong', {}, (a.blocked || 0).toLocaleString()), ' ads and trackers blocked since Tune it started'),
    a.top && a.top.length ? h('ul', { class: 'adb-top' }, ...a.top.map((t) => h('li', {}, h('span', {}, t.host), h('span', { class: 'muted' }, t.count.toLocaleString())))) : null,
  );
}

/** Low memory mode is read at launch, so changing it offers a restart. */
function lowMemoryRow() {
  const running = !!(store.get('app') || {}).lowMemory;
  const wanted = !!getSetting('performance.lowMemory');
  return [
    row('Low memory mode', 'Uses about half the memory by drawing on the processor instead of the graphics card. Everything looks the same, but waves and scrolling are a little less smooth, and fullscreen uses more processor.', toggle('performance.lowMemory')),
    wanted === running ? null : row(`Restart Tune it to turn it ${wanted ? 'on' : 'off'}`, 'The song that’s playing will stop.', h('button', { class: 'btn small', type: 'button', onclick: () => window.tune.invoke('app:relaunch') }, 'Restart now')),
  ];
}

export function render(main) {
  const nav = [
    ['service', 'Main service'],
    ['desk', 'Waves'],
    ['look', 'Appearance'],
    ['full', 'Player'],
    ['viz', 'Visualizers'],
    ['lyrics', 'Lyrics'],
    ['privacy', 'Privacy'],
    ['sound', 'Sound'],
    ['ads', 'Ad blocking'],
    ['perf', 'Performance'],
    ['keys', 'Shortcuts'],
    ['about', 'About'],
  ];
  const body = h('div', { class: 'set-body' });
  const view = h(
    'div',
    { class: 'view settings' },
    viewHead('Settings', null, h('button', { class: 'btn ghost small', onclick: () => openFullscreen() }, icon('expand', 15), 'Preview fullscreen')),
    h('nav', { class: 'set-nav' }, ...nav.map(([id, label]) => h('a', { href: `#set-${id}`, onclick: (e) => { e.preventDefault(); body.querySelector(`#set-${id}`).scrollIntoView({ behavior: 'smooth' }); } }, label))),
    body,
  );
  main.append(view);

  const draw = () => {
    const scroll = main.scrollTop;
    const s = settings;
    const app = store.get('app') || {};
    const o = s.overlay;
    const waves = wavesOf(s);
    const swatches = h(
      'div',
      { class: 'inline' },
      ...o.colors.map((c, i) =>
        h('input', {
          type: 'color',
          class: 'color',
          value: c,
          'aria-label': `Glow color ${i + 1}`,
          onchange: (e) => {
            const colors = settings.overlay.colors.slice();
            colors[i] = e.target.value;
            updateSetting('overlay.colors', colors);
          },
        }),
      ),
    );
    body.replaceChildren(
      group('service', 'Main service', h('p', { class: 'muted set-intro' }, 'Which service Tune it leans on. Home’s “For you” switch still lets you look at the other one any time.'), serviceChoice()),
      group(
        'desk',
        'Waves and desktop lyrics',
        h('p', { class: 'muted set-intro' }, 'Waves that move with the beat, and lyrics over any app. Both also follow other players, like the Spotify app or a browser. While Tune it is in front it shows its own lyrics, so they never appear twice.'),
        row('Waves', 'Whole screen draws around the edges of your monitor, over every app', seg('waves', [['screen', 'Whole screen'], ['app', 'App window only'], ['off', 'Off']])),
        waves === 'screen' ? row('Wave style', null, seg('overlay.glowStyle', [['wave', 'Waves'], ['moving', 'Moving'], ['corners', 'Corners'], ['sides', 'Sides'], ['glow', 'Glow'], ['bars', 'Bars']])) : null,
        waves === 'app' ? row('Wave style', null, seg('viz.app.edgeStyle', [['wave', 'Waves'], ['glow', 'Glow'], ['bars', 'Bars'], ['line', 'Line']])) : null,
        waves === 'screen' ? row('Wave strength', null, slider('overlay.intensity', 0.3, 2, 0.05, pct)) : null,
        waves === 'screen' ? row('Wave speed', 'How fast Moving and Sides travel', slider('overlay.speed', 0.3, 3, 0.05, pct)) : null,
        row('Lyrics on the desktop', 'One line at a time, over any app. Clicks pass straight through.', toggle('overlay.lyrics')),
        row('Lyrics style', null, seg('overlay.lyricStyle', [['karaoke', 'Fill'], ['glow', 'Neon'], ['bounce', 'Bounce'], ['drift', 'Blur in'], ['wave', 'Ripple'], ['lens', 'Lens'], ['terminal', 'Terminal'], ['pill', 'Pill']])),
        row('Show the next line', 'A smaller preview under the current line', toggle('overlay.nextLine')),
        row('Lyrics position', 'Pill always sits at the top', seg('overlay.lyricPos', [['bottom', 'Bottom'], ['center', 'Middle'], ['top', 'Top']])),
        row('Lyrics size', null, slider('overlay.lyricSize', 0.6, 1.8, 0.05, pct)),
        row('Lyrics font', null, seg('overlay.lyricFont', [['bricolage', 'Bricolage'], ['fraunces', 'Fraunces'], ['unbounded', 'Unbounded'], ['system', 'Segoe']])),
        row('Colors', 'For screen waves and desktop lyrics. Taken from the album cover, or up to three of your own', h('div', { class: 'inline' }, seg('overlay.color', [['cover', 'From cover'], ['custom', 'Custom']]), o.color === 'custom' ? swatches : null)),
        row('Screens', null, seg('overlay.display', [['primary', 'Main screen'], ['all', 'All screens']])),
        row('Follow other players', 'Spotify app, browsers and other apps in Windows media controls', toggle('overlay.external')),
        row('Keep the screen awake while music plays', null, toggle('overlay.keepAwake')),
      ),
      group(
        'look',
        'Appearance',
        wideRow('Colour theme', 'From the song repaints the app with the colours of each album cover. The others stay the same whatever plays.', themePicker()),
        row('Light or dark', null, seg('theme', [['dark', 'Dark'], ['light', 'Light']])),
        row('Accent color', 'Override the theme’s accent with your own', h('div', { class: 'inline' }, seg('accentMode', [['cover', 'From theme'], ['custom', 'Custom']]), s.accentMode === 'custom' ? color('accentColor') : null)),
        row('Display font', 'Titles and lyrics', seg('displayFont', [['bricolage', 'Bricolage'], ['fraunces', 'Fraunces'], ['unbounded', 'Unbounded'], ['system', 'Segoe']])),
        row('Interface font', null, seg('uiFont', [['system', 'Segoe'], ['bricolage', 'Bricolage']])),
        row('Card hover', 'Record slides the vinyl out of its sleeve; Lift raises the cover', seg('ui.cardHover', [['vinyl', 'Record'], ['lift', 'Lift']])),
        row('Hide podcasts on Home', 'Leaves out podcast, episode and audiobook rows', toggle('home.hidePodcasts')),
        row('Rows you swipe through', 'Carousel fans the covers out like a hand of cards; Discs lines them up as CDs. Each row also has its own switch.', seg('ui.shelves', [['row', 'Scrolling row'], ['carousel', 'Carousel'], ['discs', 'Discs']])),
        row('Corners', null, seg('corners', [['soft', 'Soft'], ['round', 'Round'], ['square', 'Square']])),
        row('Background', null, seg('background.style', [['fluid', 'Moving cover'], ['blur', 'Still cover'], ['aurora', 'Color wash'], ['solid', 'Plain']])),
        row('Background dimming', null, slider('background.dim', 0.2, 0.9, 0.01, pct)),
        row('Background motion', null, slider('background.motion', 0, 2, 0.05, pct)),
        row('Visualizer behind the app', 'A quiet layer under everything in the main window', select('viz.app.back', LAYERS(['none', 'aurora', 'particles', 'wave', 'bars']))),
      ),
      group(
        'full',
        'Player',
        row('Clicking the cover opens', 'The player can sit inside the window or fill the screen. F or the corner button switches.', seg('immersive.open', [['window', 'Inside the window'], ['fullscreen', 'Full screen']])),
        row('Layout', null, seg('immersive.layout', [['split', 'Cover + lyrics'], ['center', 'One line'], ['lyrics', 'Lyrics'], ['cover', 'Cover']])),
        row('Cover shape', null, seg('immersive.cover', [['rounded', 'Rounded'], ['square', 'Square'], ['circle', 'Round'], ['vinyl', 'Vinyl'], ['cd', 'CD']])),
        row('Cover size', null, slider('immersive.coverSize', 0.5, 1.3, 0.05, pct)),
        row('Spin the cover', 'Vinyl, CD and round covers turn while music plays', toggle('immersive.spin')),
        row('Cover reacts to the beat', null, toggle('immersive.beatPulse')),
        row('Mini player style', 'Strip is a slim bar; Card turns the cover into dots; Disc is a tall card with a spinning half disc', seg('mini.style', [['strip', 'Strip'], ['card', 'Card'], ['disc', 'Disc']])),
        row('Show a clock', null, toggle('immersive.clock')),
        row('Hide controls after', null, seg('immersive.autohide', [[0, 'Never'], [2, '2 s'], [3, '3 s'], [5, '5 s']])),
      ),
      group(
        'viz',
        'Visualizers',
        row('Edges in fullscreen', waves === 'off' ? 'Waves are off. Turn them on under Waves and desktop lyrics.' : 'Drawn by the fullscreen player, so screen waves pause there', h('div', { class: 'inline' }, select('viz.immersive.edge', LAYERS(['none', 'edge'])), select('viz.immersive.edgeStyle', [['wave', 'Waves'], ['bars', 'Bars'], ['line', 'Line'], ['glow', 'Glow']]))),
        row('Around the cover', null, select('viz.immersive.center', LAYERS(['none', 'halo', 'ripples', 'particles']))),
        row('Background layer', null, select('viz.immersive.back', LAYERS(['none', 'particles', 'aurora', 'bars', 'wave']))),
        row('Colors', null, h('div', { class: 'inline' }, seg('viz.color', [['palette', 'From cover'], ['rainbow', 'Rainbow'], ['mono', 'White'], ['custom', 'Custom']]), s.viz.color === 'custom' ? color('viz.customColor') : null)),
        row('Sensitivity', null, slider('viz.sensitivity', 0.4, 2, 0.05, pct)),
        row('Smoothing', null, slider('viz.smoothing', 0.3, 0.95, 0.01, pct)),
        row('Glow', null, slider('viz.glow', 0, 1.5, 0.05, pct)),
        row('Density', null, slider('viz.density', 0.4, 2, 0.05, pct)),
        row('Size', null, slider('viz.thickness', 0.4, 2, 0.05, pct)),
        row('Listen to system audio', 'Lets visualizers react to Spotify, which Tune it can’t tap directly', toggle('viz.loopback')),
        row('Tap YouTube Music audio', 'Most accurate visualizer and enables the equalizer. Turn off if YouTube Music goes silent.', toggle('viz.ytmTap')),
      ),
      group(
        'lyrics',
        'Lyrics',
        row('Text size', null, slider('lyrics.size', 0.7, 1.5, 0.05, pct)),
        row('Alignment', null, seg('lyrics.align', [['left', 'Left'], ['center', 'Center']])),
        row('Blur lines around the current one', null, toggle('lyrics.blur')),
        row('Effect', 'How each word comes alive as it’s sung, here and in fullscreen', seg('lyrics.effect', EFFECTS)),
        row('Colours', 'From theme follows the colour theme and the cover', seg('lyrics.colors', Object.entries(LYRIC_COLORS).map(([id, c]) => [id, c ? c.name : 'From theme']))),
        row('Timing offset', 'Positive shows lyrics later', slider('lyrics.offset', -3, 3, 0.05, (v) => `${v > 0 ? '+' : ''}${(+v).toFixed(2)} s`)),
      ),
      group(
        'privacy',
        'Privacy',
        h('p', { class: 'muted set-intro' }, 'In incognito, nothing you play goes into your history, no lyrics or covers are saved, and YouTube Music plays signed out in a session that’s wiped afterwards, so it doesn’t reach your YouTube account either. Songs that play on Spotify itself still count in your Spotify history. Likes and playlists still save. Ctrl+Shift+N switches it from anywhere.'),
        row('Incognito', null, h('label', { class: 'switch solo' }, h('input', { type: 'checkbox', checked: isIncognito(), onchange: (e) => setIncognito(e.target.checked), 'aria-label': 'Incognito' }), h('span', { class: 'switch-ui' }))),
        row('Always start in incognito', null, toggle('privacy.startIncognito')),
        row('Listening history', 'What Home uses for "Jump back in" and "Last played"', h('button', { class: 'btn ghost small', onclick: () => { clearHistory(); toast('Listening history cleared'); } }, 'Clear history')),
      ),
      group('sound', 'Sound', eqPanel(), row('Keep playing similar songs', 'When the queue runs out', toggle('playback.autoplay'))),
      group(
        'ads',
        'Ad blocking',
        row('Block ads and trackers', 'In YouTube Music and Spotify. Spotify audio ads are muted.', h('label', { class: 'switch solo' }, h('input', { type: 'checkbox', checked: s.adblock.enabled, onchange: async (e) => { updateSetting('adblock.enabled', e.target.checked); store.set('adblock', await window.tune.invoke('adblock:set', e.target.checked)); toast(e.target.checked ? 'Ad blocking on' : 'Ad blocking off. Reload the browse panes to see ads again'); } }), h('span', { class: 'switch-ui' }))),
        adblockPanel(),
      ),
      group('perf', 'Performance', ...lowMemoryRow()),
      group(
        'keys',
        'Keyboard shortcuts',
        h(
          'dl',
          { class: 'keys' },
          ...[
            ['Space', 'Play or pause'],
            ['← / →', 'Back or forward 5 seconds'],
            ['Ctrl + ← / →', 'Previous or next song'],
            ['↑ / ↓', 'Volume'],
            ['M', 'Mute'],
            ['F', 'Fullscreen player'],
            ['V', 'Next visualizer style'],
            ['L', 'Lyrics'],
            ['Q', 'Queue'],
            ['Ctrl + K or /', 'Search'],
            ['Ctrl + R or F5', 'Refresh the page you’re on (music keeps playing)'],
            ['Ctrl + Shift + R', 'Reload all of Tune it'],
            ['Ctrl + Shift + N', 'Incognito on or off'],
            ['S / R', 'Shuffle / repeat'],
            ['Esc', 'Leave fullscreen'],
            ['Media keys', 'Work even when Tune it is in the background'],
          ].map(([k, d]) => [h('dt', {}, h('kbd', {}, k)), h('dd', {}, d)]).flat(),
        ),
      ),
      group(
        'about',
        'About',
        h('p', { class: 'muted' }, `Tune it ${app.version || ''} · Electron ${app.versions ? app.versions.electron : ''} · Chromium ${app.versions ? app.versions.chrome : ''}`),
        h('p', { class: 'muted' }, app.drm && app.drm.ready ? 'DRM (Widevine) is available, so the Spotify web player can run here.' : 'DRM (Widevine) isn’t available in this build.'),
        h('p', { class: 'muted small' }, 'Lyrics come from LRCLIB, a free community database. Tune it isn’t affiliated with YouTube or Spotify.'),
        h('button', { class: 'btn ghost small', onclick: () => { resetSettings(); toast('Settings reset'); } }, 'Reset all settings'),
      ),
    );
    main.scrollTop = scroll;
  };
  draw();
  let skip = false;
  const offs = [
    store.on('settings', () => {
      // Sliders update continuously; only redraw when the change wasn't from a slider being dragged.
      if (document.activeElement && document.activeElement.type === 'range') return;
      if (skip) return;
      skip = true;
      requestAnimationFrame(() => {
        skip = false;
        draw();
      });
    }),
    store.on('adblock', () => {
      const p = body.querySelector('.adb');
      if (p) p.replaceWith(adblockPanel());
    }),
  ];
  return () => offs.forEach((f) => f());
}
