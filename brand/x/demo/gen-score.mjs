// Original score for the AFTERBELL product demo, timed to brand/x/demo/index.html.
// node brand/x/demo/gen-score.mjs  ->  brand/x/demo/demo-score.wav
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SR = 48000, DUR = 44, N = Math.ceil(SR * DUR);
const L = new Float32Array(N), R = new Float32Array(N);
const TAU = Math.PI * 2;


// deterministic noise
let seed = 1234567;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;

const add = (i, v, pan = 0) => { if (i < 0 || i >= N) return; L[i] += v * (1 - Math.max(0, pan)); R[i] += v * (1 + Math.min(0, pan)); };
const env = (t, a, d) => (t < 0 ? 0 : t < a ? t / a : Math.exp(-(t - a) / d));

/* bell-like pluck: a few partials, fast decay */
function pluck(at, f, { amp = 0.22, dec = 0.9, pan = 0 } = {}) {
  const parts = [[1, 1, 1], [2.0, 0.42, 0.55], [3.01, 0.2, 0.35], [4.2, 0.08, 0.2]];
  const s0 = Math.floor(at * SR), len = Math.floor((dec * 5) * SR);
  for (let k = 0; k < len; k++) {
    const t = k / SR; let v = 0;
    for (const [r, a, dm] of parts) v += a * Math.sin(TAU * f * r * t) * env(t, 0.004, dec * dm);
    add(s0 + k, v * amp, pan);
  }
}
/* struck bell: inharmonic partials, long decay (the closing bell) */
function bell(at, f, amp = 0.34) {
  const parts = [[0.5, 0.55, 3.6], [1, 1, 2.6], [1.183, 0.5, 2.0], [1.506, 0.42, 1.6], [2.0, 0.34, 1.3], [2.514, 0.22, 0.9], [2.662, 0.18, 0.8], [3.011, 0.14, 0.6], [4.166, 0.08, 0.4]];
  const s0 = Math.floor(at * SR), len = Math.floor(3.6 * SR);
  for (let k = 0; k < len; k++) {
    const t = k / SR; let v = 0;
    for (const [r, a, d] of parts) v += a * Math.sin(TAU * f * r * t + r) * env(t, 0.002, d);
    const shimmer = 1 + 0.04 * Math.sin(TAU * 4.5 * t);
    add(s0 + k, v * amp * shimmer * 0.5, -0.1); add(s0 + k + 240, v * amp * shimmer * 0.5, 0.1);
  }
}
/* soft sub kick */
function kick(at, amp = 0.32) {
  const s0 = Math.floor(at * SR), len = Math.floor(0.35 * SR); let ph = 0;
  for (let k = 0; k < len; k++) { const t = k / SR; const f = 45 + 75 * Math.exp(-t / 0.04); ph += TAU * f / SR; add(s0 + k, Math.sin(ph) * env(t, 0.003, 0.11) * amp); }
}
/* filtered noise with time-varying lowpass cutoff + amplitude */
function noise(at, dur, cutoff, ampf, pan = 0) {
  const s0 = Math.floor(at * SR), len = Math.floor(dur * SR); let y = 0;
  for (let k = 0; k < len; k++) { const u = k / len; const fc = cutoff(u); const a = 1 - Math.exp(-TAU * fc / SR); y += a * (rnd() - y); add(s0 + k, y * ampf(u), pan); }
}
const click = (at, amp = 0.05) => noise(at, 0.012, () => 6000, (u) => amp * (1 - u));
function glide(at, dur, f0, f1, amp = 0.08) {
  const s0 = Math.floor(at * SR), len = Math.floor(dur * SR); let ph = 0;
  for (let k = 0; k < len; k++) { const u = k / len; ph += TAU * (f0 * Math.pow(f1 / f0, u)) / SR; add(s0 + k, Math.sin(ph) * Math.sin(Math.PI * u) * amp); }
}

/* ---- pad: A drone, lifts to A major when the verified result lands (27s) ---- */
{
  const voices = [[55, 0.3], [110, 0.18], [164.81, 0.11], [220, 0.06]];
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    let lvl = Math.min(1, t / 2.5);
    if (t > DUR - 2.5) lvl *= Math.max(0, (DUR - t) / 2.5);
    let v = 0;
    for (const [f, a] of voices) v += a * (Math.sin(TAU * f * t) + 0.5 * Math.sin(TAU * f * 1.003 * t + 1));
    const th = Math.min(1, Math.max(0, (t - 27) / 1.2));
    v += th * 0.05 * (Math.sin(TAU * 277.18 * t) + Math.sin(TAU * 277.18 * 1.004 * t));
    add(i, v * lvl * (1 + 0.08 * Math.sin(TAU * 0.2 * t)) * 0.2, Math.sin(TAU * 0.06 * t) * 0.2);
  }
}
/* ---- title ---- */
noise(0.1, 1.6, (u) => 200 + 3800 * u * u, (u) => 0.1 * Math.sin(Math.PI * Math.min(1, u * 1.1)));
pluck(1.2, 440, { amp: 0.12, dec: 1.2 });
/* ---- typing the token (4.2–5.6s), size (5.8–6.1s), click (6.9s) ---- */
for (let i = 0; i < 22; i++) click(4.2 + i * 0.064, 0.03 + 0.012 * ((i * 7) % 3));
for (let i = 0; i < 5; i++) click(5.8 + i * 0.07, 0.03);
click(6.9, 0.09); kick(6.9, 0.22);
noise(7.3, 0.5, (u) => 600 + 5000 * u, (u) => 0.09 * Math.sin(Math.PI * u));          // to the app
click(10.2, 0.09); kick(10.2, 0.22);                                                    // start the analysis
/* ---- agents at work: soft pulse + a tick per time-lapse frame (11–27s) ---- */
for (let t = 11; t < 26.9; t += 0.5) { kick(t, 0.16); click(t + 0.25, 0.018); }
const SCALE = [440, 523.25, 587.33, 659.25, 783.99, 880];
for (let i = 0; i < 6; i++) pluck(11.5 + i * 2.4, SCALE[i], { amp: 0.11, dec: 0.8, pan: (i - 2.5) * 0.12 });
/* ---- verified result (27s) ---- */
for (const [f, dt] of [[880, 0], [1108.73, 0.06], [1318.51, 0.12]]) pluck(27 + dt, f, { amp: 0.13, dec: 1.3 });
noise(32.8, 0.5, (u) => 500 + 4000 * u, (u) => 0.07 * Math.sin(Math.PI * u));          // to watch
noise(36.8, 0.5, (u) => 500 + 4000 * u, (u) => 0.07 * Math.sin(Math.PI * u));          // to replay
/* ---- outro bell ---- */
noise(39.6, 0.9, (u) => 300 + 6000 * Math.sin(Math.PI * u), (u) => 0.1 * Math.sin(Math.PI * u));
bell(40.5, 220, 0.34); kick(40.5, 0.32);

/* ---- master: gentle saturation, normalize to -1 dBFS ---- */
let peak = 0;
for (let i = 0; i < N; i++) { L[i] = Math.tanh(L[i] * 1.2); R[i] = Math.tanh(R[i] * 1.2); peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); }
const g = 0.89 / peak;
const buf = Buffer.alloc(44 + N * 4);
buf.write("RIFF", 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) { buf.writeInt16LE(Math.round(L[i] * g * 32767), 44 + i * 4); buf.writeInt16LE(Math.round(R[i] * g * 32767), 46 + i * 4); }
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "demo-score.wav");
writeFileSync(out, buf);
console.log("wrote", out, DUR + "s");
