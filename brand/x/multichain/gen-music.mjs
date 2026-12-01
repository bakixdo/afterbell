// Original 30 s score for "AFTERBELL goes multichain": 120 BPM, D minor (Dm–Bb–F–C), every hit on a visual event.
// node brand/x/multichain/gen-music.mjs  ->  brand/x/multichain/music.wav (48 kHz, 16-bit stereo)
// Map: bell 0.1 · bars rise 3.8 · whip 7.65 / drop 8 · route 11–15 · checks 17–19.5 · breakdown 21.6–24 · hit 24 · logo bell 26.1
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SR = 48000, DUR = 30, N = SR * DUR, TAU = Math.PI * 2, BEAT = 0.5, BAR = 2;
const L = new Float32Array(N), R = new Float32Array(N);
const SL = new Float32Array(N), SRb = new Float32Array(N);
const DUCK = new Float32Array(N).fill(1);
let seed = 40713; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
const put = (i, v, pan = 0, send = 0) => { if (i < 0 || i >= N) return; const l = v * (1 - Math.max(0, pan)), r = v * (1 + Math.min(0, pan)); L[i] += l; R[i] += r; if (send) { SL[i] += l * send; SRb[i] += r * send; } };
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
const inRange = (t, a, b) => t >= a && t < b;

const CH = [
  { root: 38, pad: [50, 53, 57, 62], arp: [62, 65, 69, 72] }, // Dm
  { root: 34, pad: [50, 53, 58, 62], arp: [62, 65, 70, 74] }, // Bb
  { root: 41, pad: [48, 53, 57, 60], arp: [60, 65, 69, 72] }, // F
  { root: 36, pad: [48, 52, 55, 62], arp: [60, 64, 67, 74] }, // Cadd9
];
const chordAt = (t) => CH[Math.floor(t / BAR) % 4];
const drumsOn = (t) => inRange(t, 8, 16.1) || inRange(t, 16.5, 21.6) || inRange(t, 24, 25.8);
const hatsOn = (t) => drumsOn(t) || inRange(t, 4, 8);

