// Cheap analysis of a line while it is being drawn. No three.js, no allocation worth worrying about: about 0.2 ms for a full lap.
import type { Vec2 } from '../contracts';
import { clamp, crossings, dist, ring, toPoly } from './math';

export interface LiveCorner {
  num: number; s: number;            // metres from the pen-down point to the apex
  at: Vec2;                          // apex, sheet units
  out: Vec2;                         // unit vector pointing outside the corner: put the number disc at at + out * 24px
  dir: 1 | -1;                       // 1 = right
  turn: number; minR: number;        // radians, metres
}
export interface LiveCrossing { at: Vec2; bridge: boolean }  // bridge = the builder will keep it as a flyover
export interface LiveStats {
  length: number;                    // metres
  corners: LiveCorner[];
  straight: { length: number; from: Vec2; to: Vec2 } | null; // longest so far, only once over 200 m
  crossings: LiveCrossing[];
  gap: number;                       // tip to start, sheet units
  closing: number;                   // 0 far .. 1 at the start; 0 until 1.6 km is drawn
  canClose: boolean;                 // releasing now closes the loop
  enough: boolean;                   // enough ink to build at all
}
export interface LiveOptions { mPerUnit?: number; pxPerUnit?: number; closeRadiusPx?: number }
const STEP = 10, SIGMA = 20, ON = 1 / 250, MIN_TURN = (25 * Math.PI) / 180;
const EMPTY: LiveStats = { length: 0, corners: [], straight: null, crossings: [], gap: 0, closing: 0, canClose: false, enough: false };

