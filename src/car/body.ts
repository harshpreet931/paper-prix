// The car as geometry. One BufferGeometry per level of detail, shared by every car. All parts, wheels included, live in one mesh;
// wheels, uprights, suspension rods, steering wheel and head are moved in the vertex shader through `aInfo` (kind, ao, hub, weight).
import type { BufferGeometry } from 'three';
import { Bin, HUB, K, blob, catmull, clamp, foil, lathe, lerp, mirror, pchip, refine, sampler, seDist, sePoint, seRing, slab, smin, smooth, sweep, unit, type Row, type V } from './kit.ts';
import { bakeAO } from './ao.ts';

/** Wheel centres in authoring space: xf, |y|, radius, half width, static camber (rad, top inward). */
export const WHEELS = { f: { x: 0, y: 0.80, r: 0.3525, h: 0.142, camber: 0.052 }, r: { x: 3.4, y: 0.762, r: 0.355, h: 0.19, camber: 0.026 } };
/** Steering wheel pivot and lean. */
export const STEER = { c: [1.285, 0, 0.572] as V, tilt: 0.36 };
export const HEAD = { c: [1.665, 0, 0.72] as V };
export interface Lod { ring: number; step: number; foil: number; span: number; tyre: number; detail: 0 | 1 | 2; ao: number }
export const LODS: Lod[] = [
  { ring: 0.84, step: 0.095, foil: 9, span: 0.8, tyre: 60, detail: 2, ao: 26 },
  { ring: 0.42, step: 0.22, foil: 4, span: 0.34, tyre: 24, detail: 1, ao: 14 },
  { ring: 0.22, step: 0.55, foil: 2, span: 0.14, tyre: 12, detail: 0, ao: 14 },
];

// [xf, yc, halfW, zBottom, zTop, nTop, nBottom, undercut]
const TUB: number[][] = [
  [-1.150, 0, .070, .142, .176, 2.2, 2.2, 0], [-1.142, 0, .098, .132, .190, 2.3, 2.3, 0], [-1.115, 0, .118, .124, .206, 2.5, 2.4, 0], [-1.03, 0, .128, .124, .236, 2.7, 2.5, 0],
  [-.80, 0, .133, .136, .300, 2.9, 2.6, 0], [-.45, 0, .140, .166, .398, 3.1, 2.7, .02], [-.10, 0, .152, .190, .487, 3.4, 2.8, .05], [.30, 0, .176, .186, .556, 3.7, 3.0, .10],
  [.70, 0, .212, .160, .604, 4.0, 3.1, .15], [1.0, 0, .250, .130, .630, 4.2, 3.2, .18], [1.22, 0, .284, .108, .645, 4.4, 3.3, .18], [1.45, 0, .300, .095, .656, 4.6, 3.4, .15],
  [1.75, 0, .306, .09, .668, 4.6, 3.4, .1], [1.95, 0, .296, .09, .690, 4.0, 3.4, .1], [2.10, 0, .268, .09, .696, 3.4, 3.4, .1], [2.35, 0, .215, .09, .630, 3.0, 3.2, .1], [2.65, 0, .140, .10, .520, 2.6, 3, .1], [2.95, 0, .080, .12, .420, 2.4, 2.8, 0]];
const COVER: number[][] = [
  [1.955, 0, .112, .720, .962, 2.7, 2.5, 0], [2.02, 0, .124, .640, .968, 2.6, 2.6, 0], [2.18, 0, .156, .42, .960, 2.2, 2.6, 0], [2.42, 0, .190, .22, .915, 1.85, 2.6, 0],
  [2.70, 0, .196, .16, .826, 1.65, 2.6, 0], [3.0, 0, .168, .15, .706, 1.62, 2.6, 0], [3.28, 0, .128, .19, .590, 1.75, 2.6, 0], [3.52, 0, .092, .27, .507, 2, 2.4, 0], [3.66, 0, .074, .325, .470, 2, 2, 0]];
const POD: number[][] = [
  [1.10, .468, .222, .362, .592, 4.8, 4.2, .02], [1.25, .474, .234, .300, .606, 4.4, 3.8, .12], [1.50, .474, .243, .215, .605, 3.9, 3.4, .30], [1.80, .458, .246, .158, .580, 3.4, 3.1, .38],
  [2.15, .425, .238, .128, .524, 2.9, 2.8, .34], [2.50, .365, .214, .112, .444, 2.6, 2.6, .24], [2.85, .283, .176, .108, .365, 2.4, 2.5, .14], [3.15, .205, .130, .118, .300, 2.2, 2.3, .06], [3.34, .150, .085, .140, .255, 2.1, 2.1, 0]];
const tubAt = sampler(TUB), covAt = sampler(COVER), podAt = sampler(POD);
/** Cockpit opening half width by xf. */
const holeAt = pchip([1.19, 1.27, 1.42, 1.78, 1.92, 1.99], [[.150], [.196], [.216], [.214], [.186], [.120]]);
const HOLE0 = 1.19, HOLE1 = 1.985;

function tubRing(s: number[], open: number, no: number, ni: number): Row {
  const r: Row = [], x = s[0], w = s[2], ho = Math.min(w * 0.93, x < HOLE0 ? lerp(w * 0.62, .150, smooth(-0.2, HOLE0, x)) : holeAt(Math.min(x, HOLE1))[0]);
  const a0 = Math.acos(clamp((ho / w) ** (s[5] / 2), 0, 1));
  for (let i = 0; i < no; i++) { const [y, z] = sePoint(s, a0 - (Math.PI + 2 * a0) * i / (no - 1)); r.push([x, y, z]); }
  const top = (y: number) => { const n = s[5], h = (s[4] - s[3]) / 2; return (s[4] + s[3]) / 2 + h * (1 - Math.min(1, Math.abs(y) / w) ** n) ** (1 / n); };
  for (let i = 1; i <= ni; i++) {
    const t = i / (ni + 1), y0 = -ho + 2 * ho * t;
    if (!open) { r.push([x, y0, top(y0)]); continue; }
    const e = Math.min(t, 1 - t) * 2, sg = t < .5 ? -1 : 1, d = 0.37; let y: number, z: number;
    if (e < .16) { const q = e / .16; y = sg * (ho - 0.012 * q); z = top(ho) - 0.012 * q * q; }
    else if (e < .62) { const q = (e - .16) / .46; y = sg * (ho - 0.012 - 0.02 * q); z = top(ho) - 0.012 - (d - 0.012) * q; }
    else { const q = (e - .62) / .38; y = sg * (ho - 0.032) * (1 - q); z = top(ho) - d; }
    r.push([x, y, z]);
  }
  return r;
}