/* ---------- instruments ---------- */
function kick(t0, amp = 0.9) {
  const s0 = Math.floor(t0 * SR), len = Math.floor(0.42 * SR); let ph = 0;
  for (let k = 0; k < len; k++) { const t = k / SR; const f = 44 + 120 * Math.exp(-t / 0.035); ph += TAU * f / SR;
    const v = Math.sin(ph) * Math.exp(-t / 0.16) + (k < 240 ? rnd() * 0.25 * (1 - k / 240) : 0); put(s0 + k, v * amp); }
  // sidechain: duck pad + bass for ~180 ms
  for (let k = 0; k < Math.floor(0.26 * SR); k++) { const i = s0 + k; if (i < N) DUCK[i] = Math.min(DUCK[i], 0.25 + 0.75 * Math.min(1, k / (0.2 * SR))); }
}
function clap(t0, amp = 0.38) {
  const s0 = Math.floor(t0 * SR), len = Math.floor(0.35 * SR); let lp = 0, hp = 0;
  for (let k = 0; k < len; k++) { const t = k / SR; const x = rnd(); lp += 0.25 * (x - lp); hp = x - lp; // band-ish
    const bursts = (t < 0.01 ? 1 : t < 0.02 ? 0.6 : 0) + Math.exp(-(t - 0.02) / 0.09) * (t >= 0.02 ? 1 : 0);
    put(s0 + k, hp * bursts * amp, 0.05, 0.35); }
}
function hat(t0, open = false, amp = 0.12, pan = 0.2) {
  const s0 = Math.floor(t0 * SR), dec = open ? 0.16 : 0.035, len = Math.floor(dec * 5 * SR); let lp = 0;
  for (let k = 0; k < len; k++) { const t = k / SR; const x = rnd(); lp += 0.6 * (x - lp); put(s0 + k, (x - lp) * Math.exp(-t / dec) * amp, pan, open ? 0.15 : 0); }
}
function saw(f, t, bright) { let v = 0; for (let k = 1; k <= 14; k++) { const a = Math.exp(-k / bright) / k; if (a < 0.002) break; v += a * Math.sin(TAU * f * k * t); } return v; }
function pluck(t0, m, amp = 0.11, pan = 0) {
  const f = midi(m), s0 = Math.floor(t0 * SR), len = Math.floor(0.45 * SR);
  for (let k = 0; k < len; k++) { const t = k / SR; const e = Math.exp(-t / 0.13); put(s0 + k, saw(f, t, 1 + 5 * e) * e * amp, pan, 0.35); }
}
function lead(t0, m, dur, amp = 0.1) {
  const f = midi(m), s0 = Math.floor(t0 * SR), len = Math.floor((dur + 0.25) * SR);
  for (let k = 0; k < len; k++) { const t = k / SR; const a = Math.min(1, t / 0.02) * (t < dur ? 1 : Math.exp(-(t - dur) / 0.08));
    const vib = 1 + 0.004 * Math.sin(TAU * 5.5 * t) * Math.min(1, t / 0.3);
    put(s0 + k, (saw(f * vib, t, 4) + 0.5 * saw(f * 1.004 * vib, t, 4)) * a * amp, -0.1, 0.4); }
}
function impact(t0, amp = 0.7) {
  const s0 = Math.floor(t0 * SR), len = Math.floor(1.8 * SR); let ph = 0, lp = 0;
  for (let k = 0; k < len; k++) { const t = k / SR; ph += TAU * (38 + 60 * Math.exp(-t / 0.08)) / SR; const x = rnd(); lp += 0.08 * (x - lp);
    put(s0 + k, (Math.sin(ph) * Math.exp(-t / 0.5) * 0.9 + lp * Math.exp(-t / 0.35) * 0.9) * amp, 0, 0.5); }
}
function riser(t0, dur, amp = 0.16) {
  const s0 = Math.floor(t0 * SR), len = Math.floor(dur * SR); let lp = 0, ph = 0;
  for (let k = 0; k < len; k++) { const u = k / len, x = rnd(); lp += (0.02 + 0.5 * u * u) * (x - lp); ph += TAU * (200 + 1800 * u * u) / SR;
    put(s0 + k, (lp * 0.9 + Math.sin(ph) * 0.15) * u * u * amp, Math.sin(u * 9) * 0.3, 0.4); }
}
function tick(t0, amp = 0.07) { const s0 = Math.floor(t0 * SR); for (let k = 0; k < 900; k++) put(s0 + k, Math.sin(TAU * 2400 * k / SR) * Math.exp(-k / 120) * amp, 0.3, 0.3); }

function whoosh(t0, dur = 0.6, amp = 0.22, dir = 1) {
  const s0 = Math.floor(t0 * SR), len = Math.floor(dur * SR); let lp = 0, bp = 0;
  for (let k = 0; k < len; k++) { const u = k / len, x = rnd(); const c = 0.02 + 0.35 * Math.sin(Math.PI * u); lp += c * (x - lp); bp = lp - bp * 0.2;
    put(s0 + k, bp * Math.sin(Math.PI * u) ** 1.5 * amp, dir * (u * 2 - 1) * 0.8, 0.3); }
}
function bell(t0, f0 = 587.33, amp = 0.11, len = 4) {
  const s0 = Math.floor(t0 * SR); const parts = [[1, 1, 2.6], [2, .45, 1.6], [2.76, .3, 1.1], [5.4, .12, .6], [0.5, .35, 3]];
  for (let k = 0; k < Math.floor(len * SR); k++) { const t = k / SR; let v = 0; for (const [r, a, d] of parts) v += a * Math.sin(TAU * f0 * r * t) * Math.exp(-t / d); put(s0 + k, v * amp, 0, 0.6); }
}
function buzz(t0, amp = 0.16) {
  const s0 = Math.floor(t0 * SR), len = Math.floor(0.32 * SR), f = midi(39);
  for (let k = 0; k < len; k++) { const t = k / SR; put(s0 + k, Math.tanh(saw(f, t, 6) * 3) * Math.exp(-t / 0.12) * amp, -0.15, 0.2); }
}
function sweep(t0, dur, m0, m1, amp = 0.06) {
  const s0 = Math.floor(t0 * SR), len = Math.floor(dur * SR); let ph = 0;
  for (let k = 0; k < len; k++) { const u = k / len; ph += TAU * midi(m0 + (m1 - m0) * u * u) / SR; put(s0 + k, Math.sin(ph) * Math.sin(Math.PI * Math.min(1, u * 1.1)) * amp, (u - .5) * 1.4, 0.4); }
}

