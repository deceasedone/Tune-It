'use strict';
/**
 * "Now playing" hub for the desktop overlay. Two inputs:
 *  - Tune it's own player (sent by the main window)
 *  - any other app via Windows media controls (smtc.ps1 child process)
 * The overlay follows whichever is playing, preferring Tune it.
 */
const path = require('path');
const { spawn } = require('child_process');
const readline = require('readline');

let tune = null;
let system = null;
let child = null;
let wanted = false;
let restartTimer = null;
let listener = () => {};

const PS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const SCRIPT = path.join(__dirname, 'smtc.ps1');

function current() {
  if (tune && tune.playing) return tune;
  if (system && system.playing) return system;
  return tune || system;
}

function emit() {
  listener(current());
}

function setTune(np) {
  tune = np && np.title ? { ...np, source: 'tune' } : null;
  emit();
}

function onLine(line) {
  let d;
  try {
    d = JSON.parse(line);
  } catch {
    return;
  }
  if (d.error || d.none) {
    if (system) {
      system = null;
      emit();
    }
    return;
  }
  const playing = d.status === 'Playing';
  const prevThumb = system && system.key === d.key ? system.artwork : '';
  // Position is reported as of `updated`; when that's missing, assume "now".
  const positionAt = d.updated > 0 ? d.updated : Date.now();
  const next = {
    source: 'system',
    app: d.app || '',
    key: d.key,
    title: d.title || '',
    artist: d.artist || '',
    album: d.album || '',
    duration: d.duration || 0,
    position: d.position || 0,
    positionAt,
    playing,
    artwork: d.thumb || prevThumb || '',
  };
  const changed =
    !system ||
    system.key !== next.key ||
    system.playing !== next.playing ||
    Math.abs(system.position - next.position) > 1.5 ||
    system.positionAt !== next.positionAt ||
    system.artwork !== next.artwork;
  system = next;
  if (changed) emit();
}

function start() {
  wanted = true;
  if (child || process.platform !== 'win32') return;
  child = spawn(PS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT], { windowsHide: true });
  readline.createInterface({ input: child.stdout }).on('line', onLine);
  child.stderr.on('data', () => {});
  child.on('exit', () => {
    child = null;
    if (wanted) restartTimer = setTimeout(start, 5000);
  });
}

function stop() {
  wanted = false;
  clearTimeout(restartTimer);
  if (child) child.kill();
  child = null;
  system = null;
}

module.exports = { start, stop, setTune, current, onChange: (fn) => (listener = fn), running: () => !!child };