/** Smooth union of pod, tub and engine cover at one station, as a function of (y, z). Negative inside. */
function section(x: number): (y: number, z: number) => number {
  const p = podAt(x), tub = tubAt(x), cov = covAt(Math.max(x, 1.99)), k = 0.17 * smooth(1.12, 1.75, x) * (1 - .45 * smooth(2.7, 3.3, x)), kc = .15 * smooth(2.04, 2.5, x), proud = lerp(.002, -.0025, smooth(1.16, 1.36, x));
  return (y, z) => {
    let d = seDist(p, y, z);
    if (x < 2.94) d = smin(d, seDist(tub, y, z) + proud, k);
    if (x > 1.96) d = smin(d, seDist(cov, y, z) + proud, kc);
    return d;
  };
}
/** Normals of tub, pod skin and cover all come from the same field, so light runs across the joints without a break. */
function fieldNormal(): (p: V, n: V) => V {
  const cache = new Map<number, (y: number, z: number) => number>(), at = (x: number) => { const q = Math.round(x * 1e5); let f = cache.get(q); if (!f) cache.set(q, f = section(x)); return f; };
  return (p, n) => {
    const w = smooth(1.30, 1.45, p[0]) * (1 - smooth(3.0, 3.25, p[0])); if (w <= 0) return n;
    const s = p[1] < 0 ? -1 : 1, y = Math.abs(p[1]), z = p[2], h = .004, f = at(p[0]);
    const g = unit([(at(p[0] + .012)(y, z) - at(p[0] - .012)(y, z)) / .024, (f(y + h, z) - f(y - h, z)) / (2 * h) * s, (f(y, z + h) - f(y, z - h)) / (2 * h)]);
    const m = w * smooth(.1, .7, g[0] * n[0] + g[1] * n[1] + g[2] * n[2]); return unit([lerp(n[0], g[0], m), lerp(n[1], g[1], m), lerp(n[2], g[2], m)]);
  };
}
/**
 * Pod skin: pod, tub and engine cover joined by a smooth union, so the shoulder flows into the body with no crease. It is an open strip that
 * starts beside the cockpit (further back: on the flank of the engine cover) and ends under the floor, sampled by casting rays from a point
 * that sees all of it, then spaced evenly.
 */
function podRow(x: number, N: number): Row {
  const p = podAt(x), F = section(x), e = smooth(1.98, 2.42, x);
  const yin = lerp(.264, .015, e), yc = lerp(.30, .035, e), zc = lerp(Math.min(.42, (p[3] + p[4]) / 2), .30, e);
  const edge = (z0: number, dz: number, y: number) => { let z = z0; for (let i = 0; i < 400 && F(y, z) > 0; i++) z += dz; let a = z, c = z - dz; for (let q = 0; q < 14; q++) { const m = (a + c) / 2; if (F(y, m) > 0) c = m; else a = m; } return a; };
  const zl = edge(.02, .008, yin), zt = e < 1 ? edge(1.0, -.008, .264) : .5, t0 = lerp(Math.atan2(zt - zc, .264 - yc), 1.405, e), t1 = Math.atan2(zl - zc, yin - yc), end = t1 > 0 ? t1 - Math.PI * 2 : t1;
  const M = N * 5, pts: [number, number][] = [];
  for (let i = 0; i <= M; i++) {
    const t = lerp(t0, end, i / M), dy = Math.cos(t), dz = Math.sin(t); let a = 0, b = .008;
    for (; b < .95; b += .008) { if (F(yc + dy * b, zc + dz * b) > 0) break; a = b; }
    for (let q = 0; q < 12; q++) { const m = (a + b) / 2; if (F(yc + dy * m, zc + dz * m) > 0) b = m; else a = m; }
    pts.push([yc + dy * a, zc + dz * a]);
  }
  const s = [0]; for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const r: Row = []; let j = 0; for (let i = 0; i < N; i++) { const q = s[s.length - 1] * i / (N - 1); while (j < s.length - 2 && s[j + 1] < q) j++; const f = clamp((q - s[j]) / (s[j + 1] - s[j] || 1)); r.push([x, lerp(pts[j][0], pts[j + 1][0], f), lerp(pts[j][1], pts[j + 1][1], f)]); }
  return r;
}
/** Keep an inlet duct clear of the tub flank it sits against. */
const clear = (s: number[], y = .300): number[] => { const i = s[1] - s[2]; if (i < y) { const o = s[1] + s[2]; s[1] = (o + y) / 2; s[2] = (o - y) / 2; } return s; };
const inset = (rows: number[][], k: number, x: number): number[] => { const s = rows[0].slice(); const dz = (s[4] - s[3]) / 2, g = (1 - k) * Math.min(s[2], dz); s[0] = x; s[2] -= g; s[3] += g; s[4] -= g; return s; };

