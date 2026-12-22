// Scripted players for testing the rivals: a keys-only driver, and four kinds of nuisance.
// npx vite-node dev/ai.player.ts [track filter|all] [seeds] [-v]
import { createField, prepareLines } from '../src/ai/index';
import { Pilot, profilesFor } from '../src/ai/pilot';
import { roadOf } from '../src/ai/profile';
import { createRace, type Race } from '../src/race/index';
import { Car, groundOf, type DriverInput } from '../src/sim/index';
import type { Pace, Track } from '../src/contracts';
import { circuits, touching } from './ai.race';

export type Player = (race: Race, dt: number) => DriverInput;
export const BOT = { la0: 6, la: 0.2, dead: 0.0035, width: 0.7 };
/** Someone on a keyboard: every control fully on or fully off, decisions at 30 Hz, a tenth of a second behind, aiming at a point down the road. */
export function keysBot(track: Track, share = 0.9): Player {
  const p = new Pilot({ track, road: roadOf(track) }, [], 1), prof = profilesFor({ track, road: roadOf(track) }, 1)[0], line = track.lines[0], o: DriverInput = { throttle: 0, brake: 0, steer: 0, device: 'keys', shift: 0 }; let k = 0;
  return race => {
    const c = race.cars[0], l = race.locs[0]; if (k++ % 4) return o; const v = c.speed(), V = Math.max(6, v), la = BOT.la0 + BOT.la * V, s2 = l.s + la, out = Math.abs(l.n) > p.at(track.halfW, l.s) + 0.5;
    let h = 0; for (let x = 0; x < la; x += 3) h += p.at(track.k, l.s + x) * Math.min(3, la - x) * (la - x - Math.min(3, la - x) / 2); // how far the road swings right by then
    const side = p.at(line.off, s2) * BOT.width - l.n + h, dev = Math.atan2(Math.sin(c.yaw - l.heading), Math.cos(c.yaw - l.heading)), lat = side * Math.cos(dev) + la * Math.sin(dev), need = -2 * lat / (la * la), e = need - c.r / V; // left +
    o.steer = e > BOT.dead ? 1 : e < -BOT.dead ? -1 : 0; const tv = out ? 16 : share * Math.min(p.at(prof, l.s + V * 0.12), 200); o.throttle = v < tv ? 1 : 0; o.brake = v > tv + 1.2 ? 1 : 0; return o;
  };
}
export type Trouble = 'weave' | 'brakeTest' | 'parked' | 'crawl' | 'lost';
/** Drives round quite sensibly, except for one thing. */
export function troublemaker(track: Track, kind: Trouble): Player {
  const lines = { track, road: roadOf(track) }, p = new Pilot(lines, profilesFor(lines, 0.86), 0.86), at = track.length * 0.45; let parked = false;
  return (race, dt) => {
    const T = race.time, c = race.cars[0], l = race.locs[0]; p.dTo = 0; p.vSafe = 1e9; p.hurry = 1;
    if (kind === 'weave') { const e = p.at(track.halfW, l.s) - 1.6; p.dTo = (Math.floor(T / 0.9) % 2 ? 1 : -1) * Math.min(3.2, e) - 0; p.hurry = 2; p.scale = 0.9; }
    if (kind === 'crawl') p.vSafe = 14;
    const o = p.drive(c, l, dt);
    if (kind === 'brakeTest' && T > 6 && T % 7 < 1.3) { o.throttle = 0; o.brake = 1; }
    if (kind === 'parked') { if (!parked && race.state[0].lap >= 1 && l.s > at && l.s < at + 200) parked = true; if (parked) { o.throttle = 0; o.brake = c.u > 1.5 ? 0.8 : 0; if (c.u <= 1.5) { c.u = c.v = c.r = 0; } } }
    if (kind === 'lost' && T > 5) { const q = T % 9; if (q < 2.2) { o.steer = Math.sin(T * 5); o.throttle = 1; o.brake = 0; } else if (q < 3.6) { o.brake = 1; o.throttle = 0; o.steer = 0.4; } }
    return o;
  };
}
export interface Encounter { T: number; car: number; closing: number; rear: boolean; v0: number; v1: number; s: number }
/** Runs a race with a scripted player. Every new contact between the player and a rival is listed with the speed at which the two closed. */
export function meet(track: Track, player: Player, o: { pace: Pace; seed: number; time: number; grid?: number[]; laps?: number }) {
  const race = createRace(track, { laps: o.laps ?? 20, rivals: 7, pace: o.pace, seed: o.seed, ...(o.grid ? { grid: o.grid } : {}) }, createField(track, o)), list: Encounter[] = [], last = new Float64Array(8).fill(-9), vx = new Float64Array(8), vz = new Float64Array(8); race.start();
  for (let g = 0; g < o.time * 120 && !race.allFinished(); g++) {
    for (let i = 0; i < 8; i++) { const c = race.cars[i]; vx[i] = c.u * Math.sin(c.yaw) + c.v * Math.cos(c.yaw); vz[i] = c.u * Math.cos(c.yaw) - c.v * Math.sin(c.yaw); }
    race.step(1 / 120, player(race, 1 / 120)); race.events.length = 0; const a = race.cars[0];
    for (let j = 1; j < 8; j++) { const b = race.cars[j]; if (!touching(a, b, 0.04)) continue; if (race.time - last[j] > 1) { const dx = a.x - b.x, dz = a.z - b.z, q = Math.hypot(dx, dz), h = race.locs[0].heading; list.push({ T: race.time, car: j, closing: ((vx[j] - vx[0]) * dx + (vz[j] - vz[0]) * dz) / q, rear: dx * Math.sin(h) + dz * Math.cos(h) > 1.5, v0: Math.hypot(vx[0], vz[0]), v1: Math.hypot(vx[j], vz[j]), s: race.locs[0].s }); } last[j] = race.time; }
  }
  return { race, list };
}
const proc = (globalThis as unknown as { process: { env: Record<string, string | undefined>; argv: string[] } }).process ?? { env: { AI_LIB: 'page' }, argv: [] }; // absent in the browser
if (!proc.env.VITEST && proc.env.AI_LIB === 'player') {
  const a = proc.argv.slice(2).filter(x => x !== '-v'), f = a[0] && a[0] !== 'all' ? a[0].split(',') : null, seeds = +(a[1] ?? 1), all = circuits(), sum: Record<string, number[]> = {};
  for (const n in all) { if (f && !f.some(q => n.includes(q))) continue; const t = all[n](); prepareLines(t, groundOf(t)); let row = n.padEnd(14);
    for (const kind of ['weave', 'brakeTest', 'parked', 'crawl', 'lost'] as Trouble[]) { const s = sum[kind] ??= [0, 0, 0, 0, 0]; let cnt = 0, worst = 0, bad = 0, by = 0, laps = 0; const lines: string[] = [];
      for (let sd = 1; sd <= seeds; sd++) { const { list, race } = meet(t, troublemaker(t, kind), { pace: 'pro', seed: sd, time: 150, grid: [0, 1, 2, 3, 4, 5, 6, 7] }); const p0 = race.state[0].progress; laps += race.state.slice(1).reduce((q, x) => q + x.progress / t.length, 0); by += race.state.slice(1).filter(x => x.progress > p0).length;
        for (const e of list) { cnt++; if (e.rear) { worst = Math.max(worst, e.closing); if (e.closing > 5) bad++; } lines.push(`   ${kind} ${sd} ${e.T.toFixed(1)}s car ${e.car} closing ${e.closing.toFixed(1)} ${e.rear ? 'from behind' : 'side/front'} v0 ${e.v0.toFixed(0)} v1 ${e.v1.toFixed(0)} s ${e.s.toFixed(0)}`); } }
      s[0] += cnt; s[1] = Math.max(s[1], worst); s[2] += bad; s[3] += laps; s[4] += by; row += ` | ${kind} ${cnt}/${worst.toFixed(1)}/${bad} by${by}`; if (proc.argv.includes('-v') && lines.length) console.log(lines.join('\n')); }
    console.log(row); }
  for (const k in sum) console.log(k.padEnd(10), 'contacts', sum[k][0], 'worst closing from behind', sum[k][1].toFixed(1), 'above 5 m/s', sum[k][2], 'car-laps', sum[k][3].toFixed(0), 'got by', sum[k][4]);
}
