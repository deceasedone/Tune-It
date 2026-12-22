'use strict';
/**
 * Network + cosmetic ad/tracker blocking for the embedded streaming sessions,
 * using Ghostery's engine with EasyList/EasyPrivacy/uBlock lists. The compiled
 * engine is cached on disk so startup stays fast after the first run.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, ipcMain } = require('electron');

let blocker = null;
let initPromise = null;

/**
 * Extra rules on top of the standard lists, taken from what SpotX switches off in the Spotify
 * desktop app, translated for the web player: event logging (gabo-receiver), Sentry error
 * reports, sponsored-playlist and "leave-behind" ad calls, plus hiding upgrade prompts and ad slots.
 */
const EXTRA_FILTERS = [
  '||spclient.wg.spotify.com/gabo-receiver-service^',
  '||sentry.io^$domain=open.spotify.com',
  '||spclient.wg.spotify.com^*/sponsoredplaylist',
  '||spclient.wg.spotify.com^*/leavebehinds',
  'open.spotify.com##[data-testid*="upsell"]',
  'open.spotify.com##[data-testid*="upgrade-button"]',
  'open.spotify.com##[data-testid*="leavebehind"]',
  'open.spotify.com##[data-testid*="sponsored"]',
  'open.spotify.com##[data-testid*="ad-slot"]',
  'open.spotify.com##[data-testid="home-ad-card"]',
  'open.spotify.com##a[href*="spotify.com/premium"]',
  'open.spotify.com##button[aria-label="Upgrade to Premium"]',
];
const active = new Set();
const stats = { blocked: 0, since: Date.now(), byHost: {} };
let onStats = () => {};

/**
 * Load the finished blocker (standard lists plus EXTRA_FILTERS). Adding the extra rules rebuilds the
 * whole engine, about 0.6 s and 90 MB, so that's done once and the result saved. The file name follows
 * the rules and the library version, so changing either makes a new one.
 */
async function loadBlocker(ElectronBlocker) {
  const dir = app.getPath('userData');
  const enginePath = path.join(dir, 'adblock-engine.bin');
  const { version } = require('@ghostery/adblocker-electron/package.json');
  const tag = crypto.createHash('sha1').update(JSON.stringify([version, EXTRA_FILTERS])).digest('hex').slice(0, 10);
  const readyPath = path.join(dir, `adblock-ready-${tag}.bin`);
  try {
    const [ready, base] = await Promise.all([fs.promises.stat(readyPath), fs.promises.stat(enginePath)]);
    if (ready.mtimeMs >= base.mtimeMs) return ElectronBlocker.deserialize(new Uint8Array(await fs.promises.readFile(readyPath)));
  } catch {
    /* not saved yet, or from another version: build it below */
  }
  const engine = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, {
    path: enginePath,
    read: fs.promises.readFile,
    write: fs.promises.writeFile,
  });
  try {
    engine.updateFromDiff({ added: EXTRA_FILTERS });
  } catch (err) {
    console.warn('[adblock] extra filters skipped:', err.message);
    return engine;
  }
  try {
    for (const f of await fs.promises.readdir(dir)) if (/^adblock-ready-[0-9a-f]+\.bin$/.test(f)) await fs.promises.unlink(path.join(dir, f));
    await fs.promises.writeFile(`${readyPath}.tmp`, engine.serialize());
    await fs.promises.rename(`${readyPath}.tmp`, readyPath);
  } catch (err) {
    console.warn('[adblock] not saved:', err.message);
  }
  return engine;
}

function init() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const { ElectronBlocker } = require('@ghostery/adblocker-electron');
      blocker = await loadBlocker(ElectronBlocker);
      let pending = null;
      blocker.on('request-blocked', (req) => {
        stats.blocked += 1;
        try {
          const host = new URL(req.url).hostname;
          stats.byHost[host] = (stats.byHost[host] || 0) + 1;
        } catch {
          /* ignore malformed */
        }
        if (!pending) {
          pending = setTimeout(() => {
            pending = null;
            onStats(status());
          }, 1000);
        }
      });
      return blocker;
    } catch (err) {
      console.warn('[adblock] engine unavailable:', err.message);
      return null;
    }
  })();
  return initPromise;
}

// Ghostery registers these IPC handlers globally on every enable; they serve all sessions.
const CHANNELS = ['@ghostery/adblocker/inject-cosmetic-filters', '@ghostery/adblocker/is-mutation-observer-enabled'];

async function enable(ses) {
  const b = await init();
  if (!b || active.has(ses)) return;
  for (const c of CHANNELS) ipcMain.removeHandler(c);
  b.enableBlockingInSession(ses);
  active.add(ses);
}

async function disable(ses) {
  const b = await init();
  if (!b || !active.has(ses)) return;
  b.disableBlockingInSession(ses);
  active.delete(ses);
  // Disabling one session removed the shared handlers; restore them for the others.
  if (active.size) {
    for (const c of CHANNELS) ipcMain.removeHandler(c);
    ipcMain.handle(CHANNELS[0], (e, url, msg) => b.onInjectCosmeticFilters(e, url, msg));
    ipcMain.handle(CHANNELS[1], (e) => b.onIsMutationObserverEnabled(e));
  }
}

function status() {
  const top = Object.entries(stats.byHost)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([host, count]) => ({ host, count }));
  return { ready: !!blocker, enabled: active.size > 0, blocked: stats.blocked, since: stats.since, top };
}

module.exports = { init, enable, disable, status, setListener: (fn) => (onStats = fn) };
