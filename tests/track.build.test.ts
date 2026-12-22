import { describe, expect, it } from 'vitest';
import type { Track, Vec2 } from '../src/contracts';
import { analyseStroke, buildFromStroke, buildPreset, createLiveAnalyser, decodeGhost, decodeTrack, encodeGhost, flipTrack, locate, makeLoc, moveStart, PRESETS, setFinaliser, trackClient, TrackError } from '../src/track';
import { audit } from '../src/track/fit';
import { readCode, writeCode } from '../src/track/codec';
import { speedProfile } from '../src/track/furniture';
import { rng, STROKES, wobble } from './track.strokes';

const poly = (t: Track) => { const p = new Float64Array(t.n * 2); for (let i = 0; i < t.n; i++) { p[2 * i] = t.x[i]; p[2 * i + 1] = t.z[i]; } return p; };
const arrays = (t: Track) => [t.x, t.y, t.z, t.tx, t.tz, t.k, t.grade, t.bank, t.halfW, t.runoffL, t.runoffR, ...t.lines.flatMap(l => [l.off, l.k, l.v, l.q])];
const stroke = (name: string, s: number) => { const r = rng(s * 77 + 5); return wobble(STROKES[name](r), [0, 2, 4, 7][s % 4], r); };
const max = (a: ArrayLike<number>) => Array.from(a).reduce((m, v) => Math.max(m, Math.abs(v)), 0);

function sound(t: Track, len = [1950, 6640]) {
  const A = audit(poly(t)); expect(A.rmin).toBeGreaterThan(14.5); expect(A.sep).toBeGreaterThan(35); expect(A.X.length).toBe(t.bridges.length);
  expect(t.length).toBeGreaterThan(len[0]); expect(t.length).toBeLessThan(len[1]); expect(t.ds).toBeCloseTo(2, 1);
  for (const a of arrays(t)) { expect(a.length).toBe(t.n); for (const v of a) if (!Number.isFinite(v)) throw new Error('not finite'); }
  expect(max(t.grade)).toBeLessThan(0.16); expect(t.corners.length).toBeGreaterThan(0); expect(t.kerbs.length).toBeGreaterThan(0);
  t.corners.forEach((c, i) => { expect(c.num).toBe(i + 1); expect(c.turn).toBeGreaterThan(0.2); });
  for (const b of t.bridges) expect(t.y[b.over] - t.y[b.under]).toBeGreaterThan(7);
  expect(t.grid.length).toBe(8); t.grid.forEach((g, i) => { expect(g.s).toBeCloseTo(t.length - 6 - 8 * i, 3); });
  for (let q = -35; q < 5; q++) expect(Math.abs(t.k[(t.n + q) % t.n])).toBeLessThan(1 / 60);
  expect(t.sectors[0]).toBeGreaterThan(t.length * 0.2); expect(t.sectors[1]).toBeGreaterThan(t.sectors[0] + t.length * 0.15); expect(t.sectors[1]).toBeLessThan(t.length * 0.8);
  // the pencil line and the road coincide
  for (let i = 0; i < t.n; i += 50) { expect((t.sheetLine[i][0] - t.sheet.cx) * t.sheet.mPerUnit).toBeCloseTo(t.x[i], 2); expect((t.sheetLine[i][1] - t.sheet.cy) * t.sheet.mPerUnit).toBeCloseTo(t.z[i], 2); }
}

describe('stroke to circuit', () => {
  for (const name of Object.keys(STROKES)) it(`${name}: 24 seeds build, pass the audit and decode identically`, async () => {
    for (let s = 0; s < 24; s++) { await new Promise(r => setTimeout(r, 0)); const { track: t } = buildFromStroke(stroke(name, s)); sound(t); expect(decodeTrack(t.code)).toEqual(t); }
  }, 60000);
  it('keeps the drawn shape and scale for a sensible loop', () => {
    const { track: t } = buildFromStroke(stroke('nearSquare', 0)); expect(t.sheet.mPerUnit).toBe(1.75); const pts = stroke('nearSquare', 0);
    const far = t.sheetLine.map(p => Math.min(...pts.map(q => Math.hypot(p[0] - q[0], p[1] - q[1])))); far.sort((a, b) => a - b); expect(far[far.length >> 1]).toBeLessThan(4); expect(far[far.length - 1]).toBeLessThan(20);
  });
  it('makes a flyover from a figure of eight', () => { expect(buildFromStroke(stroke('figureEight', 0)).track.bridges.length).toBe(1); });
  it('refuses only too little ink', () => {
    expect(() => buildFromStroke([[0, 0], [5, 5]])).toThrow('Draw a bigger loop.'); expect(() => buildFromStroke([])).toThrow(TrackError);
    const bad = [[NaN, 0], [Infinity, 3], ...Array.from({ length: 40 }, (_, i) => [i * 10, 0])] as Vec2[]; sound(buildFromStroke(bad).track);
    const t0 = performance.now(); sound(buildFromStroke(Array.from({ length: 300 }, (_, i) => [(i * 7919) % 1600, (i * 104729) % 1000] as Vec2)).track); expect(performance.now() - t0).toBeLessThan(3000);
  }, 20000);
  it('flips, and moves the start line', () => {
    for (const name of ['circuitLike', 'figureEight', 'curls']) {
      const { track: t } = buildFromStroke(stroke(name, 1)), f = flipTrack(t); sound(f); expect(f.length).toBeCloseTo(t.length, 1); expect(decodeTrack(f.code, f.name)).toEqual(f);
      const at = locate(t, f.x[0], f.z[0], -1), q = Math.floor(at.s / t.ds) % t.n; expect(f.tx[0] * t.tx[q] + f.tz[0] * t.tz[q]).toBeLessThan(-0.95);
      for (const s of [0.2, 0.55, 0.9]) { const m = moveStart(t, t.length * s); sound(m); expect(decodeTrack(m.code, m.name)).toEqual(m); expect(m.sheet).toEqual(t.sheet); }
    }
  });
});

