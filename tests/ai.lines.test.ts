import { describe, expect, it } from 'vitest';
import { createField, prepareLines } from '../src/ai/index';
import { createRace } from '../src/race/index';
import { groundOf } from '../src/sim/index';
import { circuits, measure } from '../dev/ai.race';

const all = circuits();
describe('racing lines and practice', () => {
  for (const n of Object.keys(all)) it(n, () => {
    const t = all[n](), rep = prepareLines(t, groundOf(t)); expect(rep).toHaveLength(3);
    rep.forEach((r, l) => {
      const g = t.lines[l]; expect(r.worst).toBeLessThan(1); expect(r.clean).toBe(true);
      for (let i = 0; i < t.n; i++) { if (!(Math.abs(g.off[i]) <= t.halfW[i] - 1.4) || !(g.v[i] > 3 && g.v[i] < 100) || !(g.q[i] >= 0.6 && g.q[i] <= 1) || !Number.isFinite(g.k[i])) throw new Error(`line ${l} sample ${i}`); if (l === 1 && g.off[i] < 1.4 || l === 2 && g.off[i] > -1.4) throw new Error(`side line ${l} crosses the middle at ${i}`); }
    });
    expect(rep[0].profile).toBeLessThanOrEqual(Math.min(rep[1].profile, rep[2].profile));
  });
  it('gives the same lines every time', () => { const a = all.saltmarsh(), b = all.saltmarsh(); prepareLines(a, groundOf(a)); prepareLines(b, groundOf(b)); for (let l = 0; l < 3; l++) { expect(a.lines[l].off).toEqual(b.lines[l].off); expect(a.lines[l].q).toEqual(b.lines[l].q); } });
  it('fits the time budget on the longest circuit', () => {
    let best = all.saltmarsh(); for (const n in all) { const t = all[n](); if (t.length > best.length) best = t; } const t0 = performance.now(); prepareLines(best, groundOf(best)); expect(performance.now() - t0).toBeLessThan(1500);
  });
  it('a race still works on a track nobody prepared', () => {
    const t = all['old-harbour'](); for (const g of t.lines) { g.off.fill(0); g.q.fill(1); } const r = createRace(t, { laps: 1, rivals: 7, pace: 'pro', seed: 3 }, createField(t, { pace: 'pro', seed: 3 })); r.autopilot = true; const m = measure(r, 200); expect(m.finished).toBe(8); expect(m.spins).toBe(0);
  });
});
