// Everything on the circuit that follows from its shape: speeds, corners, start line, elevation, banking, kerbs, barriers.
import type { Bridge, Corner, Kerb } from '../contracts';
import { RAMP } from './fit';
import { type Crossing, clamp, mod, ring, rng, smooth, smoothstep, TAU } from './math';
import type { Sampled } from './spline';

export const HALF_W = 7, GRID_HALF_W = 7.5, DECK = 7.2;

/** Quasi-steady lap speed (m/s) of the race car on curvature k. Good for furniture, not for driving. */
export function speedProfile(k: ArrayLike<number>, ds: number, pace = 1): Float64Array {
  const n = k.length, v = new Float64Array(n), M = 800, G = 9.81, mu = 1.62 * pace, down = 0.5 * 1.2 * 5, drag = 0.5 * 1.2 * 1.28;
  const VMAX = 95;
  for (let i = 0; i < n; i++) { const d = Math.abs(k[i]) - (mu * down) / M; v[i] = d > 1e-6 ? Math.min(VMAX, Math.sqrt((mu * G) / d)) : VMAX; }
  const spare = (i: number, u: number) => { const g = mu * (G + (down * u * u) / M), a = Math.abs(k[i]) * u * u; return a >= g ? 0 : Math.sqrt(1 - (a / g) ** 2); };
  for (let q = 0; q < 2 * n; q++) { const i = q % n, j = (i + 1) % n, u = v[i], a = Math.min(10500, 680e3 / Math.max(u, 5)) / M; v[j] = Math.min(v[j], Math.sqrt(Math.max(0, u * u + 2 * ds * (a * spare(i, u) - (drag * u * u) / M)))); }
  for (let q = 2 * n; q > 0; q--) { const i = q % n, j = (i - 1 + n) % n, u = v[i], a = Math.min(0.92 * mu * (G + (down * u * u) / M), 46); v[j] = Math.min(v[j], Math.sqrt(u * u + 2 * ds * (a * spare(i, u) + (drag * u * u) / M))); }
  return v;
}

export function findCorners(k: ArrayLike<number>, ds: number): Corner[] {
  const on = 1 / 220, off = 1 / 380, n = k.length, z = smooth(k, 8 / ds); let s0 = 0; while (s0 < n && Math.abs(z[s0]) > off) s0++;
  if (s0 === n) { // never straightens: one endless bend, call it a single corner
    let a = 0; for (let i = 1; i < n; i++) if (Math.abs(z[i]) > Math.abs(z[a])) a = i;
    return [{ num: 1, entry: 0, apex: a, exit: n - 1, dir: z[a] > 0 ? 1 : -1, minR: 1 / Math.abs(z[a]), turn: TAU }];
  }
  interface Raw { entry: number; exit: number; apex: number; kmax: number; dir: 1 | -1; turn: number }
  const raw: Raw[] = []; let c: Raw | null = null;
  for (let j = 0; j <= n; j++) {
    const i = mod(s0 + j, n), v = z[i], a = Math.abs(v);
    if (c && (a < off || Math.sign(v) !== c.dir || j === n)) { c.exit = i; raw.push(c); c = null; }
    if (!c && a > on && j < n) c = { entry: i, exit: i, dir: v > 0 ? 1 : -1, apex: i, kmax: a, turn: 0 };
    if (c) { if (a > c.kmax) { c.kmax = a; c.apex = i; } c.turn += v * ds; }
  }
  const out: Raw[] = [];
  const join = (p: Raw, q: Raw) => { p.exit = q.exit; p.turn += q.turn; if (q.kmax > p.kmax) { p.kmax = q.kmax; p.apex = q.apex; } };
  for (const q of raw) { const p = out[out.length - 1]; if (p && p.dir === q.dir && mod(q.entry - p.exit, n) * ds < 25) join(p, q); else out.push(q); }
  if (out.length > 1) { const f = out[0], l = out[out.length - 1]; if (f.dir === l.dir && mod(f.entry - l.exit, n) * ds < 25) { join(l, f); out.shift(); } }
  // number from the start line
  return out.filter(q => Math.abs(q.turn) > 0.2).sort((a, b) => a.apex - b.apex)
    .map((q, i) => ({ num: i + 1, entry: q.entry, apex: q.apex, exit: q.exit, dir: q.dir, minR: 1 / q.kmax, turn: Math.abs(q.turn) }));
}