export function buildCarGeometry(level: number): BufferGeometry {
  const L = LODS[level], D = L.detail, b = new Bin(), hi = D === 2, mid = D >= 1;
  const R = (n: number) => Math.max(6, Math.round(n * L.ring / 2) * 2), S = (n: number) => Math.max(1, Math.round(n * L.span));
  const nf = fieldNormal(), both = (rows: Row[], o: Parameters<Bin['loft']>[1]) => { b.loft(rows, o); b.loft(mirror(rows), o); };
  const range = (n: number) => Array.from({ length: n + 1 }, (_, i) => i / n);

  // ------------------------------------------------------------ nose, monocoque, cockpit
  {
    const no = R(50), ni = Math.max(8, Math.round(24 * L.ring)), st = refine(TUB, L.step).filter(s => s[0] < HOLE0 - .02 || s[0] > HOLE1 + .02);
    const rows: Row[] = [], mode: number[] = [], add = (x: number, o: number, s?: number[]) => { const q = s ?? tubAt(x); q[0] = x; rows.push(tubRing(q, o, no, ni)); mode.push(o); };
    let done = false;
    for (const s of st) {
      if (!done && s[0] > HOLE0) {
        add(HOLE0 - .006, 0); const n = Math.max(3, Math.round(.8 / L.step)); for (let i = 0; i <= n; i++) add(lerp(HOLE0, HOLE1, i / n), 1); add(HOLE1 + .006, 0); done = true;
      }
      add(s[0], 0, s);
    }
    b.loft(rows, { normal: nf, caps: [true, false], kind: (i, j) => j >= no - 1 && (mode[i] || mode[i + 1]) ? K.BLACK : K.PAINT });
  }
  // cockpit seal, headrest collar, deflector
  if (mid) {
    const pts: V[] = []; const xs = [HOLE0 + .002, 1.24, 1.32, 1.45, 1.6, 1.75, 1.86, 1.94, HOLE1];
    for (const x of xs) pts.push([x, holeAt(x)[0] - .003, tubAt(x)[4] - .004]);
    const loop = [[HOLE0 - .003, 0, tubAt(HOLE0)[4] + .001] as V, ...pts, [HOLE1 + .005, 0, tubAt(HOLE1)[4]] as V];
    both(sweep(catmull(loop, hi ? 34 : 14), () => [.0085, .0065], hi ? 7 : 4), { kind: K.TRIM });
    const pad: V[] = [[1.36, .188, .628], [1.5, .186, .640], [1.68, .178, .655], [1.82, .150, .668], [1.905, .085, .676], [1.925, 0, .678]];
    both(sweep(catmull(pad, hi ? 26 : 10), t => [.036 * smooth(-.12, .12, t) + .004, .046], hi ? 14 : 8, [0, 0, 1], 2.8), { kind: K.PAD, caps: true });
    const wind: Row[] = range(hi ? 16 : 6).map(t => { const y = lerp(-.16, .16, t), e = 1 - (y / .165) ** 2, x = 1.165 + (y / .16) ** 2 * .06, z = tubAt(x)[4] - .004; return slab([x, y, z], [x - .012 * e, y, z + .034 * Math.sqrt(Math.max(.02, e))], [.97, 0, .24], .003, 1); });
    b.loft(wind, { kind: K.CARBON, caps: true });
  }
  // ------------------------------------------------------------ engine cover and roll-hoop inlet
  {
    const N = R(48), rows: Row[] = [];
    const lips = mid ? [inset(COVER, .70, 2.12), inset(COVER, .78, 2.0), inset(COVER, .82, 1.955), inset(COVER, .86, 1.938), inset(COVER, .905, 1.930), inset(COVER, .95, 1.933), inset(COVER, .985, 1.943)] : [inset(COVER, .8, 1.95)];
    for (const s of lips) rows.push(seRing(s, N));
    const nd = mid ? 3 : 0;
    for (const s of refine(COVER, L.step)) rows.push(seRing(s, N));
    const last = COVER[COVER.length - 1], nb = rows.length; rows.push(seRing(inset([last], .94, 3.668), N), seRing(inset([last], .86, 3.664), N), seRing(inset([last], .80, 3.56), N));
    b.loft(rows, { normal: nf, caps: true, capKind: K.BLACK, kind: i => i < nd ? K.BLACK : i >= nb ? K.BLACK : K.PAINT });
    if (hi) { // inlet splitter and roll-hoop blade
      b.loft([.758, .94].map(z => slab([1.945, 0, z], [2.08, 0, z], [0, 1, 0], .008, 2)), { kind: K.CARBON });
      both([[1.99, .052, .735], [2.03, .075, .66], [2.07, .10, .60]].map(([x, y, z]) => slab([x, y, z], [x + .13, y, z], [0, 1, 0], .016, 2)), { kind: K.CARBON });
    }
    // fin
    const n = S(8); b.loft(range(n).map(t => { const z = lerp(.40, .862, t), xt = lerp(3.50, 3.385, t ** 1.6), xl = z > .7 ? lerp(2.95, 2.56, smooth(.70, .87, z)) : 2.95; return slab([xl, 0, z], [xt - .02 * smooth(.9, 1, t), 0, z], [0, 1, 0], .007, hi ? 5 : 1); }), { kind: K.PAINT, caps: true });
  }
  // ------------------------------------------------------------ sidepods
  {
    const N = R(48), rows: Row[] = [];
    const lips = mid ? [clear(inset(POD, .62, 1.42)), clear(inset(POD, .70, 1.25)), clear(inset(POD, .76, 1.14)), clear(inset(POD, .80, 1.108)), clear(inset(POD, .85, 1.094), .292), clear(inset(POD, .91, 1.090), .283), inset(POD, .965, 1.094)] : [inset(POD, .8, 1.10)];
    for (const s of lips) rows.push(seRing(s, N));
    const nd = mid ? 3 : 0; rows.push(seRing(podAt(1.10), N), seRing(podAt(1.112), N), seRing(podAt(1.122), N)); { const e = podAt(1.15); e[2] -= .012; e[3] += .012; e[4] -= .012; rows.push(seRing(e, N)); }
    both(rows, { caps: [true, false], flip: mid, capKind: K.BLACK, kind: i => i < nd ? K.BLACK : K.PAINT });
    const xs = [1.122]; for (let x = 1.122; x < 3.34;) { x += L.step * (x > 1.95 && x < 2.55 && mid ? .5 : .85); xs.push(Math.min(x, 3.34)); }
    both(xs.map(x => podRow(x, R(54))), { kind: K.PAINT, open: true, normal: nf });
    if (hi) both([.42, .54, .64].map(y => slab([1.115, y, .478], [1.3, y, .484], [0, 0, 1], .007, 2)), { kind: K.CARBON });
  }
  // ------------------------------------------------------------ floor, diffuser, plank
  {
    const half = pchip([.58, .70, .84, 1.05, 1.5, 2.3, 2.8, 3.0, 3.06, 3.74], [[.14], [.44], [.665], [.725], [.735], [.735], [.665], [.60], [.545], [.525]]);
    const zb = (x: number) => .038 + .05 * (1 - smooth(.58, .95, x)) + .245 * smooth(3.0, 3.78, x) ** 1.15;
    const nx = hi ? 24 : mid ? 10 : 6, xs = range(nx).map(t => lerp(.58, 3.74, t)); if (mid) xs.push(3.03, 3.06); xs.sort((a, c) => a - c);
    const M = hi ? 18 : mid ? 8 : 4, sec = (x: number): Row => {
      const w = half(x)[0], z = zb(x), r: Row = [], dif = smooth(3.02, 3.3, x);
      for (let j = 0; j <= M; j++) { const q = 1 - 2 * j / M, a = Math.abs(q); r.push([x, q * w, z + .016 + .022 * smooth(.86, 1, a) * smooth(.8, 1.3, x) * (1 - dif) + .03 * smooth(.6, 0, a) * (1 - dif)]); }
      for (let j = 0; j <= M; j++) { const q = -1 + 2 * j / M, a = Math.abs(q); r.push([x, q * w * .995, z + .022 * smooth(.86, 1, a) * smooth(.8, 1.3, x) * (1 - dif) - .06 * dif * smooth(.82, 1, a)]); }
      return r;
    };
    b.loft(xs.map(sec), { kind: K.FLOOR, caps: true });
    if (mid) {
      // plank and side walls of the diffuser, vertical fences
      b.loft([.7, 1.2, 2.2, 3.0].map(x => { const z = .03, w = .15; return [[x, w, z], [x, w, z + .02], [x, -w, z + .02], [x, -w, z]] as Row; }), { kind: K.BLACK, caps: true });
      for (const y of hi ? [.13, .26, .39] : [.26]) both(range(3).map(t => { const f = lerp(.06, 1, t); return slab([3.12 + .06 * (1 - t), y + .012, zb(3.12) - .004 + (1 - f) * -.02 + .0], [3.77, y + .03, zb(3.76) - .15 * (1 - f)], [0, 1, 0], .006, 3); }), { kind: K.FLOOR, caps: true });
      both(range(2).map(t => slab([3.07, .54, lerp(.05, zb(3.08) + .02, t)], [3.77, .527, lerp(.09, zb(3.77) + .024, t)], [0, 1, 0], .008, 3)), { kind: K.FLOOR, caps: true });
      // gurney on the diffuser exit
      b.loft(range(S(8)).map(t => { const y = lerp(-.52, .52, t); return slab([3.742, y, .318], [3.752, y, .352], [1, 0, 0], .005, 1); }), { kind: K.CARBON, caps: true });
      // floor-edge wing
      const ew = (x: number) => half(x)[0]; both(range(S(16)).map(t => { const x = lerp(1.62, 2.86, t), w = ew(x), z = .092 + .02 * Math.sin(t * Math.PI); return slab([x, w - .035, z + .006], [x + .012, w + .028, z + .022 + .012 * t], [0, -.3, .95], .006, 2); }), { kind: K.CARBON, caps: true });
      if (hi) for (const x of [1.8, 2.05, 2.3, 2.55, 2.78]) both([.055, .115].map(z => slab([x, ew(x) - .012, z], [x + .05, ew(x) - .014, z], [0, 1, 0], .005, 1)), { kind: K.CARBON, caps: true });
      // inlet strakes that sweep outboard
      const nS = hi ? 4 : 2; for (let i = 0; i < nS; i++) {
        const q = i / Math.max(1, nS - 1), y0 = lerp(.245, .52, q), y1 = lerp(.52, .722, q), x0 = lerp(.60, .80, q), x1 = lerp(1.10, 1.46, q), h0 = lerp(.24, .285, q);
        both(range(S(6)).map(t => { const z = lerp(.05, h0 - .02 * t, t); return slab([x0 + .05 * t * t, y0 - .03 * t, z], [x1 - .22 * t, lerp(y1, y1 - .04, t), lerp(.05, h0 * .62, t)], unit([-(y1 - y0), x1 - x0, 0]), .007, hi ? 9 : 3, .03); }), { kind: K.FLOOR, caps: true });
      }
    }
  }
  // ------------------------------------------------------------ front wing
  {
    const tip = .845, n = S(22);
    const el = (dx: number, dz: number, c0: number, c1: number, a0: number, a1: number, y0: number, sweepK: number, rise: number, kind: number, cam: number) => {
      const row = (y: number): Row => {
        const s = Math.abs(y) / tip, s2 = s * s, c = lerp(c0, c1, s), a = lerp(a0, a1, s), droop = -.016 * Math.exp(-(((s - .42) / .22) ** 2));
        const x = -1.175 + dx + sweepK * (s2 * .75 + s2 * s2 * .25), z = .092 + dz + droop + rise * smooth(.55, 1, s);
        const da = Math.cos(a), sa = Math.sin(a); return foil([x, y, z], [x + c * da, y, z + c * sa], [-sa, 0, da], .085, -cam, L.foil);
      };
      if (y0 === 0) b.loft(range(n * 2).map(t => row(lerp(-tip, tip, t))), { kind, caps: true });
      else both(range(n).map(t => row(lerp(y0, tip, t))), { kind, caps: true });
    };
    el(0, 0, .215, .165, .03, .06, 0, .275, .012, K.CARBON, .07);
    el(.205, .022, .125, .105, .24, .25, 0, .245, .024, K.FWING, .07);
    el(.316, .058, .108, .100, .42, .38, .122, .225, .038, K.FWING, .075);
    if (mid) el(.408, .110, .088, .088, .60, .50, .150, .215, .046, K.CARBON, .08);
    // endplate: bowed outward, curling in at the top, with footplate and dive plane
    const ne = S(10);
    both(range(ne).map(t => { const z = lerp(.045, .268, t), y = .858 - .028 * smooth(.62, 1, t) + .006 * Math.sin(t * 3.1); return slab([-.955 + .15 * t * t + .02, y - .004, z], [-.452 - .015 * t, y + .030 - .012 * t, z + .012 * t], [-.06, 1, 0], .008, hi ? 8 : 2, .014); }), { kind: K.FWING, caps: true });
    if (mid) {
      both(range(S(6)).map(t => slab([-.93 + .16 * t * t, lerp(.80, .945, t), .046 + .016 * t * t], [-.455 - .03 * t, lerp(.80, .945, t), .052 + .022 * t * t], [0, 0, 1], .007, hi ? 5 : 2)), { kind: K.CARBON, caps: true });
      both(range(S(5)).map(t => slab([-.74 + .03 * t, lerp(.866, .935, t), .088 - .006 * t], [-.53, lerp(.878, .942, t), .142 - .010 * t], [-.28, 0, .95], .006, 4, -.008)), { kind: K.CARBON, caps: true });
      // nose pylons down to the mainplane
      both([.082, .16].map(z => slab([-1.045, .066, z], [-.90, .070, z], [0, 1, 0], .012, 2)), { kind: K.CARBON, caps: true });
    }
  }
  // ------------------------------------------------------------ rear wing
  {
    const hw = .553, n = S(16);
    const el = (x: number, z: number, c: number, a: number, w: number, kind: number, cam: number, dip: number, uvBase: number) => {
      const da = Math.cos(a), sa = Math.sin(a);
      b.loft(range(n).map(t => { const y = lerp(-w, w, t), s = Math.abs(y) / w, dz = -dip * (1 - s * s * s); return foil([x, y, z + dz], [x + c * da, y, z + dz + c * sa], [-sa, 0, da], .095, -cam, L.foil); }), { kind, caps: true, uv: (i, j) => [i / n, uvBase + j / (2 * L.foil)] });
    };
    el(3.575, .765, .285, .13, hw, K.WING, .10, .026, 0);
    el(3.858, .806, .140, .68, hw, K.WING, .08, .010, 2);
    if (mid) { el(3.60, .345, .15, .26, .40, K.CARBON, .10, -.012, 0); el(3.735, .398, .09, .58, .40, K.CARBON, .08, -.012, 0); }
    // endplates: a split plate whose upper half rolls into the flap and whose lower half curves inward to the beam wing
    const NE = S(16);
    const lead = pchip([.30, .40, .52, .62, .74, .86, .905], [[3.66], [3.63], [3.62], [3.60], [3.555], [3.535], [3.56]]), trail = pchip([.30, .40, .52, .60, .66, .74, .86, .905], [[3.93], [3.955], [3.95], [3.955], [4.02], [4.06], [4.055], [4.03]]);
    const inb = (z: number) => .570 - .150 * smooth(.62, .30, z) ** 1.25 - .026 * smooth(.865, .905, z) ** 2;
    const nrm = (z: number): V => { const d = (inb(z + .004) - inb(z - .004)) / .008; return unit([0, 1, -d]); };
    const plate = (z0: number, z1: number, x0: (z: number) => number, x1: (z: number) => number, m: number) => both(range(m).map(t => { const z = lerp(z0, z1, t); return slab([x0(z), inb(z), z], [x1(z), inb(z), z], nrm(z), .009, hi ? 7 : 2); }), { kind: K.WING, caps: true, uv: () => [.5, 5] });
    if (hi) {
      plate(.300, .600, z => lead(z)[0], z => trail(z)[0], 8);
      plate(.600, .905, z => lead(z)[0], z => z < .66 ? lerp(3.78, 3.83, (z - .6) / .06) : trail(z)[0], 12);
      plate(.618, .656, z => lerp(3.86, 3.865, (z - .6) / .05), z => trail(z)[0], 3); // ladder slat between the halves
    } else plate(.300, .905, z => lead(z)[0], z => trail(z)[0], NE);
    // swan-neck pylons and flap actuator
    if (mid) {
      const path: V[] = [[3.60, .036, .30], [3.52, .036, .45], [3.475, .036, .62], [3.50, .036, .76], [3.575, .036, .822], [3.66, .036, .805], [3.71, .036, .778]];
      both(sweep(catmull(path, hi ? 22 : 9), t => [.0085, lerp(.052, .024, smooth(0, .8, t))], hi ? 12 : 6, [0, 1, 0], 2.4), { kind: K.CARBON, caps: true });
      b.loft(refine([[3.62, 0, .012, .808, .830, 2.4, 2.4, 0], [3.66, 0, .022, .802, .850, 2.6, 2.6, 0], [3.80, 0, .024, .800, .862, 2.6, 2.6, 0], [3.905, 0, .012, .832, .862, 2.4, 2.4, 0]], L.step).map(s => seRing(s, R(20))), { kind: K.CARBON, caps: true });
    }
  }
  // ------------------------------------------------------------ gearbox, crash structure, exhaust, rain light
  {
    b.loft(refine([[3.05, 0, .13, .12, .40, 3, 3, 0], [3.4, 0, .10, .155, .385, 3, 3, 0], [3.62, 0, .072, .20, .345, 3.2, 3.2, 0], [3.93, 0, .052, .228, .325, 3.4, 3.4, 0], [4.045, 0, .046, .232, .322, 3.6, 3.6, 0]], L.step).map(s => seRing(s, R(24))), { kind: K.CARBON, caps: true });
    b.loft([[4.04, .038], [4.056, .038], [4.060, .034]].map(([x, w]) => seRing([x, 0, w, .277 - w * 1.05, .277 + w * 1.05, 5, 5, 0], R(16))), { kind: K.LIGHT, caps: true, uv: (i, j) => [j, i] });
    if (mid) {
      const ex: [number, number][] = [[3.40, .046], [3.66, .050], [3.735, .054], [3.738, .052], [3.735, .049], [3.62, .044]]; b.loft(ex.map(([x, r]) => seRing([x + 0, 0, r, .427 - r, .427 + r, 2, 2, 0], R(28))), { kind: i => i > 3 ? K.BLACK : K.HOT, caps: [false, true], capKind: K.BLACK });
      if (hi) { // tow loop
        b.loft(sweep(catmull([[4.03, .018, .222], [4.085, .02, .218], [4.095, 0, .217], [4.085, -.02, .218], [4.03, -.018, .222]], 14), () => [.004, .004], 6), { kind: K.TCAM });
      }
    }
  }
  // ------------------------------------------------------------ halo
  {
    const p: V[] = [[2.085, .215, .585], [2.03, .250, .640], [1.94, .272, .712], [1.80, .282, .782], [1.60, .268, .840], [1.42, .222, .874], [1.27, .130, .893], [1.205, .052, .899], [1.195, 0, .900], [1.205, -.052, .899], [1.27, -.130, .893], [1.42, -.222, .874], [1.60, -.268, .840], [1.80, -.282, .782], [1.94, -.272, .712], [2.03, -.250, .640], [2.085, -.215, .585]];
    b.loft(sweep(catmull(p, hi ? 60 : mid ? 22 : 10), t => { const e = Math.min(t, 1 - t), f = 1 - smooth(.02, .16, e); return [.0265 + .016 * f, .0225 + .008 * f]; }, hi ? 14 : mid ? 7 : 4, [0, 0, 1], 2.3), { kind: K.CARBON, caps: true });
    // centre pylon, flared into the chassis and into the ring
    b.loft(range(S(12)).map(t => { const z = lerp(.612, .890, t), f = 1 - smooth(0, .3, t), g = smooth(.72, 1, t), x = lerp(1.055, 1.168, t ** .85); return slab([x - .05 * f, 0, z], [x + .078 + .02 * f - .012 * t + .01 * g, 0, z], [0, 1, 0], .017 + .02 * f * f + .022 * g * g, hi ? 4 : 1); }), { kind: K.CARBON, caps: true });
  }
  // ------------------------------------------------------------ onboard camera pod, mirrors, antenna
  if (mid) {
    b.loft(refine([[1.985, 0, .028, .972, .994, 2.4, 2.4, 0], [2.0, 0, .040, .966, 1.004, 2.8, 2.8, 0], [2.09, 0, .040, .962, 1.004, 2.8, 2.8, 0], [2.17, 0, .022, .958, .990, 2.4, 2.4, 0]], L.step).map(s => seRing(s, R(20))), { kind: K.TCAM, caps: true });
    both(range(S(4)).map(t => { const y = lerp(.03, .128, t); return foil([2.01 + .02 * t, y, .985 + .006 * t], [2.105, y, .985 + .006 * t], [0, 0, 1], .17, 0, L.foil); }), { kind: K.TCAM, caps: true });
    for (const s of [1, -1]) {
      const m = (rows: Row[]) => s > 0 ? rows : mirror(rows), yc = .612, zc = .692, fx = -.10;
      const st = [[1.065, .040, .012], [1.075, .070, .024], [1.105, .096, .034], [1.150, .101, .0365], [1.172, .102, .037], [1.176, .100, .035], [1.172, .096, .0315], [1.160, .094, .030]];
      b.loft(m(st.map(([x, w, h]) => seRing([x + fx, yc, w, zc - h, zc + h, 3.6, 3.6, 0], R(28)))), { kind: i => i > 4 ? K.TRIM : K.PAINT, caps: [true, false] });
      const g = seRing([1.166 + fx, yc, .0955, zc - .0315, zc + .0315, 3.6, 3.6, 0], R(28)), toe = .16; // glass is toed in toward the driver
      const tl = (r: Row, d: number) => r.map(q => [q[0] + d - (q[1] - yc) * toe * .12, q[1], q[2]] as V); b.loft(m([tl(g, -.006), tl(g, 0)]), { kind: K.MIRROR, caps: true });
      b.loft(m(range(S(5)).map(t => slab([1.03 - .02 * t, lerp(.24, .525, t), lerp(.624, .684, t ** 1.3)], [1.085 - .03 * t, lerp(.24, .525, t), lerp(.626, .686, t ** 1.3)], unit([0, -.2, 1]), .007, 2))), { kind: K.CARBON, caps: true });
      b.loft(m(range(S(3)).map(t => slab([1.13 - .11 * t, lerp(.59, .62, t), lerp(.590, .662, t)], [1.175 - .11 * t, lerp(.59, .62, t), lerp(.592, .662, t)], [0, 1, 0], .006, 2))), { kind: K.CARBON, caps: true });
    }
    if (hi) {
      b.loft(sweep([[.58, 0, .585], [.585, 0, .70]], t => [lerp(.004, .0015, t), lerp(.004, .0015, t)], 6, [1, 0, 0]), { kind: K.TRIM, caps: true });
      b.loft([[.50, .010], [.52, .014], [.60, .014], [.63, .009]].map(([x, w]) => { const z = tubAt(x)[4]; return seRing([x, 0, w, z - .01, z + .014, 2.4, 2.4, 0], 12); }), { kind: K.TRIM, caps: true });
      // pitot
      b.loft(sweep(catmull([[.12, 0, .505], [.10, 0, .56], [.06, 0, .585], [-.02, 0, .587]], 10), t => [lerp(.006, .0025, t), lerp(.006, .0025, t)], 7, [0, 1, 0]), { kind: K.METAL, caps: true });
    }
  }
  // ------------------------------------------------------------ driver
  {
    const H = HEAD.c, nu = hi ? 34 : mid ? 14 : 8, nv = hi ? 20 : mid ? 9 : 5;
    const shell = (grow: number, u0: number, u1: number, v0: number, v1: number, NU: number, NV: number): Row[] => range(NV).map(tv => range(NU).map(tu => {
      const lat = lerp(v0, v1, tv), lon = lerp(u0, u1, tu), c = Math.cos(lat); // lon 0 = forward
      let x = -Math.cos(lon) * c, y = Math.sin(lon) * c, z = Math.sin(lat);
      let rx = x < 0 ? .150 : .146, ry = .122, rz = z > 0 ? .134 : .136;
      if (z < 0 && x < 0) rx += .012 * Math.sin(Math.min(1, -z * 1.35) * Math.PI);       // chin bar
      if (z < -.35) { ry *= 1 - .22 * (-z - .35); }
      rx += grow; ry += grow; rz += grow;
      return [H[0] + x * rx, H[1] + y * ry, H[2] + z * rz] as V;
    }));
    b.loft(shell(0, 0, Math.PI * 2 * (1 - 1 / nu), -1.15, Math.PI / 2 - .02, nu - 1, nv), { kind: K.HELMET, hub: HUB.HEAD, caps: true });
    if (mid) {
      b.loft(shell(.0045, -1.32, 1.32, -.26, .27, hi ? 20 : 7, hi ? 6 : 3), { kind: K.VISOR, hub: HUB.HEAD, open: true, flip: false });
      // visor rim, top spoiler, neck, shoulders, belts
      if (hi) {
        const rim: V[] = []; const lp = 40; for (let i = 0; i <= lp; i++) { const a = i / lp * Math.PI * 2, ex = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** .35, ey = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** .5; const q = shell(.004, ex * 1.33, ex * 1.33 + .01, .005 + ey * .275, .005 + ey * .275 + .01, 1, 1)[0][0]; rim.push(q); }
        b.loft(sweep(rim, () => [.0032, .0032], 6), { kind: K.TRIM, hub: HUB.HEAD });
        b.loft(range(8).map(t => { const y = lerp(-.05, .05, t), e = 1 - (y / .056) ** 2; return slab([H[0] + .055, y, H[2] + .123 - .08 * y * y * 10], [H[0] + .165, y * .8, H[2] + .100 + .02 * e], [.2, 0, .98], .006, 3, .006); }), { kind: K.HELMET, hub: HUB.HEAD, caps: true });
      }
      b.loft(blob([1.69, 0, .575], [.085, .085, .10], hi ? 18 : 8, hi ? 10 : 5), { kind: K.SUIT });
      b.loft(blob([1.73, 0, .455], [.13, .205, .115], hi ? 28 : 12, hi ? 16 : 8), { kind: K.SUIT });
      both(sweep(catmull([[1.79, .075, .555], [1.70, .078, .572], [1.62, .070, .535], [1.57, .052, .45], [1.545, .03, .36]], hi ? 14 : 6), () => [.024, .0045], hi ? 8 : 6, [1, 0, .3]), { kind: K.TRIM });
      // arms: the hand end follows the steering wheel
      const C = STEER.c, arm: V[] = [[1.71, .185, .505], [1.60, .195, .455], [1.47, .176, .455], [1.385, .166, .492], [1.322, .164, .526]], AR = catmull(arm, hi ? 16 : 6);
      both(sweep(AR, t => [lerp(.052, .029, t), lerp(.050, .028, t)], hi ? 14 : 7, [0, 0, 1]), { kind: i => i > AR.length * .72 ? K.GLOVE : K.SUIT, hub: HUB.STEER, weight: i => smooth(.30, .95, i / (AR.length - 1)), caps: true });
      // ---- steering wheel, built in its own plane: a = driver's right, u = up in plane, c = toward the driver
      const ct = Math.cos(STEER.tilt), sn = Math.sin(STEER.tilt), W = (a: number, u: number, c: number): V => [C[0] + u * -sn * 1 + c * ct, -a, C[2] + u * ct + c * sn];
      const rr = (w: number, h: number, c: number, N: number, bot = 0): Row => range(N - 1).map(t => { const q = t * (N - 1) / N * Math.PI * 2, x = Math.sign(Math.cos(q)) * Math.abs(Math.cos(q)) ** .5, y = Math.sign(Math.sin(q)) * Math.abs(Math.sin(q)) ** .5; return W(x * w * (1 - bot * Math.max(0, -y)), y * h, c); });
      const so = { hub: HUB.STEER }, tip = (t: number) => .3 + .7 * Math.sqrt(smooth(-.02, .14, Math.min(t, 1 - t)));
      b.loft([rr(.094, .050, -.014, R(32)), rr(.102, .057, -.009, R(32)), rr(.102, .057, .008, R(32)), rr(.097, .053, .012, R(32))], { kind: K.CARBON, caps: true, ...so });
      for (const s of [1, -1]) { // grips, gloves and thumbs
        const gp: V[] = [W(s * .082, .040, -.002), W(s * .112, .052, .001), W(s * .133, .036, .004), W(s * .137, .004, .006), W(s * .132, -.034, .005), W(s * .112, -.054, .001), W(s * .082, -.042, -.002)];
        b.loft(sweep(catmull(gp, hi ? 20 : 8), () => [.0145, .0165], hi ? 12 : 6, W(0, 0, 1).map((v, i) => v - C[i]) as V), { kind: K.PAD, caps: true, ...so });
        if (hi) {
          for (let f = 0; f < 4; f++) { const u = .030 - f * .0205; b.loft(sweep(catmull([W(s * .166, u - .004, .008), W(s * .164, u, -.012), W(s * .148, u + .001, -.027), W(s * .124, u, -.029), W(s * .108, u - .001, -.024)], 10), t => { const e = tip(t); return [(.0106 - .002 * t) * e, (.0108 - .002 * t) * e]; }, 9, W(0, 1, 0).map((v, i) => v - C[i]) as V), { kind: K.GLOVE, caps: true, ...so }); }
          b.loft(sweep(catmull([W(s * .166, -.030, .010), W(s * .160, -.006, .026), W(s * .140, .020, .031), W(s * .121, .036, .027)], 10), t => { const e = tip(t); return [(.0138 - .003 * t) * e, (.0128 - .003 * t) * e]; }, 10, W(0, 0, 1).map((v, i) => v - C[i]) as V), { kind: K.GLOVE, caps: true, ...so });
          const pm: Row[] = [[-.064, .010], [-.060, .021], [-.046, .026], [-.012, .027], [.018, .025], [.036, .017], [.042, .006]].map(([u, r0]) => range(13).slice(0, 13).map(t => { const q = t * Math.PI * 2 * 13 / 13; return W(s * (.163 + Math.cos(q) * r0 * .72), u, .004 + Math.sin(q) * r0); })); b.loft(pm, { kind: K.GLOVE, caps: true, ...so });
        } else b.loft(sweep([W(s * .148, -.045, .004), W(s * .150, -.01, .006), W(s * .144, .03, .008)], () => [.028, .024], 7, [0, 1, 0]), { kind: K.GLOVE, caps: true, ...so });
      }
      if (hi) { // buttons, rotaries, paddles, column
        const btn: [number, number, number][] = [[-.079, .036, .0062], [.079, .036, .0062], [-.081, .015, .0062], [.081, .015, .0062], [-.081, -.007, .0062], [.081, -.007, .0062], [-.052, -.037, .0098], [0, -.040, .0112], [.052, -.037, .0098], [-.026, -.041, .0052], [.026, -.041, .0052], [-.078, -.030, .0062], [.078, -.030, .0062]];
        btn.forEach(([a, u, r], q) => { const c = (rad: number, h: number): Row => range(10).map(t => { const g = t * 10 / 11 * Math.PI * 2; return W(a + Math.cos(g) * rad, u + Math.sin(g) * rad, h); }); b.loft([c(r * 1.25, .0118), c(r * 1.2, .0145), c(r, .0145), c(r * .92, .0205), c(r * .75, .0215)], { kind: K.BUTTON, caps: true, uv: () => [q / 13 + .01, 0], ...so }); });
        for (const s of [1, -1]) b.loft(range(3).map(t => slab(W(s * .045, lerp(-.03, .032, t), -.030), W(s * .112, lerp(-.026, .036, t), -.034), W(0, 0, 1).map((v, i) => v - C[i]) as V, .003, 3)), { kind: K.CARBON, caps: true, ...so });
        b.loft(sweep([W(0, 0, -.012), W(0, 0, -.12)], () => [.024, .024], 14, [0, 1, 0]), { kind: K.METAL, ...so });
      }
    }
  }
  // ------------------------------------------------------------ wheels, brakes, suspension
  for (const axle of [0, 1]) for (const s of [1, -1]) {
    const W = axle ? WHEELS.r : WHEELS.f, c: V = [W.x, s * W.y, W.r], hub = axle * 2 + (s > 0 ? 0 : 1), h = W.h, spin = { hub: HUB.SPIN + hub }, up = { hub: HUB.UPRIGHT + hub }, RR = W.r / .355;
    // tyre: outer half profile, bead to centre of tread
    const pr = pchip([0, 1, 2, 3, 4, 5, 6, 7, 8], [[h * .80, .2335], [h * .945, .248], [h * 1.01, .274], [h * 1.015, .300], [h * .965, .322], [h * .865, .3385], [h * .70, .3478], [h * .36, .3535], [0, .355]].map(([o, r]) => [o, r * (r > .24 ? RR : 1)]));
    const m = hi ? 10 : mid ? 5 : 3, half: [number, number][] = range(m).map(t => pr(t * 8) as [number, number]), prof: [number, number][] = [...half, ...half.slice(0, -1).reverse().map(([o, r]) => [-o, r] as [number, number])];
    const NT = L.tyre; b.loft(lathe(c, s, prof, NT), { kind: K.TYRE, ...spin, flip: false, uv: (i, j) => [s > 0 ? j / NT : 1 - j / NT, clamp((prof[i][1] - .2335) / (.355 * RR - .2335))] });
    // rim: outer lip, barrel, inner lip
    const o = h * .84; const rim: [number, number][] = hi ? [[o * .93, .2335], [o * 1.0, .2375], [o * 1.025, .234], [o * 1.0, .2285], [o * .93, .2255], [o * .86, .2215], [o * .5, .210], [-.02, .206], [-o * .7, .212], [-o * .95, .226], [-o * 1.0, .234]] : [[o, .2375], [o * .95, .225], [-o * .3, .21], [-o, .234]];
    const RN = Math.round(NT * .75); b.loft(lathe(c, s, rim, RN), { kind: K.RIM, ...spin, flip: true });
    if (hi) { // bead-retaining ring
      b.loft(lathe(c, s, [[o * .90, .2262], [o * .93, .2255], [o * .925, .219], [o * .88, .2185]], RN), { kind: K.METAL, ...spin, flip: true });
    }
    // spokes: ten slender Y blades that dish toward the hub
    const so = h * (axle ? .60 : .66), ns = mid ? 10 : 5;
    if (mid) for (let q = 0; q < ns; q++) for (const f of [-1, 1]) {
      const a0 = q / ns * Math.PI * 2, rowsS: Row[] = range(hi ? 3 : 1).map(t => {
        const r = lerp(.040, .2215, t), spread = f * smooth(.30, 1, t) * .145, a = a0 + spread, off = so - .040 * (1 - t) ** 1.6 + .016 * t * t, w = lerp(.0135, .0068, t), d = lerp(.017, .010, t);
        const ca = Math.cos(a), sa = Math.sin(a), sec: Row = []; const K6 = hi ? 6 : 3;
        for (let k = 0; k < K6; k++) { const g = (k + .5) / K6 * Math.PI * 2, u = Math.sign(Math.cos(g)) * Math.abs(Math.cos(g)) ** .7 * w, v = Math.sign(Math.sin(g)) * Math.abs(Math.sin(g)) ** .7 * d; sec.push([c[0] - ca * r + sa * u, c[1] + s * (off + v), c[2] + sa * r + ca * u]); }
        return sec;
      });
      b.loft(rowsS, { kind: K.SPOKE, ...spin });
    }
    b.loft(lathe(c, s, [[so - .055, .046], [so - .035, .047], [so - .012, .040], [so - .006, .034], [so + .002, .032]], hi ? 28 : 10), { kind: mid ? K.RIM : K.CARBON, ...spin, caps: true });
    if (!mid) b.loft(lathe(c, s, [[so - .03, .22], [so - .01, .12], [so, .03]], NT), { kind: K.WHEELBODY, ...spin, caps: [false, true] });
    if (mid) {
      b.loft(lathe(c, s, [[so - .01, .030], [so + .022, .0275], [so + .030, .022], [so + .031, .014], [so + .012, .013]], hi ? 12 : 6), { kind: K.NUT, ...spin, caps: true });
      // brake: disc with drilled edge, bell, caliper, shroud on the inboard side
      const bo = so - .072, dr = axle ? .140 : .164, di = axle ? .082 : .100, dt = .016; const DN = hi ? 40 : 16;
      b.loft(lathe(c, s, [[bo + dt, di], [bo + dt, dr - .003], [bo + dt - .003, dr], [bo - dt + .003, dr], [bo - dt, dr - .003], [bo - dt, di]], DN, true), { kind: K.DISC, ...spin, uv: (i, j) => [j / DN, i] });
      b.loft(lathe(c, s, [[bo + dt * .8, di + .004], [bo + dt * 1.1, di - .012], [so - .05, .055], [so - .05, .04]], hi ? 32 : 12), { kind: K.METAL, ...spin });
      const cal = (a0: number, a1: number, r0: number, r1: number, o0: number, o1: number): Row[] => range(hi ? 8 : 3).map(t => { const a = lerp(a0, a1, t), ca = Math.cos(a), sa = Math.sin(a), k = 1 - .25 * Math.abs(2 * t - 1) ** 4; const P = (r: number, of: number): V => [c[0] - ca * r, c[1] + s * of, c[2] + sa * r]; const rm = (r0 + r1) / 2, dr2 = (r1 - r0) / 2 * k; return [P(rm - dr2, o0), P(rm - dr2, o1), P(rm + dr2 * .8, o1), P(rm + dr2, o1 - .008), P(rm + dr2, o0 + .008), P(rm + dr2 * .8, o0)]; });
      const ca0 = axle ? 2.5 : 2.7; b.loft(cal(ca0, ca0 + 1.0, dr - .058, dr + .016, bo - dt - .024, bo + dt + .022), { kind: K.CALIPER, caps: true, ...up });
      b.loft(lathe(c, s, [[bo - dt - .03, .200], [-h * .72, .206], [-h * .92, .200], [-h * 1.0, .182], [-h * 1.0, .06]], hi ? 36 : 12), { kind: K.CARBON, ...up, caps: [false, true] });
      if (hi) b.loft(lathe(c, s, [[bo - dt - .03, .200], [bo - dt - .028, .192], [bo - dt - .036, .06]], 28), { kind: K.BLACK, ...up, caps: [false, true] });
      // brake duct scoop
      const yi = c[1] - s * (h + .028); b.loft([[-.17, .030, .058], [-.165, .034, .064], [-.12, .036, .070], [.0, .030, .085], [.10, .012, .07]].map(([dx, w, hh]) => { const r = seRing([c[0] + dx, yi, w, W.r - .02 - hh, W.r - .02 + hh, 3, 3, 0], R(24)); return r; }), { kind: K.CARBON, ...up, caps: true, capKind: K.BLACK });
    }
    // rods: weight 1 at the upright end, 0 at the chassis
    const rod = (a: V, e: V, cx: number, t: number, kind: number = K.CARBON) => { const A: V = [a[0], s * (a[1] - .035), a[2]], E: V = [e[0], s * e[1], e[2]], N = hi ? 6 : mid ? 4 : 2, d = unit([E[0] - A[0], E[1] - A[1], E[2] - A[2]]); let n: V = unit([d[1] * 0 - d[2] * 0, d[2], -d[1]]); if (Math.abs(n[2]) < .01) n = [0, 0, 1]; b.loft([foil([A[0] - cx / 2, A[1], A[2]], [A[0] + cx / 2, A[1], A[2]], n, t / cx, 0, N), foil([E[0] - cx * .4, E[1], E[2]], [E[0] + cx * .4, E[1], E[2]], n, t / cx, 0, N)], { kind, caps: !hi ? false : true, ...up, weight: i => i }); };
    if (!axle) {
      const ye = W.y - h - .015;
      rod([-.20, .135, .400], [-.03, ye, .495], .050, .015); rod([.30, .165, .455], [.035, ye, .495], .050, .015);
      rod([-.22, .125, .235], [-.03, ye, .215], .054, .016); rod([.32, .165, .235], [.035, ye, .215], .054, .016);
      if (mid) { rod([.05, .150, .455], [.01, ye - .01, .245], .036, .016); rod([-.10, .138, .33], [-.125, ye, .345], .036, .014); }
    } else {
      const ye = W.y - h - .015;
      rod([2.98, .15, .435], [3.37, ye, .505], .054, .017); rod([3.55, .085, .40], [3.43, ye, .505], .054, .017);
      rod([2.95, .16, .20], [3.36, ye, .225], .058, .018); rod([3.56, .085, .215], [3.44, ye, .225], .058, .018);
      if (mid) { rod([3.12, .13, .25], [3.38, ye, .47], .036, .018); rod([3.60, .085, .33], [3.52, ye, .36], .034, .014); rod([3.40, .09, .315], [3.40, ye, .355], .052, .046, K.METAL); }
    }
  }
  const g = b.build(); bakeAO(g, L.ao); return g;
}

