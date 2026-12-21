'use strict';
/**
 * Desktop overlay: transparent, click-through, always-on-top windows that draw the
 * edge glow and lyrics over everything, following whatever is playing. Plus the tray
 * icon (the app keeps running there) and keep-awake while music plays.
 */
const path = require('path');
const { app, BrowserWindow, screen, Tray, Menu, powerSaveBlocker, nativeImage } = require('electron');
const store = require('./store');
const media = require('./media');

const overlays = new Map(); // display id → window
let tray = null;
let blockerId = null;
let showMain = () => {};
let notifyMain = () => {};
let lastNp = null;
let mainWin = null;
let isMini = () => false;

const all = () => store.read('settings', {}) || {};
const cfg = () => all().overlay || {};
/** Same rule as wavesOf() in the renderer's settings.js (settings saved before v3 have no `waves`). */
const wavesOf = (s) => s.waves || (s.overlay && s.overlay.glow ? 'screen' : 'app');
const glowOn = (s = all()) => wavesOf(s) === 'screen';
const active = (s = all()) => !!(glowOn(s) || (s.overlay && s.overlay.lyrics));

/** Draw the app mark (amber ring + three bars) into a bitmap, so no image files are needed. */
function makeIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2;
  const R = size * 0.46;
  const r = size * 0.34;
  const bw = size * 0.1;
  const bars = [
    [c - size * 0.15, 0.26],
    [c, 0.44],
    [c + size * 0.15, 0.18],
  ];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      let rgb = null;
      let a = 0;
      if (d <= R + 0.5 && d >= r - 0.5) {
        rgb = [255, 181, 71];
        a = Math.max(0, Math.min(1, Math.min(R - d, d - r) + 0.5));
      }
      for (const [bx, hh] of bars) {
        if (Math.abs(x - bx) <= bw / 2 && Math.abs(y - c) <= (size * hh) / 2) {
          rgb = [240, 236, 248];
          a = 1;
        }
      }
      const i = (y * size + x) * 4;
      if (rgb) {
        buf[i] = rgb[2];
        buf[i + 1] = rgb[1];
        buf[i + 2] = rgb[0];
        buf[i + 3] = Math.round(a * 255);
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: 1 });
}

function broadcast(channel, ...args) {
  for (const w of overlays.values()) if (!w.isDestroyed()) w.webContents.send(channel, ...args);
}

function createOverlay(display, primary) {
  const { x, y, width, height } = display.bounds;
  const w = new BrowserWindow({
    x,
    y,
    width,
    height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Tune it overlay',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'app-preload.js'),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  w.setIgnoreMouseEvents(true);
  w.setAlwaysOnTop(true, 'screen-saver');
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  w.loadURL(`tune://app/src/renderer/overlay.html?primary=${primary ? 1 : 0}`);
  w.once('ready-to-show', () => w.showInactive());
  w.webContents.on('did-finish-load', () => {
    w._suppress = null;
    w.webContents.send('np:state', lastNp);
    updateSuppress();
  });
  return w;
}

/**
 * Tune it draws its own lyrics and waves, so the overlay steps aside instead of doubling them:
 * no desktop lyrics while the full Tune it window is in front (the mini player shows no lyrics,
 * so they stay), and no screen glow on the display where the fullscreen player draws its own waves.
 */
function updateSuppress() {
  let front = false;
  let fsDisplay = null;
  if (mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized()) {
    front = !isMini() && (mainWin.isFocused() || mainWin.isFullScreen());
    if (mainWin.isFullScreen()) fsDisplay = screen.getDisplayMatching(mainWin.getBounds()).id;
  }
  for (const [id, w] of overlays) {
    if (w.isDestroyed()) continue;
    const next = { lyrics: front, glow: id === fsDisplay };
    const key = JSON.stringify(next);
    if (w._suppress === key) continue;
    w._suppress = key;
    w.webContents.send('overlay:suppress', next);
  }
}

let suppressQueued = false;
function queueSuppress() {
  if (suppressQueued) return;
  suppressQueued = true;
  setTimeout(() => {
    suppressQueued = false;
    updateSuppress();
  }, 60);
}

function attachMain(win) {
  mainWin = win;
  for (const evt of ['focus', 'blur', 'show', 'hide', 'minimize', 'restore', 'enter-full-screen', 'leave-full-screen', 'moved', 'resize']) win.on(evt, queueSuppress);
}

function sync() {
  const s = all();
  const c = s.overlay || {};
  const primaryId = screen.getPrimaryDisplay().id;
  const displays = !active(s) ? [] : c.display === 'all' ? screen.getAllDisplays() : [screen.getPrimaryDisplay()];
  const ids = new Set(displays.map((d) => d.id));
  for (const [id, w] of overlays) {
    if (!ids.has(id)) {
      if (!w.isDestroyed()) w.destroy();
      overlays.delete(id);
    }
  }
  for (const d of displays) {
    const w = overlays.get(d.id);
    if (!w || w.isDestroyed()) overlays.set(d.id, createOverlay(d, d.id === primaryId));
    else w.setBounds(d.bounds);
  }
  if (active(s) && c.external !== false) media.start();
  else media.stop();
  updateTray();
  keepAwake();
}

function keepAwake() {
  const want = active() && cfg().keepAwake !== false && lastNp && lastNp.playing;
  if (want && blockerId === null) blockerId = powerSaveBlocker.start('prevent-display-sleep');
  if (!want && blockerId !== null) {
    powerSaveBlocker.stop(blockerId);
    blockerId = null;
  }
}

function save(change) {
  const s = all();
  change(s);
  store.write('settings', s, { immediate: true });
  notifyMain('settings:changed', s);
  broadcast('settings:changed', s);
  sync();
}

function updateTray() {
  if (!tray) return;
  const s = all();
  const waves = wavesOf(s);
  const setWaves = (v) => save((x) => (x.waves = v));
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Tune it', click: () => showMain() },
      { type: 'separator' },
      { label: 'Waves around the whole screen', type: 'radio', checked: waves === 'screen', click: () => setWaves('screen') },
      { label: 'Waves around the app only', type: 'radio', checked: waves === 'app', click: () => setWaves('app') },
      { label: 'No waves', type: 'radio', checked: waves === 'off', click: () => setWaves('off') },
      { type: 'separator' },
      { label: 'Lyrics on the desktop', type: 'checkbox', checked: !!(s.overlay && s.overlay.lyrics), click: () => save((x) => (x.overlay = { ...(x.overlay || {}), lyrics: !(x.overlay && x.overlay.lyrics) })) },
      { type: 'separator' },
      { label: 'Quit Tune it', click: () => app.quit() },
    ]),
  );
}

function init({ show, notify, win, mini }) {
  showMain = show;
  notifyMain = notify;
  if (mini) isMini = mini;
  if (win) attachMain(win);
  tray = new Tray(makeIcon(32));
  tray.setToolTip('Tune it');
  tray.on('click', () => showMain());
  media.onChange((np) => {
    lastNp = np;
    broadcast('np:state', np);
    keepAwake();
  });
  for (const evt of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(evt, () => sync());
  sync();
}

function onSettings(s) {
  broadcast('settings:changed', s);
  sync();
}

module.exports = { init, onSettings, active: () => active(), makeIcon, current: () => lastNp, refresh: queueSuppress };