/** Is `line` a place eight cars can line up: straight, and clear of bridge ramps? */
export function startCost(k: Float64Array, ds: number, X: Crossing[], line: number): number {
  const n = k.length; let c = 0;
  for (let q = -Math.round(70 / ds); q <= Math.round(25 / ds); q += 2) c += Math.max(0, Math.abs(k[mod(line + q, n)]) - 1 / 450) * 900;
  for (const x of X) for (const e of [x.i, x.j]) c += Math.max(0, 1 - Math.max(0, ring(e, line - Math.round(25 / ds), n) * ds - 45) / 120) * 60;
  return c;
}
/** Best start: a long straight into a heavy braking corner. Returns a sample index. */
export function pickStart(k: Float64Array, v: Float64Array, ds: number, X: Crossing[]): number {
  const n = k.length, z = smooth(k, 20 / ds); let best = -Infinity, line = 0, len = 0;
  for (const lim of [1 / 600, 1 / 300, 1 / 120]) {
    let run = 0;
    for (let j = 0; j < 2 * n; j++) {
      if (Math.abs(z[j % n]) < lim) { run = Math.min(run + 1, n); continue; }
      if (run) {
        const L = run * ds, e = j % n; let lo = Infinity; for (let q = 0; q < 60; q++) lo = Math.min(lo, v[(e + q) % n]);
        let toT1 = Math.max(Math.min(L * 0.5, 30), Math.min(Math.max(0.45 * L, 150), L - 90)), at = mod(e - Math.round(toT1 / ds), n), sc = startCost(k, ds, X, at);
        for (let t = 60; sc > 0.5 && t < L - 40; t += 30) { const a = mod(e - Math.round(t / ds), n), q = startCost(k, ds, X, a) + (t < 150 ? (150 - t) * 0.05 : 0); if (q < sc) { sc = q; at = a; } }
        const score = Math.min(L, 1100) + 2 * (v[mod(e - Math.round(run * 0.3), n)] - lo) - 40 * sc;
        if (score > best) { best = score; line = at; len = L; }
      }
      run = 0;
    }
    if (len >= 260) break;
  }
  return line;
}
/** Nearest usable start to where the player dropped the line. */
export function snapStart(k: Float64Array, ds: number, X: Crossing[], want: number): number {
  const n = k.length; let best = Infinity, at = want;
  for (let q = 0; q <= n >> 1; q += 2) {
    if (q * ds * 0.02 >= best) break;
    for (const s of [want + q, want - q]) { const c = startCost(k, ds, X, mod(s, n)) + q * ds * 0.02; if (c < best) { best = c; at = mod(s, n); } }
  }
  return at;
}