/** Spoke-blur discs for all four wheels in one geometry. uv.x = radius fraction. */
export function buildBlurGeometry(): BufferGeometry {
  const b = new Bin();
  for (const axle of [0, 1]) for (const s of [1, -1]) {
    const W = axle ? WHEELS.r : WHEELS.f, so = W.h * (axle ? .60 : .66), prof: [number, number][] = [0, .15, .3, .45, .6, .75, .9, 1].map(t => [so - .040 * (1 - t) ** 1.6 + .016 * t * t + .004, lerp(.040, .2215, t)]);
    b.loft(lathe([W.x, s * W.y, W.r], s, prof, 48), { kind: K.SPOKE, hub: HUB.UPRIGHT + axle * 2 + (s > 0 ? 0 : 1), uv: i => [(prof[i][1] - .04) / .1815, axle] });
  }
  return b.build();
}
/** Display panel on the steering wheel, in the same space as the body. */
export function buildDisplayGeometry(): BufferGeometry {
  const b = new Bin(), C = STEER.c, ct = Math.cos(STEER.tilt), sn = Math.sin(STEER.tilt);
  const W = (a: number, u: number): V => [C[0] - u * sn + .0135 * ct, -a, C[2] + u * ct + .0135 * sn];
  b.loft([-.026, .052].map(u => [W(-.066, u), W(.066, u)]), { kind: K.BLACK, open: true, hub: HUB.STEER, uv: (i, j) => [j, i] });
  return b.build();
}
