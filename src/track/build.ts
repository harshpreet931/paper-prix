// Pencil stroke -> circuit. Never rejects a real drawing: every retry gives up a little fidelity until the loop is drivable.
import type { BuildNote, BuildResult, Vec2 } from '../contracts';
import { assemble, withStart } from './assemble';
import { type CodeData, C_Q, CP_MAX, CP_MIN, MPU_Q, type TrackStyle, writeCode } from './codec';
import { TrackError } from './errors';
import { audit, bridgesAreClean, characterSmooth, fourier, R_MIN, relax, repair, SEPARATION } from './fit';
import { clamp, crossings, curvature, dist, gaussPoly, openLength, type Poly, polyLength, resample, ring, scalePoly, smooth, toPoly } from './math';
import { sampleSpline } from './spline';

export const M_PER_UNIT = 1.75, L_MIN = 2000, L_MAX = 6500;
export interface BuildOptions {
  name?: string;
  seed?: number;                    // default: derived from the shape
  style?: Partial<TrackStyle>;      // default: relief 2..4 by seed, walls 2, bank 1
  reverse?: boolean;                // drive against the drawing direction
  start?: Vec2;                     // preferred start line, sheet units
  pxPerUnit?: number;               // CSS px per sheet unit, for the 150 px minimum. Default 1
  clean?: boolean;                  // the input has no hand tremor (presets): keep its exact shape
}
const FALLBACK = [6, 3, 1], TRIES = 6;

/** Sort out the ends: trim an overshoot, drop duplicate points. Returns null when there is too little ink. */
function prepare(raw: readonly Vec2[], pxPerUnit: number): Vec2[] | null {
  const q: Vec2[] = [];
  for (const a of raw) { if (!a || !Number.isFinite(a[0]) || !Number.isFinite(a[1])) continue; const v: Vec2 = [clamp(a[0], -1500, 3500), clamp(a[1], -1500, 3500)], b = q[q.length - 1]; if (!b || dist(v[0], v[1], b[0], b[1]) > 1) q.push(v); }
  if (q.length < 8 || openLength(q) * pxPerUnit < 150) return null;
  const m = q.length, cum = new Float64Array(m); for (let i = 1; i < m; i++) cum[i] = cum[i - 1] + dist(q[i - 1][0], q[i - 1][1], q[i][0], q[i][1]);
  const L = cum[m - 1], P = toPoly(q);
  // the first and last 15 % of the ink cross: that crossing is where the loop closes
  let cut: { i: number; j: number; x: number; y: number } | null = null;
  for (const c of crossings(P, false)) if (cum[c.i] < 0.15 * L && cum[c.j] > 0.85 * L && cum[c.i] + L - cum[c.j] < 0.16 * L && (!cut || c.j - c.i > cut.j - cut.i)) cut = c;
  if (cut) return [[cut.x, cut.y], ...q.slice(cut.i + 1, cut.j + 1)];
  // the pen ran on past its own start without crossing: end the lap at the closest approach
  let bi = 0, bj = m - 1, bd = dist(q[0][0], q[0][1], q[m - 1][0], q[m - 1][1]);
  if (bd > 6) for (let i = 0; i < m && cum[i] < 0.1 * L; i++) for (let j = m - 1; j > 0 && cum[j] > 0.9 * L; j--) { const d = dist(q[i][0], q[i][1], q[j][0], q[j][1]) + 0.35 * (cum[i] + L - cum[j]); if (d < bd) { bd = d; bi = i; bj = j; } }
  return q.slice(bi, bj + 1);
}
/** Join an open end to its start with a tangent-matched curve instead of a straight chord. */
function close(q: Vec2[]): Vec2[] {
  const n = q.length, a = q[n - 1], b = q[0], gap = dist(a[0], a[1], b[0], b[1]), L = openLength(q); if (gap < 8 || n < 12) return q;
  const reach = Math.min(L * 0.05, 40), dir = (from: number, step: 1 | -1): Vec2 => { let i = from, s = 0; while (s < reach && i + step >= 0 && i + step < n) { s += dist(q[i][0], q[i][1], q[i + step][0], q[i + step][1]); i += step; } const d = dist(q[i][0], q[i][1], q[from][0], q[from][1]) || 1; return [(q[from][0] - q[i][0]) / d, (q[from][1] - q[i][1]) / d]; };
  const ta = dir(n - 1, -1), tb = dir(0, 1), m = Math.min(gap * 0.9, 160), o = q.slice(), K = Math.max(3, Math.round(gap / 6));
  for (let i = 1; i < K; i++) { const t = i / K, u = 1 - t, h = u * u * u, h1 = 3 * u * u * t, h2 = 3 * u * t * t, h3 = t * t * t; o.push([0, 1].map(c => h * a[c] + h1 * (a[c] + (ta[c] * m) / 3) + h2 * (b[c] + (tb[c] * m) / 3) + h3 * b[c]) as Vec2); }
  return o;
}

