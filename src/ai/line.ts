// Racing lines: bounded minimum curvature with a small pull towards short distance, solved coarse to fine on nodes about 6 m apart.
// Offsets are metres to the RIGHT of the centreline, curvature is positive for right-handers, as in contracts.ts.
import type { Track } from '../contracts';

const NODE = 6, clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;
const mod = (i: number, n: number) => ((i % n) + n) % n;

/** Offset at every track sample. The line stays between lo and hi (per sample). */
export function solveLine(t: Track, lo: ArrayLike<number>, hi: ArrayLike<number>, eps: number, sweeps = 60, start?: ArrayLike<number>): Float64Array {
  const n = Math.max(64, Math.round(t.length / NODE / 32) * 32), X = new Float64Array(n), Z = new Float64Array(n), nx = new Float64Array(n), nz = new Float64Array(n);
  const e = new Float64Array(n), a = new Float64Array(n), b = new Float64Array(n);
  for (let i = 0; i < n; i++) { // exact position between samples: chord plus the sagitta the curvature implies
    const u = i * t.n / n, j = Math.floor(u) % t.n, q = (j + 1) % t.n, f = u - Math.floor(u); let x = -(t.tz[j] * (1 - f) + t.tz[q] * f), z = t.tx[j] * (1 - f) + t.tx[q] * f; const l = Math.hypot(x, z); x /= l; z /= l;
    const sag = (t.k[j] * (1 - f) + t.k[q] * f) * f * (1 - f) * t.ds * t.ds / 2; nx[i] = x; nz[i] = z;
    X[i] = t.x[j] * (1 - f) + t.x[q] * f - x * sag; Z[i] = t.z[j] * (1 - f) + t.z[q] * f - z * sag;
    a[i] = Math.max(lo[j], lo[q]); b[i] = Math.min(hi[j], hi[q]); e[i] = start ? clamp(start[j], a[i], b[i]) : (a[i] + b[i]) / 2;
  }
  const I = new Int32Array(5), px = new Float64Array(5), pz = new Float64Array(5);
  for (let st = start ? 2 : 32; st >= 1; st >>= 1) {
    const J = n / st, S = st >= 4 ? sweeps * 2 : st === 1 ? sweeps * 2 : sweeps, ep = eps * (st * NODE) ** 2 * 1e-4;
    for (let k = 0; k < S; k++) for (let jj = 0; jj < J; jj++) {
      const j = k & 1 ? J - 1 - jj : jj;
      for (let q = 0; q < 5; q++) { let u = j + q - 2; u = (u < 0 ? u + J : u >= J ? u - J : u) * st; I[q] = u; px[q] = X[u] + e[u] * nx[u]; pz[q] = Z[u] + e[u] * nz[u]; }
      // cost = sum |second difference along the local normal|^2, quadratic in this node's offset
      const i = I[2]; let A = 0, B = 0;
      for (let z = 1; z <= 3; z++) { const u = I[z], w = z === 2 ? -2 : 1, dx = px[z - 1] - 2 * px[z] + px[z + 1], dz = pz[z - 1] - 2 * pz[z] + pz[z + 1], c = w * (nx[i] * nx[u] + nz[i] * nz[u]); A += c * c; B += c * (dx * nx[u] + dz * nz[u]); }
      for (let z = 1; z <= 3; z += 2) { A += ep; B += ep * ((px[2] - px[z]) * nx[i] + (pz[2] - pz[z]) * nz[i]); }
      e[i] = clamp(e[i] - 1.5 * B / A, a[i], b[i]);
    }
    if (st > 1) for (let j = 0; j < J; j++) { const u = j * st + st / 2; e[u] = clamp((e[j * st] + e[((j + 1) % J) * st]) / 2, a[u], b[u]); }
  }
  // cubic B-spline through the nodes: continuous curvature, never outside the bounds
  const o = new Float64Array(t.n);
  for (let i = 0; i < t.n; i++) { const u = i * n / t.n, j = Math.floor(u), f = u - j, g = 1 - f; o[i] = (g * g * g * e[mod(j - 1, n)] + (3 * f * f * f - 6 * f * f + 4) * e[j % n] + (-3 * f * f * f + 3 * f * f + 3 * f + 1) * e[(j + 1) % n] + f * f * f * e[(j + 2) % n]) / 6; }
  return o;
}

/** Curvature of the path at the given offsets, lightly smoothed. */
export function lineCurvature(t: Track, off: ArrayLike<number>, out: Float32Array) {
  const n = t.n, h = t.ds, r = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = i ? i - 1 : n - 1, q = i + 1 < n ? i + 1 : 0, k = t.k[i], a = 1 - k * off[i], d1 = (off[q] - off[p]) / (2 * h), d2 = (off[q] - 2 * off[i] + off[p]) / (h * h), kd = (t.k[q] - t.k[p]) / (2 * h), w = a * a + d1 * d1;
    r[i] = (a * d2 + k * a * a + 2 * k * d1 * d1 + kd * off[i] * d1) / (w * Math.sqrt(w));
  }
  for (let i = 0; i < n; i++) out[i] = (r[i ? i - 1 : n - 1] + 2 * r[i] + r[i + 1 < n ? i + 1 : 0]) / 4;
}
