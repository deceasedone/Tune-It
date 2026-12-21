'use strict';
/**
 * Embedded streaming sites (<webview> guests): attach policy, user agents,
 * sign-in windows, pop-ups and permissions.
 */
const path = require('path');
const { app, session, shell, BrowserWindow } = require('electron');

const GUEST_PRELOAD = path.join(__dirname, '..', 'preload', 'guest-preload.js');
const SIGNIN_PRELOAD = path.join(__dirname, '..', 'preload', 'signin-preload.js');
// Google signs in inside a clean, in-memory browser session (no ad blocker, no page scripts),
// and the resulting cookies are copied into YouTube Music's own session afterwards.
const SIGNIN_PARTITION = 'tune-google-signin';

const SITES = {
  'persist:ytmusic': { home: 'https://music.youtube.com/', name: 'YouTube Music' },
  'persist:spotify': { home: 'https://open.spotify.com/', name: 'Spotify' },
};

// Hosts that may open as in-app pop-up windows (sign-in flows). Everything else opens in the browser.
const AUTH_HOSTS = [
  'accounts.google.com',
  'accounts.youtube.com',
  'accounts.spotify.com',
  'challenge.spotify.com',
  'www.facebook.com',
];

const chromeMajor = String(process.versions.chrome || '140').split('.')[0];
const CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;
const FIREFOX_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';

const hostOf = (u) => {
  try {
    return new URL(u).hostname;
  } catch {
    return '';
  }
};
const isAuthHost = (u) => {
  const h = hostOf(u);
  return AUTH_HOSTS.some((a) => h === a || h.endsWith(`.${a}`));
};

let mainWindow = null;
let notify = () => {};

function configureSession(partition, adblockOn, adblock) {
  const ses = session.fromPartition(partition);
  ses.setUserAgent(CHROME_UA);
  ses.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(['fullscreen', 'mediaKeySystem', 'clipboard-sanitized-write', 'speaker-selection'].includes(permission));
  });
  if (adblockOn) adblock.enable(ses);
  return ses;
}

/**
 * A session that looks like plain Firefox to Google. Google blocks sign-in from browsers it thinks
 * are embedded; the usual giveaways are Chromium's client-hint headers (sec-ch-ua…) and
 * navigator.userAgentData contradicting a Firefox user agent, and blocked anti-abuse scripts.
 */
function signinSession() {
  const ses = session.fromPartition(SIGNIN_PARTITION);
  if (!ses.__tuneReady) {
    ses.__tuneReady = true;
    ses.setUserAgent(FIREFOX_UA, 'en-US,en;q=0.9');
    ses.webRequest.onBeforeSendHeaders((details, cb) => {
      const headers = details.requestHeaders;
      for (const k of Object.keys(headers)) if (/^sec-ch-ua/i.test(k)) delete headers[k];
      headers['User-Agent'] = FIREFOX_UA;
      cb({ requestHeaders: headers });
    });
    ses.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  }
  return ses;
}

async function copyCookies(from, to) {
  const cookies = await from.cookies.get({});
  let copied = 0;
  for (const c of cookies) {
    const host = c.domain.replace(/^\./, '');
    const details = { url: `https://${host}${c.path || '/'}`, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite };
    if (!c.hostOnly) details.domain = c.domain;
    if (c.expirationDate) details.expirationDate = c.expirationDate;
    try {
      await to.cookies.set(details);
      copied++;
    } catch {
      /* a cookie the target refuses (e.g. odd SameSite combination): skip it */
    }
  }
  await to.cookies.flushStore();
  return copied;
}

let signinWin = null;

