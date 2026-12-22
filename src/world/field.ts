// The shape of the land: exact road surface inside the corridor (from src/sim), blended into natural ground outside it.
import type { Track } from '../contracts';
import { groundOf, type Ground } from '../sim';
import { clamp, fbm, lerp, mod, ridged, rng, ss } from './util';
import type { Mood } from './moods';

export interface Near { i: number; d: number; n: number; s: number }
export interface Pit { side: 1 | -1; from: number; to: number; apron: number; depth: number } // sample offsets from the start line, metres behind the wall
export interface Field {
  track: Track; ground: Ground; mood: Mood; N: number;
  wall: [Float64Array, Float64Array];      // [left, right] metres from centreline to barrier face
  ext: [Float32Array, Float32Array];       // outer edge of the ribbon that carries the verge
  deck: Uint8Array;                        // 1 where the road is a structure and the land passes below
  occ: Float32Array;                       // 0..1 darkness under a bridge
  room: [Float32Array, Float32Array];      // free metres from centreline to the midline with the next piece of road (max 90)
  sea: number; seaDir: [number, number];   // water level (-1e9 = none) and direction from land to water
  minX: number; maxX: number; minZ: number; maxZ: number; pit: Pit | null;
  nearest(x: number, z: number): Near;     // nearest road that is not a bridge deck. Shared object: copy what you need
  height(x: number, z: number): number;    // land height, valid everywhere
  outside(x: number, z: number): number;   // metres beyond the barrier (negative = inside the circuit limits)
  px(i: number, n: number): number; pz(i: number, n: number): number; py(i: number, n: number): number; // fractional sample i, offset n
}

