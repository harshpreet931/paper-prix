// Racecraft. Chooses between the three lines, uses the tow, attacks, defends once, leaves room, and drives round trouble.
// Everything it decides reaches the car through Pilot, which has the same throttle, brake and stick as a player with a gamepad.
import type { Pace, Track } from '../contracts';
import type { Driver, Race } from '../race/race';
import type { Car, DriverInput } from '../sim/car';
import { eyesOf, type Eyes } from './eyes';
import { drag, driveCap, speedToStopIn, stopDist } from './grip';
import { CAST, PACES, PERSONALITIES, rung, type Hands, type Level, type Personality } from './people';
import { Pilot, profilesFor, type Lines } from './pilot';
import { prepareLines } from './practice';
import { roadOf } from './profile';
import { groundOf } from '../sim/surface';

/** Traffic manners, chosen by racing 17 circuits over several seeds. Times in s, distances in m. */
const KN = {
  hor: 4, hold: 0.7,                                        // planning horizon; least time between two changes of line
  tau: 0.07, tauA: 0.05,                                    // following time on top of the eyes' 0.1 s; how much of it an attacker gives up
  close: 7,                                                 // closing speed (m/s) above which only the path I am on now counts as clear
  pass: 18, change: 3.4,                                    // worth of getting by; cost of changing line
  gate: 1, drop: 0.5, safe: 0.22,                           // m/s over the new line's speed; speed over a blocked car's; room beyond a car's width
  form: 0.003,                                              // how much a third of a lap can go better or worse than usual
};
export interface DriverOpts { pace: Pace; personality: string; seed: number }
const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;
const CAR = 5.4, WIDE = 1.9, STEP = 0.2, MAXN = 8;

function rng(a: number) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

const roads = new WeakMap<Track, Lines>();
function linesOf(track: Track): Lines {
  const [, r, l] = track.lines; let set = false; for (let i = 0; i < track.n && !set; i += 7) if (r.off[i] !== 0 || l.off[i] !== 0) set = true;
  if (!set) prepareLines(track, groundOf(track), { practice: false }); // nobody ran the practice laps: draw the lines now and drive with a margin
  let q = roads.get(track); if (!q) roads.set(track, q = { track, road: roadOf(track) }); return q;
}

export function createDriver(track: Track, carIndex: number, opts: DriverOpts): Driver { return new Racer(track, carIndex, opts); }

/** What a driver is doing, for tests and the debug page. */
export interface Mind { lane: number; mood: 'race' | 'attack' | 'defend' | 'yield' | 'recover' | 'cool'; grip: number; vSafe: number; target: number }

export class Racer implements Driver {
  readonly who: Personality; readonly mind: Mind = { lane: 0, mood: 'race', grip: 1, vSafe: 0, target: 0 };
  readonly pilot: Pilot;
  private readonly L: number; private readonly att: number; private readonly sigma: number; private readonly grip: number; private readonly rand: () => number;
  private readonly lines: Lines; private tick: number; private lateProf: Float32Array[] | null = null;
  // near cars, refreshed every tick: id, gap along the road (+ ahead)
  private readonly id = new Int32Array(MAXN); private readonly ds = new Float64Array(MAXN); private near = 0;
  private readonly laneOf = new Int8Array(MAXN); private readonly res = new Float64Array(MAXN); private readonly simS = new Float64Array(MAXN); private readonly ratio = new Float64Array(MAXN);
  private swapped = -9; private moved = false; private inCorner = false; private bending = false; private err = 0; private readonly lv: Level; private lateBy = 0; private cool = 1; private form = 0; private stuck = 0; private reverse = 0;
  private readonly side = new Int8Array(MAXN); private readonly slack: number; private lastSec = -1;
  private gauss() { return Math.sqrt(-2 * Math.log(this.rand() + 1e-9)) * Math.cos(2 * Math.PI * this.rand()); }
  private sector(s: number) { const q = this.lines.track.sectors; return s < q[0] ? 0 : s < q[1] ? 1 : 2; }
  constructor(track: Track, readonly index: number, readonly opts: DriverOpts) {
    this.lines = linesOf(track); this.L = track.length; this.rand = rng(Math.imul(opts.seed | 0, 2654435761) ^ Math.imul(index + 1, 40503)); for (let i = 0; i < 4; i++) this.rand();
    const who = this.who = PERSONALITIES[opts.personality] ?? PERSONALITIES[CAST[index % CAST.length]], lv = this.lv = PACES[opts.pace] ?? PACES.pro, z = rung(index, opts.seed), mix = (k: keyof Hands) => lv.top[k] + (lv.tail[k] - lv.top[k]) * z;
    this.att = clamp(who.attack * lv.attack, 0, 1); this.sigma = who.error * lv.sigma; this.grip = Math.min(1, mix('grip') * who.pace * (1 + 0.008 * (2 * this.rand() - 1))); const feet = { brake: mix('brake'), drive: mix('drive'), nerve: mix('nerve') };
    this.pilot = new Pilot(this.lines, profilesFor(this.lines, this.grip, feet), this.grip, index); if (who.late) this.lateProf = profilesFor(this.lines, Math.min(1, this.grip * (1 + who.late)), feet);
    this.tick = index * 5; this.slack = (1 - who.launch) * 0.12 * this.rand(); this.mind.grip = this.grip;
  }

