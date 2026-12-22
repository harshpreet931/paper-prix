// Turning any closed scribble (in metres) into a loop a car can drive: untangle, relax, audit.
import { type Crossing, type Poly, TAU, crossings, curvature, dist, gaussPoly, mod, polyLength, resample, ring } from './math';

export const R_MIN = 20;       // relax aims at 1.25x this
export const SEPARATION = 40;  // centre to centre, metres
export const RAMP = 170;       // half length of a bridge ramp
export const MAX_BRIDGES = 2;
const MAX_TANGLE = 120;
const STEP = 8;

/** Loop distance needed around a crossing before two sections count as "neighbours" again. */
const bridgeReach = (c: Crossing, extra: number) => SEPARATION / Math.sin(Math.max(0.5, (c.angle * Math.PI) / 180)) + extra;
const atBridge = (i: number, j: number, c: Crossing, reach: number, n: number) =>
  (ring(i, c.i, n) < reach && ring(j, c.j, n) < reach) || (ring(i, c.j, n) < reach && ring(j, c.i, n) < reach);

export function bridgesAreClean(X: Crossing[], n: number, h: number, minAngle: number, slack = 1): boolean {
  return X.length <= MAX_BRIDGES && X.every(c => cleanBridge(c, X, n, h, minAngle, slack));
}
function cleanBridge(c: Crossing, X: Crossing[], n: number, h: number, minAngle: number, slack = 1) {
  return c.angle >= minAngle && ring(c.i, c.j, n) * h >= (2 * RAMP + 60) * slack
    && X.every(o => o === c || (ring(c.i, o.i, n) * h >= 2 * RAMP * slack && ring(c.i, o.j, n) * h >= 2 * RAMP * slack && ring(c.j, o.i, n) * h >= 2 * RAMP * slack && ring(c.j, o.j, n) * h >= 2 * RAMP * slack));
}

export interface Repair { p: Poly; X: Crossing[]; fixed: [number, number][]; ok: boolean }
/** Keep up to two clean crossings as bridges. Small curls are cut; other crossings reverse the sub-loop, which keeps the ink. */
export function repair(p: Poly, minAngle = 42, maxBridges = MAX_BRIDGES): Repair {
  const L = polyLength(p), h = L / (p.length >> 1), fixed: [number, number][] = [];
  for (let guard = 0; guard < 600; guard++) {
    const X = crossings(p), n = p.length >> 1;
    if (X.length > MAX_TANGLE) break; // pure scribble: let the smoother attempts deal with it
    if (X.length <= maxBridges && X.every(c => cleanBridge(c, X, n, h, minAngle))) return { p, X, fixed, ok: true };
    let bad: Crossing | null = null, badLoop = Infinity;
    for (const c of X) { const loop = ring(c.i, c.j, n) * h; if ((X.length > maxBridges || !cleanBridge(c, X, n, h, minAngle)) && loop < badLoop) { bad = c; badLoop = loop; } }
    if (!bad) break;
    const { i, j } = bad; fixed.push([bad.x, bad.y]);
    if (badLoop < 0.06 * L && badLoop < 220) {
      if ((j - i) * h <= badLoop + 1e-9) { const o = new Float64Array(p.length - 2 * (j - i)); o.set(p.subarray(0, 2 * (i + 1))); o.set(p.subarray(2 * (j + 1)), 2 * (i + 1)); p = o; }
      else p = p.slice(2 * (i + 1), 2 * (j + 1));
    } else {
      const o = p.slice(); for (let k = i + 1; k <= j; k++) { const s = i + 1 + j - k; o[2 * k] = p[2 * s]; o[2 * k + 1] = p[2 * s + 1]; } p = o;
    }
    if (p.length < 40) break;
  }
  return { p, X: [], fixed, ok: false };
}