const cache = new WeakMap<Track, Field>();
/** One field per track: the light needs to know where the pits are before the world is built. */
export function fieldOf(track: Track, mood: Mood): Field { let f = cache.get(track); if (!f) cache.set(track, f = createField(track, mood)); return f; }
export function createField(track: Track, mood: Mood): Field {
  const N = track.n, ds = track.ds, ground = groundOf(track), S = ground.surface, X = track.x, Z = track.z, Y = track.y;
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9, minY = 1e9;
  for (let i = 0; i < N; i++) { minX = Math.min(minX, X[i]); maxX = Math.max(maxX, X[i]); minZ = Math.min(minZ, Z[i]); maxZ = Math.max(maxZ, Z[i]); minY = Math.min(minY, Y[i]); }
  const wall: [Float64Array, Float64Array] = [S.wallL, S.wallR], deck = new Uint8Array(N), occ = new Float32Array(N), seed = track.seed;
  // ---- bridges: which part of the upper road is a structure, and what lies in its shade
  const lift = new Float32Array(N);
  for (const b of track.bridges) {
    const sin = Math.max(0.5, Math.abs(track.tx[b.over] * track.tz[b.under] - track.tz[b.over] * track.tx[b.under]));
    const Lz = Math.round(78 / ds); for (let q = -Lz; q <= Lz; q++) deck[mod(b.over + q, N)] = 1;
    const half = (track.halfW[b.over] + 1.6) / sin, soft = 7, M = Math.ceil((half + 14) / ds);
    for (let q = -M; q <= M; q++) { const i = mod(b.under + q, N); occ[i] = Math.max(occ[i], 1 - ss(half - 3, half + soft, Math.abs(q * ds))); }
    const R = Math.round(172 / ds); for (let q = -R; q <= R; q++) { lift[mod(b.over + q, N)] = 1; lift[mod(b.under + q, N)] = 1; }
  }
  // ---- nearest supporting sample, 8 m grid filled by two sweeps
  const CELL = 8, PADG = 620, gx0 = minX - PADG, gz0 = minZ - PADG, gw = Math.ceil((maxX - minX + 2 * PADG) / CELL) + 1, gh = Math.ceil((maxZ - minZ + 2 * PADG) / CELL) + 1;
  const near = new Int32Array(gw * gh).fill(-1);
  const dist2 = (c: number, i: number) => { const cx = gx0 + (c % gw) * CELL - X[i], cz = gz0 + ((c / gw) | 0) * CELL - Z[i]; return cx * cx + cz * cz; };
  const offer = (c: number, i: number) => { if (i >= 0 && (near[c] < 0 || dist2(c, i) < dist2(c, near[c]))) near[c] = i; };
  for (let i = 0; i < N; i++) if (!deck[i]) { const a = Math.round((X[i] - gx0) / CELL), b = Math.round((Z[i] - gz0) / CELL); for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) offer((b + q) * gw + a + p, i); }
  for (let pass = 0; pass < 2; pass++) {
    for (let r = 0; r < gh; r++) { for (let c = 0; c < gw; c++) { const k = r * gw + c; if (c) offer(k, near[k - 1]); if (r) { offer(k, near[k - gw]); if (c) offer(k, near[k - gw - 1]); if (c < gw - 1) offer(k, near[k - gw + 1]); } } for (let c = gw - 2; c >= 0; c--) offer(r * gw + c, near[r * gw + c + 1]); }
    for (let r = gh - 1; r >= 0; r--) { for (let c = gw - 1; c >= 0; c--) { const k = r * gw + c; if (c < gw - 1) offer(k, near[k + 1]); if (r < gh - 1) { offer(k, near[k + gw]); if (c) offer(k, near[k + gw - 1]); if (c < gw - 1) offer(k, near[k + gw + 1]); } } for (let c = 1; c < gw; c++) offer(r * gw + c, near[r * gw + c - 1]); }
  }
  // samples by 32 m cell, for finding a second, different piece of road close by
  const HC = 32, hash = new Map<number, number[]>(), hk = (a: number, b: number) => (a + 4096) * 8192 + b + 4096;
  for (let i = 0; i < N; i++) if (!deck[i]) { const k = hk(Math.floor(X[i] / HC), Math.floor(Z[i] / HC)); const l = hash.get(k); l ? l.push(i) : hash.set(k, [i]); }
  const arc = (a: number, b: number) => { const d = Math.abs(a - b); return Math.min(d, N - d) * ds; };
  const R1: Near = { i: 0, d: 0, n: 0, s: 0 }, R2: Near = { i: 0, d: 0, n: 0, s: 0 };
  const settle = (x: number, z: number, i: number, o: Near) => {
    let d = (X[i] - x) ** 2 + (Z[i] - z) ** 2;
    for (let g = 0; g < 40; g++) { const a = i ? i - 1 : N - 1, b = i + 1 < N ? i + 1 : 0, da = deck[a] ? 1e18 : (X[a] - x) ** 2 + (Z[a] - z) ** 2, db = deck[b] ? 1e18 : (X[b] - x) ** 2 + (Z[b] - z) ** 2; if (da < d && da <= db) { d = da; i = a; } else if (db < d) { d = db; i = b; } else break; }
    const rx = x - X[i], rz = z - Z[i], t = rx * track.tx[i] + rz * track.tz[i], n = rz * track.tx[i] - rx * track.tz[i];
    o.i = i; o.s = mod((i + clamp(t / ds, -1, 1)) * ds, track.length);
    const over = Math.abs(t) > 1.5 * ds ? Math.sqrt(d) : Math.abs(n); o.d = over; o.n = n >= 0 ? over : -over; return o;
  };
  const candidate = (x: number, z: number) => { const c = clamp(Math.round((x - gx0) / CELL), 0, gw - 1), r = clamp(Math.round((z - gz0) / CELL), 0, gh - 1); return near[r * gw + c]; };
  const nearest = (x: number, z: number) => {
    const c = clamp(Math.floor((x - gx0) / CELL), 0, gw - 2), r = clamp(Math.floor((z - gz0) / CELL), 0, gh - 2), k = r * gw + c; let b = -1, bd = 1e18;
    for (const q of [k, k + 1, k + gw, k + gw + 1]) { const i = near[q], d = (X[i] - x) ** 2 + (Z[i] - z) ** 2; if (d < bd) { bd = d; b = i; } }
    return settle(x, z, b, R1);
  };
  const second = (x: number, z: number, i1: number): Near | null => {
    const a = Math.floor(x / HC), b = Math.floor(z / HC); let bi = -1, bd = 1e18;
    for (let q = -2; q <= 2; q++) for (let p = -2; p <= 2; p++) { const l = hash.get(hk(a + p, b + q)); if (l) for (const i of l) { const d = (X[i] - x) ** 2 + (Z[i] - z) ** 2; if (d < bd && arc(i, i1) > 90) { bd = d; bi = i; } } }
    return bi < 0 ? null : settle(x, z, bi, R2);
  };
  // ---- room on each side, and how far the verge ribbon may reach
  const room: [Float32Array, Float32Array] = [new Float32Array(N), new Float32Array(N)], ext: [Float32Array, Float32Array] = [new Float32Array(N), new Float32Array(N)];
  for (let sd = 0; sd < 2; sd++) for (let i = 0; i < N; i++) {
    const sg = sd ? 1 : -1, w = wall[sd][i]; let n = w; const rx = -track.tz[i] * sg, rz = track.tx[i] * sg;
    for (; n < 90; n += 3) { const x = X[i] + rx * n, z = Z[i] + rz * n, j = candidate(x, z); if (arc(i, j) > 60 && Math.hypot(X[j] - x, Z[j] - z) < n) break; }
    room[sd][i] = n;
  }
  for (let sd = 0; sd < 2; sd++) for (let i = 0; i < N; i++) {
    let r = 90; for (let q = -5; q <= 5; q++) r = Math.min(r, room[sd][mod(i + q, N)]);
    const kin = (sd ? track.k[i] : -track.k[i]), lim = kin > 0.004 ? 0.8 / kin : 1e9;
    ext[sd][i] = deck[i] ? wall[sd][i] : Math.max(wall[sd][i] + 0.6, Math.min(wall[sd][i] + 7, r - 1.5, lim));
  }
  // ---- pit complex: whichever side of the start straight has the room
  let pit: Pit | null = null;
  { const span = (sd: number, need: number) => { let a = 0, b = 0; const ok = (q: number) => { const i = mod(q, N); return room[sd][i] > wall[sd][i] + need && Math.abs(track.k[i]) < 1 / 500 && !deck[i] && !occ[i]; }; while (a > -110 && ok(a - 1)) a--; while (b < 60 && ok(b + 1)) b++; return [a, b]; };
    let best = 0; for (const need of [31, 24]) for (const sd of [1, 0]) { const [a, b] = span(sd, need), len = (b - a) * ds, score = len + need; if (len > 60 && score > best + 25) { best = score; pit = { side: sd ? 1 : -1, from: a, to: b, apron: need > 28 ? 14 : 9, depth: need > 28 ? 13 : 11 }; } }
    if (pit) { const p: Pit = pit, sd = p.side > 0 ? 1 : 0; for (let q = p.from - 6; q <= p.to + 6; q++) { const i = mod(q, N), e = ss(0, 6, Math.min(q - p.from + 6, p.to + 6 - q)); ext[sd][i] = Math.max(ext[sd][i], lerp(ext[sd][i], wall[sd][i] + p.apron + 1.5, e)); } } }
  // level ground behind the barrier: a narrow shelf, or the whole pit complex
  const flat: [Float32Array, Float32Array] = [Float32Array.from(wall[0], v => v + 2.5), Float32Array.from(wall[1], v => v + 2.5)];
  if (pit) { const p: Pit = pit, sd = p.side > 0 ? 1 : 0; for (let q = p.from - 8; q <= p.to + 8; q++) { const i = mod(q, N); flat[sd][i] = lerp(flat[sd][i], wall[sd][i] + p.apron + p.depth + 2, ss(0, 7, Math.min(q - p.from + 8, p.to + 8 - q))); } }
  // ---- natural ground: the lap's own elevation, spread smoothly outwards
  const GC = 32, G0x = minX - 1300, G0z = minZ - 1300, W0 = Math.ceil((maxX - minX + 2600) / GC) + 1, H0 = Math.ceil((maxZ - minZ + 2600) / GC) + 1;
  let gv = new Float32Array(W0 * H0), gwt = new Float32Array(W0 * H0);
  const free = Array.from({ length: N }, (_, i) => i).filter(i => !lift[i]);
  for (const i of free.length > 40 ? free : Array.from({ length: N }, (_, i) => i)) { const c = Math.round((Z[i] - G0z) / GC) * W0 + Math.round((X[i] - G0x) / GC); gv[c] += Y[i]; gwt[c]++; }
  const pull = (v: Float32Array, w: Float32Array, a: number, b: number): Float32Array => { // pull-push fill
    const o = new Float32Array(a * b); if (a <= 2 || b <= 2) { let s = 0, t = 0; for (let k = 0; k < a * b; k++) { s += v[k]; t += w[k]; } return o.fill(t ? s / t : 0); }
    const a2 = (a + 1) >> 1, b2 = (b + 1) >> 1, v2 = new Float32Array(a2 * b2), w2 = new Float32Array(a2 * b2);
    for (let r = 0; r < b; r++) for (let c = 0; c < a; c++) { const k = r * a + c, q = (r >> 1) * a2 + (c >> 1); if (w[k]) { v2[q] += v[k] / w[k]; w2[q]++; } }
    const low = pull(v2, w2, a2, b2);
    for (let r = 0; r < b; r++) for (let c = 0; c < a; c++) { const k = r * a + c; if (w[k]) { o[k] = v[k] / w[k]; continue; } const fx = clamp((c - .5) / 2, 0, a2 - 1.001), fy = clamp((r - .5) / 2, 0, b2 - 1.001), x = fx | 0, y = fy | 0, u = fx - x, t = fy - y, q = y * a2 + x; o[k] = lerp(lerp(low[q], low[q + 1], u), lerp(low[q + a2], low[q + a2 + 1], u), t); }
    return o;
  };
  gv = pull(gv, gwt, W0, H0) as Float32Array<ArrayBuffer>;
  for (let it = 0; it < 14; it++) { const o = new Float32Array(gv); for (let r = 1; r < H0 - 1; r++) for (let c = 1; c < W0 - 1; c++) { const k = r * W0 + c, a = (gv[k - 1] + gv[k + 1] + gv[k - W0] + gv[k + W0]) / 4; o[k] = lerp(gv[k], a, gwt[k] ? .3 : .85); } gv = o; }
  const base = (x: number, z: number) => { // quadratic B-spline
    const fx = clamp((x - G0x) / GC, 1, W0 - 2.01), fz = clamp((z - G0z) / GC, 1, H0 - 2.01), c = Math.round(fx), r = Math.round(fz), u = fx - c, v = fz - r;
    const a0 = .5 * (.5 - u) ** 2, a1 = .75 - u * u, a2 = .5 * (.5 + u) ** 2, b0 = .5 * (.5 - v) ** 2, b1 = .75 - v * v, b2 = .5 * (.5 + v) ** 2, k = r * W0 + c;
    return b0 * (a0 * gv[k - W0 - 1] + a1 * gv[k - W0] + a2 * gv[k - W0 + 1]) + b1 * (a0 * gv[k - 1] + a1 * gv[k] + a2 * gv[k + 1]) + b2 * (a0 * gv[k + W0 - 1] + a1 * gv[k + W0] + a2 * gv[k + W0 + 1]);
  };
  // ---- the sea lies ahead of the start straight, swung to whichever way has open ground
  const R = rng(seed * 7919 + 13);
  let seaDir: [number, number] = [track.tx[0], track.tz[0]], sea = -1e9, seaEdge = 0;
  if (mood.sea) {
    let best = -1e9; const head = Math.atan2(track.tz[0], track.tx[0]);
    for (let a = -80; a <= 80; a += 10) { const t = head + a * Math.PI / 180, c = Math.cos(t), s = Math.sin(t); let far = -1e9; for (let i = 0; i < N; i += 4) far = Math.max(far, X[i] * c + Z[i] * s); const sc = -Math.abs(a) * 3 - (far - (X[0] * c + Z[0] * s)); if (sc > best) { best = sc; seaDir = [c, s]; seaEdge = far + 38; } }
    sea = minY - mood.seaDepth;
  }
  const hillA = R() * 100, hillB = R() * 100;
  const natural = (x: number, z: number, e: number) => {
    const b = base(x, z), away = ss(6, 170, e);
    let h = b + (fbm(x / mood.reliefScale + 40, z / mood.reliefScale + 11, 3, seed) - .5) * 2 * mood.relief * away + (fbm(x / 23, z / 23, 2, seed + 3) - .5) * 1.1 * ss(2, 30, e);
    const far = ss(mood.hillStart * .45, mood.hillStart + 900, e);
    if (far > 0) {
      const wx = fbm(x / 700, z / 700, 3, seed + 61) - .5, wz = fbm(x / 700 + 9, z / 700, 3, seed + 67) - .5, u = (x + wx * 620) / mood.hillScale + hillA, v = (z + wz * 620) / mood.hillScale + hillB;
      const m = mood.rock > .6 ? ridged(u, v, 5, seed + 9) * .85 + fbm(u * 2, v * 2, 3, seed + 5) * .25 : fbm(u, v, 4, seed + 9) * 1.25 - .12;
      h += mood.hills * Math.max(0, m) * far;
    }
    if (mood.sea) {
      const out = (x * seaDir[0] + z * seaDir[1]) - seaEdge + (fbm(x / 190, z / 190, 3, seed + 21) - .5) * 90;
      const t = ss(-55, 45, out); if (t > 0) h = lerp(h, sea - 5, t);
    }
    return h;
  };
  const blendW = (dh: number) => clamp(16 + Math.abs(dh) * 5, 18, 64);
  const side = (r: Near): { h: number; e: number } => { const sd = r.n >= 0 ? 1 : 0, f = flat[sd][r.i]; return { h: S.height(r.s, (sd ? 1 : -1) * Math.min(r.d, f)), e: r.d - f }; };
  // land under a bridge deck stays below it
  const decks: number[][] = track.bridges.map(b => { const L = Math.round(80 / ds); return Array.from({ length: 2 * L + 1 }, (_, q) => mod(b.over + q - L, N)); });
  const height = (x: number, z: number) => {
    const h = even(x, z); for (let q = 0; q < decks.length; q++) { const o = track.bridges[q].over; if ((X[o] - x) ** 2 + (Z[o] - z) ** 2 > 9600) continue; let b = -1, bd = 1e18; for (const i of decks[q]) { const d = (X[i] - x) ** 2 + (Z[i] - z) ** 2; if (d < bd) { bd = d; b = i; } } if (bd < (wall[1][b] + 2.2) ** 2) return Math.min(h, Y[b] - .85); } return h;
  };
  const open = (x: number, z: number) => {
    const r = nearest(x, z), a = side(r), i1 = r.i; if (a.e <= 0) return a.h;
    let h0 = a.h, e = a.e; const nat = natural(x, z, e);
    if (e < 60) { const q = second(x, z, i1); if (q) { const b = side(q), be = Math.max(b.e, 0), w1 = 1 / (e + .4) ** 2, seen = 1 - ss(44, 63, q.d), w2 = seen / (be + .4) ** 2; h0 = (a.h * w1 + b.h * w2) / (w1 + w2); e = lerp(e, Math.min(e, be), seen); } }
    return lerp(h0, nat, ss(0, blendW(nat - h0), e));
  };
  // where the nearest road changes to another piece at a different level (inside a hairpin, between three roads) the land would
  // jump: such cells are marked, and there the height is an average over a few metres
  const ridge = new Float32Array(gw * gh), other = new Int32Array(gw * gh).fill(-1);
  for (let k = 0; k < gw * gh; k++) if (dist2(k, near[k]) < 80 * 80) { const q = second(gx0 + (k % gw) * CELL, gz0 + ((k / gw) | 0) * CELL, near[k]); if (q && q.d < 72) other[k] = q.i; }
  for (let r = 1; r < gh - 1; r++) for (let c = 1; c < gw - 1; c++) { const k = r * gw + c, i = near[k]; if (dist2(k, i) > 95 * 95) continue; let m = 0; for (const q of [k + 1, k + gw, k + gw + 1, k + gw - 1]) { const j = near[q]; if (arc(i, j) > 20) m = Math.max(m, Math.abs(Y[i] - Y[j])); const a = other[k], b = other[q]; if (a >= 0 && b >= 0 && arc(a, b) > 20 && !(arc(a, j) < 20 && arc(b, i) < 20)) m = Math.max(m, Math.abs(Y[a] - Y[b])); } if (m > .2) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) ridge[k + b * gw + a] = 1; }
  const even = (x: number, z: number) => {
    const h = open(x, z), fx = (x - gx0) / CELL, fz = (z - gz0) / CELL, c = Math.floor(fx), r = Math.floor(fz); if (c < 0 || r < 0 || c > gw - 2 || r > gh - 2) return h;
    const k = r * gw + c, u = fx - c, v = fz - r, m = lerp(lerp(ridge[k], ridge[k + 1], u), lerp(ridge[k + gw], ridge[k + gw + 1], u), v); if (m <= 0) return h;
    const n = nearest(x, z), rad = 6 * m * ss(0, 9, n.d - flat[n.n >= 0 ? 1 : 0][n.i]); if (rad < .1) return h;
    let t = h * .5, w = .5; for (let q = 0; q < 16; q++) { const a = q * 2.39996, d = rad * Math.sqrt((q + .5) / 16); t += open(x + Math.cos(a) * d, z + Math.sin(a) * d); w++; } return t / w;
  };
  const outside = (x: number, z: number) => {
    const r = nearest(x, z); let e = r.d - wall[r.n >= 0 ? 1 : 0][r.i];
    for (let q = 0; q < decks.length; q++) { const o = track.bridges[q].over; if ((X[o] - x) ** 2 + (Z[o] - z) ** 2 > 22500) continue; let b = -1, bd = 1e18; for (const i of decks[q]) { const d = (X[i] - x) ** 2 + (Z[i] - z) ** 2; if (d < bd) { bd = d; b = i; } } e = Math.min(e, Math.sqrt(bd) - wall[1][b] - .4); }
    return e;
  };
  const P = { x: 0, y: 0, z: 0, yaw: 0 };
  const place = (i: number, n: number) => { ground.place(i * ds, n, P); return P; };
  return { track, ground, mood, N, wall, ext, deck, occ, room, sea, seaDir, minX, maxX, minZ, maxZ, pit, nearest, height, outside, px: (i, n) => place(i, n).x, pz: (i, n) => place(i, n).z, py: (i, n) => place(i, n).y };
}
