/**
 * Turns raw spectrum data from whichever source is active into a smooth,
 * normalised frame the visualizers draw from:
 *   bands[64] 0..1 (log-spaced 35 Hz–12 kHz), wave[256] -1..1,
 *   bass / mid / treble / energy 0..1, beat (1 on a kick, decays to 0).
 * Sources: 'local' (our <audio> graph), 'guest' (YouTube Music tap over IPC),
 * 'system' (Windows loopback capture), falling back to a gentle synthetic pulse.
 */
import { settings } from '../settings.js';

const N = 64;
const F_LO = 35;
const F_HI = 12000;
const FLOOR = 0.42;

export const frame = {
  bands: new Float32Array(N),
  wave: new Float32Array(256),
  bass: 0,
  mid: 0,
  treble: 0,
  energy: 0,
  beat: 0,
  live: false,
};

let mode = 'none';
let playing = false;
let localAnalyser = null;
let guestFrame = null;
let loop = null;
let loopStarting = null;
let peak = 0.4;
let bassAvg = 0.2;
let lastBeat = 0;
const raw = new Float32Array(N);
let freqBuf = new Uint8Array(1024);
let waveBuf = new Uint8Array(2048);

export const analysisInfo = () => ({ mode, live: frame.live, system: !!loop });

export function attachLocal(analyser) {
  localAnalyser = analyser;
}

export function pushGuest(d) {
  guestFrame = { f: d.f, w: d.w, sr: d.sr || 48000, at: performance.now() };
}

export function setPlaying(p) {
  playing = p;
}

export async function setMode(next) {
  mode = next;
  if (next === 'system' && settings.viz.loopback) await startLoopback();
  else stopLoopback();
}

async function startLoopback() {
  if (loop || loopStarting) return loopStarting;
  loopStarting = (async () => {
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: { width: 2, height: 2, frameRate: 1 } });
    } catch {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { mandatory: { chromeMediaSource: 'desktop' } },
          video: { mandatory: { chromeMediaSource: 'desktop', maxWidth: 2, maxHeight: 2, maxFrameRate: 1 } },
        });
      } catch {
        stream = null;
      }
    }
    if (!stream || !stream.getAudioTracks().length) {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      return null;
    }
    stream.getVideoTracks().forEach((t) => t.stop());
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.55;
    src.connect(analyser);
    loop = { ctx, analyser, stream };
    return loop;
  })();
  try {
    return await loopStarting;
  } finally {
    loopStarting = null;
  }
}

function stopLoopback() {
  if (!loop) return;
  loop.stream.getTracks().forEach((t) => t.stop());
  loop.ctx.close();
  loop = null;
}

function bandsFromBytes(bytes, count, sampleRate, fftSize) {
  const binHz = sampleRate / fftSize;
  for (let k = 0; k < N; k++) {
    const f0 = F_LO * Math.pow(F_HI / F_LO, k / N);
    const f1 = F_LO * Math.pow(F_HI / F_LO, (k + 1) / N);
    let i0 = Math.floor(f0 / binHz);
    let i1 = Math.max(i0, Math.floor(f1 / binHz));
    i0 = Math.min(i0, count - 1);
    i1 = Math.min(i1, count - 1);
    let m = 0;
    for (let i = i0; i <= i1; i++) if (bytes[i] > m) m = bytes[i];
    // Byte spectra sit on a high dB floor; cut it so quiet bands actually go quiet.
    raw[k] = Math.max(0, (m / 255 - FLOOR) / (1 - FLOOR));
  }
}

function synth(now) {
  const t = now / 1000;
  const beatT = (t * 2) % 1; // 120 bpm
  const kick = Math.exp(-beatT * 7);
  for (let k = 0; k < N; k++) {
    const x = k / N;
    raw[k] = playing
      ? Math.max(0, 0.28 + 0.16 * Math.sin(t * 1.7 + k * 0.37) + 0.1 * Math.sin(t * 3.1 - k * 0.21) + kick * 0.45 * Math.max(0, 1 - x * 3)) * (1 - x * 0.45)
      : 0.02;
  }
  for (let i = 0; i < 256; i++) frame.wave[i] = playing ? Math.sin(i * 0.12 + t * 6) * 0.25 * (0.6 + kick * 0.6) : 0;
}

