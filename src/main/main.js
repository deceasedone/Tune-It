'use strict';
const fs = require('fs');
const path = require('path');
const electron = require('electron');
const { app, BrowserWindow, ipcMain, session, shell, dialog, desktopCapturer, globalShortcut, nativeTheme } = electron;
const components = electron.components; // present only in castLabs Electron (Widevine DRM)

const { registerScheme, installProtocol } = require('./protocol');
const store = require('./store');
const adblock = require('./adblock');
const spotify = require('./spotify');
const lyrics = require('./lyrics');
const library = require('./library');
const importers = require('./importers');
const guests = require('./guests');
const overlay = require('./overlay');
const media = require('./media');
const incognito = require('./incognito');

let quitting = false;
app.on('before-quit', () => (quitting = true));

const DEV = process.argv.includes('--dev');
const ICON = path.join(__dirname, '..', 'renderer', 'assets', 'icon.png');
const DEBUG_PORT = (process.argv.find((a) => a.startsWith('--tune-debug-port=')) || '').split('=')[1];
if (DEBUG_PORT) app.commandLine.appendSwitch('remote-debugging-port', DEBUG_PORT);

registerScheme();
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Media keys go through our own global shortcuts so embedded sites can't hijack them.
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,MediaSessionService');

// For testing: --tune-profile=<folder> runs a separate copy with its own settings and data,
// alongside the normal one (so it skips the one-copy-at-a-time lock).
const PROFILE = (process.argv.find((a) => a.startsWith('--tune-profile=')) || '').slice('--tune-profile='.length);
if (PROFILE) app.setPath('userData', path.resolve(PROFILE));

// Low memory mode (Settings → Performance): draw on the processor. The graphics driver alone keeps
// 250 MB or more for a window like this one. It can only be chosen before the app is ready.
const LOW_MEMORY = !!(store.read('settings', {}).performance || {}).lowMemory;
if (LOW_MEMORY) app.disableHardwareAcceleration();

if (!PROFILE && !app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let restoreBounds = null;
const drm = { supported: !!components, ready: false, widevine: null, error: null };

function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

function winState() {
  if (!win) return {};
  return { fullscreen: win.isFullScreen(), maximized: win.isMaximized(), mini: !!restoreBounds };
}

// Below this the full layout can't fit; the mini player sets its own, smaller minimum.
const MIN_W = 880;
const MIN_H = 580;

function createWindow() {
  const settings = store.read('settings', {});
  const dark = settings.theme !== 'light';
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: MIN_W,
    minHeight: MIN_H,
    show: false,
    title: 'Tune it',
    backgroundColor: dark ? '#15131C' : '#EEF0F4',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: dark ? '#ECE7F4' : '#1B1A22', height: 52 },
    icon: fs.existsSync(ICON) ? ICON : overlay.makeIcon(256),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'app-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  guests.install({ window: win, send, adblock, adblockOn: settings.adblock?.enabled !== false, isAdblockOn: () => (store.read('settings', {}).adblock || {}).enabled !== false });

  win.once('ready-to-show', () => win.show());
  // With a desktop overlay on, closing the window keeps Tune it running in the tray.
  win.on('close', (e) => {
    if (!quitting && overlay.active()) {
      e.preventDefault();
      win.hide();
    }
  });
  win.on('enter-full-screen', () => send('win:state', winState()));
  win.on('leave-full-screen', () => send('win:state', winState()));
  win.on('maximize', () => send('win:state', winState()));
  win.on('unmaximize', () => send('win:state', winState()));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadURL('tune://app/src/renderer/index.html');
  if (DEV) win.webContents.openDevTools({ mode: 'detach' });
  if (DEV || DEBUG_PORT) {
    win.webContents.on('console-message', (e) => {
      if (e.level === 'warning' || e.level === 'error') console.log(`[renderer:${e.level}] ${e.message} (${e.sourceId}:${e.lineNumber})`);
    });
    win.webContents.on('render-process-gone', (_e, d) => console.log('[renderer gone]', d.reason));
  }
}

function setupSystemAudioCapture() {
  // Lets the visualizer listen to system audio (Spotify app, DRM players) on Windows.
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      desktopCapturer
        .getSources({ types: ['screen'] })
        .then((sources) => callback(sources.length ? { video: sources[0], audio: 'loopback' } : {}))
        .catch(() => callback({}));
    },
    { useSystemPicker: false },
  );
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write', 'mediaKeySystem'].includes(permission));
  });
}

function registerMediaKeys() {
  const map = {
    MediaPlayPause: 'playpause',
    MediaNextTrack: 'next',
    MediaPreviousTrack: 'prev',
    MediaStop: 'stop',
  };
  for (const [accel, action] of Object.entries(map)) {
    try {
      globalShortcut.register(accel, () => send('media:key', action));
    } catch {
      /* another app owns the key */
    }
  }
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => fn(...args));
}