describe('presets', () => {
  for (const p of PRESETS) it(p.name, () => { const t = buildPreset(p.id); sound(t); expect(t.name).toBe(p.name); expect(Math.abs(t.length / 1000 - p.km)).toBeLessThan(0.06); expect(t.corners.length).toBe(p.corners); expect(t.sheet.mPerUnit).toBe(1.75); for (const [x, y] of t.sheetLine) { expect(x).toBeGreaterThan(40); expect(x).toBeLessThan(1560); expect(y).toBeGreaterThan(40); expect(y).toBeLessThan(960); } });
});

describe('hostile codes', () => {
  const code = buildPreset('pinewood').code, r = rng(9), ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  it('rejects junk with a TrackError', () => {
    for (const c of ['', 'x', '<script>', 'A'.repeat(100), 'A'.repeat(1e6), '_'.repeat(5000), code.slice(0, -4), code + 'AAAA', code.slice(1), undefined, null, {}, 5] as string[]) expect(() => decodeTrack(c)).toThrow(TrackError);
    for (let i = 0; i < 1500; i++) { const a = code.split(''); for (let k = 0; k <= i % 3; k++) a[Math.floor(r() * a.length)] = ABC[Math.floor(r() * 64)]; const c = a.join(''); if (c === code) continue; try { const t = decodeTrack(c); for (const q of arrays(t)) for (const v of q) if (!Number.isFinite(v)) throw new Error('not finite'); } catch (e) { expect(e).toBeInstanceOf(TrackError); } }
  }, 60000);
  it('survives well-formed codes with crafted contents, quickly', () => {
    const d = readCode(code), t0 = performance.now(); let kept = 0;
    for (let i = 0; i < 150; i++) {
      const n = [24, 100, 400, 1023][i % 4], cp = new Int32Array(2 * n); let x = 0, y = 0, a = 0; const w = r() * 0.6;
      for (let k = 0; k < n; k++) { cp[2 * k] = x; cp[2 * k + 1] = y; a += (r() - 0.45) * w; x += Math.round(Math.cos(a) * 140); y += Math.round(Math.sin(a) * 140); }
      if (Math.max(...cp.map(Math.abs)) > 65000) continue; try { decodeTrack(writeCode({ ...d, cp })); kept++; } catch (e) { expect(e).toBeInstanceOf(TrackError); }
    }
    expect(kept).toBeLessThan(3); expect(performance.now() - t0).toBeLessThan(15000);
  }, 30000);
  it('cleans names', () => { expect(decodeTrack(code, '  <b>\u0007Hi\u202e there, this is a very long name  ').name).toBe('b Hi there, this is a ve'); expect(decodeTrack(code, ' ').name.length).toBeGreaterThan(3); });
});

describe('locate', () => {
  it('is exact, continuous, and stays on its deck', () => {
    const t = buildPreset('pinewood'), loc = makeLoc(); let hint = 0;
    for (let s = 0; s < t.length * 1.02; s += 0.7) {
      const f = (s % t.length) / t.ds, i = Math.floor(f) % t.n, u = (f - Math.floor(f)) * t.ds, n = 5 * Math.sin(s / 40), k = t.k[i], a = k * u; // exact arc from the sample
      const cx = t.x[i] + (Math.abs(k) > 1e-7 ? (t.tx[i] * Math.sin(a) - t.tz[i] * (1 - Math.cos(a))) / k : t.tx[i] * u), cz = t.z[i] + (Math.abs(k) > 1e-7 ? (t.tz[i] * Math.sin(a) + t.tx[i] * (1 - Math.cos(a))) / k : t.tz[i] * u);
      const tx = t.tx[i] * Math.cos(a) - t.tz[i] * Math.sin(a), tz = t.tz[i] * Math.cos(a) + t.tx[i] * Math.sin(a);
      locate(t, cx - tz * n, cz + tx * n, hint, loc); hint = loc.i; const e = Math.abs(loc.s - (s % t.length)); expect(Math.min(e, t.length - e)).toBeLessThan(0.05); expect(Math.abs(loc.n - n)).toBeLessThan(0.02);
    }
    const g = locate(t, t.x[700] + 1, t.z[700], -1); expect(Math.abs(g.i - 700)).toBeLessThan(3);
    const d = Math.PI / 2 - Math.atan2(t.tz[0], t.tx[0]); expect(Math.cos(locate(t, t.x[0], t.z[0], 0).heading - d)).toBeCloseTo(1, 5);
  });
});