/* ---------- pad + bass ---------- */
for (let i = 0; i < N; i++) {
  const t = i / SR, c = chordAt(t), tb = t % BAR;
  let lvl, bright;
  if (t < 3.6) { lvl = 0.5 * Math.min(1, t / 1.5); bright = 1.2 + t * 0.4; }
  else if (t < 8) { lvl = 0.55; bright = 2 + (t - 3.6) * 0.5; }
  else if (t < 21.6) { lvl = 0.42; bright = 4.2; }
  else if (t < 24) { lvl = 0.62; bright = 1.5 + (t - 21.6) * 1.2; }
  else if (t < 26) { lvl = 0.45; bright = 5; }
  else { lvl = 0.55 * Math.max(0, 1 - (t - 26.5) / 3.5) + (t < 26.5 ? 0.0 : 0); bright = 2.5; }
  const chordFade = Math.min(1, tb / 0.06);
  let pad = 0;
  for (const m of c.pad) { const f = midi(m); pad += saw(f, t, bright) + saw(f * 1.006, t + 0.3, bright) * 0.7 + saw(f * 0.994, t + 0.7, bright) * 0.7; }
  pad *= lvl * 0.07 * chordFade * DUCK[i];
  put(i, pad, Math.sin(t * 0.7) * 0.25, 0.45);
  if (drumsOn(t)) {
    const e = tb % BEAT < BEAT / 2 ? Math.exp(-((tb % (BEAT / 2))) / 0.12) : Math.exp(-((tb % (BEAT / 2))) / 0.1) * 0.8;
    const f = midi(c.root + 12);
    put(i, (Math.sin(TAU * f * t) + 0.35 * saw(f, t, 2.2)) * e * 0.28 * DUCK[i]);
  }
}

/* ---------- drums ---------- */
for (let t = 0; t < DUR; t += BEAT / 2) {
  const beat = Math.round(t / BEAT * 2) / 2, inBar = (t % BAR) / BEAT;
  if (drumsOn(t) && Number.isInteger(beat)) kick(t, inRange(t, 24, 26) ? 0.95 : 0.85);
  if (drumsOn(t) && (Math.abs(inBar - 1) < 1e-6 || Math.abs(inBar - 3) < 1e-6)) clap(t);
  if (hatsOn(t) && !Number.isInteger(beat)) hat(t, inRange(t, 16.5, 21.6), 0.11);
  if (hatsOn(t) && Number.isInteger(beat) && inRange(t, 11, 21.6)) hat(t, false, 0.06, -0.2);
}
for (let t = 7; t < 8; t += BEAT / 2) kick(t, 0.45 + (t - 7) * 0.4);