  update(self: Car, race: Race, dt: number): DriverInput {
    const me = this.index, p = this.pilot, loc = race.locs[me], st = race.state[me], eyes = eyesOf(race), L = this.L, m = this.mind; eyes.look(race);
    if (this.lateProf && st.lap > 1 && st.progress > race.options.laps * L * 0.66) { p.prof = this.lateProf; this.lateProf = null; }
    const s = loc.s, V = Math.hypot(self.u, self.v);
    // ---- who is around
    this.near = 0; for (let j = 0; j < race.cars.length; j++) if (j !== me) { let d = eyes.s[j] - s; d -= L * Math.round(d / L); if (d > -40 && d < 200 && this.near < MAXN && Math.abs(race.cars[j].y - self.y) < 12) { this.id[this.near] = j; this.ds[this.near++] = d; } }

    this.cool = st.finished ? Math.max(0.72, this.cool - dt * 0.07) : 1;
    if (this.near === 0) { p.dTo = 0; p.hurry = 1; p.vSafe = 1e9; p.lo = -99; p.hi = 99; }
    if (++this.tick % 12 === 0) this.plan(eyes, race, V, s);
    if (this.tick % 3 === 0) this.room(eyes, V, s);
    this.corner(V, s);
    p.scale = (1 + this.err) * this.cool * (1 + this.form); p.lateBy = this.lateBy;
    const out = p.drive(self, loc, dt); m.lane = p.lane; m.vSafe = p.vSafe; m.target = p.vt; if (st.finished) m.mood = 'cool';

    // ---- the getaway: a slower foot and a little wheelspin management for those who are not good at it
    if (race.time < 1.6 && st.progress < 60) { const t = race.time - 0.2 - this.slack; out.throttle = Math.min(out.throttle, t < 0 ? 0 : clamp(0.55 + 0.35 * this.who.launch + t * 0.5, 0, 1)); }
    // ---- against something solid: back off and try again
    this.stuck = V < 1.6 && race.time > 4 ? this.stuck + dt : 0;
    if (this.stuck > 1.1) { this.reverse = 1.7; this.stuck = 0; }
    if (this.reverse > 0) { this.reverse -= dt; m.mood = 'recover'; let clear = true; for (let i = 0; i < this.near; i++) if (this.ds[i] < 0 && this.ds[i] > -9) clear = false; if (clear) { out.throttle = 0; out.brake = 1; } }
    return out;
  }

