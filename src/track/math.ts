// Planar polyline helpers. A Poly is a closed loop stored as interleaved [x0, y0, x1, y1, ...].
import type { Vec2 } from '../contracts';

export type Poly = Float64Array;
export interface Crossing { i: number; j: number; x: number; y: number; angle: number } // segment indices i < j, angle in degrees 0..90

export const TAU = Math.PI * 2;
export const mod = (i: number, n: number) => ((i % n) + n) % n;
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const smoothstep = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const dist = (ax: number, ay: number, bx: number, by: number) => { const x = bx - ax, y = by - ay; return Math.sqrt(x * x + y * y); };
/** Shortest distance round a loop of n between two indices. */
export const ring = (a: number, b: number, n: number) => { const d = mod(a - b, n); return Math.min(d, n - d); };

export const toPoly = (p: readonly (readonly number[])[]): Poly => { const o = new Float64Array(p.length * 2); for (let i = 0; i < p.length; i++) { o[2 * i] = p[i][0]; o[2 * i + 1] = p[i][1]; } return o; };
export const toPoints = (p: Poly): Vec2[] => { const o: Vec2[] = []; for (let i = 0; i < p.length; i += 2) o.push([p[i], p[i + 1]]); return o; };
export const scalePoly = (p: Poly, s: number): Poly => p.map(v => v * s);

export function polyLength(p: Poly): number {
  const n = p.length >> 1; let L = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) L += dist(p[2 * j], p[2 * j + 1], p[2 * i], p[2 * i + 1]);
  return L;
}
export function openLength(p: readonly (readonly number[])[]): number {
  let L = 0; for (let i = 1; i < p.length; i++) L += dist(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]); return L;
}

/** Closed loop to n points at equal arc distance. */
export function resample(p: Poly, n: number): Poly {
  const m = p.length >> 1, c = new Float64Array(m + 1), o = new Float64Array(n * 2);
  for (let i = 0; i < m; i++) { const q = (i + 1) % m; c[i + 1] = c[i] + dist(p[2 * i], p[2 * i + 1], p[2 * q], p[2 * q + 1]); }
  const L = c[m]; let j = 0;
  for (let k = 0; k < n; k++) {
    const s = (k * L) / n; while (j < m - 1 && c[j + 1] <= s) j++;
    const t = (s - c[j]) / (c[j + 1] - c[j] || 1), q = (j + 1) % m;
    o[2 * k] = p[2 * j] + (p[2 * q] - p[2 * j]) * t; o[2 * k + 1] = p[2 * j + 1] + (p[2 * q + 1] - p[2 * j + 1]) * t;
  }
  return o;
}

function kernel(sig: number, n: number) {
  const r = Math.max(1, Math.min(Math.ceil(3 * sig), (n >> 1) - 1)), w = new Float64Array(2 * r + 1); let S = 0;
  for (let k = -r; k <= r; k++) S += w[k + r] = Math.exp((-k * k) / (2 * sig * sig));
  for (let k = 0; k < w.length; k++) w[k] /= S;
  return { r, w };
}
/** Periodic Gaussian on a loop; sigma in samples. */
export function gaussPoly(p: Poly, sig: number): Poly {
  const n = p.length >> 1; if (sig < 0.3 || n < 5) return p.slice();
  const { r, w } = kernel(sig, n), o = new Float64Array(p.length);
  for (let i = 0; i < n; i++) { let x = 0, y = 0; for (let k = -r; k <= r; k++) { const q = 2 * mod(i + k, n), g = w[k + r]; x += p[q] * g; y += p[q + 1] * g; } o[2 * i] = x; o[2 * i + 1] = y; }
  return o;
}
/** Periodic Gaussian on scalars; sigma in samples. */
export function smooth(a: ArrayLike<number>, sig: number): Float64Array {
  const n = a.length; if (sig < 0.3 || n < 5) return Float64Array.from(a as ArrayLike<number>);
  const { r, w } = kernel(sig, n), o = new Float64Array(n);
  for (let i = 0; i < n; i++) { let x = 0; for (let k = -r; k <= r; k++) x += a[mod(i + k, n)] * w[k + r]; o[i] = x; }
  return o;
}