/** Position-based relaxation to a minimum radius and a minimum separation. */
export function relax(p: Poly, iters: number, rmin: number, dsep: number, bridges: number): Poly {
  let clean = 0;
  for (let it = 0; it < iters; it++) {
    if (it % 4 === 0) p = resample(p, Math.max(24, Math.round(polyLength(p) / STEP)));
    const n = p.length >> 1, h = polyLength(p) / n, dx = new Float64Array(n), dy = new Float64Array(n), lim = (h * h) / (2 * rmin);
    let viol = 0;
    for (let i = 0; i < n; i++) {
      const A = i ? i - 1 : n - 1, C = i + 1 < n ? i + 1 : 0;
      const mx = (p[2 * A] + p[2 * C]) / 2 - p[2 * i], my = (p[2 * A + 1] + p[2 * C + 1]) / 2 - p[2 * i + 1], m = Math.sqrt(mx * mx + my * my);
      if (m > lim) { viol = Math.max(viol, m / lim - 1); const f = (0.5 * (m - lim)) / m, fx = mx * f, fy = my * f; dx[i] += fx; dy[i] += fy; dx[A] -= fx / 2; dy[A] -= fy / 2; dx[C] -= fx / 2; dy[C] -= fy / 2; }
    }
    const ex = bridges ? crossings(p) : [], sx = new Float64Array(n), sy = new Float64Array(n); let sv = 0;
    // uniform grid as linked lists
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) { const x = p[2 * i], y = p[2 * i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const gw = Math.floor((x1 - x0) / dsep) + 3, gh = Math.floor((y1 - y0) / dsep) + 3, head = new Int32Array(gw * gh).fill(-1), next = new Int32Array(n), cell = new Int32Array(n);
    for (let i = 0; i < n; i++) { const c = (Math.floor((p[2 * i + 1] - y0) / dsep) + 1) * gw + Math.floor((p[2 * i] - x0) / dsep) + 1; cell[i] = c; next[i] = head[c]; head[c] = i; }
    const minArc = 1.65 * dsep, d2 = dsep * dsep;
    for (let i = 0; i < n; i++) for (let a = -gw; a <= gw; a += gw) for (let b = -1; b <= 1; b++) for (let j = head[cell[i] + a + b]; j >= 0; j = next[j]) {
      if (j <= i || Math.min(j - i, n - j + i) * h < minArc) continue;
      const ux = p[2 * i] - p[2 * j], uy = p[2 * i + 1] - p[2 * j + 1], q = ux * ux + uy * uy; if (q >= d2) continue;
      if (ex.length && ex.some(c => atBridge(i, j, c, bridgeReach(c, 30) / h, n))) continue;
      const d = Math.sqrt(q) || 1e-6; sv = Math.max(sv, dsep - d);
      const f = (0.5 * (dsep - d)) / d, px = ux * f, py = uy * f, m = px * px + py * py;
      if (m > sx[i] * sx[i] + sy[i] * sy[i]) { sx[i] = px; sy[i] = py; }
      if (m > sx[j] * sx[j] + sy[j] * sy[j]) { sx[j] = -px; sy[j] = -py; }
    }
    const sw = it > iters * 0.65 ? 0.25 : 0.6, cap = h * 0.25;
    for (let i = 0; i < n; i++) {
      let x = dx[i], y = dy[i];
      if (sv > 0) for (let k = -3; k <= 3; k++) { const w = ((4 - Math.abs(k)) / 16) * sw, q = mod(i + k, n); x += sx[q] * w; y += sy[q] * w; }
      const m = Math.sqrt(x * x + y * y), g = m > cap ? cap / m : 1; p[2 * i] += x * g; p[2 * i + 1] += y * g;
    }
    if (viol < 0.04 && sv < 1) { if (++clean > 8) break; } else clean = 0;
  }
  return p;
}

/** Low-pass Fourier rebuild. One harmonic is an ellipse no thinner than about 3:1, so there is always a track. */
export function fourier(p: Poly, K: number): Poly {
  const n = p.length >> 1, c: number[][] = [];
  for (let k = -K; k <= K; k++) { let x = 0, y = 0; for (let i = 0; i < n; i++) { const w = (-TAU * k * i) / n, C = Math.cos(w), S = Math.sin(w); x += p[2 * i] * C - p[2 * i + 1] * S; y += p[2 * i] * S + p[2 * i + 1] * C; } c.push([k, x / n, y / n]); }
  if (K === 1) { const a = c[2], b = c[0], big = Math.hypot(a[1], a[2]) >= Math.hypot(b[1], b[2]) ? a : b, sm = big === a ? b : a; if (Math.hypot(big[1], big[2]) < 1e-6) big[1] = 1; const f = Math.min(1, (0.5 * Math.hypot(big[1], big[2])) / (Math.hypot(sm[1], sm[2]) || 1)); sm[1] *= f; sm[2] *= f; }
  const o = new Float64Array(p.length);
  for (let i = 0; i < n; i++) for (const [k, u, v] of c) { const w = (TAU * k * i) / n, C = Math.cos(w), S = Math.sin(w); o[2 * i] += u * C - v * S; o[2 * i + 1] += u * S + v * C; }
  return o;
}

export interface Audit { L: number; rmin: number; sep: number; X: Crossing[] }
/** Measure what matters on a loop sampled at about 2 m. */
export function audit(p: Poly): Audit {
  const n = p.length >> 1, L = polyLength(p), h = L / n, k = curvature(p), X = crossings(p); let km = 1e-9, best = 1e12;
  for (const v of k) km = Math.max(km, Math.abs(v));
  const minArc = Math.ceil((1.65 * SEPARATION) / h);
  for (let i = 0; i < n; i += 2) for (let j = i + minArc; j < n; j += 2) {
    if (n - j + i < minArc) break;
    const x = p[2 * i] - p[2 * j], y = p[2 * i + 1] - p[2 * j + 1], d = x * x + y * y; if (d >= best) continue;
    if (X.length && X.some(c => atBridge(i, j, c, bridgeReach(c, 45) / h, n))) continue; best = d;
  }
  return { L, rmin: 1 / km, sep: Math.sqrt(best), X };
}

/** Remove hand tremor on straights, keep real corners. Input spacing about 4 m. */
export function characterSmooth(a: Poly, fine: number, coarse: number): Poly {
  const n = a.length >> 1, h = polyLength(a) / n, f = gaussPoly(a, fine / h), g = gaussPoly(f, coarse / h), w = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) { const t = Math.min(1, Math.max(0, (dist(f[2 * i], f[2 * i + 1], g[2 * i], g[2 * i + 1]) - 3) / 6)); w[2 * i] = t * t * (3 - 2 * t); }
  const ws = gaussPoly(w, 24 / h);
  for (let i = 0; i < n; i++) { const t = ws[2 * i]; f[2 * i] = g[2 * i] + (f[2 * i] - g[2 * i]) * t; f[2 * i + 1] = g[2 * i + 1] + (f[2 * i + 1] - g[2 * i + 1]) * t; }
  return f;
}