/** Advance one frame. Called once per animation frame by the visualizer loop. */
export function update(now, dt) {
  let live = false;
  if (mode === 'local' && localAnalyser) {
    if (freqBuf.length !== localAnalyser.frequencyBinCount) freqBuf = new Uint8Array(localAnalyser.frequencyBinCount);
    if (waveBuf.length !== localAnalyser.fftSize) waveBuf = new Uint8Array(localAnalyser.fftSize);
    localAnalyser.getByteFrequencyData(freqBuf);
    localAnalyser.getByteTimeDomainData(waveBuf);
    bandsFromBytes(freqBuf, freqBuf.length, localAnalyser.context.sampleRate, localAnalyser.fftSize);
    const step = waveBuf.length / 256;
    for (let i = 0; i < 256; i++) frame.wave[i] = (waveBuf[Math.floor(i * step)] - 128) / 128;
    live = true;
  } else if (mode === 'guest' && guestFrame && now - guestFrame.at < 400) {
    bandsFromBytes(guestFrame.f, guestFrame.f.length, guestFrame.sr, 2048);
    for (let i = 0; i < 256; i++) frame.wave[i] = (guestFrame.w[i] - 128) / 128;
    live = true;
  } else if (mode === 'system' && loop) {
    const a = loop.analyser;
    if (freqBuf.length !== a.frequencyBinCount) freqBuf = new Uint8Array(a.frequencyBinCount);
    if (waveBuf.length !== a.fftSize) waveBuf = new Uint8Array(a.fftSize);
    a.getByteFrequencyData(freqBuf);
    a.getByteTimeDomainData(waveBuf);
    bandsFromBytes(freqBuf, freqBuf.length, loop.ctx.sampleRate, a.fftSize);
    const step = waveBuf.length / 256;
    for (let i = 0; i < 256; i++) frame.wave[i] = (waveBuf[Math.floor(i * step)] - 128) / 128;
    live = raw.some((v) => v > 0.02);
  }
  if (!live) synth(now);
  frame.live = live;

  // Shape: expand dynamics, lift the treble, auto-gain to fill the range.
  const sens = settings.viz.sensitivity || 1;
  let maxv = 0;
  for (let k = 0; k < N; k++) {
    let v = Math.pow(raw[k], 1.3) * (0.9 + (0.45 * k) / N) * sens;
    raw[k] = v;
    if (v > maxv) maxv = v;
  }
  // Slow auto-gain: adapts to loud vs quiet songs without flattening the beat.
  peak = Math.max(peak * (1 - dt * 0.15), maxv, 0.35);
  const release = 1 - Math.min(0.95, settings.viz.smoothing || 0.7);
  let bass = 0;
  let mid = 0;
  let treble = 0;
  for (let k = 0; k < N; k++) {
    const target = Math.min(1, (raw[k] / peak) * 0.9);
    const prev = frame.bands[k];
    const rate = target > prev ? 0.55 : release * 0.6;
    const v = prev + (target - prev) * Math.min(1, rate * dt * 60);
    frame.bands[k] = v;
    if (k < 7) bass += v;
    else if (k < 30) mid += v;
    else treble += v;
  }
  frame.bass = bass / 7;
  frame.mid = mid / 23;
  frame.treble = treble / (N - 30);
  frame.energy = frame.bass * 0.5 + frame.mid * 0.35 + frame.treble * 0.15;

  // Beat: bass jumps clearly above its running average.
  bassAvg += (frame.bass - bassAvg) * Math.min(1, dt * 2.5);
  if (frame.bass > bassAvg * 1.25 + 0.06 && now - lastBeat > 280 && playing) {
    lastBeat = now;
    frame.beat = 1;
  } else frame.beat = Math.max(0, frame.beat - dt * 4.5);
}
