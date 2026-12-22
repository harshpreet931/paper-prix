// Lap times: each pace level alone on the road, against a keys-only driver. AI_LIB=pace npx vite-node dev/ai.pace.ts
import { createField, prepareLines } from '../src/ai/index';
import { eyesOf } from '../src/ai/eyes';
import { createRace } from '../src/race/index';
import { groundOf } from '../src/sim/index';
import { PRESETS } from '../src/track/index';
import type { Pace } from '../src/contracts';
import { keysBot, meet } from './ai.player';
import { circuits, measure } from './ai.race';

const all = circuits(), names = [...PRESETS.map(p => p.id), 'circuitLike', 'jagged', 'spiral'], f = (x: number) => x.toFixed(2).padStart(8);
console.log('flying lap alone'.padEnd(18), '    club     pro     ace   keys88   keys94   keys off-track s; then in a race started from the front with a keys88 player: passes on them, contacts, worst closing, oddness, places');
for (const n of names) {
  const t = all[n](); prepareLines(t, groundOf(t)); let row = n.padEnd(18);
  for (const pace of ['club', 'pro', 'ace'] as Pace[]) { const r = createRace(t, { laps: 3, rivals: 0, pace, seed: 1 }, createField(t, { pace, seed: 1 })); r.autopilot = true; const q = measure(r); row += f(q.best); if (q.off > 0.05 || q.spins || q.walls) row += `(!off ${q.off.toFixed(1)} spin ${q.spins} wall ${q.walls})`; }
  let off = 0; for (const sh of [0.88, 0.94]) { const r = createRace(t, { laps: 3, rivals: 0, pace: 'pro', seed: 1 }, createField(t, { pace: 'pro', seed: 1 })), k = keysBot(t, sh); r.start(); while (!r.allFinished() && r.time < 600) { r.step(1 / 120, k(r, 1 / 120)); if (r.state[0].offTrack) off += 1 / 120; } row += f(r.state[0].bestLap); }
  row += ` ${off.toFixed(1)} |`;
  for (const pace of ['club', 'pro', 'ace'] as Pace[]) { const { race, list } = meet(t, keysBot(t, 0.88), { pace, seed: 2, time: 260, laps: 3, grid: [0, 1, 2, 3, 4, 5, 6, 7] }); row += ` ${pace} P${race.order().indexOf(0) + 1} hit ${list.length} worst ${Math.max(0, ...list.filter(e => e.rear).map(e => e.closing)).toFixed(1)} odd ${eyesOf(race).odd[0].toFixed(1)}`; }
  console.log(row);
}