const AMP = [1.6, 5, 8, 11, 15, 22, 32, 44], GRADE = [0.012, 0.028, 0.036, 0.045, 0.055, 0.07, 0.085, 0.1], WAVE = [1.4, 1, 1, 1, 1.1, 1.3, 1.6, 1.9];
/** Height from a terrain function of position, so neighbouring sections agree; then a level grid; then bridges. */
export function elevation(g: Sampled, seed: number, relief: number, X: Crossing[]): { y: Float64Array; bridges: Bridge[] } {
  const { n, ds } = g, r = rng(seed * 7919 + 13), wave = [[1100, 1], [760, 0.6], [520, 0.3]].map(([w, a]) => { const t = r() * TAU, W = w * WAVE[relief]; return [(Math.cos(t) * TAU) / W, (Math.sin(t) * TAU) / W, r() * TAU, (a * AMP[relief]) / 1.9]; });
  const raw = new Float64Array(n); for (let i = 0; i < n; i++) for (const [a, b, p, m] of wave) raw[i] += m * Math.sin(g.x[i] * a + g.z[i] * b + p);
  const y = smooth(raw, 40 / ds); let gm = 0; for (let i = 0; i < n; i++) gm = Math.max(gm, Math.abs(y[(i + 1) % n] - y[i]) / ds);
  if (gm > GRADE[relief]) for (let i = 0; i < n; i++) y[i] *= GRADE[relief] / gm;
  // level the grid: gradient under 1.5 % from the last slot to just past the line
  const mid = -Math.round(30 / ds), core = 65, blend = 220, R = Math.round((core + blend) / ds), y0 = y[mod(mid, n)];
  const lean = clamp((y[mod(mid + Math.round(core / ds), n)] - y[mod(mid - Math.round(core / ds), n)]) / (2 * core), -0.012, 0.012), src = y.slice();
  if (2 * R < n) for (let q = -R; q <= R; q++) { const i = mod(mid + q, n), w = 1 - smoothstep(core, core + blend, Math.abs(q * ds)); y[i] = src[i] + (y0 + lean * q * ds - src[i]) * w; }
  const bridges: Bridge[] = [];
  for (const c of X) {
    const up = y[c.i] >= y[c.j] ? c.i : c.j, dn = up === c.i ? c.j : c.i, need = DECK - (y[up] - y[dn]);
    if (need > 0) for (const [at, a] of [[up, need * 0.55], [dn, -need * 0.45]]) { const Q = Math.floor(RAMP / ds); for (let q = -Q; q <= Q; q++) y[mod(at + q, n)] += a * 0.5 * (1 + Math.cos((Math.PI * q * ds) / RAMP)); }
    bridges.push({ over: up, under: dn, angle: c.angle });
  }
  const base = y[0]; for (let i = 0; i < n; i++) y[i] -= base; // the start line sits on the paper
  return { y, bridges };
}

const BANK = [[1.5, 400, 60], [3.5, 400, 60], [6, 500, 90], [13, 900, 260]];
export function banking(g: Sampled, level: number, X: Crossing[]): Float64Array {
  const [deg, R0, R1] = BANK[level], { n, ds } = g, z = smooth(g.k, 10 / ds), b = new Float64Array(n);
  for (let i = 0; i < n; i++) { let f = 1; for (const c of X) f = Math.min(f, smoothstep(60, 130, Math.min(ring(i, c.i, n), ring(i, c.j, n)) * ds)); b[i] = ((Math.sign(z[i]) * deg * Math.PI) / 180) * smoothstep(1 / R0, 1 / R1, Math.abs(z[i])) * f; }
  return smooth(b, 16 / ds);
}

/** Compact minimum-curvature line (offset to the right, metres), used only to place kerbs where cars will really run. */
export function kerbLine(g: Sampled, half = 5.6): Float64Array {
  const n = Math.max(64, Math.round(g.length / 6 / 32) * 32), at = (i: number) => (i * g.n) / n, X = new Float64Array(n), Z = new Float64Array(n), nx = new Float64Array(n), nz = new Float64Array(n), e = new Float64Array(n);
  for (let i = 0; i < n; i++) { const q = Math.round(at(i)) % g.n; X[i] = g.x[q]; Z[i] = g.z[q]; nx[i] = -g.tz[q]; nz[i] = g.tx[q]; }
  const I = new Int32Array(5), px = new Float64Array(5), pz = new Float64Array(5);
  for (let st = 32; st >= 1; st >>= 1) {
    const J = n / st, S = st >= 4 ? 100 : 60, ep = 0.3 * (st * 6) ** 2 * 1e-4;
    for (let k = 0; k < S; k++) for (let jj = 0; jj < J; jj++) {
      const j = k & 1 ? J - 1 - jj : jj; for (let q = 0; q < 5; q++) { const u = (I[q] = mod(j + q - 2, J) * st); px[q] = X[u] + e[u] * nx[u]; pz[q] = Z[u] + e[u] * nz[u]; }
      const i = I[2]; let A = 0, B = 0;
      for (let z = 1; z <= 3; z++) { const u = I[z], w = z === 2 ? -2 : 1, dx = px[z - 1] - 2 * px[z] + px[z + 1], dz = pz[z - 1] - 2 * pz[z] + pz[z + 1], r = dx * nx[u] + dz * nz[u], q = w * (nx[i] * nx[u] + nz[i] * nz[u]); A += q * q; B += q * r; }
      for (let z = 1; z <= 3; z += 2) { A += ep; B += ep * ((px[2] - px[z]) * nx[i] + (pz[2] - pz[z]) * nz[i]); }
      e[i] = clamp(e[i] - (1.5 * B) / A, -half, half);
    }
    if (st > 1) for (let j = 0; j < J; j++) e[j * st + st / 2] = (e[j * st] + e[((j + 1) % J) * st]) / 2;
  }
  const o = new Float64Array(g.n);
  for (let i = 0; i < g.n; i++) { const t = (i * n) / g.n, j = Math.floor(t), f = t - j; o[i] = e[j % n] * (1 - f) + e[(j + 1) % n] * f; }
  return smooth(o, 3);
}