  /** Where car j will be across the road when it reaches distance s2, t seconds from now. */
  private where(e: Eyes, j: number, lane: number, res: number, s2: number, t: number) {
    const calm = this.pilot.off(lane, s2) + res * Math.exp(-t / 1.6), k = e.odd[j]; if (k <= 0) return calm;
    return calm * (1 - k) + k * (e.n[j] + clamp(e.nd[j] * Math.min(t, 0.5), -2, 2));
  }
  /** Which line is that car on? */
  private read(e: Eyes) {
    const p = this.pilot;
    for (let i = 0; i < this.near; i++) { const j = this.id[i], s = e.s[j]; let b = 0, r = 1e9; for (let l = 0; l < 3; l++) { const q = e.n[j] - p.off(l, s), w = Math.abs(q) + (l ? 0.3 : 0); if (w < Math.abs(r)) { r = q; b = l; } } this.laneOf[i] = b; this.res[i] = e.n[j] - p.off(b, s); }
  }

  /** Thirty to forty times a second: keep a car's width from everyone, and never arrive faster than can be stopped. */
  private room(e: Eyes, V: number, s: number) {
    const p = this.pilot, hw = p.at(this.lines.track.halfW, s), edge = hw - 1.15; this.read(e);
    let lo = -99, hi = 99, L0 = -99, H0 = 99, vs = 1e9, va = 0, urgent = 1, bias = 0, seenLead = false; const mine = p.n, oBack = p.off(p.lane, s + V * 0.35), oSide = p.off(p.lane, s + V * 0.25); // lo..hi: allowed shift from the lane, each limit taken where it applies
    for (let i = 0; i < this.near; i++) {
      const j = this.id[i], d = this.ds[i], vo = e.v[j], no = e.n[j], odd = e.odd[j], close = V - vo, gap = Math.abs(d) - CAR;
      const wide = Math.abs(no) > hw + 2.2; let back = no;         // off in the gravel: in nobody's way, unless it is about to come back on
      if (wide) { back = no + clamp(e.nd[j], -9, 9) * clamp(close > 0.5 ? gap / close : 0, 0, 1.8); if (Math.abs(back) > hw + 1.4 && back * no > 0) continue; back = clamp(back, -edge, edge); }
      const dn = mine - no, beside = gap < 0.9, need = WIDE + 0.62 + 0.75 * odd + clamp(Math.abs(close) * 0.012, 0, 0.6);
      if (d < -CAR - 0.9) { // behind: only matters if it will be alongside in a moment
        if (close < -2 && gap / -close < 0.7 && Math.abs(dn) > 1.5) { if (dn > 0) lo = Math.max(lo, Math.min(edge, no + need - 0.3) - oBack); else hi = Math.min(hi, Math.max(-edge, no - need + 0.3) - oBack); }
        continue;
      }
      if (beside) {
        const side = Math.abs(dn) > 0.25 ? Math.sign(dn) : p.lane === 1 ? 1 : p.lane === 2 ? -1 : 1, nx = no + clamp(e.nd[j], -2.5, 2.5) * 0.25;
        if (side > 0) { lo = Math.max(lo, Math.min(edge, Math.min(nx, no + 1) + need) - oSide); L0 = Math.max(L0, Math.min(edge, no + WIDE + 0.4)); } else { hi = Math.min(hi, Math.max(-edge, Math.max(nx, no - 1) - need) - oSide); H0 = Math.min(H0, Math.max(-edge, no - WIDE - 0.4)); }
        if (Math.abs(dn) < need) urgent = Math.max(urgent, 1.6);
        if (d > 0.4 && Math.abs(dn) < WIDE + 0.45) vs = Math.min(vs, vo - (Math.abs(dn) < WIDE + 0.12 ? 1.6 : 0.3) - d * 0.12); // the car behind gives way
        continue;
      }
      // ahead
      const tt = close > 0.5 ? gap / close : 9, tc = Math.min(tt, 2.2), slowOne = vo < 0.6 * V || odd > 0.6 && close > 4, sc = s + (slowOne ? Math.min(d + vo * Math.min(tt, 3), 260) : V * Math.min(tc, 1.6) + CAR * 0.5);
      const myOff = p.off(p.lane, sc), calm = p.off(this.laneOf[i], sc) + this.res[i] * Math.exp(-tc / 1.6 * clamp(vo / 40, 0, 1)), stay = no + clamp(e.nd[j] * Math.min(tc, 0.5), -2, 2); // he follows the road, or he holds his place: plan for both
      const wild = slowOne || close > KN.close ? 1 : clamp(odd * 2, 0, 1), n1 = wide ? back : vo < 3 ? stay : calm, n2 = wide ? clamp(no, -edge, edge) : calm + (stay - calm) * wild, mid = (n1 + n2) / 2, half = Math.min(1.6, Math.abs(n1 - n2) / 2), nThen = wide ? mid : calm * (1 - odd) + mid * odd;
      let side = Math.sign(myOff + p.dTo - nThen) || 1;
      if (slowOne) { // choose a side of an obstacle once and stay with it, unless that door closes
        const free = (q: number) => edge - Math.abs(nThen + q * (need + half)); let q = this.side[j]; const path = myOff + p.d - nThen;
        if (!q) q = Math.abs(path) > 1 && free(Math.sign(path)) > -0.1 ? Math.sign(path) : free(1) > free(-1) ? 1 : -1; if (free(q) < -0.8 && free(-q) > 0.2) q = -q; this.side[j] = side = q;
      } else this.side[j] = 0;
      if (tt < 2.6 || (vo < 12 && gap < 190)) { // going past: which way, and is there room that way?
        const keep = need + half, want = nThen + side * keep; if (!slowOne && Math.abs(want) > edge + 0.15) side = -side;
        if (vo < 0.45 * V || Math.abs(myOff - nThen) > 0.9) {
          if (side > 0) lo = Math.max(lo, Math.min(edge, nThen + keep) - myOff); else hi = Math.min(hi, Math.max(-edge, nThen - keep) - myOff);
          const miss = Math.max(0, need - Math.abs(mine - nThen)); if (miss > 0 && tt < 2.6) urgent = Math.max(urgent, clamp(0.6 + miss / Math.max(0.2, tt) * 0.55, 1, 2.4));
        }
      }
      // will the paths still cross when I get there? if so, keep the distance that lets me stop when they do.
      // Behind another racing car a move that is under way counts as done; behind anything slow or strange only the path I am on now counts.
      const mineThen = clamp(myOff + p.d + (p.dTo - p.d) * Math.min(1, tc * 0.75), -edge, edge), path = clamp(myOff + p.d, -edge, edge), now = Math.min(Math.abs(path - n1), Math.abs(path - n2)), strict = close > KN.close || odd > 0.35;
      const apart = Math.min(Math.abs(mineThen - n1), Math.abs(mineThen - n2), strict ? now + 0.3 : 9, tt < 1.1 || gap < 2 ? Math.abs(dn) + Math.max(0, tt - 0.35) * 2.2 : 9), safe = WIDE + KN.safe + 0.5 * odd;
      if (apart < safe) {
        const tau = KN.tau - KN.tauA * this.att + 0.16 * odd, room = (stopDist(vo) * (strict ? 0.9 : 1) + gap - (strict ? 1.7 : 0.9) - 0.8 * odd - V * (strict ? tau + 0.04 : tau)) * (strict ? 0.88 - 0.26 * p.lat * p.lat : 1); let v = speedToStopIn(room);
        if (V < 14) v = Math.min(v, Math.max(vo + (gap - 2.2) * 0.9, 0)); if (v < vs) { vs = v; va = 0.9 * Math.min(0, e.a[j]); if (strict && close > 0) va = Math.min(va, -Math.min(45, 0.45 * (V * V - vo * vo) / Math.max(1.5, gap - 1.5 + stopDist(vo) * 0.3)));  }
      }
      if (!seenLead && gap > 7 && gap < 75 && vo > 38 && odd < 0.3) { seenLead = true; // a straight, and a car to follow: sit in the hole it makes in the air
        const st = this.straight(s, V * 1.2 + V * V / 60); if (st > 0.5) bias = (clamp(nThen, 1.6 - edge, edge - 1.6) - myOff) * st * clamp((gap - 6) / 8, 0, 1); }
    }
    if (lo > hi) lo = hi = (lo + hi) / 2;
    p.dTo = clamp(bias, lo, hi); p.hurry = urgent; if (L0 > H0) L0 = H0 = (L0 + H0) / 2; p.lo = L0; p.hi = H0; p.aSafe = va;
    p.vSafe = vs > 1e8 && p.vSafe > V + 8 ? 1e9 : Math.min(vs, p.vSafe + 0.6); // caution fades over a few tenths instead of flickering
  }
  /** 1 when the road ahead is straight for this many metres, fading to 0 in a bend. */
  private straight(s: number, d: number) { const p = this.pilot, k = this.lines.track.lines[0].k; let q = 0; for (let x = 0; x <= d; x += 12) q = Math.max(q, Math.abs(p.at(k, s + x))); return clamp((0.0032 - q) / 0.0016, 0, 1); }
  /** Direction (1 right, -1 left) of the next real corner within `reach` metres, else 0. */
  private nextCorner(s: number, reach: number) { const p = this.pilot, k = this.lines.track.lines[0].k; for (let x = 10; x < reach; x += 7) { const q = p.at(k, s + x); if (q > 0.0075 || q < -0.0075) return Math.sign(q); } return 0; }

