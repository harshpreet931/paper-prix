// Simulated people on a keyboard, from clumsy to expert, racing the real field. Answers "where would a person like this finish?".
//   npx esbuild dev/ai.humans.ts --bundle --platform=node --format=esm --outfile=<tmp>/humans.mjs
//   AI_LIB=humans node <tmp>/humans.mjs shard=0/6 pace=club,pro who=first,player help=on seeds=2 tracks=all    (one JSON line per race)
import { createField, PACES, prepareLines } from '../src/ai/index';
import { brakeHelp } from '../src/input/brakeHelp';
import { createRace, START, type Race } from '../src/race/index';
import { groundOf, type DriverInput } from '../src/sim/index';
import { PRESETS } from '../src/track/index';
import type { Pace, Track } from '../src/contracts';
import { circuits, touching } from './ai.race';

export interface Skill {
  lag: number;       // s from seeing to pressing
  sense: number;     // 0..1 how much of that lag is made up by looking ahead
  look: number;      // s of road looked down
  hz: number;        // key decisions per second
  line: number;      // 0 = follows the middle of the road, 1 = racing line
  wander: number;    // m, slow drift about the intended path
  slips: number;     // wrong or late keys per minute
  trust: number;     // share of the ideal line's speed aimed for when braking alone
  judge: number;     // s, spread of braking points when braking alone; also spread of corner speed
  lift: number;      // demand (share of grip) at which the throttle is let go; big = never lifts
  go: number;        // s from lights out to throttle
  eyes: number;      // s of warning taken about cars ahead
}
/** first = someone who has never played. player = plays racing games now and then. */
export const PEOPLE = {
  clumsy: { lag: 0.24, sense: 0.85, look: 0.52, hz: 8, line: 0.15, wander: 1.3, slips: 7, trust: 0.76, judge: 0.26, lift: 0.95, go: 0.9, eyes: 0.35 },
  first: { lag: 0.2, sense: 0.9, look: 0.48, hz: 10, line: 0.4, wander: 0.9, slips: 4, trust: 0.82, judge: 0.18, lift: 1.05, go: 0.6, eyes: 0.5 },
  player: { lag: 0.17, sense: 0.93, look: 0.46, hz: 12, line: 0.7, wander: 0.6, slips: 1.5, trust: 0.88, judge: 0.12, lift: 1.2, go: 0.4, eyes: 0.7 },
  skilled: { lag: 0.13, sense: 0.95, look: 0.44, hz: 15, line: 0.9, wander: 0.35, slips: 0.4, trust: 0.94, judge: 0.07, lift: 1.4, go: 0.28, eyes: 0.8 },
  expert: { lag: 0.1, sense: 1, look: 0.42, hz: 20, line: 1, wander: 0.2, slips: 0, trust: 0.98, judge: 0.03, lift: 1.8, go: 0.2, eyes: 0.9 },
} satisfies Record<string, Skill>;
export type Who = keyof typeof PEOPLE;

const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;
function rng(a: number) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const OWN = 9;                                              // numbers of my own in each remembered moment; then gap, offset, speed per rival

