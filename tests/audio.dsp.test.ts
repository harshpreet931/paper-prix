import { describe, expect, it } from 'vitest';
import { EngineVoice, RoadVoice, ROAD_DEFAULTS, VOICE_DEFAULTS, type VoiceParams } from '../src/audio/dsp';
import { crowdSteps, hit, paperNoise, spaceIR } from '../src/audio/render';
import { TONE } from '../src/audio/tuning';

const crowd = (sr: number, sec: number) => { const g = crowdSteps(sr, sec, 21); let r = g.next(); while (!r.done) r = g.next(); return r.value; };
const SR = 48000, N = 65536;
function fft(x: Float32Array) {                               // Hann-windowed magnitude, 0 dB = full-scale sine
  const n = x.length, re = new Float64Array(n), im = new Float64Array(n), bits = Math.log2(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); re[r] = x[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)); }
  for (let s = 2; s <= n; s *= 2) for (let k = 0; k < s / 2; k++) { const c = Math.cos(-2 * Math.PI * k / s), d = Math.sin(-2 * Math.PI * k / s); for (let i = k; i < n; i += s) { const j = i + s / 2, a = re[j] * c - im[j] * d, b = re[j] * d + im[j] * c; re[j] = re[i] - a; im[j] = im[i] - b; re[i] += a; im[i] += b; } }
  return Float64Array.from({ length: n / 2 }, (_, i) => Math.hypot(re[i], im[i]) * 4 / n);
}
function run(p: Partial<VoiceParams>, tone = TONE, warm = 0.6, len = N, change?: (q: VoiceParams, t: number) => void) {
  const v = new EngineVoice(SR, tone, 3), q = { ...VOICE_DEFAULTS, gain: 1, ...p }, l = new Float32Array(128), r = new Float32Array(128), out = new Float32Array(len), w = Math.ceil(warm * SR / 128);
  for (let b = 0; b < w + len / 128; b++) { if (b >= w) change?.(q, (b - w) * 128 / SR); v.process(l, r, 128, q); if (b >= w) out.set(l.subarray(0, Math.min(128, len - (b - w) * 128)), (b - w) * 128); }
  return out;
}
const db = (x: number) => 20 * Math.log10(x + 1e-12), rms = (x: Float32Array) => Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length), mean = (x: Float32Array) => x.reduce((a, b) => a + b, 0) / x.length, peak = (x: Float32Array) => x.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
const bare = { ...TONE, rough: 0, jet: 0, hiss: 0, drift: 0, turbo: 0, whine: 0 };
const order = (m: Float64Array, k: number, o: number) => { let v = 0; for (let j = -2; j <= 2; j++) v = Math.max(v, m[Math.round(k * o * 2) + j]); return db(v); };

