// Original score for the AFTERBELL intro, synthesized from scratch and timed to index.html's timeline.
// node brand/x/video/gen-score.mjs  ->  brand/x/video/afterbell-score.wav (48 kHz, 16-bit stereo)
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SR = 48000, DUR = 16.6, N = Math.ceil(SR * DUR);
const L = new Float32Array(N), R = new Float32Array(N);
const TAU = Math.PI * 2;

// timeline anchors (must match index.html)
const A0 = 4.25, STEP = 0.96, R0 = A0 + 6 * STEP + 0.1, M0 = R0 + 2.25, W0 = M0 + 1.45;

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

/* ---- pad: A drone that lifts to A major on "verified" ---- */
{
  const voices = [[55, 0.32], [110, 0.2], [164.81, 0.12], [220, 0.07], [329.63, 0.035]];
  const third = 277.18; // C#4 — enters on verify
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    let lvl = Math.min(1, t / 1.6);
    lvl *= 1 + 0.25 * Math.exp(-Math.pow((t - 1.6) / 0.6, 2));             // swell as the number rises
    if (t > 3.25 && t < 4.2) lvl *= 0.75;                                    // dims with "not your exit"
    if (t > DUR - 0.7) lvl *= Math.max(0, (DUR - t) / 0.7);                  // fade for a clean loop
    let v = 0;
    for (const [f, a] of voices) v += a * (Math.sin(TAU * f * t) + 0.5 * Math.sin(TAU * f * 1.003 * t + 1));
    const th = Math.min(1, Math.max(0, (t - (R0 + 1.25)) / 0.8));
    v += th * 0.06 * (Math.sin(TAU * third * t) + Math.sin(TAU * third * 1.004 * t));
    const wob = 1 + 0.08 * Math.sin(TAU * 0.25 * t);
    add(i, v * lvl * wob * 0.22, Math.sin(TAU * 0.07 * t) * 0.2);
  }
}

/* ---- 0.0–4.0 opening ---- */
noise(0.0, 1.3, (u) => 200 + 3800 * u * u, (u) => 0.12 * Math.sin(Math.PI * Math.min(1, u * 1.1)));   // horizon ignites
{ const n = "10,000 RIPE · paired with NVDA".length; for (let i = 0; i < n; i++) click(0.45 + (i * 0.75) / n, 0.035 + 0.015 * ((i * 7) % 3)); }
noise(1.12, 0.22, (u) => 800 + 5000 * u, (u) => 0.1 * u);                    // whoosh into the number
kick(1.32, 0.42); pluck(1.34, 220, { amp: 0.12, dec: 1.4 });                 // number lands
glide(3.25, 0.7, 440, 311, 0.07);                                            // "that's not your exit"

/* ---- 4.25–10.1 six agents ---- */
const SCALE = [440, 523.25, 587.33, 659.25, 783.99, 880];
for (let i = 0; i < 6; i++) {
  const at = A0 + i * STEP;
  pluck(at, SCALE[i], { amp: 0.2, dec: 0.7, pan: (i - 2.5) * 0.12 });
  pluck(at + 0.02, SCALE[i] / 2, { amp: 0.08, dec: 0.5 });
  kick(at, 0.3); kick(at + STEP / 2, 0.18);
  click(at + STEP / 4, 0.025); click(at + (3 * STEP) / 4, 0.025);
}

/* ---- 10.1–12.3 the real exit ---- */
{ const s = R0 + 0.25, d = 1.1, n = 26; // ticks follow the counter's power3.inOut
  for (let i = 0; i < n; i++) { const u = i / (n - 1); const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; click(s + e * d, 0.03); } }
for (const [f, dt] of [[880, 0], [1108.73, 0.06], [1318.51, 0.12]]) pluck(R0 + 1.3 + dt, f, { amp: 0.13, dec: 1.2 });   // verified

/* ---- 12.3–16.6 the bars become the mark, the bell strikes ---- */
noise(M0 + 0.05, 0.95, (u) => 300 + 6000 * Math.sin(Math.PI * u), (u) => 0.14 * Math.sin(Math.PI * u));
bell(M0 + 0.95, 220, 0.36);
kick(M0 + 0.95, 0.4);
pluck(W0 + 1.25, 1318.51, { amp: 0.05, dec: 0.6 });                          // handle

/* ---- master: gentle saturation, normalize to -1 dBFS ---- */
let peak = 0;
for (let i = 0; i < N; i++) { L[i] = Math.tanh(L[i] * 1.2); R[i] = Math.tanh(R[i] * 1.2); peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); }
const g = 0.89 / peak;
const buf = Buffer.alloc(44 + N * 4);
buf.write("RIFF", 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) { buf.writeInt16LE(Math.round(L[i] * g * 32767), 44 + i * 4); buf.writeInt16LE(Math.round(R[i] * g * 32767), 46 + i * 4); }
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "afterbell-score.wav");
writeFileSync(out, buf);
console.log("wrote", out, DUR + "s");