/** Every proper self-intersection of a closed loop, grid accelerated. */
export function crossings(p: Poly, closed = true): Crossing[] {
  const n = p.length >> 1, segs = closed ? n : n - 1, out: Crossing[] = []; if (n < 4) return out;
  const cell = Math.max(1e-6, (2.5 * polyLength(p)) / n), g = new Map<number, number[]>(), stamp = new Int32Array(n).fill(-1);
  for (let i = 0; i < segs; i++) {
    const q = (i + 1) % n, ax = p[2 * i], ay = p[2 * i + 1], bx = p[2 * q], by = p[2 * q + 1];
    const X0 = Math.floor(Math.min(ax, bx) / cell), X1 = Math.floor(Math.max(ax, bx) / cell), Y0 = Math.floor(Math.min(ay, by) / cell), Y1 = Math.floor(Math.max(ay, by) / cell);
    for (let X = X0; X <= X1; X++) for (let Y = Y0; Y <= Y1; Y++) {
      const key = (X + 1048576) * 2097152 + (Y + 1048576); let l = g.get(key); if (!l) g.set(key, (l = []));
      for (const j of l) {
        if (stamp[j] === i || (closed ? ring(i, j, n) : Math.abs(i - j)) <= 1) continue; stamp[j] = i;
        const d = (j + 1) % n, cx = p[2 * j], cy = p[2 * j + 1], rx = bx - ax, ry = by - ay, sx = p[2 * d] - cx, sy = p[2 * d + 1] - cy, D = rx * sy - ry * sx;
        if (Math.abs(D) < 1e-12) continue;
        const t = ((cx - ax) * sy - (cy - ay) * sx) / D, u = ((cx - ax) * ry - (cy - ay) * rx) / D;
        if (t >= 0 && t < 1 && u >= 0 && u < 1) { const an = (Math.abs(Math.atan2(D, rx * sx + ry * sy)) * 180) / Math.PI; out.push({ i: j, j: i, x: ax + rx * t, y: ay + ry * t, angle: Math.min(an, 180 - an) }); }
      }
      l.push(i);
    }
  }
  return out;
}

/** Signed curvature through three neighbours; positive is clockwise on screen (a right-hander). */
export function curvature(p: Poly): Float64Array {
  const n = p.length >> 1, k = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = 2 * mod(i - 1, n), b = 2 * i, c = 2 * ((i + 1) % n);
    const x1 = p[b] - p[a], y1 = p[b + 1] - p[a + 1], x2 = p[c] - p[b], y2 = p[c + 1] - p[b + 1];
    const m = Math.sqrt((x1 * x1 + y1 * y1) * (x2 * x2 + y2 * y2)) * dist(p[a], p[a + 1], p[c], p[c + 1]);
    k[i] = m > 1e-9 ? (2 * (x1 * y2 - y1 * x2)) / m : 0;
  }
  return k;
}

/** Closed path through vertices [x, y, corner radius]: straights and arcs, the way circuits are really laid out. */
export function filleted(v: readonly (readonly [number, number, number])[], step = 4): Vec2[] {
  const n = v.length, o: Vec2[] = [], cut: number[] = [], turn: number[] = [];
  const dir = (i: number): Vec2 => { const a = v[mod(i, n)], b = v[mod(i + 1, n)], d = dist(a[0], a[1], b[0], b[1]); return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
  for (let i = 0; i < n; i++) { const a = dir(i - 1), b = dir(i), t = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]); turn.push(t); cut.push(v[i][2] * Math.tan(Math.abs(t) / 2)); }
  const fit = v.map((p, i) => { const l = dist(p[0], p[1], v[mod(i - 1, n)][0], v[mod(i - 1, n)][1]), r = dist(p[0], p[1], v[(i + 1) % n][0], v[(i + 1) % n][1]); return Math.min(1, l / (cut[i] + cut[mod(i - 1, n)] || 1), r / (cut[i] + cut[(i + 1) % n] || 1)); });
  for (let i = 0; i < n; i++) {
    const r = v[i][2] * fit[i], c = cut[i] * fit[i], a = dir(i - 1), t = turn[i], s = Math.sign(t), m = Math.max(2, Math.ceil((r * Math.abs(t)) / step));
    const sx = v[i][0] - a[0] * c, sy = v[i][1] - a[1] * c, ox = sx - a[1] * r * s, oy = sy + a[0] * r * s, ux = sx - ox, uy = sy - oy;
    const p = o[o.length - 1]; if (p) line(p, [sx, sy]);
    for (let q = 0; q <= m; q++) { const w = (t * q) / m, C = Math.cos(w), S = Math.sin(w); o.push([ox + ux * C - uy * S, oy + ux * S + uy * C]); }
  }
  line(o[o.length - 1], o[0]); return o;
  function line(p: Vec2, q: Vec2) { const d = dist(p[0], p[1], q[0], q[1]), m = Math.floor(d / step); for (let k = 1; k < m; k++) o.push([p[0] + ((q[0] - p[0]) * k) / m, p[1] + ((q[1] - p[1]) * k) / m]); }
}

export function rng(seed: number): () => number {
  let s = seed | 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