function openGoogleSignIn() {
  if (signinWin && !signinWin.isDestroyed()) {
    signinWin.focus();
    return;
  }
  const ses = signinSession();
  const win = new BrowserWindow({
    width: 480,
    height: 720,
    parent: mainWindow || undefined,
    autoHideMenuBar: true,
    title: 'Sign in to YouTube Music',
    backgroundColor: '#ffffff',
    webPreferences: { session: ses, preload: SIGNIN_PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  signinWin = win;
  win.on('closed', () => (signinWin = null));
  win.webContents.setUserAgent(FIREFOX_UA);
  // Links that open new windows inside sign-in (help pages, "learn more") go to the real browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  const cont = encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&app=desktop&next=https%3A%2F%2Fmusic.youtube.com%2F');
  win.loadURL(`https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&passive=true&continue=${cont}`);
  let done = false;
  const check = async (url) => {
    if (done || hostOf(url) !== 'music.youtube.com') return;
    done = true;
    try {
      await copyCookies(ses, session.fromPartition('persist:ytmusic'));
    } catch (err) {
      console.error('[signin] could not copy cookies:', err.message);
    }
    notify('guest:login-done', 'ytm');
    setTimeout(() => !win.isDestroyed() && win.close(), 300);
  };
  // Only once YouTube Music has actually loaded: by then every cookie from the redirect chain is stored.
  win.webContents.on('did-navigate', (_e, url) => check(url));
}

const isGoogleAuth = (u) => {
  const h = hostOf(u);
  return h === 'accounts.google.com' || h === 'accounts.youtube.com';
};

function hookGuest(wc) {
  // Ctrl+R / F5 inside an embedded site (its pane has keyboard focus): reload that site.
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if ((input.control && !input.alt && String(input.key).toLowerCase() === 'r') || input.key === 'F5') {
      e.preventDefault();
      wc.reload();
    }
  });
  wc.setWindowOpenHandler(({ url }) => {
    // Google sign-in pop-ups would carry the embedded browser's identity: use the clean window.
    if (isGoogleAuth(url)) {
      openGoogleSignIn();
      return { action: 'deny' };
    }
    if (isAuthHost(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true, parent: mainWindow || undefined },
      };
    }
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // YouTube Music's own "Sign in" button navigates to Google: use our sign-in window instead.
  const toSignin = (e) => {
    if (isGoogleAuth(e.url) && hostOf(wc.getURL()).endsWith('youtube.com')) {
      e.preventDefault();
      openGoogleSignIn();
    }
  };
  wc.on('will-navigate', toSignin);
  wc.on('will-redirect', toSignin);
}

// Incognito sessions: in memory only (no "persist:" prefix), one per incognito stretch.
const PRIVATE_RE = /^ytm-private-\d+$/;
const configured = new Set();
let adblockRef = null;
let adblockEnabled = () => true;

async function forget(partition) {
  if (!PRIVATE_RE.test(String(partition || ''))) return false;
  await session.fromPartition(partition).clearStorageData();
  await session.fromPartition(partition).clearCache();
  configured.delete(partition);
  return true;
}

function install({ window, send, adblock, adblockOn, isAdblockOn }) {
  mainWindow = window;
  notify = send;
  adblockRef = adblock;
  if (isAdblockOn) adblockEnabled = isAdblockOn;
  for (const p of Object.keys(SITES)) configureSession(p, adblockOn, adblock);

  window.webContents.on('will-attach-webview', (e, webPreferences, params) => {
    const isPrivate = PRIVATE_RE.test(params.partition || '');
    if (!SITES[params.partition] && !isPrivate) {
      e.preventDefault();
      return;
    }
    if (isPrivate && !configured.has(params.partition)) {
      configured.add(params.partition);
      configureSession(params.partition, adblockEnabled(), adblockRef);
    }
    delete webPreferences.preloadURL;
    webPreferences.preload = GUEST_PRELOAD;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.backgroundThrottling = false;
    webPreferences.autoplayPolicy = 'no-user-gesture-required';
    webPreferences.spellcheck = false;
  });

  app.on('web-contents-created', (_e, wc) => {
    if (wc.getType() === 'webview') hookGuest(wc);
  });
}

async function setAdblock(on, adblock) {
  for (const p of [...Object.keys(SITES), ...configured]) {
    const ses = session.fromPartition(p);
    if (on) await adblock.enable(ses);
    else await adblock.disable(ses);
  }
}

// The cookie each site keeps while you're signed in: lets Tune it know without loading the site.
const LOGIN_COOKIES = { 'persist:spotify': ['sp_dc'], 'persist:ytmusic': ['SAPISID', '__Secure-3PAPISID'] };
async function hasLogin(partition) {
  const names = LOGIN_COOKIES[partition];
  if (!names) return false;
  const jar = session.fromPartition(partition).cookies;
  for (const name of names) if ((await jar.get({ name })).some((c) => c.value)) return true;
  return false;
}

async function signOut(partition) {
  if (!SITES[partition]) return false;
  await session.fromPartition(partition).clearStorageData();
  if (partition === 'persist:ytmusic') await session.fromPartition(SIGNIN_PARTITION).clearStorageData();
  return true;
}

module.exports = { install, setAdblock, signOut, hasLogin, forget, openGoogleSignIn, CHROME_UA, SITES };
