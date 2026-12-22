// Speed profile along a line from the measured grip, with gradient, camber and crests / compressions.
import type { RacingLine, Track } from '../contracts';
import { brakeCap, drag, driveCap, G, latCap, VMAX } from './grip';

/** Per-sample road shape that the lines do not carry. */
export interface Road { kv: Float32Array; sinBank: Float32Array }
export function roadOf(t: Track): Road {
  const n = t.n, kv = new Float32Array(n), w = Math.max(1, Math.round(6 / t.ds));
  for (let i = 0; i < n; i++) kv[i] = (t.y[(i + w) % n] - 2 * t.y[i] + t.y[(i - w + n) % n]) / (w * w * t.ds * t.ds);
  return { kv, sinBank: Float32Array.from(t.bank, Math.sin) };
}
/** Sideways acceleration the tyres must supply at speed v on path curvature k (right +). Camber carries part of it. */
export const tyreLat = (v: number, k: number, sinBank: number) => k * v * v - G * sinBank;
const heavier = (v: number, k: number, kv: number, sb: number) => v * v * (kv + k * sb);
/** 2.5 % kept in hand for steering corrections. */
export const MARGIN = 0.975;

export const cornerSpeed = (k: number, kv: number, sb: number, grip: number, dirty = 0) => {
  let v = VMAX; if (Math.abs(tyreLat(v, k, sb)) <= grip * latCap(v, heavier(v, k, kv, sb), dirty)) return v;
  let lo = 3, hi = v; for (let q = 0; q < 12; q++) { v = (lo + hi) / 2; if (Math.abs(tyreLat(v, k, sb)) <= grip * latCap(v, heavier(v, k, kv, sb), dirty)) lo = v; else hi = v; }
  return lo;
};

/** Feet: share of the braking a driver dares to plan for (less = brakes earlier), and of the traction used on the way out of a corner (less = later on the throttle);
 *  nerve: trust in the downforce that fast corners depend on (less = lifts where the car would have held). The car itself never changes. */
export interface Feet { brake: number; drive: number; nerve: number }
const BEST: Feet = { brake: 1, drive: 1, nerve: 1 };
/** Fills `out` with target speed (m/s along the path) and returns the lap time. `q` = local pace from practice. */
export function speedProfile(t: Track, road: Road, line: Pick<RacingLine, 'off' | 'k' | 'q'>, pace: number, out: Float32Array, feet = BEST): number {
  const n = t.n, { k, off, q } = line, { kv, sinBank: sb } = road, v = new Float64Array(n), d = new Float64Array(n);
  for (let i = 0; i < n; i++) { const j = i + 1 < n ? i + 1 : 0; d[i] = t.ds * Math.hypot(1 - t.k[i] * (off[i] + off[j]) / 2, (off[j] - off[i]) / t.ds); v[i] = cornerSpeed(k[i], kv[i], sb[i], MARGIN * pace * q[i], 1 - feet.nerve); }
  const spare = (i: number, u: number, g: number) => { const a = tyreLat(u, k[i], sb[i]) / (g * latCap(u, heavier(u, k[i], kv[i], sb[i]))); return a * a >= 1 ? 0 : Math.sqrt(1 - a * a); };
  for (let z = 0; z < 2 * n; z++) { const i = z % n, j = i + 1 < n ? i + 1 : 0, u = v[i], g = pace * q[i], a = driveCap(u, g * feet.drive * spare(i, u, g), heavier(u, k[i], kv[i], sb[i])) - G * t.grade[i]; v[j] = Math.min(v[j], Math.sqrt(Math.max(9, u * u + 2 * a * d[i]))); }
  for (let z = 2 * n; z > 0; z--) { const j = z % n, i = j ? j - 1 : n - 1, u = v[j], g = pace * q[j], dr = drag(u), a = (brakeCap(u, heavier(u, k[j], kv[j], sb[j])) - dr) * 0.92 * feet.brake * g * spare(j, u, g) + dr + G * t.grade[j]; v[i] = Math.min(v[i], Math.sqrt(u * u + 2 * Math.max(0.5, a) * d[i])); }
  let T = 0; for (let i = 0; i < n; i++) { T += 2 * d[i] / (v[i] + v[i + 1 < n ? i + 1 : 0]); out[i] = v[i]; }
  return T;
}
