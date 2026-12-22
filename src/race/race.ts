// Race core: fixed-step simulation, start procedure, timing, order, track limits, recovery and interpolated views.
// Deterministic: same track, options, drivers and input sequence (including frame times) give the same race.
import { Vector3 } from 'three';
import type { CarRace, CarView, Loc, Pace, PathSample, RaceEvent, RaceOptions, RacePhase, Track } from '../contracts';
import { Car, collideCars, collideWall, DT, lastContact, P, slipstream, type DriverInput } from '../sim/car';
import { groundOf, KERB_W, type Ground, type WallHit } from '../sim/surface';
import { placeCar } from '../sim/place';
import { createRecorder } from './recorder';

export interface Driver { update(self: Car, race: Race, dt: number): DriverInput }
/** Called once per car, player included: the player's driver takes the wheel after the flag, and whenever `race.autopilot` is on. */
export type MakeDriver = (carIndex: number) => Driver;
export interface RaceSetup extends RaceOptions {
  /** Car ids by grid slot, pole first. Default: rivals in seeded order, player where START says. */
  grid?: number[];
  playerCode?: string; playerColour?: string;
  ground?: Ground;                          // default: the shared groundOf(track)
}
export interface Race {
  phase: RacePhase;                         // 'finished' = the player has finished; rivals keep racing
  time: number;                             // seconds since lights out, 0 before
  readonly track: Track; readonly ground: Ground; readonly options: RaceSetup;
  cars: Car[]; state: CarRace[]; views: CarView[]; events: RaceEvent[]; // id = index; 0 is the player
  locs: Loc[];                              // track coordinates of every car, refreshed at 120 Hz
  autopilot: boolean;                       // true: the player's car is driven by its Driver (attract mode, replays)
  start(): void;
  step(frameDt: number, playerInput: DriverInput): void;
  resetCar(id: number): void;
  recording(id: number): PathSample[];
  bestLapPath(id: number): PathSample[];    // t from 0 to the lap time, s from 0 to the lap length; [] without a valid lap
  order(): number[];                        // car ids, leader first; the array is reused
  sectorBests(): readonly number[];         // fastest S1, S2, S3 of anyone, 0 = none
  allFinished(): boolean;
}

export const PLAYER_COLOUR = '#D7141A';
export const RIVALS = [
  { code: 'HOL', colour: '#1D3B6F' }, { code: 'BRN', colour: '#0E6B5C' }, { code: 'OKO', colour: '#E0A100' }, { code: 'VEY', colour: '#5B6770' },
  { code: 'TAL', colour: '#7B2D52' }, { code: 'RUZ', colour: '#C9CDD0' }, { code: 'MIR', colour: '#2F2F33' },
];
/** Rivals ahead of the player on the grid, out of seven. Fewer rivals keep the proportion. */
export const START: Record<Pace, number> = { club: 4, pro: 7, ace: 7 };
const JUMP = 5, CELL = 20, TICK = DT * 4;   // jump-start penalty s; gap history spacing m; timing and driver period s
const NP = 10;                              // interpolated numbers per car: x y z yaw pitch roll comp[4]

function rng(a: number) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;