describe('engine voice', () => {
  for (const [k, thr] of [[125, 1], [137, 1], [55, 1], [125, 0]]) it(`does not alias: cycle bin ${k}, throttle ${thr}`, () => {
    const m = fft(run({ rpm: k * SR / N * 120, throttle: thr, air: 20000 }, bare)); let top = 0, off = 0;
    for (let i = 20; i < m.length; i++) { const d = Math.abs(i - Math.round(i / k) * k); if (d <= 3) top = Math.max(top, m[i]); else off = Math.max(off, m[i]); }
    console.log(`cycle ${(k * SR / N).toFixed(1)} Hz thr ${thr}: worst inharmonic ${(db(off) - db(top)).toFixed(1)} dB`); expect(db(off) - db(top)).toBeLessThan(-60);
  });
  for (const k of [57, 91, 137]) it(`firing order leads, with half orders under it: bin ${k}`, () => {
    const m = fft(run({ rpm: k * SR / N * 120, throttle: 1 }, bare)), o = [0.5, 1, 1.5, 2, 3, 4.5, 6, 7.5, 9, 12].map(x => [x, order(m, k, x)] as const), third = order(m, k, 3);
    console.log(`${(k * SR / N * 120).toFixed(0)} rpm  ` + o.map(([x, v]) => `${x}:${(v - third).toFixed(0)}`).join('  ')); for (const [x, v] of o) if (x !== 3) expect(v).toBeLessThan(third + 3); expect(order(m, k, 1.5)).toBeGreaterThan(third - 40);
  });
  it('is stable, centred and unclipped over the range', () => { for (const rpm of [4000, 7000, 10000, 12400, 13500]) for (const throttle of [0, 0.5, 1]) { const x = run({ rpm, throttle, speed: 60 }); expect(peak(x)).toBeLessThan(1); expect(Math.abs(mean(x))).toBeLessThan(0.002); expect(rms(x)).toBeGreaterThan(0.01); } });
  it('cuts and returns on a shift without a step', () => {
    const x = run({ rpm: 11900, throttle: 1, speed: 60 }, { ...TONE, pops: 0, thump: 0 }, 0.5, 24576, (q, t) => { if (t > 0.1) { q.up = 1; q.rpm = 10000; } }), seg = (a: number, b: number) => rms(x.subarray(a * SR | 0, b * SR | 0));
    console.log('shift: before/cut/after dB', db(seg(0, 0.1)).toFixed(1), db(seg(0.118, 0.134)).toFixed(1), db(seg(0.18, 0.3)).toFixed(1)); expect(db(seg(0.118, 0.134))).toBeLessThan(db(seg(0, 0.1)) - 12); expect(db(seg(0.18, 0.3))).toBeGreaterThan(db(seg(0, 0.1)) - 4);
  });
  it('pops when the throttle closes at high revs, not at low revs', () => {
    const lift = (rpm: number, pops: number) => run({ rpm, throttle: 1 }, { ...TONE, pops }, 0.5, 48000, q => { q.throttle = 0; }), diff = (rpm: number) => { const a = lift(rpm, 1), b = lift(rpm, 0); return peak(a.map((v, i) => v - b[i])); };
    expect(diff(11000)).toBeGreaterThan(0.1); expect(diff(5000)).toBeLessThan(0.02);
  });
  it('is silent and cheap when asleep', () => expect(peak(run({ gain: 0, throttle: 1 }))).toBe(0));
  it('costs little', () => { const t = performance.now(); run({ rpm: 11000, throttle: 1 }, TONE, 0, SR * 4 - SR * 4 % 128); console.log(`voice: ${((performance.now() - t) / 40).toFixed(2)} % of a core`); });
});
describe('road voice', () => {
  const go = (p: object, sec = 1.5) => { const v = new RoadVoice(SR), l = new Float32Array(128), r = new Float32Array(128), out = new Float32Array(Math.floor(sec * SR / 128) * 128), q = { ...ROAD_DEFAULTS, gain: 1, wind: 0, roll: 0, speed: 50, ...p }; for (let i = 0; i < out.length; i += 128) { v.process(l, r, 128, q); out.set(l, i); } return out; };
  it('each surface sounds, stays centred and inside full scale', () => { for (const p of [{ wind: 0.5 }, { roll: 0.35 }, { squealF: 0.5, squealR: 0.5 }, { lock: 0.5 }, { kerbL: 0.8 }, { gravel: 0.8 }, { grass: 0.7 }, { scrape: 0.6 }]) { const x = go(p); console.log(JSON.stringify(p), 'rms', db(rms(x)).toFixed(1), 'peak', db(peak(x)).toFixed(1)); expect(rms(x)).toBeGreaterThan(0.005); expect(peak(x)).toBeLessThan(1.2); expect(Math.abs(mean(x))).toBeLessThan(0.003); } });
  it('is quiet at rest', () => expect(rms(go({ speed: 0, wind: 0.5, roll: 0.35, grass: 0.7, squealF: 0.5 }))).toBeLessThan(0.001));
  it('costs little', () => { const t = performance.now(); go({ wind: 0.5, roll: 0.35, kerbL: 1, gravel: 0.5, grass: 0.5, squealF: 1 }, 4); console.log(`road: ${((performance.now() - t) / 40).toFixed(2)} % of a core`); });
});
it('buffers are finite, repeatable and loop without a step', () => {
  const c = crowd(16000, 3), p = paperNoise(SR); for (const b of [c, p, hit(24000, 1, 1), spaceIR(SR)[0]]) expect(b.every(Number.isFinite)).toBe(true); expect(crowd(16000, 3)).toEqual(c);
  for (const b of [c, p]) { let step = 0; for (let i = 1; i < b.length; i++) step = Math.max(step, Math.abs(b[i] - b[i - 1])); expect(Math.abs(b[0] - b[b.length - 1])).toBeLessThanOrEqual(step); }
  const t = performance.now(); crowd(16000, 6); const t1 = performance.now(); spaceIR(SR); console.log('crowd ms', (t1 - t).toFixed(0), 'ir ms', (performance.now() - t1).toFixed(0));
});
