// Builds the three lines and then drives them, alone, in the real car. Wherever the car cannot hold the line the local pace comes down a little,
// and that stretch is driven again. This is what makes rivals credible on any drawing, and it re-tunes itself if the physics changes.
import type { Loc, Track } from '../contracts';
import { Car } from '../sim/car';
import { placeCar } from '../sim/place';
import type { Ground } from '../sim/surface';
import { lineCurvature, solveLine } from './line';
import { Pilot, type Lines } from './pilot';
import { roadOf, speedProfile } from './profile';

export interface LineReport { profile: number; lap: number; worst: number; laps: number; fixed: number; clean: boolean }
export interface PrepareOptions { practice?: boolean; maxLaps?: number; pace?: number }
const EDGE = 1.42, INNER = 1.45;                            // car centre to road edge; side lines to centreline

function geometry(track: Track, road: ReturnType<typeof roadOf>): number[] {
  const n = track.n, hi = Float64Array.from(track.halfW, w => w - EDGE), lo = hi.map(w => -w), v = new Float32Array(n), k = new Float32Array(n), one = new Float32Array(n).fill(1), off = new Float32Array(n);
  let best = Infinity, eps = 0.3;
  for (const e of [0, 0.3, 1, 3, 10]) {
    const o = solveLine(track, lo, hi, e); off.set(o); lineCurvature(track, off, k); const t = speedProfile(track, road, { off, k, q: one }, 1, v);
    if (t < best) { best = t; eps = e; track.lines[0].off.set(off); track.lines[0].k.set(k); }
  }
  const side = [best]; const inR = new Float64Array(n).fill(INNER), inL = inR.map(x => -x);
  for (const [i, a, b] of [[1, inR, hi], [2, lo, inL]] as const) { const g = track.lines[i]; g.off.set(solveLine(track, a, b, eps)); lineCurvature(track, g.off, g.k); side.push(speedProfile(track, road, { off: g.off, k: g.k, q: one }, 1, v)); }
  return side;
}

/** Fills track.lines in place: offsets, curvature, target speed at full pace, local pace. Deterministic. */
export function prepareLines(track: Track, ground: Ground, o: PrepareOptions = {}): LineReport[] {
  const road = roadOf(track), lines: Lines = { track, road }, ideal = geometry(track, road), rep: LineReport[] = [];
  for (let l = 0; l < 3; l++) {
    const g = track.lines[l]; g.q.fill(1); speedProfile(track, road, g, o.pace ?? 1, g.v);
    if (o.practice === false) { g.q.fill(0.95); speedProfile(track, road, g, 1, g.v); rep.push({ profile: ideal[l], lap: ideal[l], worst: 0, laps: 0, fixed: 0, clean: false }); continue; }
    rep.push(practise(lines, ground, l, o.maxLaps ?? 6, o.pace ?? 1, ideal[l]));
  }
  return rep;
}

const HZ = 240;                               // half the race rate: same behaviour within 1 % (physics brief), half the cost
function practise(L: Lines, ground: Ground, lane: number, maxLaps: number, pace: number, ideal: number): LineReport {
  const t = L.track, n = t.n, g = t.lines[lane], E = new Float32Array(n), car = new Car(), loc: Loc = { i: 0, s: 0, n: 0, heading: 0 }, cut = new Float32Array(n);
  let todo: [number, number][] = [[0, n + Math.round(60 / t.ds)]], lap = 0, runs = 0, fixed = 0, worst = 0;
  for (; runs < maxLaps && todo.length; runs++) {
    const p = new Pilot(L, [g.v, g.v, g.v], pace); p.lane = lane; if (runs === 0) E.fill(0);
    for (const [from, to] of todo) {
      const lead = from === 0 && to >= n ? 0 : Math.round(130 / t.ds), i0 = ((from - lead) % n + n) % n, need = (to - from + lead) * t.ds; let gone = 0, T = 0, last = i0 * t.ds;
      for (let i = from; i < to; i++) E[i % n] = 0;
      p.lane = lane; placeCar(car, ground, last, g.off[i0], g.v[i0] * 0.97, 92); car.input.device = 'pad'; car.rpm = 9000; ground.locate(car.x, car.z, car.hint[0], loc);
      p.d = p.dV = 0;
      for (let q = 0; gone < need && T < 400; q++) {
        if (q % 2 === 0) { const i = p.drive(car, loc, 2 / HZ); car.input.throttle = i.throttle; car.input.brake = i.brake; car.input.steer = i.steer; }
        car.step(ground, 1 / HZ); T += 1 / HZ;
        if (q % 2 === 1) {
          ground.locate(car.x, car.z, car.hint[0], loc); let ds = loc.s - last; ds -= t.length * Math.round(ds / t.length); gone += ds; last = loc.s;
          if (gone > lead * t.ds * 0.6) { const e = Math.abs(loc.n - p.at(g.off, loc.s)) + (p.slide > 1.15 ? 0.6 : 0) + (Math.abs(loc.n) > t.halfW[loc.i] - 0.6 ? 1 : 0); if (e > E[loc.i]) E[loc.i] = e; }
          if (Math.abs(loc.n) > t.halfW[loc.i] + 3 || car.u < 3) { E[loc.i] = 4; // lost it: note the place, restart further on
            const j = (loc.i + Math.round(30 / t.ds)) % n; gone += 30; last = j * t.ds; placeCar(car, ground, last, g.off[j], g.v[j] * 0.95); p.d = p.dV = 0; ground.locate(car.x, car.z, car.hint[0], loc); if (gone >= need) break; }
        }
      }
      if (from === 0 && to >= n) lap = T * t.length / gone;
    }
    cut.fill(1); let bad = 0; worst = 0; const back = Math.round(45 / t.ds), fwd = Math.round(6 / t.ds);
    for (let i = 0; i < n; i++) { worst = Math.max(worst, E[i]); if (E[i] > 0.75) { bad++; const c = 1 - Math.min(0.12, 0.025 + 0.035 * (E[i] - 0.75)); for (let j = -back; j <= fwd; j++) { const u = (i + j + n) % n; cut[u] = Math.min(cut[u], c); } } }
    if (!bad) { todo = []; runs++; break; }
    fixed += bad; for (let i = 0; i < n; i++) g.q[i] = Math.max(0.6, g.q[i] * cut[i]);
    speedProfile(t, L.road, g, pace, g.v);
    // only the corrected stretches need driving again, plus the road after them, which is now reached at a different speed
    todo = []; const mark = new Uint8Array(n); for (let i = 0; i < n; i++) if (cut[i] < 1) for (let j = 0; j <= Math.round(80 / t.ds); j++) mark[(i + j) % n] = 1;
    let z = 0; while (z < n && mark[z]) z++; if (z === n) { todo = [[0, n + Math.round(60 / t.ds)]]; continue; }
    for (let j = 1, a = -1; j <= n; j++) { const on = j < n && mark[(z + j) % n]; if (on && a < 0) a = j; if (!on && a >= 0) { todo.push([z + a, z + j]); a = -1; } }
    if (todo.reduce((x, r) => x + r[1] - r[0] + 65, 0) > n) todo = [[0, n + Math.round(60 / t.ds)]];
  }
  if (pace !== 1) speedProfile(t, L.road, g, 1, g.v);
  return { profile: ideal, lap, worst, laps: runs, fixed, clean: todo.length === 0 };
}