export function createRace(track: Track, options: RaceSetup, makeDriver: MakeDriver): Race {
  const ground = options.ground ?? groundOf(track), surf = ground.surface, L = track.length;
  const laps = Math.max(1, Math.round(options.laps)), nc = 1 + clamp(Math.round(options.rivals), 0, Math.min(7, track.grid.length - 1));
  const rand = rng(Math.imul(options.seed | 0, 2654435761) ^ track.seed);

  // ---------------------------------------------------------------- cars and grid
  const grid: number[] = [];
  if (options.grid) for (const id of options.grid) if (id >= 0 && id < nc && !grid.includes(id)) grid.push(id);
  if (!grid.length) { for (let i = 1; i < nc; i++) grid.push(i); for (let i = grid.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const q = grid[i]; grid[i] = grid[j]; grid[j] = q; } grid.splice(Math.round((START[options.pace] ?? 7) / 7 * (nc - 1)), 0, 0); }
  for (let i = 0; i < nc; i++) if (!grid.includes(i)) grid.push(i);
  const slotOf = grid.reduce((a, id, i) => (a[id] = i, a), new Array<number>(nc).fill(0));

  const cars: Car[] = [], state: CarRace[] = [], locs: Loc[] = [], views: CarView[] = [], drivers: (Driver | null)[] = [], recs = [] as ReturnType<typeof createRecorder>[];
  const events: RaceEvent[] = [];
  const raw = new Float64Array(nc), lastS = new Float64Array(nc);         // unwrapped distance past the start line
  const mark = new Int32Array(nc), lapT0 = new Float64Array(nc), secT0 = new Float64Array(nc), valid = new Uint8Array(nc).fill(1);
  const pb = new Float64Array(nc * 3), best = [0, 0, 0]; let bestLapAny = 0;
  const bestSpan = Array.from({ length: nc }, () => ({ t0: 0, t1: 0, s0: 0 }));
  const cells = Math.ceil(laps * L / CELL) + 2, hist = new Float64Array(nc * cells), histN = new Int32Array(nc);
  const slow = new Float64Array(nc), back = new Float64Array(nc), lost = new Float64Array(nc), react = new Float64Array(nc), lastHit = new Float64Array(nc).fill(-9);
  const nearWall = new Uint8Array(nc), prev = new Float64Array(nc * NP), spin = new Float64Array(nc * 4), aLat = new Float64Array(nc), aLong = new Float64Array(nc), hitMax = new Float64Array(nc);
  const idle: DriverInput = { throttle: 0, brake: 0, steer: 0, device: 'pad', shift: 0 };
  const pairs = new Int32Array(nc * nc * 2); let pairN = 0;

  for (let i = 0; i < nc; i++) {
    const c = new Car(), r = i ? RIVALS[i - 1] : null, g = track.grid[slotOf[i]];
    c.input = { throttle: 0, brake: 0, steer: 0, device: i ? 'pad' : 'keys', shift: 0 };
    placeCar(c, ground, g.s, g.n, 0);
    cars.push(c); locs.push({ i: 0, s: g.s, n: g.n, heading: 0 });
    ground.locate(c.x, c.z, c.hint[0], locs[i]); lastS[i] = locs[i].s; raw[i] = locs[i].s > L / 2 ? locs[i].s - L : locs[i].s;
    react[i] = 0.17 + 0.16 * rand();
    state.push({ id: i, code: r ? r.code : options.playerCode ?? 'YOU', colour: r ? r.colour : options.playerColour ?? PLAYER_COLOUR, isPlayer: i === 0, pos: slotOf[i] + 1, lap: 1, s: locs[i].s, progress: raw[i],
      lapTime: 0, lastLap: 0, bestLap: 0, sectorTimes: [0, 0, 0], gap: 0, finished: false, finishTime: 0, penalty: 0, offTrack: false, wrongWay: false });
    views.push({ id: i, isPlayer: i === 0, pos: new Vector3(), yaw: 0, pitch: 0, roll: 0, speed: 0, vx: 0, vz: 0, steer: 0, wheelAngle: new Float64Array(4), wheelY: new Float64Array(4), wheelUse: new Float64Array(4),
      wheelSurf: new Uint8Array(4), wheelOmega: new Float64Array(4), wheelLoad: new Float64Array(4), rpm: P.idle, gear: 1, throttle: 0, brake: 0, latG: 0, longG: 0, tow: 0, hit: 0 });
    recs.push(createRecorder(L)); drivers.push(null);
  }
  for (let i = 0; i < nc; i++) drivers[i] = makeDriver(i);

  // ---------------------------------------------------------------- clock
  let acc = 0, tick = 0, raceTick = 0, lightTick = 0, lamps = 0, started = false;
  const hold = 0.6 + 1.8 * rand(), goTick = Math.round((5 + hold) / DT);
  const ord = grid.slice();

  const snap = (i: number) => {
    const c = cars[i], o = i * NP; prev[o] = c.x; prev[o + 1] = c.y; prev[o + 2] = c.z; prev[o + 3] = c.yaw; prev[o + 4] = c.pitch; prev[o + 5] = c.roll;
    for (let k = 0; k < 4; k++) prev[o + 6 + k] = c.comp[k];
  };

  // ---------------------------------------------------------------- collisions
  let clock = 0, wallHint = 0; const wallAt = (x: number, z: number, o: WallHit) => ground.wall(x, z, wallHint, o);
  const reportHit = (i: number, dv: number) => {
    if (dv > hitMax[i]) hitMax[i] = dv;
    if (dv < 0.4 || clock - lastHit[i] < 0.2) return;
    lastHit[i] = clock; events.push({ t: 'hit', car: i, force: dv, x: lastContact.x, y: cars[i].y + 0.1, z: lastContact.z });
  };
  const broadphase = () => {
    pairN = 0;
    for (let i = 0; i < nc; i++) for (let j = i + 1; j < nc; j++) {
      const a = cars[i], b = cars[j], dx = a.x - b.x, dz = a.z - b.z, r = 7 + (Math.abs(a.u) + Math.abs(b.u) + Math.abs(a.v) + Math.abs(b.v)) / 60;
      if (dx * dx + dz * dz < r * r && Math.abs(a.y - b.y) < 2.5) { pairs[pairN++] = i; pairs[pairN++] = j; } // height: cars on a bridge pass over
    }
  };
  const collide = () => {
    for (let q = 0; q < pairN; q += 2) {
      const i = pairs[q], j = pairs[q + 1], jn = collideCars(cars[i], cars[j]);
      if (jn > 0) { const dv = jn / P.m; reportHit(i, dv); reportHit(j, dv); }
    }
    for (let i = 0; i < nc; i++) if (nearWall[i]) { wallHint = cars[i].hint[0]; const jn = collideWall(cars[i], wallAt); if (jn > 0) reportHit(i, jn / P.m); }
  };

  // ---------------------------------------------------------------- timing, 120 Hz
  const histAt = (i: number, p: number, now: number) => {                 // when car i passed distance p
    const f = p / CELL, k = Math.floor(f), o = i * cells, n = histN[i]; if (p <= 0 || !n) return 0;
    if (k >= n - 1) { const t = hist[o + n - 1], p0 = (n - 1) * CELL, p1 = state[i].progress; return p1 > p0 ? t + (now - t) * clamp((p - p0) / (p1 - p0), 0, 1) : t; }
    return hist[o + k] + (hist[o + k + 1] - hist[o + k]) * (f - k);
  };
  const completeSector = (i: number, idx: 0 | 1 | 2, t: number) => {
    const st = state[i], time = t - secT0[i]; secT0[i] = t;
    if (idx === 0) st.sectorTimes[1] = st.sectorTimes[2] = 0;
    st.sectorTimes[idx] = time;
    let cue: 'best' | 'personal' | 'slower' = 'slower'; const own = pb[i * 3 + idx];
    if (valid[i]) {
      if (!own || time < own) { pb[i * 3 + idx] = time; cue = 'personal'; }
      if (!best[idx] || time < best[idx]) { best[idx] = time; cue = 'best'; }
    }
    events.push({ t: 'sector', car: i, index: idx, time, cue });
  };
  const completeLap = (i: number, t: number) => {
    const st = state[i], time = t - lapT0[i], ok = valid[i] === 1; let cue: 'best' | 'personal' | 'slower' = 'slower';
    st.lastLap = time;
    if (ok && (!st.bestLap || time < st.bestLap)) {
      st.bestLap = time; cue = 'personal'; const b = bestSpan[i]; b.t0 = lapT0[i]; b.t1 = t; b.s0 = (st.lap - 1) * L;
      if (!bestLapAny || time < bestLapAny) { bestLapAny = time; cue = 'best'; }
    }
    events.push({ t: 'lap', car: i, time, valid: ok, cue });
    lapT0[i] = t; valid[i] = 1;
    if (st.lap >= laps) {
      st.finished = true; st.finishTime = t; st.lapTime = time; st.progress = laps * L; st.offTrack = st.wrongWay = false;
      sortOrder(); events.push({ t: 'finish', car: i, pos: st.pos });
      if (i === 0) race.phase = 'finished';
    } else { st.lap++; if (i === 0 && st.lap === laps) events.push({ t: 'lastlap' }); }
  };
  /** True when car a is ahead of car b. `by` metres of margin stop side-by-side cars from trading places every tick. */
  const ahead = (a: number, b: number, by: number) => {
    const A = state[a], B = state[b];
    if (A.finished && B.finished) return A.finishTime + A.penalty < B.finishTime + B.penalty;
    if (A.finished !== B.finished) return A.finished;
    return A.progress > B.progress + by;
  };
  const sortOrder = () => {
    for (let q = 1; q < nc; q++) for (let j = q; j > 0 && ahead(ord[j], ord[j - 1], 1); j--) {
      const up = ord[j], dn = ord[j - 1]; ord[j] = dn; ord[j - 1] = up;
      if (!state[up].finished && !state[dn].finished) events.push({ t: 'pass', car: up, other: dn });
    }
    for (let q = 0; q < nc; q++) state[ord[q]].pos = q + 1;
  };
  const due: { t: number; i: number }[] = Array.from({ length: nc }, () => ({ t: 0, i: 0 })); let dueN = 0;

  const locateAll = () => {
    for (let i = 0; i < nc; i++) {
      const c = cars[i]; ground.locate(c.x, c.z, c.hint[0], locs[i]);
      let d = locs[i].s - lastS[i]; d -= L * Math.round(d / L); lastS[i] = locs[i].s; raw[i] += d; state[i].s = locs[i].s;
      const l = locs[i]; nearWall[i] = surf.wallAt(l.s, l.n >= 0 ? 1 : -1) - Math.abs(l.n) < 5 ? 1 : 0;
    }
  };
  const prevRaw = raw.slice();
  const sectorEnd = (m: number) => { const lap = Math.floor(m / 3), k = m % 3; return lap * L + (k === 0 ? track.sectors[0] : k === 1 ? track.sectors[1] : L); };
  const timing = () => {
    const now = raceTick * DT, was = now - TICK;
    // collect line crossings first and handle them in the order they really happened within this tick
    dueN = 0;
    for (let i = 0; i < nc; i++) {
      const st = state[i], p0 = st.progress; if (st.finished) continue;
      const p1 = Math.max(p0, raw[i]), r0 = Math.min(p0, prevRaw[i]);
      if (p1 > p0) {
        const o = i * cells, at = (p: number) => was + TICK * clamp((p - r0) / (raw[i] - r0), 0, 1);
        for (let k = histN[i]; k < cells && k * CELL <= p1; k++) { hist[o + k] = k ? at(k * CELL) : Math.max(0, at(0)); histN[i] = k + 1; }
        if (sectorEnd(mark[i]) <= p1) { const e = due[dueN++]; e.i = i; e.t = at(sectorEnd(mark[i])); }
        st.progress = p1;
      }
      prevRaw[i] = raw[i]; st.lapTime = now - lapT0[i];
    }
    for (let a = 1; a < dueN; a++) for (let b = a; b > 0 && due[b].t < due[b - 1].t; b--) { const q = due[b]; due[b] = due[b - 1]; due[b - 1] = q; }
    for (let q = 0; q < dueN; q++) {
      const i = due[q].i, t = due[q].t, k = (mark[i]++ % 3) as 0 | 1 | 2;
      completeSector(i, k, t); if (k === 2) { completeLap(i, t); if (!state[i].finished) state[i].lapTime = now - t; }
    }
    sortOrder();
    const lead = ord[0], ls = state[lead];
    for (let i = 0; i < nc; i++) {
      const st = state[i];
      if (i === lead) st.gap = 0;
      else if (ls.finished && st.finished) st.gap = st.finishTime + st.penalty - ls.finishTime - ls.penalty;
      else st.gap = st.progress <= 0 ? 0 : Math.max(0, now - histAt(lead, st.progress, now));
    }
    for (let i = 0; i < nc; i++) watch(i);
  };
  /** Track limits, wrong way, stuck. */
  const watch = (i: number) => {
    const c = cars[i], l = locs[i], st = state[i], side = l.n >= 0 ? 1 : -1, rel = c.yaw - l.heading, sr = Math.sin(rel), cr = Math.cos(rel);
    let inner = 1e9;                                                      // the wheel closest to the road
    for (let k = 0; k < 4; k++) { const xi = k < 2 ? P.a : -P.b, yi = (k & 1 ? -1 : 1) * (k < 2 ? P.tf : P.tr); inner = Math.min(inner, side * (l.n - sr * xi - cr * yi)); }
    const lim = surf.halfW(l.s) + 0.15 + (surf.kerb(l.s, side) > 0.05 ? KERB_W : 0), off = inner > lim;
    if (!st.finished) {
      if (off && !st.offTrack && valid[i]) { valid[i] = 0; events.push({ t: 'limits', car: i }); }
      st.offTrack = off;
      const along = c.u * cr - c.v * sr;
      back[i] = cr < -0.3 && along < -1.5 ? back[i] + TICK : cr > 0 ? 0 : back[i];
      st.wrongWay = back[i] > 0.8;
    }
    const sp = Math.hypot(c.u, c.v), driven = i > 0 || race.autopilot || st.finished;
    const beyond = Math.abs(l.n) > surf.wallAt(l.s, side) + 3, bad = !(Math.abs(c.x) + Math.abs(c.z) + Math.abs(c.y) + sp < 1e6);
    slow[i] = driven ? (sp < 3 ? slow[i] + TICK : 0) : c.input.throttle > 0.4 && c.gear > 0 && sp < 1.5 ? slow[i] + TICK : 0;
    lost[i] = driven && (st.wrongWay || (off && sp < 12)) ? lost[i] + TICK : 0;
    if (bad || beyond || slow[i] > 4 || lost[i] > 7) resetCar(i);
  };

  // ---------------------------------------------------------------- recovery
  const free = (id: number, s: number, n: number, v: number, clearBehind: boolean) => {
    for (let j = 0; j < nc; j++) if (j !== id) {
      let d = locs[j].s - s; d -= L * Math.round(d / L); if (Math.abs(locs[j].n - n) > 2.6) continue;
      if (Math.abs(d) < 8) return false;
      if (clearBehind && d < 0 && -d < 12 + Math.max(0, cars[j].u - v) * 2.2) return false;
    }
    return true;
  };
  const resetCar = (id: number) => {
    const c = cars[id]; if (!c) return;
    if (race.phase === 'grid' || race.phase === 'lights') { const g = track.grid[slotOf[id]]; placeCar(c, ground, g.s, g.n, 0); }
    else {
      const l = locs[id], s0 = Number.isFinite(l.s) ? l.s : lastS[id], side = l.n < 0 ? -1 : 1;
      let bs = s0, bn = 0, v = 12, found = false;
      for (let pass = 0; pass < 2 && !found; pass++) for (let j = 0; j < 40 && !found; j++) for (let q = 0; q < 3 && !found; q++) {
        const n = q === 0 ? side * 3.5 : q === 1 ? 0 : -side * 3.5, s = ((s0 - j * 8) % L + L) % L; // never forward: a reset gains nothing
        v = Math.min(12, surf.speed[Math.min(track.n - 1, Math.floor(s / track.ds))] * 0.7);
        if (free(id, s, n, v, pass === 0)) { bs = s; bn = n; found = true; }
      }
      const cold = !Number.isFinite(c.Ts[0] + c.Tc[0]);
      placeCar(c, ground, bs, bn, v, cold ? 85 : undefined); if (!state[id].finished) valid[id] = 0;
    }
    c.rpm = P.idle; ground.locate(c.x, c.z, c.hint[0], locs[id]);
    let d = locs[id].s - lastS[id]; if (!Number.isFinite(d)) d = 0; d -= L * Math.round(d / L); raw[id] += d; prevRaw[id] = Math.min(raw[id], prevRaw[id]); lastS[id] = locs[id].s; state[id].s = locs[id].s;
    if (!Number.isFinite(raw[id])) raw[id] = prevRaw[id] = state[id].progress;
    slow[id] = back[id] = lost[id] = 0; state[id].wrongWay = state[id].offTrack = false; aLat[id] = aLong[id] = 0; snap(id);
    events.push({ t: 'reset', car: id });
  };

  // ---------------------------------------------------------------- one 480 Hz tick
  const copyInput = (i: number, p: DriverInput) => { const q = cars[i].input; q.throttle = p.throttle; q.brake = p.brake; q.steer = p.steer; q.device = p.device; if (i && p.shift) q.shift = p.shift; };
  const advance = (player: DriverInput) => {
    const racing = race.phase === 'racing' || race.phase === 'finished';
    if (tick % 4 === 0) {
      const now = raceTick * DT;
      for (let i = 0; i < nc; i++) {
        const auto = i > 0 || race.autopilot || state[i].finished;
        if (racing && auto) copyInput(i, now < react[i] ? idle : drivers[i]!.update(cars[i], race, TICK));
        else if (!auto) copyInput(i, !racing && options.pace === 'club' ? idle : player); // Club holds the car on its brake until lights out: no jump start for a newcomer
        else copyInput(i, idle);
        // on the grid the car is held on the brake unless the player asks for drive; brake alone must not select reverse
        if (!racing) { const q = cars[i].input; if (q.throttle < 0.05) q.brake = Math.max(q.brake, 0.45); cars[i].revT = 0; }
        else if (now < react[i] && auto) cars[i].input.brake = 0.45;
      }
    }
    if (tick % 8 === 0) { slipstream(cars); broadphase(); }
    clock = tick * DT;
    for (let i = 0; i < nc; i++) {
      const c = cars[i]; c.step(ground, DT);
      aLat[i] += (c.ay / P.g - aLat[i]) * DT / 0.045; aLong[i] += (c.ax / P.g - aLong[i]) * DT / 0.045;
      for (let k = 0; k < 4; k++) spin[i * 4 + k] += c.w[k] * DT;
    }
    collide();
    for (let i = 0; i < nc; i++) cars[i].hit = 0;
    tick++; if (racing) raceTick++;
    race.time = raceTick * DT;
    if (tick % 4 === 0) {
      locateAll();
      if (race.phase === 'lights') {
        for (let i = 0; i < nc; i++) { // more than 25 cm out of the slot before lights out
          const g = track.grid[slotOf[i]]; let d = locs[i].s - g.s; d -= L * Math.round(d / L);
          if (d > 0.25 && !state[i].penalty) { state[i].penalty = JUMP; events.push({ t: 'jump', car: i }); }
        }
      }
      if (racing) timing();
    }
    if (race.phase === 'lights') {
      lightTick++;
      if (lamps < 5 && lightTick * DT >= lamps + 1 - 1e-9) events.push({ t: 'lamp', count: ++lamps });
      if (lightTick >= goTick && tick % 16 === 0) { // the go lands on a timing tick; the hold is random anyway
        race.phase = 'racing'; events.push({ t: 'go' });
        for (let i = 0; i < nc; i++) { prevRaw[i] = raw[i]; state[i].progress = raw[i]; record(i); }
      }
    } else if (racing && raceTick % 16 === 0) for (let i = 0; i < nc; i++) if (!state[i].finished || race.time - state[i].finishTime < 1) record(i);
  };
  const record = (i: number) => { const c = cars[i]; recs[i].push(race.time, raw[i], c.x, c.y - P.h, c.z, c.yaw, Math.hypot(c.u, c.v), c.brk, aLat[i]); };

  // ---------------------------------------------------------------- views
  // Pose: root.position = pos, rotation order 'YXZ' = (pitch, yaw, roll); pitch + = nose down, roll + = left side up, latG + = left.
  // Suspension: with m = mean(wheelY), chassis sits at -m and wheel k at wheelRadius + wheelY[k] - m. Tyres then touch the ground exactly.
  const mid = (P.a - P.b) / 2;
  const fillViews = (f: number) => {
    for (let i = 0; i < nc; i++) {
      const c = cars[i], v = views[i], o = i * NP, g = 1 - f, m = (k: number, b: number) => prev[o + k] * g + b * f;
      const x = m(0, c.x), y = m(1, c.y), z = m(2, c.z), pt = m(4, c.pitch), rl = m(5, c.roll); let sum = 0;
      v.yaw = m(3, c.yaw);
      for (let k = 0; k < 4; k++) { const t = clamp(m(6 + k, c.comp[k]), -0.03, 0.09); v.wheelY[k] = t; sum += t / 4; v.wheelAngle[k] = spin[i * 4 + k] - c.w[k] * DT * g; }
      const sn = Math.sin(v.yaw), cs = Math.cos(v.yaw);
      // body plane height at mid-wheelbase plus mean travel = the ground under the car (or the tyres, when airborne)
      v.pos.set(x + sn * mid, y - P.h - pt * mid + sum, z + cs * mid);
      // car.ts keeps pitch and roll as slopes; convert to exact angles for Euler order YXZ
      v.pitch = Math.atan(pt); v.roll = Math.asin(rl / Math.sqrt(1 + rl * rl + pt * pt));
      v.speed = Math.hypot(c.u, c.v); v.vx = sn * c.u + cs * c.v; v.vz = cs * c.u - sn * c.v; v.steer = c.delta;
      for (let k = 0; k < 4; k++) { v.wheelUse[k] = c.use[k]; v.wheelSurf[k] = c.surf[k]; v.wheelOmega[k] = c.w[k]; v.wheelLoad[k] = c.N[k]; }
      v.rpm = c.rpm; v.gear = c.gear; v.throttle = c.thr; v.brake = c.brk; v.latG = aLat[i]; v.longG = aLong[i]; v.tow = c.tow; v.hit = hitMax[i]; hitMax[i] = 0;
    }
  };

  const race: Race = {
    phase: 'grid', time: 0, track, ground, options, cars, state, views, events, locs, autopilot: false,
    start() { if (started) return; started = true; race.phase = 'lights'; },
    step(frameDt, playerInput) {
      acc += clamp(Number.isFinite(frameDt) ? frameDt : 0, 0, 0.1);
      if (playerInput.shift) cars[0].input.shift = playerInput.shift;     // latch: a frame may contain no tick
      while (acc >= DT) { for (let i = 0; i < nc; i++) snap(i); advance(playerInput); acc -= DT; }
      fillViews(acc / DT);
    },
    resetCar,
    recording: id => recs[id].all(),
    bestLapPath: id => state[id]?.bestLap ? recs[id].slice(bestSpan[id].t0, bestSpan[id].t1, bestSpan[id].s0) : [],
    order: () => ord, sectorBests: () => best, allFinished: () => state.every(s => s.finished),
  };
  // settle the suspension on the grid so the first frame is already still
  for (let k = 0; k < 480; k++) for (let i = 0; i < nc; i++) { const c = cars[i]; c.input.brake = 0.45; c.revT = 0; c.step(ground, DT); }
  for (let i = 0; i < nc; i++) { spin.fill(0); snap(i); }
  locateAll(); fillViews(1);
  return race;
}