/** Call once per 1/60 s. Sees the race late, decides a few times a second, and can only press keys. */
export function human(track: Track, k: Skill, help: boolean, seed: number) {
  const r = rng(seed * 7919 + 13), gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r()), line = track.lines[0], n = track.n, L = track.length;
  const out: DriverInput = { throttle: 0, brake: 0, steer: 0, device: 'keys', shift: 0 }, hist: number[][] = [], back = Math.round(k.lag * 60);
  const at = (a: Float32Array, s: number) => { const u = ((s / track.ds) % n + n) % n, i = Math.floor(u) % n, f = u - Math.floor(u); return a[i] + (a[(i + 1) % n] - a[i]) * f; };
  let f = 0, key = 0, gas = 0, stop = 0, drift = 0, slip = 0, slipKey = 0, nextThink = 0, late = 0, brave = 1, inBend = false, idle = 0, side = 0;
  function think(race: Race, h: number[]) {
    const v = h[3], t = k.lag * k.sense, yaw = h[2] + h[7] * t, cs = yaw + h[8] - h[7] * t / 2, x = h[0] + Math.sin(cs) * v * t, z = h[1] + Math.cos(cs) * v * t, s = h[5] + v * t;
    // traffic: pick a side of a slower car, lift if there is no time, brake if it matters
    let lift = false, brake = false, dodge = 0;
    for (let j = OWN; j < h.length; j += 3) {
      const d = h[j], dn = h[6] - h[j + 1], close = v - h[j + 2], w = Math.abs(dn);
      if (d > -4.8 && d < 5.6 && w < 3.4) { dodge = (Math.sign(dn) || 1) * (3.4 - w); if (d > 1 && w < 2) lift = true; }
      else if (d >= 5.6 && d < 13.6 + Math.max(0, close) * 2.2 && w < 2.4 && close > -1.5) {
        if (!side) side = h[j + 1] > 0 ? -1 : 1; dodge = side * (2.7 - w * (Math.sign(dn) === side ? 1 : 0));
        if (close > 0 && (d - 5.6) / close < k.eyes) { lift = true; if (close > 4) brake = true; }
      }
    }
    if (!dodge) side = 0;
    // steering: aim at a point down the road, press until it turns enough, let go when it turns too much
    const reach = clamp(v * k.look, 9, 75), hw = at(track.halfW, s + reach) - 1.2, off = clamp(at(line.off, s + reach) * k.line + drift + dodge, -hw, hw), u = ((s + reach) / track.ds % n + n) % n, i = Math.floor(u) % n, rest = (u - Math.floor(u)) * track.ds;
    const dx = track.x[i] + track.tx[i] * rest - track.tz[i] * off - x, dz = track.z[i] + track.tz[i] * rest + track.tx[i] * off - z, q = dx * Math.cos(yaw) - dz * Math.sin(yaw), want = 2 * q / (dx * dx + dz * dz) * v * v / Math.max(15, 9.81 * (1.9 + v * v / 2300));
    const st = h[4] + (key - h[4]) * Math.min(1, t * 4), e = want - st; key = Math.abs(want) < 0.06 && Math.abs(st) < 0.1 || Math.abs(e) < 0.08 ? 0 : Math.sign(e) === Math.sign(want) ? Math.sign(want) : 0;
    // pedals: with help most people hold the throttle all lap; without it they judge every corner themselves
    const bend = Math.abs(at(line.k, s + v * 1.4)) > 0.0075; if (bend && !inBend) { late = gauss() * k.judge; brave = 1 + clamp(gauss() * k.judge * 0.25, -0.1, 0.1); } inBend = bend;
    const wide = Math.abs(h[6]) > at(track.halfW, h[5]) + 0.5, hot = Math.abs(want) > k.lift && v > 14 && v > 0.88 * at(line.v, s);
    if (help) { gas = hot || lift || wide && v > 22 ? 0 : 1; stop = brake ? 1 : 0; }
    else { const tv = wide ? 18 : Math.min(at(line.v, s + v * (0.1 - late)), at(line.v, s) * 1.02) * k.trust * brave; gas = v < tv && !hot && !lift ? 1 : 0; stop = v > tv + 1.5 || brake ? 1 : 0; }
    void race;
  }
  const me = { resets: 0,
    update(race: Race): DriverInput {
      const c = race.cars[0], l = race.locs[0], racing = race.phase === 'racing', dt = 1 / 60, V = Math.hypot(c.u, c.v), awake = racing && race.time > k.go; f++;
      const row = [c.x, c.z, c.yaw, V, c.st, l.s, l.n, c.r, c.u > 1 ? Math.atan2(c.v, c.u) : 0]; for (let j = 1; j < race.cars.length; j++) { let d = race.locs[j].s - l.s; d -= L * Math.round(d / L); row.push(d, race.locs[j].n, race.cars[j].speed()); }
      hist.push(row); if (hist.length > back + 1) hist.shift();
      drift += -drift / 1.8 * dt + k.wander * Math.sqrt(2 * dt / 1.8) * gauss();
      if (slip > 0) slip -= dt; else if (V > 15 && r() < k.slips / 60 * dt) { slip = 0.12 + 0.2 * r(); slipKey = r() < 0.5 ? -key || (r() < 0.5 ? 1 : -1) : 0; }   // the other arrow, or none
      if (awake && f >= nextThink) { nextThink = f + Math.max(1, Math.round(60 / k.hz * (0.8 + 0.4 * r()))); think(race, hist[0]); }
      out.steer = awake ? slip > 0 ? slipKey : key : 0; out.throttle = awake ? gas : 0; out.brake = awake ? stop : 0;
      if (help && racing) brakeHelp(track, l, V, c.yaw, out);
      idle = racing && race.time > 6 && (V < 2 || race.state[0].wrongWay) ? idle + dt : 0; if (idle > 2.5) { race.resetCar(0); me.resets++; idle = 0; hist.length = 0; key = 0; }
      return out;
    } };
  return me;
}