const hash = (cp: Int32Array) => { let h = 2166136261; for (const v of cp) h = Math.imul(h ^ (v & 0xffff), 16777619); return ((h >>> 16) ^ h) & 0xffff; };

/**
 * points: the drawn line in sheet units, any spacing, open or closed. Returns the finished circuit and what was changed.
 * Throws TrackError('too-small') when there is under 150 CSS px of ink or fewer than 8 points; everything else becomes a track.
 */
export function buildFromStroke(points: readonly Vec2[], opts: BuildOptions = {}): BuildResult {
  const ink = prepare(points, opts.pxPerUnit ?? 1); if (!ink) throw new TrackError('too-small', 'Draw a bigger loop.');
  const joined = close(ink); if (opts.reverse) joined.reverse();
  let base = toPoly(joined); const n0 = clamp(Math.round(polyLength(base) / 3), 240, 1400); base = resample(base, n0);
  if (!opts.clean) base = gaussPoly(base, Math.min(n0 * 0.004, 3));
  const scale = (L: number) => { const m = M_PER_UNIT * (L * M_PER_UNIT < L_MIN ? (L_MIN * 1.02) / (L * M_PER_UNIT) : L * M_PER_UNIT > L_MAX ? (L_MAX * 0.98) / (L * M_PER_UNIT) : 1); return m; };
  const L0 = Math.max(polyLength(base), 60); let mpu = scale(L0);

  for (let att = 0; ; att++) {
    const last = att >= TRIES + FALLBACK.length - 1; let shape: Poly = base;
    mpu = clamp(Math.round(mpu * MPU_Q) / MPU_Q, 0.1, 31);
    if (att >= TRIES) { shape = fourier(base, FALLBACK[Math.min(att - TRIES, 2)]); mpu = clamp(Math.round((scale(polyLength(shape)) * MPU_Q)) / MPU_Q, 0.1, 31); }
    let a = scalePoly(shape, mpu); a = resample(a, Math.max(40, Math.round(polyLength(a) / 4)));
    const drawn = opts.clean && att === 0 ? gaussPoly(a, 1) : a;
    a = opts.clean && att === 0 ? drawn : characterSmooth(a, 9 + att * 3, 50 + att * 6);
    const r = repair(a, 42 + att); const ok = r.ok && r.p.length >= 40;
    if (ok || last) {
      const b = relax(r.p, 700, R_MIN * 1.25, SEPARATION * 1.03, r.X.length), L = polyLength(b);
      if (!last && (L < L_MIN * 0.99 || L > L_MAX * 1.01) && att < TRIES) { mpu *= L < L_MIN ? (L_MIN * 1.03) / L : (L_MAX * 0.97) / L; continue; }
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (let i = 0; i < b.length; i += 2) { x0 = Math.min(x0, b[i]); x1 = Math.max(x1, b[i]); y0 = Math.min(y0, b[i + 1]); y1 = Math.max(y1, b[i + 1]); }
      const cx = Math.round(((x0 + x1) / 2 / mpu) * C_Q) / C_Q, cy = Math.round(((y0 + y1) / 2 / mpu) * C_Q) / C_Q;
      const c = resample(gaussPoly(b, 0.6), clamp(Math.round(L / 14), CP_MIN, CP_MAX)), cp = new Int32Array(c.length);
      for (let i = 0; i < c.length; i += 2) { cp[i] = Math.round((c[i] - cx * mpu) * 10); cp[i + 1] = Math.round((c[i + 1] - cy * mpu) * 10); }
      const g = sampleSpline(cp, 0), P = new Float64Array(g.n * 2); for (let i = 0; i < g.n; i++) { P[2 * i] = g.x[i]; P[2 * i + 1] = g.z[i]; }
      const A = audit(P);
      if (last || (A.rmin >= (att ? 15 : 17) && A.sep >= SEPARATION * 0.9 && A.X.length === r.X.length && bridgesAreClean(A.X, g.n, g.ds, 40, 0.96) && A.L >= L_MIN * 0.97 && A.L <= L_MAX * 1.02)) {
        const seed = (opts.seed ?? hash(cp)) & 0xffff;
        const style = { relief: clamp(opts.style?.relief ?? 2 + (seed % 3), 0, 7), walls: clamp(opts.style?.walls ?? 2, 0, 3), bank: clamp(opts.style?.bank ?? 1, 0, 3) };
        let d: CodeData = { seed, style, start: 0, mPerUnit: mpu, cx, cy, cp };
        if (opts.start) { const X = (opts.start[0] - cx) * mpu, Z = (opts.start[1] - cy) * mpu; let at = 0, bd = Infinity; for (let i = 0; i < g.n; i++) { const q = dist(g.x[i], g.z[i], X, Z); if (q < bd) { bd = q; at = i; } } d.start = Math.round((at / g.n) * 4096) % 4096; }
        d = withStart(d, !opts.start);
        const track = assemble(d, writeCode(d), opts.name, false);
        return { track, notes: notes(track, r.fixed, drawn, mpu) };
      }
    }
    // same scale, more smoothing first; then let the circuit grow under the pen, up to the limit
    if (att >= 1 && att < TRIES) mpu = Math.min(mpu * 1.12, (L_MAX * 0.97) / L0);
  }
}

