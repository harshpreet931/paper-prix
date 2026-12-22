// One analytic description of the road surface, shared by the physics and by the world builder.
// Everything is a pure function of the Track arrays, addressed by lap distance s and offset n (n > 0 = right).
//
// Cross-section, centre to barrier:
//   road (|n| <= halfW, last 0.2 m is the painted edge line) | kerb where there is one (1.2 m, 50 mm, ends ramped over 4 m)
//   | asphalt apron up to 3 m outside corners | grass, or gravel where cars arrive fast | barrier at wallAt(s, side)
// The road is a plane tilted by the bank. Past the kerb the bank fades out over 8 m and the ground falls away gently.
import type { Loc, Track } from '../contracts';
import { Surf, type Ground as CarGround, type GroundSample } from './car';

export const KERB_W = 1.2, KERB_H = 0.05, LINE_W = 0.2, APRON_W = 3;
const KERB_RAMP = 4, PARAPET = 1.2, UNDER_WALL = 2.6, WALL_TAPER = 0.3, FADE = 8, FALL = 0.03;

export interface WallHit { d: number; nx: number; nz: number } // d > 0 = past the barrier; normal points back to the track
export interface Ground extends CarGround {
  /** Height, unit normal and surface under (x, z). `hint` = last returned value, or -1 to search the whole lap. */
  sample(x: number, z: number, hint: number, out: GroundSample): number;
  wall(x: number, z: number, hint: number, out: WallHit): void;
  /** Track coordinates of a point. Returns the next hint (= out.i). */
  locate(x: number, z: number, hint: number, out: Loc): number;
  /** World position and heading for track coordinates. */
  place(s: number, n: number, out: { x: number; y: number; z: number; yaw: number }): void;
  readonly length: number; readonly ds: number;
  surface: Surface;
}
/** Everything the world builder needs to draw exactly what the cars drive on. Arrays are per track sample. */
export interface Surface {
  height(s: number, n: number): number;
  surf(s: number, n: number): number;                     // a value of Surf
  halfW(s: number): number;
  kerb(s: number, side: 1 | -1): number;                  // 0..1 kerb height factor, 0 = no kerb here
  wallAt(s: number, side: 1 | -1): number;                // metres from centreline to barrier face, side 1 = right
  wallL: Float64Array; wallR: Float64Array;               // the same at the samples, run-off steps already tapered
  apronL: Float64Array; apronR: Float64Array;             // asphalt width beyond the road edge, 0..3 m
  runL: Uint8Array; runR: Uint8Array;                     // Surf.Grass or Surf.Gravel beyond the apron
  parapet: Uint8Array;                                    // 1 = bridge deck with parapets, 2 = passing under a bridge
  speed: Float32Array;                                    // estimated racing speed m/s (for braking boards etc.)
}

const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;
const mod = (i: number, n: number) => ((i % n) + n) % n;
const sstep = (x: number) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const table = (xs: number[], ys: number[], x: number) => { if (x <= xs[0]) return ys[0]; for (let i = 1; i < xs.length; i++) if (x < xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1]); return ys[ys.length - 1]; };

// measured grip of car.ts, g against km/h
const V = [50, 80, 100, 150, 200, 250, 300, 330], GLAT = [1.78, 2.06, 2.26, 2.76, 3.45, 4.21, 4.96, 5.54], GBRK = [2.03, 2.25, 2.45, 3.12, 3.97, 4.91, 5.87, 6.4], GACC = [1.26, 1.11, 1.36, 1.63, 1.14, 0.69, 0.31, 0.08];
/** Rough racing speed from curvature alone, before the racing lines exist. */
export function estimateSpeed(track: Track): Float32Array {
  const { n, ds, k } = track, v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let a = 0; for (let j = -4; j <= 4; j++) a += k[mod(i + j, n)] / 9;
    a = Math.abs(a) * 0.8;                                 // the racing line opens the corner
    let lo = 8, hi = 94; for (let q = 0; q < 14; q++) { const m = (lo + hi) / 2; if (m * m * a < 9.81 * table(V, GLAT, m * 3.6)) lo = m; else hi = m; }
    v[i] = lo;
  }
  for (let p = 0; p < 2; p++) {
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; v[j] = Math.min(v[j], Math.sqrt(v[i] ** 2 + 2 * 9.81 * table(V, GACC, v[i] * 3.6) * ds)); }
    for (let i = n - 1; i >= 0; i--) { const q = v[(i + 1) % n]; v[i] = Math.min(v[i], Math.sqrt(q * q + 2 * 9.81 * table(V, GBRK, q * 3.6) * ds)); }
  }
  return v;
}

