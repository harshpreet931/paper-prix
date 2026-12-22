// One-shot and looping buffers, computed once in plain code. Pure, so Node can test them.
import { Rng, Svf } from './dsp';

const TAU = Math.PI * 2;
export type Stereo = [Float32Array, Float32Array];

function level(b: Float32Array[], peak: number) { let m = 0; for (const c of b) for (const v of c) m = Math.max(m, Math.abs(v)); if (m) for (const c of b) for (let i = 0; i < c.length; i++) c[i] *= peak / m; }
/** Fold the tail over the head so the loop has no seam. */
function seam(src: Float32Array, len: number) { const f = src.length - len, o = src.slice(0, len); for (let i = 0; i < f; i++) { const k = i / f; o[i] = src[i] * Math.sqrt(k) + src[len + i] * Math.sqrt(1 - k); } return o; }

/** Pink noise with the grain of paper: the lead skips from fibre to fibre. */
export function paperNoise(sr: number, sec = 1.6): Float32Array {
  const rng = new Rng(11), n = sr * (sec + 0.1) | 0, o = new Float32Array(n); let b0 = 0, b1 = 0, b2 = 0, g = 0.5, t = 0.5;
  for (let i = 0; i < n; i++) {
    const w = rng.b(); b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
    if (rng.u() < 420 / sr) t = 0.25 + 0.95 * rng.u() ** 1.6;
    g += (t - g) * 90 / sr * 20; o[i] = (b0 + b1 + b2 + w * 0.1848) * g;
  }
  const r = seam(o, sr * sec | 0); level([r], 0.9); return r;
}
export function whiteNoise(sr: number, sec = 2): Float32Array { const rng = new Rng(5), o = new Float32Array(sr * sec | 0); for (let i = 0; i < o.length; i++) o[i] = rng.b(); return o; }

/** Open-air space: a few hard returns off barriers and stands, then a short dark tail. */
export function spaceIR(sr: number, sec = 0.9): Stereo {
  return [3, 4].map(seed => {
    const rng = new Rng(seed), n = sr * sec | 0, o = new Float32Array(n), f = new Svf(sr, 2600, 0.6);
    for (let i = 0; i < n; i++) { const t = i / sr; f.run(rng.b()); o[i] = f.lp * Math.exp(-t * 6.5) * Math.min(1, t / 0.02) * 0.35 * Math.min(1, (sec - t) / 0.1); }
    for (let k = 0; k < 7; k++) { const at = (0.011 + 0.017 * k + 0.012 * rng.u()) * sr | 0, a = (rng.u() < 0.5 ? -1 : 1) * 0.8 * Math.exp(-k * 0.33); for (let j = 0; j < 24; j++) o[at + j] += a * Math.sin(Math.PI * (j + 0.5) / 24) / 8; }
    return o;
  }) as Stereo;
}

/** Carbon and steel: a body thud, a crack, then debris. hard 0..1 */
export function hit(sr: number, hard: number, seed: number): Float32Array {
  const rng = new Rng(seed + 40), n = sr * (0.28 + 0.55 * hard) | 0, o = new Float32Array(n), body = new Svf(sr, 300 + 160 * rng.u(), 1.4), crack = new Svf(sr, 1500 + 900 * rng.u(), 0.8), ring = new Svf(sr, 620 + 420 * rng.u(), 9), bits = new Svf(sr, 3600, 3);
  let ph = 0, e = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, w = rng.b(), a = Math.min(1, t / 0.0012);
    ph += (44 + 50 * Math.exp(-t * 26)) / sr;
    if (rng.u() < (90 * hard * Math.exp(-t * 5)) / sr) { e = 0.3 + 0.7 * rng.u(); bits.set(2300 + 3600 * rng.u(), 3); }
    e *= Math.exp(-1 / (0.004 * sr));
    const y = Math.sin(TAU * ph) * Math.exp(-t * 15) * (0.6 + 0.4 * hard) + body.run(w) * Math.exp(-t * 24) * 1.1 + crack.run(w) * Math.exp(-t * (75 - 40 * hard)) * (0.3 + 1.1 * hard) + ring.run(w) * Math.exp(-t * 16) * 0.6 * hard + bits.run(w * e) * 0.9 * hard;
    o[i] = Math.tanh(y * 1.3) * a * Math.min(1, (n - i) / (0.03 * sr));
  }
  level([o], 0.9); return o;
}

/** One channel of a full stand from a distance: a breathing roar with single voices in it. Loops without a seam.
 *  A generator, so the caller can spread the work over frames. */
export function* crowdSteps(sr: number, sec: number, seed: number): Generator<void, Float32Array> {
  const n = sr * (sec + 1) | 0, rng = new Rng(seed), o = new Float32Array(n);
  for (const [hz, q, g] of [[430, 1.2, 1], [780, 1.6, 0.9], [1250, 1.8, 0.6], [2500, 2, 0.28]]) {
    const f = new Svf(sr, hz, q); let e = 0.7, t = 0.7;
    for (let i = 0; i < n; i++) { if (rng.u() < 3 / sr) t = 0.45 + 0.55 * rng.u(); e += (t - e) * 5 / sr; o[i] += f.run(rng.b()) * g * e; }
    yield;
  }
  for (let k = 0; k < 46; k++) {                              // shouts: gliding buzz through two vowel formants
    const at = rng.u() * (n - sr * 1.2) | 0, len = sr * (0.25 + 0.8 * rng.u()) | 0, f0 = 150 + 260 * rng.u(), bend = 0.8 + 0.5 * rng.u(), A = new Svf(sr, 600 + 350 * rng.u(), 6), B = new Svf(sr, 1050 + 500 * rng.u(), 7), g = 0.1 + 0.2 * rng.u(); let ph = 0;
    for (let i = 0; i < len; i++) { const u = i / len; ph += f0 * (1 + (bend - 1) * Math.sin(Math.PI * u)) * (1 + 0.012 * Math.sin(i / sr * 34)) / sr; ph -= Math.floor(ph); const x = Math.exp(-ph * 9) - 0.11; o[at + i] += (A.run(x) + B.run(x) * 0.7) * g * Math.sin(Math.PI * u) ** 0.6; }
    if (k % 12 === 11) yield;
  }
  const r = seam(o, sr * sec | 0); level([r], 0.8); return r;
}