  /** Ten times a second: play each line forward four seconds against everyone nearby and take the best. */
  private plan(e: Eyes, race: Race, V: number, s: number) {
    const p = this.pilot, m = this.mind, T = race.time, st = race.state[this.index], pr0 = p.prof[0]; if (m.mood !== 'cool') m.mood = 'race';
    const turn = this.nextCorner(s, 130 + V * 2);
    if (T < 1.3) { if (p.lane === 0) { const l = p.n > 0 ? 1 : 2; p.setLane(l); } this.swapped = T; return; }
    if (!this.near && !st.finished) { if (p.lane && T - this.swapped > 0.5 && V < p.at(p.prof[0], s) + 1 && p.canTake(0)) { p.setLane(0); this.swapped = T; } return; }
    if (T - this.swapped < KN.hold || p.vSafe < V - 5) return; // braking hard for someone: this is not the moment
    this.read(e); const att = this.att, L = this.L;
    let threat = false, along = false, lapped = false;
    for (let i = 0; i < this.near; i++) { const j = this.id[i], d = this.ds[i]; if (Math.abs(d) < 6.6) along = true; if (d < -5 && d > -Math.max(24, V * 0.48) && e.v[j] > V - 1.5) { threat = true; if (race.state[j].progress > st.progress + L * 0.5) lapped = true; } this.ratio[i] = clamp(e.v[j] / Math.max(5, p.at(pr0, e.s[j])), 0, 1.06); }
    let best = -1e9, pick = p.lane, why: Mind['mood'] = 'race';
    for (let l = 0; l < 3; l++) {
      const d0 = p.off(p.lane, s) + p.d - p.off(l, s);
      if (l !== p.lane) {
        if (V > p.at(p.prof[l], s + 4) + KN.gate || V > p.at(p.prof[l], s + V * 0.5) + (V > 30 ? 6 : 4)) continue; // could not slow down for that line any more
        if (!p.canTake(l)) continue;
        let shut = false; const goal = p.off(l, s + V * 0.6); for (let i = 0; i < this.near && !shut; i++) { const d = this.ds[i], j = this.id[i], cl = e.v[j] - V, reach = d < 0 ? 6.8 + Math.max(0, cl) * 0.9 : 6.3 + Math.max(0, -cl) * 0.25; if (Math.abs(d) < reach) { const no = e.n[j], a = p.n - no, b = goal - no; if (a * b < 0 || Math.abs(b) < 2.3 && Math.abs(b) < Math.abs(a)) shut = true; } }
        if (shut) continue;
      }
      const move = (0.5 + 0.34 * Math.abs(d0)) * (1 + 1.4 * p.lat); let x = s, v = V, U = 0, passes = 0; for (let i = 0; i < this.near; i++) this.simS[i] = s + this.ds[i];
      for (let t = STEP; t <= KN.hor; t += STEP) {
        const vp = p.at(p.prof[l], x); let tow = 0; const u = clamp(t / move, 0, 1), n = p.off(l, x) + d0 * (1 - u * u * (3 - 2 * u));
        for (let i = 0; i < this.near; i++) { const g = this.simS[i] - x - CAR; if (g > 0 && g < 40 && v > 35 && Math.abs(n - e.n[this.id[i]]) < 1.4) tow = Math.max(tow, 0.24 * Math.exp(-g / 32)); }
        v = Math.min(vp, v + Math.max(0.5, driveCap(v, 0.95) + tow * drag(v)) * STEP); let nx = x + v * STEP;
        for (let i = 0; i < this.near; i++) {
          const j = this.id[i], so = this.simS[i], vo = p.at(pr0, so) * this.ratio[i], sn = so + vo * STEP; this.simS[i] = sn; const dx = sn - nx; if (dx > 12 || dx < -9) continue;
          const no = this.where(e, j, this.laneOf[i], this.res[i], sn, t), dn = Math.abs(n - no), w = 2.35 + 0.6 * e.odd[j]; if (dn >= w) continue;
          if (this.ds[i] > 5.6 && x <= so - 4) { const lim = sn - 6.8; if (nx > lim) { nx = Math.max(x, lim); v = Math.min(v, vo + KN.drop); } } else if (Math.abs(dx) < 7) U -= (9 - 5 * att) * Math.exp(-t / 2) * (w + 0.2 - dn) * (1 + e.odd[j]);
        }
        x = nx;
      }
      U += x - s;
      for (let i = 0; i < this.near; i++) if (this.ds[i] > 5 && this.ds[i] < 60) { const g = this.simS[i] - x; if (g < 12) { U += (4 + KN.pass * att) * clamp((12 - g) / 18, 0, 1) * (lapped ? 0.3 : 1); if (g < -3) passes++; } }
      if (l !== p.lane) U -= KN.change * (1 - 0.7 * att); if (l === 0) U += st.finished ? -6 : 1.2; if (lapped && l === 0) U -= 2.5;
      // defending: a car close behind, a corner coming, nobody alongside yet, and only one move
      let cover = false; if (threat && !along && !lapped && !st.finished && turn !== 0 && l === (turn > 0 ? 1 : 2) && (!this.moved || p.lane === l)) { cover = true; U += 9 * this.who.defend; }
      if (U > best) { best = U; pick = l; why = cover && l !== 0 ? 'defend' : passes && l !== 0 ? 'attack' : 'race'; }
    }
    if (pick !== p.lane) { if (threat && !along) this.moved = true; p.setLane(pick); this.swapped = T; }
    if (m.mood !== 'cool') m.mood = lapped ? 'yield' : why;
  }