/** One-shot analysis. `points` is the open line so far, in sheet units. */
export function analyseStroke(points: readonly Vec2[], o: LiveOptions = {}): LiveStats {
  const mpu = o.mPerUnit ?? 1.75, px = o.pxPerUnit ?? 1, m = points.length; if (m < 2) return EMPTY;
  const cum = new Float64Array(m); for (let i = 1; i < m; i++) cum[i] = cum[i - 1] + dist(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
  const units = cum[m - 1], length = units * mpu, a = points[0], b = points[m - 1], gap = dist(a[0], a[1], b[0], b[1]), near = (o.closeRadiusPx ?? 70) / px;
  const armed = length > 1600, canClose = armed && gap <= near, closing = armed ? clamp(1 - (gap - near) / (near * 3), 0, 1) : 0;
  const base = { length, gap, canClose, closing, enough: m >= 8 && units * px >= 150 };
  const n = Math.min(4000, Math.floor(length / STEP) + 1); if (n < 8) return { ...EMPTY, ...base };
  const X = new Float64Array(n), Y = new Float64Array(n), sx = new Float64Array(n), sy = new Float64Array(n), h = units / (n - 1);
  for (let i = 0, j = 0; i < n; i++) { const s = i * h; while (j < m - 2 && cum[j + 1] < s) j++; const t = (s - cum[j]) / (cum[j + 1] - cum[j] || 1); X[i] = points[j][0] + (points[j + 1][0] - points[j][0]) * t; Y[i] = points[j][1] + (points[j + 1][1] - points[j][1]) * t; }
  const hm = h * mpu, r = Math.ceil((2.5 * SIGMA) / hm);
  for (let i = 0; i < n; i++) { let x = 0, y = 0, w = 0; const R = Math.min(r, i, n - 1 - i); for (let k = -R; k <= R; k++) { const g = Math.exp(-0.5 * ((k * hm) / SIGMA) ** 2); x += X[i + k] * g; y += Y[i + k] * g; w += g; } sx[i] = x / w; sy[i] = y / w; }
  const K = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) { const x1 = sx[i] - sx[i - 1], y1 = sy[i] - sy[i - 1], x2 = sx[i + 1] - sx[i], y2 = sy[i + 1] - sy[i]; K[i] = Math.atan2(x1 * y2 - y1 * x2, x1 * x2 + y1 * y2) / hm; }
  // corners
  interface Run { a: number; b: number; dir: 1 | -1; turn: number; k: number; apex: number }
  const runs: Run[] = []; let c: Run | null = null;
  for (let i = 1; i < n; i++) {
    const v = K[i], d = v > 0 ? 1 : -1, on = Math.abs(v) > ON;
    if (c && (!on || d !== c.dir)) { c.b = i - 1; const p = runs[runs.length - 1]; if (p && p.dir === c.dir && (c.a - p.b) * hm < 40) { p.b = c.b; p.turn += c.turn; if (c.k > p.k) { p.k = c.k; p.apex = c.apex; } } else runs.push(c); c = null; }
    if (on) { if (!c) c = { a: i, b: i, dir: d, turn: 0, k: 0, apex: i }; c.turn += Math.abs(v) * hm; if (Math.abs(v) > c.k) { c.k = Math.abs(v); c.apex = i; } }
  }
  if (c) { c.b = n - 1; runs.push(c); }
  const corners: LiveCorner[] = [];
  for (const q of runs) if (q.turn > MIN_TURN && (n - 1 - q.apex) * hm >= 60) {
    const i = q.apex, tx = sx[i + 1] - sx[i - 1], ty = sy[i + 1] - sy[i - 1], l = Math.sqrt(tx * tx + ty * ty) || 1;
    corners.push({ num: corners.length + 1, s: i * hm, at: [X[i], Y[i]], out: [(ty / l) * q.dir, (-tx / l) * q.dir], dir: q.dir, turn: q.turn, minR: 1 / q.k });
  }
  // longest straight
  let sa = 0, best = 0, from = 0, to = 0;
  for (let i = 0; i < n; i++) { if (Math.abs(K[i]) > 1 / 400) sa = i; if (i - sa > best) { best = i - sa; from = sa; to = i; } }
  const straight = best * hm > 200 ? { length: best * hm, from: [X[from], Y[from]] as Vec2, to: [X[to], Y[to]] as Vec2 } : null;
  // crossings, judged by the builder's bridge rule on the loop as it would close now
  const P = new Float64Array(2 * n); for (let i = 0; i < n; i++) { P[2 * i] = X[i]; P[2 * i + 1] = Y[i]; }
  const C = crossings(P, false).filter(q => !(q.i * hm < 0.15 * length && q.j * hm > 0.85 * length)), ok = (i: number, j: number, d: number) => ring(i, j, n) * hm >= d;
  const cross = C.map(q => ({ at: [q.x, q.y] as Vec2, bridge: C.length <= 2 && q.angle >= 42 && ok(q.i, q.j, 400) && C.every(w => w === q || (ok(q.i, w.i, 340) && ok(q.i, w.j, 340) && ok(q.j, w.i, 340) && ok(q.j, w.j, 340))) }));
  return { ...base, corners, straight, crossings: cross };
}

export interface LiveAnalyser { update(points: readonly Vec2[], force?: boolean, now?: number): LiveStats; reset(): void }
/** Stateful version for the drawing screen: at most one analysis per 80 ms, and a corner that has been numbered never moves. */
export function createLiveAnalyser(o: LiveOptions = {}): LiveAnalyser {
  let last = -Infinity, stats = EMPTY, placed: LiveCorner[] = [];
  return {
    update(points, force = false, now = performance.now()) {
      if (!force && now - last < 80) return stats; last = now;
      const s = analyseStroke(points, o); placed = placed.filter(c => c.s < s.length - 20); // Undo removes what it removed
      for (const c of s.corners) if (!placed.some(p => Math.abs(p.s - c.s) < 45) && c.s > (placed[placed.length - 1]?.s ?? -1)) placed.push({ ...c, num: placed.length + 1 });
      return (stats = { ...s, corners: placed.slice() });
    },
    reset() { last = -Infinity; stats = EMPTY; placed = []; },
  };
}