export interface Score { track: string; pace: Pace; who: Who; help: boolean; seed: number; pos: number; gap: number; best: number; ideal: number; off: number; resets: number; hits: number; hard: number; rr: number; passes: number; made: number; spread: number; time: number }
/** One race. hits = contacts with the person, hard = knocks above 2.5 m/s, walls included, rr = contacts between rivals, passes = between rivals, made = by the person, spread = slowest best lap over fastest. */
export function play(track: Track, id: string, pace: Pace, who: Who, help: boolean, seed: number, laps = 3, grid?: number[]): Score {
  const race = createRace(track, { laps, rivals: 7, pace, seed, ...(grid ? { grid } : {}) }, createField(track, { pace, seed: (seed + 1) * 7 + track.seed % 1000 })), me = human(track, PEOPLE[who], help, seed * 31 + id.length), last = new Map<number, number>();
  let off = 0, hits = 0, hard = 0, rr = 0, passes = 0, made = 0; race.start();
  while (race.phase !== 'finished' && race.time < 900) {
    race.step(1 / 60, me.update(race)); if (race.state[0].offTrack) off += 1 / 60;
    for (const e of race.events) if (e.t === 'pass' && race.time > 8) { if (e.car && e.other) passes++; else if (!e.car) made++; } else if (e.t === 'hit' && !e.car && e.force > 2.5) hard++; race.events.length = 0;
    for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (touching(race.cars[i], race.cars[j])) { const q = i * 8 + j; if (race.time - (last.get(q) ?? -9) > 1) { if (i) rr++; else hits++; } last.set(q, race.time); }
  }
  let ideal = 0, lo = 1e9, hi = 0; for (let i = 0; i < track.n; i++) ideal += track.ds / track.lines[0].v[i]; for (const s of race.state.slice(1)) if (s.bestLap) { lo = Math.min(lo, s.bestLap); hi = Math.max(hi, s.bestLap); }
  const p = race.state[0], a = race.state[race.order()[0]];
  return { track: id, pace, who, help, seed, pos: p.pos, gap: p.pos === 1 ? 0 : p.finishTime + p.penalty - a.finishTime - a.penalty, best: p.bestLap, ideal, off, resets: me.resets, hits, hard, rr, passes, made, spread: hi / lo, time: race.time };
}
export const FIELD = [...PRESETS.map(p => p.id as string), 'figureEight', 'nearSquare', 'spiral', 'jagged', 'longThin', 'openArc', 'curls', 'circuitLike', 'star', 'tripleCross'];

const proc = (globalThis as unknown as { process?: { env: Record<string, string | undefined>; argv: string[] } }).process;
if (proc && !proc.env.VITEST && proc.env.AI_LIB === 'humans') {
  const a: Record<string, string> = Object.fromEntries(proc.argv.slice(2).map(x => x.split('='))), [sh, of] = (a.shard ?? '0/1').split('/').map(Number), list = (k: string, d: string[]) => a[k] && a[k] !== 'all' ? a[k].split(',') : d, all = circuits(), from = +(a.from ?? 1);
  if (a.start) Object.assign(START, JSON.parse(a.start));
  if (a.tune) for (const [p, v] of Object.entries(JSON.parse(a.tune))) Object.assign(PACES[p as Pace], v);
  list('tracks', FIELD).forEach((id, q) => {
    if (q % of !== sh) return; const t = all[id](); prepareLines(t, groundOf(t));
    for (const pace of list('pace', ['club', 'pro', 'ace'])) for (const who of list('who', Object.keys(PEOPLE))) for (const help of list('help', ['on', 'off'])) for (let s = from; s < from + +(a.seeds ?? 1); s++) console.log(JSON.stringify(play(t, id, pace as Pace, who as Who, help === 'on', s, +(a.laps ?? 3))));
  });
}
