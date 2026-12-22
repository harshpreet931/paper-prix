// Uniform periodic cubic B-spline: continuous curvature, so the steering never jolts. Evaluated analytically at equal arc steps.
const SUB = 16;
export interface Sampled { n: number; ds: number; length: number; x: Float64Array; z: Float64Array; tx: Float64Array; tz: Float64Array; k: Float64Array }

/** cp interleaved in decimetres. `start` = lap fraction of sample 0. */
export function sampleSpline(cp: ArrayLike<number>, start: number, step = 2): Sampled {
  const m = cp.length >> 1, N = m * SUB, arc = new Float64Array(N + 1), out = [0, 0, 0, 0, 0, 0];
  const at = (u: number, full: boolean) => {
    let i = Math.floor(u); const t = u - i; i %= m; const v = 1 - t;
    const a = ((i + m - 1) % m) * 2, b = i * 2, c = ((i + 1) % m) * 2, d = ((i + 2) % m) * 2;
    const w0 = (v * v * v) / 60, w1 = (3 * t * t * t - 6 * t * t + 4) / 60, w2 = (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 60, w3 = (t * t * t) / 60;
    out[0] = w0 * cp[a] + w1 * cp[b] + w2 * cp[c] + w3 * cp[d]; out[1] = w0 * cp[a + 1] + w1 * cp[b + 1] + w2 * cp[c + 1] + w3 * cp[d + 1];
    if (!full) return;
    const e0 = (-v * v) / 20, e1 = (3 * t * t - 4 * t) / 20, e2 = (-3 * t * t + 2 * t + 1) / 20, e3 = (t * t) / 20;
    out[2] = e0 * cp[a] + e1 * cp[b] + e2 * cp[c] + e3 * cp[d]; out[3] = e0 * cp[a + 1] + e1 * cp[b + 1] + e2 * cp[c + 1] + e3 * cp[d + 1];
    const g0 = v / 10, g1 = (3 * t - 2) / 10, g2 = (1 - 3 * t) / 10, g3 = t / 10;
    out[4] = g0 * cp[a] + g1 * cp[b] + g2 * cp[c] + g3 * cp[d]; out[5] = g0 * cp[a + 1] + g1 * cp[b + 1] + g2 * cp[c + 1] + g3 * cp[d + 1];
  };
  at(0, false); let px = out[0], pz = out[1];
  for (let i = 1; i <= N; i++) { at(i / SUB, false); const dx = out[0] - px, dz = out[1] - pz; arc[i] = arc[i - 1] + Math.sqrt(dx * dx + dz * dz); px = out[0]; pz = out[1]; }
  const length = arc[N], n = Math.max(8, Math.round(length / step)), ds = length / n;
  const r: Sampled = { n, ds, length, x: new Float64Array(n), z: new Float64Array(n), tx: new Float64Array(n), tz: new Float64Array(n), k: new Float64Array(n) };
  let s = start * length, j = 0; while (j < N - 1 && arc[j + 1] <= s) j++;
  for (let i = 0; i < n; i++, s += ds) {
    if (s >= length) { s -= length; j = 0; }
    while (j < N - 1 && arc[j + 1] <= s) j++;
    at((j + (s - arc[j]) / (arc[j + 1] - arc[j] || 1)) / SUB, true);
    const v = Math.sqrt(out[2] * out[2] + out[3] * out[3]) || 1e-9;
    r.x[i] = out[0]; r.z[i] = out[1]; r.tx[i] = out[2] / v; r.tz[i] = out[3] / v; r.k[i] = (out[2] * out[5] - out[3] * out[4]) / (v * v * v);
  }
  return r;
}