function registerIpc() {
  const STORES = new Set(['settings', 'data']);
  handle('app:info', () => ({
    version: app.getVersion(),
    versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
    drm,
    dev: DEV,
    lowMemory: LOW_MEMORY,
    platform: process.platform,
    redirectUri: spotify.REDIRECT_URI,
  }));
  handle('app:incognito', (on) => incognito.set(on));
  handle('store:get', (name) => (STORES.has(name) ? store.read(name, {}) : null));
  handle('store:set', (name, data) => {
    if (!STORES.has(name)) return false;
    store.write(name, data);
    if (name === 'settings') overlay.onSettings(data);
    return true;
  });
  handle('np:update', (np) => media.setTune(np));
  handle('np:get', () => overlay.current());

  handle('app:relaunch', () => {
    quitting = true;
    store.flushAll();
    app.relaunch();
    app.quit();
  });
  handle('win:minimize', () => win.minimize());
  handle('win:maximize', () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
  handle('win:close', () => win.close());
  handle('win:state', () => winState());
  handle('win:reload', () => win.webContents.reloadIgnoringCache());
  handle('win:fullscreen', (on) => {
    if (restoreBounds) exitMini();
    win.setFullScreen(typeof on === 'boolean' ? on : !win.isFullScreen());
    return winState();
  });
  handle('win:mini', (on, size) => {
    if (on && !restoreBounds) enterMini(size);
    else if (!on && restoreBounds) exitMini();
    return winState();
  });
  // Switching mini player style while it's open: resize in place, keeping the top-right corner put.
  handle('win:miniSize', (size) => {
    if (!restoreBounds || !size) return winState();
    const b = win.getBounds();
    const { width, height } = miniSize(size);
    win.setMinimumSize(Math.min(width, 380), Math.min(height, 100));
    win.setBounds({ x: b.x + b.width - width, y: b.y, width, height });
    return winState();
  });
  handle('win:overlay', ({ symbolColor }) => {
    try {
      win.setTitleBarOverlay({ color: '#00000000', symbolColor, height: restoreBounds ? 32 : 52 });
    } catch {
      /* not supported on this platform */
    }
  });
  handle('shell:open', (url) => {
    if (/^https?:\/\//i.test(String(url))) shell.openExternal(String(url));
  });

  handle('lyrics:get', (q) => lyrics.get(q || {}));

  handle('library:list', () => library.list());
  handle('library:addFolder', async () => {
    const res = await dialog.showOpenDialog(win, { title: 'Add a music folder', properties: ['openDirectory', 'multiSelections'] });
    if (res.canceled) return library.list();
    for (const f of res.filePaths) library.addFolder(f);
    return library.scan((p) => send('library:progress', p));
  });
  handle('library:removeFolder', (folder) => library.removeFolder(folder));
  handle('library:rescan', () => library.scan((p) => send('library:progress', p)));
  handle('library:probe', (paths) => library.probe(Array.isArray(paths) ? paths.map(String) : []));
  handle('library:openFiles', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Play audio files',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: [...library.EXTS].map((e) => e.slice(1)) }],
    });
    return res.canceled ? [] : library.probe(res.filePaths);
  });

  handle('spotify:status', () => spotify.status());
  handle('spotify:setClientId', (id) => spotify.setClientId(id));
  handle('spotify:login', () => spotify.login());
  handle('spotify:logout', () => spotify.logout());
  handle('spotify:api', (method, p, opts) => spotify.api(String(method || 'GET').toUpperCase(), p, opts || {}));

  handle('import:link', (url) => importers.importLink(url));

  handle('adblock:status', () => adblock.status());
  handle('adblock:set', async (on) => {
    await guests.setAdblock(!!on, adblock);
    return adblock.status();
  });

  handle('guest:signin', (which) => {
    if (which === 'ytm') guests.openGoogleSignIn();
  });
  handle('guest:signout', (partition) => guests.signOut(partition));
  handle('guest:forget', (partition) => guests.forget(partition));
  handle('guest:hasLogin', (partition) => guests.hasLogin(String(partition || '')));
}

function miniSize(size) {
  const w = Math.round(Number(size && size.width) || 460);
  const h = Math.round(Number(size && size.height) || 112);
  return { width: Math.min(Math.max(w, 300), 640), height: Math.min(Math.max(h, 100), 720) };
}

function enterMini(size) {
  restoreBounds = win.getBounds();
  if (win.isFullScreen()) win.setFullScreen(false);
  if (win.isMaximized()) win.unmaximize();
  const { width, height } = miniSize(size);
  win.setMinimumSize(Math.min(width, 380), Math.min(height, 100));
  win.setBounds({ ...restoreBounds, width, height });
  win.setAlwaysOnTop(true, 'floating');
  send('win:state', winState());
  overlay.refresh();
}

function exitMini() {
  win.setAlwaysOnTop(false);
  win.setMinimumSize(MIN_W, MIN_H);
  win.setBounds(restoreBounds);
  restoreBounds = null;
  send('win:state', winState());
  overlay.refresh();
}

async function prepareDrm() {
  if (!components) return;
  try {
    await components.whenReady();
    drm.ready = true;
    const st = components.status();
    const wv = Object.values(st || {}).find((c) => /widevine/i.test(c.name || ''));
    drm.widevine = wv ? { status: wv.status, version: wv.version } : null;
  } catch (err) {
    drm.error = err.message;
  }
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark';
  app.userAgentFallback = guests.CHROME_UA;
  incognito.set((store.read('settings', {}).privacy || {}).startIncognito);
  installProtocol();
  setupSystemAudioCapture();
  registerIpc();
  adblock.setListener((s) => send('adblock:stats', s));
  await prepareDrm();
  await session.defaultSession.clearCache().catch(() => {});
  createWindow();
  overlay.init({
    show: () => {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    },
    notify: send,
    win,
    mini: () => !!restoreBounds,
  });
  registerMediaKeys();
  adblock.init();
});

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  media.stop();
  store.flushAll();
});

app.on('window-all-closed', () => app.quit());