function notes(track: BuildResult['track'], fixed: [number, number][], drawn: Poly, mpu: number): BuildNote[] {
  const o: BuildNote[] = [], { cx, cy } = track.sheet;
  for (const b of track.bridges) o.push({ kind: 'bridge', at: track.sheetLine[b.over] });
  for (const [x, y] of fixed.slice(0, 8)) o.push({ kind: 'untangled', at: [x / mpu, y / mpu] });
  // corners drawn tighter than a car can turn
  const n = drawn.length >> 1, h = polyLength(drawn) / n, s = gaussPoly(drawn, 6 / h), k = smooth(curvature(s), 1), hit = new Set<number>();
  for (let i = 0; i < n; i++) {
    const a = Math.abs(k[i]); if (a < 1 / 15 || a < Math.abs(k[(i + 1) % n]) || a < Math.abs(k[(i + n - 1) % n])) continue;
    const at: Vec2 = [s[2 * i] / mpu, s[2 * i + 1] / mpu], X = (at[0] - cx) * mpu, Z = (at[1] - cy) * mpu; let bi = -1, bd = 45;
    for (let q = 0; q < track.n; q += 2) { const d = dist(track.x[q], track.z[q], X, Z); if (d < bd) { bd = d; bi = q; } } if (bi < 0) continue;
    const c = track.corners.find(c => ring(c.apex, bi, track.n) * track.ds < 40); if (!c || c.minR > 45 || hit.has(c.num)) continue; hit.add(c.num); o.push({ kind: 'eased', at, corner: c.num });
  }
  if (Math.abs(mpu - M_PER_UNIT) > 0.01) o.push({ kind: 'scaled' });
  return o;
}
