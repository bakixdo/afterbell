// Original 60 s track for the AFTERBELL demo: 120 BPM, A minor (Am–F–C–G), arranged to the video's sections.
// node brand/x/demo2/gen-music.mjs  ->  brand/x/demo2/music.wav (48 kHz, 16-bit stereo)
// Sections (1 bar = 2 s): intro 0–4 · build 4–8 · groove A 8–16 · drop 16–20 · groove B + arp 20–34 ·
// breakdown 34–40 · chorus + lead 40–48 · groove A 48–54 · outro 54–60.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SR = 48000, DUR = 60, N = SR * DUR, TAU = Math.PI * 2, BEAT = 0.5, BAR = 2;
const L = new Float32Array(N), R = new Float32Array(N);          // dry
const SL = new Float32Array(N), SRb = new Float32Array(N);       // reverb send
const DUCK = new Float32Array(N).fill(1);                        // sidechain gain for pad + bass
let seed = 99173; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
const put = (i, v, pan = 0, send = 0) => { if (i < 0 || i >= N) return; const l = v * (1 - Math.max(0, pan)), r = v * (1 + Math.min(0, pan)); L[i] += l; R[i] += r; if (send) { SL[i] += l * send; SRb[i] += r * send; } };
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
const inRange = (t, a, b) => t >= a && t < b;

/* ---------- arrangement ---------- */
const CH = [ // per bar: bass root (midi), pad voicing, arp tones
  { root: 45, pad: [57, 60, 64, 67], arp: [69, 72, 76, 79] },   // Am7
  { root: 41, pad: [53, 57, 60, 64], arp: [65, 69, 72, 76] },   // Fmaj7
  { root: 48, pad: [55, 60, 64, 67], arp: [67, 72, 76, 79] },   // C
  { root: 43, pad: [55, 59, 62, 66], arp: [67, 71, 74, 78] },   // G (with F#: lydian lift)
];
const chordAt = (t) => CH[Math.floor(t / BAR) % 4];
const drumsOn = (t) => inRange(t, 8, 16) || inRange(t, 20, 34) || inRange(t, 40, 54);
const hatsOn = (t) => drumsOn(t) || inRange(t, 34, 40) || inRange(t, 6, 8);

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

/* ---------- pad + bass (continuous, sidechained) ---------- */
for (let i = 0; i < N; i++) {
  const t = i / SR, c = chordAt(t), tb = t % BAR;
  // pad: level + brightness follow the sections
  let lvl = 0.0, bright = 2;
  if (t < 4) { lvl = 0.55 * Math.min(1, t / 2.5); bright = 1.2 + t * 0.3; }
  else if (t < 8) { lvl = 0.6; bright = 2 + (t - 4) * 0.6; }
  else if (t < 16) { lvl = 0.5; bright = 4; }
  else if (t < 20) { lvl = 0.6; bright = 1.6 + (t - 16) * 0.6; }
  else if (t < 34) { lvl = 0.42; bright = 4.5; }
  else if (t < 40) { lvl = 0.6; bright = 1.4 + (t - 34) * 0.4; }
  else if (t < 48) { lvl = 0.45; bright = 6; }
  else if (t < 54) { lvl = 0.45; bright = 4; }
  else { lvl = 0.6 * Math.max(0, 1 - (t - 54) / 6); bright = 3; }
  const chordFade = Math.min(1, tb / 0.06);
  let pad = 0;
  for (const m of c.pad) { const f = midi(m); pad += saw(f, t, bright) + saw(f * 1.006, t + 0.3, bright) * 0.7 + saw(f * 0.994, t + 0.7, bright) * 0.7; }
  pad *= lvl * 0.07 * chordFade * DUCK[i];
  put(i, pad, Math.sin(t * 0.7) * 0.25, 0.45);
  // bass: 8th-note pulse on the root, only with drums
  if (drumsOn(t)) {
    const e = tb % BEAT < BEAT / 2 ? Math.exp(-((tb % (BEAT / 2))) / 0.12) : Math.exp(-((tb % (BEAT / 2))) / 0.1) * 0.8;
    const f = midi(c.root);
    put(i, (Math.sin(TAU * f * t) + 0.35 * saw(f, t, 2.2)) * e * 0.28 * DUCK[i]);
  }
}

/* ---------- drums ---------- */
for (let t = 0; t < DUR; t += BEAT / 2) {
  const beat = Math.round(t / BEAT * 2) / 2, inBar = (t % BAR) / BEAT; // 0..3.5
  if (drumsOn(t) && Number.isInteger(beat)) kick(t, inRange(t, 40, 48) ? 0.95 : 0.85);
  if (drumsOn(t) && (Math.abs(inBar - 1) < 1e-6 || Math.abs(inBar - 3) < 1e-6)) clap(t);
  if (hatsOn(t) && !Number.isInteger(beat)) hat(t, inRange(t, 20, 34) || inRange(t, 40, 48), 0.11);
  if (hatsOn(t) && Number.isInteger(beat) && inRange(t, 20, 48)) hat(t, false, 0.06, -0.2);
}
// the build into the logo and the first drop: four-on-the-floor kick fill
for (let t = 6; t < 8; t += BEAT) kick(t, 0.5 + (t - 6) * 0.15);

/* ---------- arp (agents) + verifier ticks + chorus lead ---------- */
for (let t = 20; t < 34; t += BEAT / 4) { const c = chordAt(t); const step = Math.round((t - 20) / (BEAT / 4)); pluck(t, c.arp[step % 4] + (step % 8 >= 4 ? 12 : 0), 0.075, step % 2 ? 0.35 : -0.35); }
for (let k = 0; k < 10; k++) tick(34.8 + k * 0.5, 0.06);                      // the Verifier's checks ticking off
for (let t = 40; t < 48; t += BEAT / 4) { const c = chordAt(t); const step = Math.round((t - 40) / (BEAT / 4)); pluck(t, c.arp[(step * 3) % 4] + 12, 0.05, step % 2 ? 0.4 : -0.4); }
const MEL = [[76, 1], [74, .5], [72, .5], [69, 2], [77, 1], [76, .5], [72, .5], [69, 2], [76, .5], [79, .5], [76, .5], [72, .5], [74, 2], [71, 1], [74, .5], [79, 2.5]];
{ let t = 40; for (const [m, d] of MEL) { lead(t, m, d * BEAT * 0.92); t += d * BEAT; } }

/* ---------- transitions ---------- */
riser(5.0, 3.0); impact(8.0, 0.55);
riser(17.5, 2.5); impact(20.0, 0.6);
riser(37.0, 3.0); impact(40.0, 0.75);
impact(54.0, 0.5);
// soft bell on the final logo
{ const s0 = Math.floor(54.6 * SR); const parts = [[1, 1, 2.6], [2, .45, 1.6], [2.76, .3, 1.1], [5.4, .12, .6]];
  for (let k = 0; k < Math.floor(5 * SR); k++) { const t = k / SR; let v = 0; for (const [r, a, d] of parts) v += a * Math.sin(TAU * 440 * r * t) * Math.exp(-t / d); put(s0 + k, v * 0.09, 0, 0.6); } }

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
