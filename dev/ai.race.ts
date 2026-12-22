// Headless races with the real cars and rivals. npx vite-node dev/ai.race.ts [filter] [laps] [pace] [seeds] [-v]
import { createField, prepareLines } from '../src/ai/index';
import { createRace, type Race } from '../src/race/index';
import { Car, groundOf, HX, HY } from '../src/sim/index';
import { buildFromStroke, buildPreset, PRESETS } from '../src/track/index';
import { rng, STROKES, wobble } from '../tests/track.strokes';
import type { Pace, Track } from '../src/contracts';
import { NONE } from '../tests/sim.fixture';

export function circuits(): Record<string, () => Track> {
  const o: Record<string, () => Track> = {}; for (const p of PRESETS) o[p.id] = () => buildPreset(p.id); let k = 0;
  for (const n in STROKES) { const q = ++k; o[n] = () => { const r = rng(q * 77 + 5); return buildFromStroke(wobble(STROKES[n](r), 3, r), { seed: q * 31 }).track; }; } return o;
}
/** Do the two bodies touch, with `by` metres of tolerance? */
export function touching(a: Car, b: Car, by = 0.02) {
  const dx = a.x - b.x, dz = a.z - b.z; if (dx * dx + dz * dz > 36 || Math.abs(a.y - b.y) > 2) return false; const s = [Math.sin(a.yaw), Math.sin(b.yaw)], c = [Math.cos(a.yaw), Math.cos(b.yaw)];
  for (let i = 0; i < 4; i++) { const q = i >> 1, x = i & 1 ? c[q] : s[q], z = i & 1 ? -s[q] : c[q]; let R = by; for (let j = 0; j < 2; j++) R += HX * Math.abs(s[j] * x + c[j] * z) + HY * Math.abs(c[j] * x - s[j] * z); if (Math.abs(dx * x + dz * z) > R) return false; } return true;
}
export interface Tally { laps: number; finished: number; resets: number; spins: number; touches: number; hits: number; hard: number; worst: number; walls: number; passes: number; off: number; best: number; ms: number; pair: number[]; log: string[] }
export function measure(race: Race, max = 1500, each?: (r: Race) => void): Tally {
  const nc = race.cars.length, t: Tally = { laps: 0, finished: 0, resets: 0, spins: 0, touches: 0, hits: 0, hard: 0, worst: 0, walls: 0, passes: 0, off: 0, best: 0, ms: 0, pair: [], log: [] };
  const last = new Map<number, number>(), passed = new Map<number, number>(), spin = new Float64Array(nc); let n = 0; race.start();
  for (let g = 0; g < max * 120 && !race.allFinished(); g++) {
    race.step(1 / 120, NONE); each?.(race); n++; const T = race.time, say = (m: string, i: number) => t.log.push(`${T.toFixed(1)}s ${m} s=${race.locs[i].s.toFixed(0)} n=${race.locs[i].n.toFixed(1)} v=${race.cars[i].speed().toFixed(0)}`);
    for (const e of race.events) {
      if (e.t === 'reset') { t.resets++; say(`reset ${e.car}`, e.car); } else if (e.t === 'lap') t.laps++; else if (e.t === 'finish') t.finished++;
      else if (e.t === 'pass' && T > 8) { const k = Math.min(e.car, e.other) * 8 + Math.max(e.car, e.other); if (T - (passed.get(k) ?? -9) > 3) { t.passes++; } passed.set(k, T); }
      else if (e.t === 'hit') { let o = -1; for (let j = 0; j < nc; j++) if (j !== e.car && touching(race.cars[e.car], race.cars[j], 0.6)) o = j; if (o < 0) { t.walls++; say(`WALL ${e.car} ${e.force.toFixed(1)}`, e.car); } else if (o > e.car) { t.hits++; t.worst = Math.max(t.worst, e.force); if (e.force > 2.5) t.hard++; say(`hit ${e.car}-${o} dv ${e.force.toFixed(1)} o:n=${race.locs[o].n.toFixed(1)} v=${race.cars[o].speed().toFixed(0)}`, e.car); } }
    } race.events.length = 0;
    for (let i = 0; i < nc; i++) { const c = race.cars[i]; if (race.state[i].offTrack && !race.state[i].finished) t.off += 1 / 120; const b = c.speed() > 8 && Math.abs(Math.atan2(c.v, c.u)) > 0.7 ? 1 : 0; if (b && T - spin[i] > 3) { t.spins++; say(`SPIN ${i}`, i); } if (b) spin[i] = T;
      for (let j = i + 1; j < nc; j++) if (touching(c, race.cars[j])) { const k = i * 8 + j; if (T - (last.get(k) ?? -9) > 1) { t.touches++; if (i === 0) t.pair.push(j); say(`touch ${i}-${j} o:n=${race.locs[j].n.toFixed(1)} v=${race.cars[j].speed().toFixed(0)}`, i); } last.set(k, T); } }
  }
  t.best = Math.min(...race.state.map(s => s.bestLap || 999)); return t;
}
const proc = (globalThis as unknown as { process: { env: Record<string, string | undefined>; argv: string[] } }).process ?? { env: { AI_LIB: 'page' }, argv: [] }; // absent in the browser
if (!proc.env.VITEST && !proc.env.AI_LIB) {
  const a = proc.argv.slice(2).filter(x => x !== '-v'), filter = a[0] && a[0] !== 'all' ? a[0] : '', laps = +(a[1] ?? 3), pace = (a[2] ?? 'pro') as Pace, seeds = +(a[3] ?? 1), all = circuits(); let L = 0, C = 0, H = 0, P = 0, N = 0, Z = 0;
  console.log('circuit        seed fin laps  touch hits hard worst wall spin reset pass  off   best   ms/60Hz');
  for (const n in all) { if (filter && !filter.split(',').some(f => n.includes(f))) continue; const t = all[n](); prepareLines(t, groundOf(t));
    for (let sd = 1; sd <= seeds; sd++) { const race = createRace(t, { laps, rivals: 7, pace, seed: sd }, createField(t, { pace, seed: sd })); race.autopilot = true; const t0 = performance.now(), r = measure(race), ms = (performance.now() - t0) / (race.time * 60);
      L += r.laps; C += r.touches; H += r.hits; P += r.passes; Z += r.hard; N++; console.log(n.padEnd(14), String(sd).padStart(4), r.finished, String(r.laps).padStart(4), String(r.touches).padStart(6), String(r.hits).padStart(4), String(r.hard).padStart(4), r.worst.toFixed(1).padStart(5), String(r.walls).padStart(4), String(r.spins).padStart(4), String(r.resets).padStart(5), String(r.passes).padStart(4), r.off.toFixed(1).padStart(5), r.best.toFixed(2).padStart(7), ms.toFixed(3)); if (proc.argv.includes('-v')) console.log(r.log.map(x => '   ' + x).join('\n')); } }
  console.log(`car-laps ${L}  touches/car-lap ${(C / L).toFixed(3)}  hits/car-lap ${(H / L).toFixed(3)}  hard ${Z}  passes/race ${(P / N).toFixed(1)}`);
}