export function placeKerbs(g: Sampled, corners: Corner[], X: Crossing[]): Kerb[] {
  const { n, ds } = g, m = (d: number) => Math.round(d / ds), off = kerbLine(g);
  const paint = { 1: new Uint8Array(n), [-1]: new Uint8Array(n) } as Record<1 | -1, Uint8Array>;
  const mark = (side: 1 | -1, a: number, b: number) => { for (let i = a; i <= b; i++) paint[side][mod(i, n)] = 1; };
  for (const c of corners) {
    const len = mod(c.exit - c.entry, n), toApex = mod(c.apex - c.entry, n), inside = c.dir, outside = -c.dir as 1 | -1, tight = c.minR < 260;
    // apex: where the line touches the inside
    let a = 1e9, b = -1e9; for (let q = -m(15); q <= len + m(15); q++) if (off[mod(c.entry + q, n)] * inside > 4.4) { a = Math.min(a, q); b = Math.max(b, q); }
    if (b >= a && (b - a) * ds <= 150) mark(inside, c.entry + a - m(3), c.entry + b + m(3)); else if (tight) mark(inside, c.apex - m(12), c.apex + m(12));
    if (!tight) continue;
    // exit: outside, from after the apex until the line leaves the edge
    a = -1; for (let q = toApex + m(10); q <= len + m(70); q++) { const hit = off[mod(c.entry + q, n)] * outside > 4.1; if (hit && a < 0) a = q; if (a >= 0 && (!hit || q === len + m(70))) { mark(outside, c.entry + a - m(2), c.entry + Math.max(q, a + m(14))); break; } }
    // entry: outside, only where the line really starts from the edge into a slow corner
    if (c.minR < 120) for (let q = toApex - m(8); q >= -m(24); q--) if (off[mod(c.entry + q, n)] * outside > 4.8) { mark(outside, c.entry + q - m(16), c.entry + q); break; }
  }
  const kerbs: Kerb[] = [];
  for (const side of [1, -1] as const) {
    const p = paint[side];
    for (const c of X) for (const e of [c.i, c.j]) for (let q = -m(26); q <= m(26); q++) p[mod(e + q, n)] = 0; // decks keep plain edges
    let s0 = 0; while (s0 < n && p[s0]) s0++; if (s0 === n) { kerbs.push({ side, from: 0, to: n - 1 }); continue; }
    const runs: [number, number][] = []; let a = -1;
    for (let j = 0; j <= n; j++) { const on = j < n && p[mod(s0 + j, n)] === 1; if (on && a < 0) a = j; if (!on && a >= 0) { const l = runs[runs.length - 1]; if (l && (a - l[1]) * ds < 10) l[1] = j - 1; else runs.push([a, j - 1]); a = -1; } }
    for (const [u, v] of runs) if ((v - u) * ds >= 13) kerbs.push({ side, from: mod(s0 + u, n), to: mod(s0 + v, n) });
  }
  return kerbs.sort((a, b) => a.from - b.from);
}