/* ---------- events ---------- */
bell(0.1, 587.33, 0.13, 5); impact(0.1, 0.35);
for (let k = 0; k < 6; k++) pluck(3.8 + k * 0.11, [62, 65, 69, 72, 74, 77][k], 0.09, (k - 2.5) * 0.15); // six bars rise
for (let k = 0; k < 6; k++) pluck(5.1 + k * 0.13, [74, 77, 81, 84, 81, 86][k], 0.05, k % 2 ? .4 : -.4);    // agent names
riser(5.6, 2.4, 0.15); whoosh(7.55, 0.6, 0.3, 1); impact(8.0, 0.6);
bell(8.05, 880, 0.05, 2.5);
for (let k = 0; k < 3; k++) pluck(11.25 + k * 0.18, [69, 74, 81][k], 0.09, k - 1);                    // route nodes
buzz(12.75, 0.15);                                                                                    // empty V3 pool struck out
for (let t = 13.0; t < 14; t += BEAT / 4) pluck(t, chordAt(t).arp[Math.round((t - 13) * 8) % 4] + 12, 0.035, 0.3);
sweep(14.0, 1.15, 62, 86, 0.05); bell(15.15, 1174.66, 0.06, 2);                                      // pulse arrives at USDC
whoosh(16.05, 0.55, 0.22, -1);
for (let t = 16.5; t < 21.5; t += BEAT / 4) { const c = chordAt(t); const step = Math.round((t - 16.5) / (BEAT / 4)); pluck(t, c.arp[step % 4] + (step % 8 >= 4 ? 12 : 0), 0.05, step % 2 ? 0.35 : -0.35); }
for (let k = 0; k < 6; k++) { pluck(17.0 + k * 0.5, [74, 77, 81, 84, 86, 89][k], 0.11, 0); tick(17.0 + k * 0.5, 0.05); } // checks
whoosh(21.55, 0.5, 0.18, 1);
riser(21.9, 2.1, 0.17); impact(24.0, 0.75);
const MEL = [[74, 1], [72, .5], [69, .5], [74, 1], [77, 1]];
{ let t = 24; for (const [m, d] of MEL) { lead(t, m, d * BEAT * 0.9, 0.07); t += d * BEAT; } }
whoosh(25.7, 0.5, 0.18, -1);
bell(26.1, 587.33, 0.14, 4); impact(26.1, 0.35);
for (let k = 0; k < 4; k++) pluck(27.0 + k * 0.14, [74, 77, 81, 86][k], 0.05, (k - 1.5) * 0.2);

/* ---------- reverb (Schroeder: 4 combs + 2 allpasses per side) ---------- */
function reverb(inp, delays) {
  const out = new Float32Array(N);
  for (const [d, g] of delays.combs) { const buf = new Float32Array(d); let idx = 0, lp = 0;
    for (let i = 0; i < N; i++) { const y = buf[idx]; lp = y * 0.7 + lp * 0.3; buf[idx] = inp[i] + lp * g; idx = (idx + 1) % d; out[i] += y * 0.25; } }
  for (const d of delays.ap) { const buf = new Float32Array(d); let idx = 0;
    for (let i = 0; i < N; i++) { const b = buf[idx], x = out[i]; const y = -x + b; buf[idx] = x + b * 0.5; idx = (idx + 1) % d; out[i] = y; } }
  return out;
}
const rvL = reverb(SL, { combs: [[1557, .84], [1617, .84], [1491, .84], [1422, .84]], ap: [225, 556] });
const rvR = reverb(SRb, { combs: [[1580, .84], [1640, .84], [1514, .84], [1445, .84]], ap: [248, 579] });

/* ---------- master: mix, gentle saturation, fade, normalize ---------- */
let peak = 0;
for (let i = 0; i < N; i++) {
  const t = i / SR, fade = Math.min(1, t / 0.05) * Math.min(1, (DUR - t) / 0.4);
  L[i] = Math.tanh((L[i] + rvL[i] * 0.55) * 1.15) * fade; R[i] = Math.tanh((R[i] + rvR[i] * 0.55) * 1.15) * fade;
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}
const g = 0.89 / peak, buf = Buffer.alloc(44 + N * 4);
buf.write("RIFF", 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write("WAVE", 8); buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) { buf.writeInt16LE(Math.round(L[i] * g * 32767), 44 + i * 4); buf.writeInt16LE(Math.round(R[i] * g * 32767), 46 + i * 4); }
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "music.wav");
writeFileSync(out, buf);
console.log("wrote", out);