  /** One draw per corner: most are a shade early, a few a shade fast, and now and then one goes wrong. */
  private corner(V: number, s: number) {
    if (this.tick % 6) return; const bend = Math.abs(this.pilot.at(this.lines.track.lines[0].k, s)) > 0.0075; if (this.bending && !bend) this.moved = false; this.bending = bend; // a new straight, a new move
    const sec = this.sector(s); if (sec !== this.lastSec) { this.lastSec = sec; this.form = clamp(this.gauss() * KN.form * (0.5 + 0.5 * this.who.error), -0.008, 0.006); } // some thirds of a lap simply go better than others
    const c = this.nextCorner(s, 30 + V * 1.1) !== 0;
    if (c && !this.inCorner) {
      const g = this.gauss(); this.err = clamp(g * this.sigma, -0.08, 0.012); this.lateBy = 0;
      if (this.rand() < this.lv.miss * this.who.error) { // a corner got wrong: too late on the brakes with nobody near, otherwise a loss of nerve
        let alone = this.rand() < 0.5; for (let i = 0; i < this.near; i++) if (Math.abs(this.ds[i]) < 26) alone = false; if (alone) this.lateBy = clamp(V * 0.055, 1, 4.5); else this.err = -0.06 - 0.06 * this.rand();
      }
    }
    if (!c && this.inCorner) { this.lateBy = 0; this.err = Math.min(this.err, 0); }
    this.inCorner = c;
  }
}

/** The usual grid: seven different people at one pace level. Pass the result straight to createRace. */
export function createField(track: Track, o: { pace: Pace; seed: number }): (carIndex: number) => Driver {
  return i => createDriver(track, i, { pace: o.pace, personality: CAST[i % CAST.length], seed: o.seed });
}
