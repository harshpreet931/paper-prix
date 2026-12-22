// The land, the scenery plan and the moods, checked without a GPU.
import { describe, expect, it } from 'vitest';
import type { Track } from '../src/contracts';
import { groundOf } from '../src/sim';
import { buildPreset } from '../src/track/presets';
import { planBarriers } from '../src/world/barriers';
import { createField } from '../src/world/field';
import { moodOf } from '../src/world/moods';
import { planStands } from '../src/world/trackside';
import { fixture } from '../dev/world.fixture';

const ids = ['saltmarsh', 'col-de-verre', 'old-harbour', 'pinewood', 'little-oval'] as const;
const tracks: [string, Track][] = [...ids.map((i): [string, Track] => [i, buildPreset(i as never)]), ['Eight', fixture('Eight', 7)]];

describe('moods', () => {
  it('gives each preset its own setting and any seed a valid one', () => {
    expect(ids.map(i => moodOf(buildPreset(i as never)).name)).toEqual(['marsh', 'alpine', 'harbour', 'forest', 'parkland']);
    for (const seed of [-7, 0, 1, 12345, 2 ** 31]) expect(moodOf({ seed, name: 'Untitled' }).grassA).toHaveLength(3);
  });
});

describe.each(tracks)('%s', (_, track) => {
  const mood = moodOf(track), f = createField(track, mood), G = groundOf(track), S = G.surface, P = { x: 0, y: 0, z: 0, yaw: 0 };
  it('meets the driving surface at the barrier', () => {
    let worst = 0; for (let i = 0; i < track.n; i += 7) if (!f.deck[i] && !f.occ[i]) for (const sg of [-1, 1]) { G.place(i * track.ds, (S.wallAt(i * track.ds, sg as 1) - .3) * sg, P); const r = f.nearest(P.x, P.z); if (Math.abs(r.i - i) > 3 && Math.abs(r.i - i) < track.n - 3) continue; worst = Math.max(worst, Math.abs(f.height(P.x, P.z) - P.y)); }
    expect(worst).toBeLessThan(.12);
  });
  it('is finite and has no cliffs beside the lap', () => {
    let step = 0; for (let i = 0; i < track.n; i += 11) if (!f.deck[i] && !f.occ[i]) for (const sg of [-1, 1]) for (let n = f.wall[sg > 0 ? 1 : 0][i] + 3; n < Math.min(60, f.room[sg > 0 ? 1 : 0][i]); n += 4) { const h = f.height(f.px(i, n * sg), f.pz(i, n * sg)), k = f.height(f.px(i, (n + .5) * sg), f.pz(i, (n + .5) * sg)); expect(Number.isFinite(h)).toBe(true); if (!track.bridges.some(b => Math.hypot(track.x[b.over] - f.px(i, n * sg), track.z[b.over] - f.pz(i, n * sg)) < 110)) step = Math.max(step, Math.abs(k - h)); }
    expect(step).toBeLessThan(1);
  });
  it('keeps the land below bridge decks and marks decks as occupied', () => {
    for (const b of track.bridges) for (let q = -20; q <= 20; q++) { const i = (b.over + q + track.n) % track.n; expect(f.height(track.x[i], track.z[i])).toBeLessThan(track.y[i] - .5); expect(f.outside(track.x[i], track.z[i])).toBeLessThan(0); }
  });
  it('puts grandstands and tyres outside the racing area', () => {
    const stands = planStands(f, 'high'), plan = planBarriers(f, stands); expect(stands.length).toBeGreaterThan(0);
    for (const s of stands) { expect(s.off).toBeGreaterThan(f.wall[s.sd][s.i]); expect(f.deck[s.i]).toBe(0); }
    for (const t of plan.tyres) for (let q = t.from; q <= t.to; q++) expect(f.deck[(q + track.n) % track.n]).toBe(0);
  });
  it('is the same every time', () => {
    const g = createField(track, mood); for (let k = 0; k < 40; k++) { const x = track.x[0] + k * 37 - 700, z = track.z[0] + k * 23 - 400; expect(g.height(x, z)).toBe(f.height(x, z)); }
    expect(planStands(g, 'high')).toEqual(planStands(f, 'high'));
  });
});