describe('ghost', () => {
  it('rebuilds a lap closely and refuses other circuits', () => {
    for (const p of PRESETS) {
      const t = buildPreset(p.id), v = speedProfile(t.k, t.ds, 0.9), path = []; let time = 0;
      for (let i = 0; i <= t.n; i++) { const q = i % t.n, n = 4.5 * Math.sin(i / 60) * Math.min(1, i / 30, (t.n - i) / 30); if (i % 2 === 0 || i === t.n) path.push({ t: time, s: i * t.ds, x: t.x[q] - t.tz[q] * n, y: t.y[q], z: t.z[q] + t.tx[q] * n, yaw: 0, v: v[q], brake: 0, latG: 0 }); time += t.ds / v[q]; }
      const lap = path[path.length - 1].t, code = encodeGhost(t, path), g = decodeGhost(t, code)!; expect(code.length).toBeLessThan(900); expect(g).not.toBeNull(); expect(g.lapMs).toBe(Math.round(lap * 1000)); expect(g.path[g.path.length - 1].t).toBeCloseTo(lap, 2);
      let worst = 0, j = 1; for (const q of path) { while (j < g.path.length - 1 && g.path[j].t < q.t) j++; const a = g.path[j - 1], b = g.path[j], f = Math.min(1, Math.max(0, (q.t - a.t) / (b.t - a.t))); worst = Math.max(worst, Math.hypot(a.x + (b.x - a.x) * f - q.x, a.z + (b.z - a.z) * f - q.z)); }
      expect(worst).toBeLessThan(1.5); for (let i = 1; i < g.path.length; i++) expect(g.path[i].t).toBeGreaterThan(g.path[i - 1].t);
      expect(decodeGhost(flipTrack(t), code)).toBeNull(); expect(encodeGhost(t, path.slice(0, 200))).toBe('');
      for (const bad of ['', 'zz', code.slice(0, 40), 'A'.repeat(1e5), null as unknown as string]) expect(decodeGhost(t, bad)).toBeNull();
    }
  });
});

describe('live analysis', () => {
  it('matches the finished circuit and is cheap', () => {
    const p = PRESETS[1], s = analyseStroke(p.points); expect(Math.abs(s.length / 1000 - p.km)).toBeLessThan(0.15); expect(Math.abs(s.corners.length - p.corners)).toBeLessThan(3); expect(s.straight!.length).toBeGreaterThan(400); expect(s.canClose).toBe(true);
    const t0 = performance.now(); for (let i = 0; i < 50; i++) analyseStroke(p.points); expect((performance.now() - t0) / 50).toBeLessThan(8);
    const e = analyseStroke(PRESETS[3].points); expect(e.crossings.length).toBe(1); expect(e.crossings[0].bridge).toBe(true); expect(analyseStroke([]).length).toBe(0); expect(analyseStroke([[1, 1]]).enough).toBe(false);
  });
  it('never moves or renumbers a corner while drawing', () => {
    const live = createLiveAnalyser(), pts = PRESETS[0].points, seen: string[] = [];
    for (let i = 2; i <= pts.length; i += 5) live.update(pts.slice(0, i), true).corners.forEach((c, k) => { const v = `${c.num}:${c.at}`; if (seen[k] === undefined) seen[k] = v; else expect(v).toBe(seen[k]); }); expect(seen.length).toBeGreaterThan(7);
  });
});

describe('client without workers', () => {
  it('builds, finalises through the hook, and reports errors', async () => {
    setFinaliser(t => { t.lines[0].off.fill(1); });
    const r = await trackClient.build(stroke('circuitLike', 2)); expect(r.track.lines[0].off[3]).toBe(0); expect(await r.ready).toBe(true); expect(r.track.lines[0].off[3]).toBe(1);
    await expect(trackClient.build([[0, 0]])).rejects.toThrow('Draw a bigger loop.'); await expect(trackClient.decode('nope')).rejects.toBeInstanceOf(TrackError); expect((await trackClient.flip(r.track)).track.name).toBe(r.track.name); setFinaliser(null);
  });
});