/** Second derivatives of the C2 periodic cubic through `y` at unit spacing. */
function spline(y: ArrayLike<number>): Float64Array {
  const n = y.length, m = new Float64Array(n);
  for (let it = 0; it < 48; it++) for (let i = 0; i < n; i++) {
    const a = i ? i - 1 : n - 1, b = i + 1 < n ? i + 1 : 0;
    m[i] = (6 * (y[a] - 2 * y[i] + y[b]) - m[a] - m[b]) / 4;
  }
  return m;
}
/** Slopes of the C1 periodic monotone cubic: never overshoots, so widths and kerb factors stay in range. */
function monotone(y: ArrayLike<number>): Float64Array {
  const n = y.length, m = new Float64Array(n);
  for (let i = 0; i < n; i++) { const a = y[i] - y[i ? i - 1 : n - 1], b = y[i + 1 < n ? i + 1 : 0] - y[i]; m[i] = a * b > 0 ? 2 * a * b / (a + b) : 0; }
  return m;
}

export function createGround(track: Track): Ground {
  const { n: N, ds, length: LEN } = track, X = track.x, Z = track.z, Y = track.y;
  const at = (i: number) => mod(i, N);
  const mx = spline(X), mz = spline(Z), my = spline(Y);
  const bankT = Float64Array.from(track.bank, Math.tan), mb = spline(bankT);
  const hw = Float64Array.from(track.halfW), dhw = monotone(hw);
  // tangent of the spline at each sample: the fences between segments
  const ex = new Float64Array(N), ez = new Float64Array(N);
  for (let i = 0; i < N; i++) { const j = (i + 1) % N; ex[i] = X[j] - X[i] - (2 * mx[i] + mx[j]) / 6; ez[i] = Z[j] - Z[i] - (2 * mz[i] + mz[j]) / 6; }

  // ---- kerbs
  const kL = new Float64Array(N), kR = new Float64Array(N);
  for (const kb of track.kerbs) {
    const a = kb.side > 0 ? kR : kL, len = mod(kb.to - kb.from, N);
    for (let j = 0; j <= len; j++) { const q = at(kb.from + j); a[q] = Math.max(a[q], sstep(Math.min(j, len - j) * ds / KERB_RAMP)); }
  }
  const dkL = monotone(kL), dkR = monotone(kR);

  // ---- run-off: apron and gravel on the outside of corners that are approached fast
  const speed = estimateSpeed(track);
  const apronL = new Float64Array(N), apronR = new Float64Array(N), runL = new Uint8Array(N).fill(Surf.Grass), runR = new Uint8Array(N).fill(Surf.Grass);
  for (const c of track.corners) {
    let vmin = 1e9, vmax = 0; const len = mod(c.exit - c.entry, N), back = Math.round(180 / ds);
    for (let j = 0; j <= len; j++) vmin = Math.min(vmin, speed[at(c.entry + j)]);
    for (let j = 0; j <= back; j++) vmax = Math.max(vmax, speed[at(c.entry - j)]);
    const drop = vmax - vmin; if (drop < 8) continue;
    const ap = c.dir > 0 ? apronL : apronR, run = c.dir > 0 ? runL : runR, ro = c.dir > 0 ? track.runoffL : track.runoffR;
    const a = -Math.round(24 / ds), b = len + Math.round(50 / ds), tp = 14 / ds;
    for (let j = a; j <= b; j++) {
      const i = at(c.entry + j); if (ro[i] < 5) continue;
      ap[i] = Math.max(ap[i], APRON_W * sstep(Math.min(j - a, b - j) / tp));
      if (drop > 25 && ro[i] >= 8 && j - a > tp && b - j > tp) run[i] = Surf.Gravel;
    }
  }
  const daL = monotone(apronL), daR = monotone(apronR);

  // ---- barriers. Any step in the run-off is tapered so a car can never meet a wall end-on.
  const wallL = new Float64Array(N), wallR = new Float64Array(N), parapet = new Uint8Array(N);
  for (let i = 0; i < N; i++) { wallL[i] = hw[i] + Math.max(track.runoffL[i], PARAPET); wallR[i] = hw[i] + Math.max(track.runoffR[i], PARAPET); }
  for (const b of track.bridges) {
    const sn = Math.max(0.5, Math.sin(b.angle > Math.PI ? b.angle * Math.PI / 180 : b.angle)), cs = Math.sqrt(1 - sn * sn);
    const deck = Math.round(((hw[b.under] + 4) + (hw[b.over] + PARAPET) * cs) / sn / ds) + 2, tunnel = Math.round(((hw[b.over] + PARAPET) + (hw[b.under] + UNDER_WALL) * cs) / sn / ds) + 1;
    for (let j = -deck; j <= deck; j++) { const i = at(b.over + j); wallL[i] = wallR[i] = hw[i] + PARAPET; parapet[i] = 1; }
    for (let j = -tunnel; j <= tunnel; j++) { const i = at(b.under + j); wallL[i] = Math.min(wallL[i], hw[i] + UNDER_WALL); wallR[i] = Math.min(wallR[i], hw[i] + UNDER_WALL); parapet[i] = 2; }
  }
  for (let i = 0; i < N; i++) { // never past the centre of curvature on the inside
    const k = track.k[i], w = k > 0 ? wallR : wallL; if (Math.abs(k) > 0.02) w[i] = Math.max(hw[i] + PARAPET, Math.min(w[i], 0.85 / Math.abs(k)));
  }
  for (const w of [wallL, wallR]) for (let p = 0; p < 2; p++) {
    for (let i = 0; i < N; i++) { const j = (i + 1) % N; w[j] = Math.min(w[j], w[i] + WALL_TAPER * ds); }
    for (let i = N - 1; i >= 0; i--) { const j = (i + 1) % N; w[i] = Math.min(w[i], w[j] + WALL_TAPER * ds); }
  }
  const dwL = monotone(wallL), dwR = monotone(wallR);

  // ---- evaluation. Results go in these shared locals: no allocation in the 480 Hz path.
  let I = 0, T = 0, OFF = 0, ux = 0, uz = 1, metric = ds;   // segment, parameter 0..1, offset, unit tangent, metres per unit T at offset
  let H = 0, Ht = 0, Hn = 0;                                // height, dH/dT, dH/dn
  let E = 0, Et = 0;                                        // scalar interpolation result
  const herm = (y: Float64Array, m: Float64Array) => {
    const j = I + 1 < N ? I + 1 : 0, a = y[I], b = y[j], p = m[I], q = m[j];
    if (a === b && p === 0 && q === 0) { E = a; Et = 0; return; }
    const d = b - a, c = 3 * d - 2 * p - q, e = p + q - 2 * d;
    E = a + T * (p + T * (c + T * e)); Et = p + T * (2 * c + 3 * T * e);
  };
  /** Frame at (I, T) for offset OFF. */
  const frame = () => {
    const j = I + 1 < N ? I + 1 : 0, dx = mx[j] - mx[I], dz = mz[j] - mz[I];
    const x1 = ex[I] + T * (mx[I] + T * dx / 2), z1 = ez[I] + T * (mz[I] + T * dz / 2), x2 = mx[I] + T * dx, z2 = mz[I] + T * dz;
    const l = Math.sqrt(x1 * x1 + z1 * z1); ux = x1 / l; uz = z1 / l;
    const kap = (z2 * x1 - x2 * z1) / (l * l * l);
    metric = l * Math.max(0.12, 1 - kap * OFF);
  };
  const px = () => { const j = I + 1 < N ? I + 1 : 0; return X[I] + T * (ex[I] + T * (mx[I] / 2 + T * (mx[j] - mx[I]) / 6)); };
  const pz = () => { const j = I + 1 < N ? I + 1 : 0; return Z[I] + T * (ez[I] + T * (mz[I] / 2 + T * (mz[j] - mz[I]) / 6)); };

  const nearest = (x: number, z: number, yRef: number) => {
    let b = 1e18, bi = 0;
    for (let i = 0; i < N; i++) { const a = X[i] - x, c = Z[i] - z, d = a * a + c * c; if (d < b && (yRef !== yRef || Math.abs(Y[i] - yRef) < 3)) { b = d; bi = i; } }
    return bi;
  };
  /** Walk along the lap from sample i to the segment whose end fences enclose the point, then project. */
  const walk = (x: number, z: number, i: number) => {
    let g = 0;
    for (; g < 80; g++) {
      if ((x - X[i]) * ex[i] + (z - Z[i]) * ez[i] < 0) { i = i ? i - 1 : N - 1; if ((x - X[i]) * ex[i] + (z - Z[i]) * ez[i] >= 0) break; continue; }
      const j = i + 1 < N ? i + 1 : 0;
      if ((x - X[j]) * ex[j] + (z - Z[j]) * ez[j] < 0) break;
      i = j;
    }
    I = i; const j = i + 1 < N ? i + 1 : 0;
    const f0 = (x - X[i]) * ex[i] + (z - Z[i]) * ez[i], f1 = (x - X[j]) * ex[j] + (z - Z[j]) * ez[j];
    T = f0 - f1 > 1e-9 ? clamp(f0 / (f0 - f1), 0, 1) : 0;
    for (let q = 0; q < 3; q++) {
      const dx = mx[j] - mx[i], dz = mz[j] - mz[i], x1 = ex[i] + T * (mx[i] + T * dx / 2), z1 = ez[i] + T * (mz[i] + T * dz / 2);
      const rx = x - px(), rz = z - pz(), den = x1 * x1 + z1 * z1 - rx * (mx[i] + T * dx) - rz * (mz[i] + T * dz);
      if (den < 1e-4) break;
      const st = (rx * x1 + rz * z1) / den; T = clamp(T + st, 0, 1); if (st < 1e-7 && st > -1e-7) break;
    }
    OFF = 0; frame(); OFF = (z - pz()) * ux - (x - px()) * uz; frame();
    return g < 80;
  };
  const find = (x: number, z: number, hint: number) => {
    if (x !== x || z !== z) { I = hint >= 0 ? hint : 0; T = 0; OFF = 0; frame(); return; }
    if (hint < 0 || hint >= N) { walk(x, z, nearest(x, z, NaN)); return; }
    const ok = walk(x, z, hint);
    if (!ok || OFF > 60 || OFF < -60) {                       // lost: search again, but stay on the same deck
      const o = Math.abs(OFF); walk(x, z, nearest(x, z, Y[hint]));
      if (ok && Math.abs(OFF) >= o) walk(x, z, hint);
    }
  };
  const seek = (s: number, n: number) => { const f = mod(s, LEN) / ds; I = Math.min(N - 1, Math.floor(f)); T = clamp(f - I, 0, 1); OFF = n; };

  const profile = () => {
    const j = I + 1 < N ? I + 1 : 0, R = OFF >= 0, a = R ? OFF : -OFF, sg = R ? 1 : -1;
    const by = Y[j] - Y[I] - (2 * my[I] + my[j]) / 6, ey = (my[j] - my[I]) / 6;
    H = Y[I] + T * (by + T * (my[I] / 2 + T * ey)); Ht = by + T * (my[I] + 3 * T * ey);
    const bb = bankT[j] - bankT[I] - (2 * mb[I] + mb[j]) / 6, eb = (mb[j] - mb[I]) / 6;
    const B = bankT[I] + T * (bb + T * (mb[I] / 2 + T * eb)), Bt = bb + T * (mb[I] + 3 * T * eb);
    herm(hw, dhw); const w = E, wt = Et;
    let ph = a, pn = 1, pt = 0; const e = a - w - KERB_W;     // bank lever arm, fading out past the kerb
    if (e > 0) { if (e < FADE) { ph = a - e * e / (2 * FADE); pn = 1 - e / FADE; pt = e / FADE * wt; } else { ph = w + KERB_W + FADE / 2; pn = 0; pt = wt; } }
    H -= B * ph * sg; Ht -= (Bt * ph + B * pt) * sg; Hn = -B * pn;
    if (e > 0) { const q = e < 2 ? FALL * e / 2 : FALL; H -= e < 2 ? FALL * e * e / 4 : FALL * (e - 1); Hn -= q * sg; Ht += q * wt; }
    const u = a - w;
    if (u > 0 && u < KERB_W) {
      herm(R ? kR : kL, R ? dkR : dkL);
      if (E > 0) {
        const up = u < 0.8, q = up ? u / 0.8 : u > 0.95 ? (KERB_W - u) / 0.25 : 1, p = q * q * (3 - 2 * q), dp = u > 0.8 && u <= 0.95 ? 0 : 6 * q * (1 - q) / (up ? 0.8 : -0.25);
        H += KERB_H * E * p; Ht += KERB_H * (Et * p - E * dp * wt); Hn += KERB_H * E * dp * sg;
      }
    }
  };
  const surfHere = () => {
    const R = OFF >= 0, a = R ? OFF : -OFF; herm(hw, dhw); const u = a - E;
    if (u <= -LINE_W) return Surf.Asphalt; if (u <= 0) return Surf.Paint;
    if (u < KERB_W) { herm(R ? kR : kL, R ? dkR : dkL); if (E > 0.05) return Surf.Kerb; }
    herm(R ? apronR : apronL, R ? daR : daL); if (u < E) return Surf.Asphalt;
    return (R ? runR : runL)[T < 0.5 ? I : I + 1 < N ? I + 1 : 0];
  };

  const surface: Surface = {
    height(s, n) { seek(s, n); profile(); return H; },
    surf(s, n) { seek(s, n); return surfHere(); },
    halfW(s) { seek(s, 0); herm(hw, dhw); return E; },
    kerb(s, side) { seek(s, 0); herm(side > 0 ? kR : kL, side > 0 ? dkR : dkL); return E; },
    wallAt(s, side) { seek(s, 0); herm(side > 0 ? wallR : wallL, side > 0 ? dwR : dwL); return E; },
    wallL, wallR, apronL, apronR, runL, runR, parapet, speed,
  };
  return {
    surface, length: LEN, ds,
    sample(x, z, hint, o) {
      find(x, z, hint); profile();
      const gs = Ht / metric, hx = gs * ux - Hn * uz, hz = gs * uz + Hn * ux, l = 1 / Math.sqrt(1 + hx * hx + hz * hz);
      o.h = H; o.nx = -hx * l; o.ny = l; o.nz = -hz * l; o.surf = surfHere(); o.grip = 1;
      return I;
    },
    wall(x, z, hint, o) {
      find(x, z, hint); const R = OFF >= 0, sg = R ? 1 : -1; herm(R ? wallR : wallL, R ? dwR : dwL);
      const g = Et / metric, l = 1 / Math.sqrt(1 + g * g);    // the barrier leans towards the road where the run-off narrows
      o.d = (Math.abs(OFF) - E) * l; o.nx = (sg * uz + g * ux) * l; o.nz = (-sg * ux + g * uz) * l;
    },
    locate(x, z, hint, o) { find(x, z, hint); o.i = I; o.s = (I + T) * ds; o.n = OFF; o.heading = Math.atan2(ux, uz); return I; },
    place(s, n, o) { seek(s, n); frame(); o.x = px() - uz * n; o.z = pz() + ux * n; o.yaw = Math.atan2(ux, uz); profile(); o.y = H; },
  };
}

const cache = new WeakMap<Track, Ground>();
/** The one Ground of a track. World, AI and race should all use this instead of building their own. */
export function groundOf(track: Track): Ground { let g = cache.get(track); if (!g) cache.set(track, g = createGround(track)); return g; }
/** Height of the driven surface at lap distance s, offset n (right +). */
export const groundHeight = (track: Track, s: number, n: number) => groundOf(track).surface.height(s, n);
/** Surf value at lap distance s, offset n (right +). */
export const surfaceAt = (track: Track, s: number, n: number) => groundOf(track).surface.surf(s, n);