/** Largest offset along each side normal before another part of the circuit is nearer (the medial axis). */
function clearance(g: Sampled, side: 1 | -1, reach: number): Float64Array {
  const { n } = g, o = new Float64Array(n).fill(reach), far = 4 * reach * reach;
  for (let i = 0; i < n; i++) {
    const x = g.x[i], z = g.z[i], nx = -g.tz[i] * side, nz = g.tx[i] * side; let b = reach;
    for (let j = i % 3; j < n; j += 3) { const dx = g.x[j] - x, dz = g.z[j] - z, d2 = dx * dx + dz * dz; if (d2 > far || d2 < 60) continue; const p = dx * nx + dz * nz; if (p > 0 && d2 < 2 * p * b) b = d2 / (2 * p); }
    o[i] = b;
  }
  return o;
}
const WALLS = [[1.8, 0.12, 9, 2.2], [4, 0.24, 18, 3.5], [6, 0.35, 30, 5], [9, 0.45, 40, 8]]; // base, per m/s, max, inside
export function runoff(g: Sampled, v: Float64Array, corners: Corner[], X: Crossing[], bridges: Bridge[], walls: number): { L: Float64Array; R: Float64Array } {
  const { n, ds } = g, m = (d: number) => Math.round(d / ds), [base, gain, max, inner] = WALLS[walls];
  const one = (side: 1 | -1) => {
    const o = new Float64Array(n).fill(base);
    for (const c of corners) {
      const len = mod(c.exit - c.entry, n), toApex = mod(c.apex - c.entry, n);
      if (c.dir === side) { for (let q = 0; q <= len; q++) o[mod(c.entry + q, n)] = inner; continue; }
      let va = 0, vc = 1e9; for (let q = -m(200); q <= 0; q++) va = Math.max(va, v[mod(c.entry + q, n)]); for (let q = 0; q <= len; q++) vc = Math.min(vc, v[mod(c.entry + q, n)]);
      const w = clamp(base + gain * (va - vc), base, max); for (let q = Math.min(0, toApex - m(60)); q <= len + m(45); q++) { const i = mod(c.entry + q, n); o[i] = Math.max(o[i], w); }
    }
    const cl = clearance(g, side, 60); let s = smooth(o, 14 / ds);
    for (let i = 0; i < n; i++) s[i] = Math.max(1.5, Math.min(s[i], cl[i] - HALF_W - 1.2));
    for (const b of bridges) for (const [at, w] of [[b.over, 1.2], [b.under, 2.4]]) for (let q = -m(52); q <= m(52); q++) { const i = mod(at + q, n); s[i] = Math.min(s[i], w + 14 * smoothstep(26, 52, Math.abs(q * ds))); }
    const slope = 0.28 * ds; // barriers taper, never jump
    for (let q = 0; q < 2 * n; q++) { const i = q % n, j = (i + 1) % n; s[j] = Math.min(s[j], s[i] + slope); }
    for (let q = 2 * n; q > 0; q--) { const i = q % n, j = (i - 1 + n) % n; s[j] = Math.min(s[j], s[i] + slope); }
    return s;
  };
  return { R: one(1), L: one(-1) };
}

/** Sector ends near thirds of the lap, on the straightest nearby stretch. */
export function pickSectors(k: Float64Array, ds: number): [number, number] {
  const n = k.length, z = smooth(k, 12 / ds);
  const near = (c: number) => { let b = Infinity, at = c; for (let q = -Math.floor(n * 0.07); q <= n * 0.07; q++) { const i = Math.round(c + q), s = Math.abs(z[i]) * 400 + Math.abs(q) / (n * 0.07); if (s < b) { b = s; at = i; } } return at * ds; };
  return [near(n / 3), near((2 * n) / 3)];
}
