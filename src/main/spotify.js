'use strict';
/**
 * Spotify Web API via Authorization Code + PKCE (no client secret).
 * The user registers their own app at developer.spotify.com and pastes its Client ID.
 * Redirect URI to register: http://127.0.0.1:8974/callback
 * Since Feb 2026 a new development-mode app only works while its owner has Premium.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { app, shell, safeStorage, net } = require('electron');
const store = require('./store');
const { createVerifier, pkceChallenge } = require('./pkce');
const incognito = require('./incognito');

const PORT = 8974;
const REDIRECT_PATH = '/callback';
const SCOPES = [
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'user-read-recently-played',
  'user-top-read',
  'user-library-read',
  'user-library-modify',
  'playlist-read-private',
  'playlist-read-collaborative',
].join(' ');

const tokenFile = () => path.join(app.getPath('userData'), 'spotify-token.bin');
let token = null;
let loginInFlight = null;

function clientId() {
  return (store.read('spotify-config', {}).clientId || '').trim();
}

function setClientId(id) {
  store.write('spotify-config', { clientId: String(id || '').trim() }, { immediate: true });
  return status();
}

function loadToken() {
  if (token) return token;
  try {
    const raw = fs.readFileSync(tokenFile());
    const json = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf8');
    token = JSON.parse(json);
  } catch {
    token = null;
  }
  return token;
}

function saveToken(t) {
  token = t;
  const json = JSON.stringify(t);
  const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(json) : Buffer.from(json, 'utf8');
  fs.writeFileSync(tokenFile(), data);
}

function logout() {
  token = null;
  try {
    fs.unlinkSync(tokenFile());
  } catch {
    /* already gone */
  }
  return status();
}

function status() {
  const t = loadToken();
  return { clientId: clientId(), connected: !!(t && t.refresh_token), scope: t ? t.scope : null };
}

async function tokenRequest(params) {
  const res = await net.fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error_description || body.error || `Spotify token HTTP ${res.status}`);
  return body;
}

function successPage(ok, message) {
  return `<!doctype html><meta charset="utf-8"><title>Tune it</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#15131C;color:#ECE7F4;font:16px 'Segoe UI',system-ui">
<div style="text-align:center;max-width:28em"><h1 style="font-weight:650;margin:0 0 .4em">${ok ? 'Spotify is connected' : 'Spotify didn’t connect'}</h1>
<p style="color:#A7A0B8;margin:0">${message}</p></div></body>`;
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(port));
  });
}

async function login() {
  if (loginInFlight) return loginInFlight;
  const id = clientId();
  if (!id) throw new Error('Add your Spotify Client ID first.');
  loginInFlight = (async () => {
    const verifier = createVerifier();
    const state = crypto.randomBytes(16).toString('hex');
    let settle;
    const done = new Promise((resolve, reject) => (settle = { resolve, reject }));
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, `http://127.0.0.1`);
      if (url.pathname !== REDIRECT_PATH) {
        res.writeHead(404).end();
        return;
      }
      const err = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      if (err || !code || url.searchParams.get('state') !== state) {
        res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' }).end(successPage(false, err ? `Spotify said: ${err}.` : 'The sign-in response was invalid. Try again from Tune it.'));
        settle.reject(new Error(err || 'Invalid Spotify callback'));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(successPage(true, 'You can close this tab and go back to Tune it.'));
      settle.resolve(code);
    });
    // PKCE accepts any loopback port as long as the path matches the registered URI.
    let port = PORT;
    for (let i = 0; i < 5; i++) {
      try {
        await listen(server, PORT + i);
        port = PORT + i;
        break;
      } catch (e) {
        if (i === 4) throw new Error(`Port ${PORT} is busy, so Spotify can't call Tune it back.`);
      }
    }
    const redirectUri = `http://127.0.0.1:${port}${REDIRECT_PATH}`;
    const auth = new URL('https://accounts.spotify.com/authorize');
    auth.search = new URLSearchParams({
      client_id: clientId(),
      response_type: 'code',
      redirect_uri: redirectUri,
      code_challenge_method: 'S256',
      code_challenge: pkceChallenge(verifier),
      scope: SCOPES,
      state,
    }).toString();
    await shell.openExternal(auth.toString());
    const timeout = setTimeout(() => settle.reject(new Error('Spotify sign-in timed out.')), 5 * 60 * 1000);
    try {
      const code = await done;
      const t = await tokenRequest({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId(),
        code_verifier: verifier,
      });
      saveToken({ ...t, expires_at: Date.now() + t.expires_in * 1000 });
      return status();
    } finally {
      clearTimeout(timeout);
      server.close();
    }
  })();
  try {
    return await loginInFlight;
  } finally {
    loginInFlight = null;
  }
}

async function accessToken(force = false) {
  const t = loadToken();
  if (!t) throw Object.assign(new Error('Spotify is not connected.'), { code: 'NOT_CONNECTED' });
  if (!force && t.expires_at - Date.now() > 60_000) return t.access_token;
  const fresh = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: clientId() });
  saveToken({ ...t, ...fresh, refresh_token: fresh.refresh_token || t.refresh_token, expires_at: Date.now() + fresh.expires_in * 1000 });
  return token.access_token;
}

/** Proxy a Web API call. Returns { ok, status, data, error }. */
async function api(method, apiPath, opts = {}) {
  if (typeof apiPath !== 'string' || !apiPath.startsWith('/') || apiPath.includes('..')) {
    return { ok: false, status: 400, error: 'Bad path' };
  }
  const url = new URL(`https://api.spotify.com/v1${apiPath}`);
  for (const [k, v] of Object.entries(opts.query || {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  for (let attempt = 0; attempt < 2; attempt++) {
    let tok;
    try {
      tok = await accessToken(attempt > 0);
    } catch (err) {
      return { ok: false, status: 401, error: err.message, code: err.code || 'AUTH' };
    }
    const res = await incognito.fetch(url.toString(), {
      method,
      headers: { authorization: `Bearer ${tok}`, ...(opts.body ? { 'content-type': 'application/json' } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (res.status === 401 && attempt === 0) continue;
    if (res.status === 204 || res.status === 202) return { ok: true, status: res.status, data: null };
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) {
      const msg = (data && data.error && (data.error.message || data.error)) || `HTTP ${res.status}`;
      return { ok: false, status: res.status, error: String(msg), retryAfter: res.headers.get('retry-after') };
    }
    return { ok: true, status: res.status, data };
  }
  return { ok: false, status: 401, error: 'Spotify authorization failed.' };
}

module.exports = { status, setClientId, login, logout, api, REDIRECT_URI: `http://127.0.0.1:${PORT}${REDIRECT_PATH}` };
