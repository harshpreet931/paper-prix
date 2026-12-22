// code -> Track. The game only ever drives a track that came through here, so a shared link rebuilds the identical circuit.
import type { RacingLine, Track, Vec2 } from '../contracts';
import { type CodeData, readCode, START_Q, writeCode } from './codec';
import { TrackError } from './errors';
import { audit, bridgesAreClean } from './fit';
import { banking, elevation, findCorners, GRID_HALF_W, HALF_W, pickSectors, pickStart, placeKerbs, runoff, snapStart, speedProfile } from './furniture';
import { type Crossing, crossings, mod, smoothstep } from './math';
import { nameFor } from './names';
import { type Sampled, sampleSpline } from './spline';

export const MAX_NAME = 24;
export const cleanName = (s: string) => s.normalize('NFC').replace(/[\p{C}<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim();

const poly = (g: Sampled) => { const p = new Float64Array(g.n * 2); for (let i = 0; i < g.n; i++) { p[2 * i] = g.x[i]; p[2 * i + 1] = g.z[i]; } return p; };

/** Rebuild a track from its shared code. Throws TrackError('bad-code') on anything that is not a sound circuit. */
export function decodeTrack(code: string, name?: string): Track { return assemble(readCode(code), code, name, true); }

export function assemble(d: CodeData, code: string, name: string | undefined, untrusted: boolean): Track {
  const g = sampleSpline(d.cp, d.start / START_Q), { n, ds } = g, p = poly(g);
  if (untrusted) {
    const A = g.length > 1400 && g.length < 9500 ? audit(p) : null;
    if (!A || A.rmin < 11 || A.sep < 30 || !bridgesAreClean(A.X, n, ds, 38, 0.93)) throw new TrackError('bad-code', 'This link does not hold a circuit that can be raced.');
  }
  const X = crossings(p), v = speedProfile(g.k, ds), corners = findCorners(g.k, ds);
  const { y, bridges } = elevation(g, d.seed, d.style.relief, X), bank = banking(g, d.style.bank, X), ro = runoff(g, v, corners, X, bridges, d.style.walls);
  const f = (a: ArrayLike<number>) => Float32Array.from(a);
  const halfW = new Float32Array(n), grade = new Float32Array(n);
  const t1 = corners.length ? corners[0].exit * ds : 200, near = -90; // 15 m wide from behind the grid through turn 1, 80 m tapers
  for (let i = 0; i < n; i++) {
    const s = i * ds, u = s > g.length / 2 && s > t1 + 80 ? s - g.length : s, w = Math.min(smoothstep(near - 80, near, u), 1 - smoothstep(t1, t1 + 80, u));
    halfW[i] = HALF_W + (GRID_HALF_W - HALF_W) * Math.max(0, w); grade[i] = (y[(i + 1) % n] - y[mod(i - 1, n)]) / (2 * ds);
  }
  // turn 1 decides pole: the outside slot has the better line in
  const pole = corners.length ? -corners[0].dir : 1, grid = Array.from({ length: 8 }, (_, i) => ({ s: g.length - 6 - 8 * i, n: (i % 2 ? -3 : 3) * pole }));
  const vClub = speedProfile(g.k, ds, 0.86), line = (): RacingLine => ({ off: new Float32Array(n), k: f(g.k), v: f(vClub), q: new Float32Array(n).fill(1) });
  const sheetLine: Vec2[] = []; for (let i = 0; i < n; i++) sheetLine.push([g.x[i] / d.mPerUnit + d.cx, g.z[i] / d.mPerUnit + d.cy]);
  return {
    version: 1, seed: d.seed, name: (name && cleanName(name)) || nameFor(d.seed), code, n, ds, length: g.length,
    x: f(g.x), y: f(y), z: f(g.z), tx: f(g.tx), tz: f(g.tz), k: f(g.k), grade, bank: f(bank), halfW, runoffL: f(ro.L), runoffR: f(ro.R),
    lines: [line(), line(), line()], corners, kerbs: placeKerbs(g, corners, X), bridges, sectors: pickSectors(g.k, ds), grid,
    sheet: { mPerUnit: d.mPerUnit, cx: d.cx, cy: d.cy }, sheetLine,
  };
}

/** Fill in the best start line for a freshly fitted loop and return the finished code. */
export function withStart(d: CodeData, auto: boolean): CodeData {
  const g = sampleSpline(d.cp, 0), X = crossings(poly(g)), want = Math.round(d.start / START_Q * g.n) % g.n;
  const at = auto ? pickStart(g.k, speedProfile(g.k, g.ds), g.ds, X) : snapStart(g.k, g.ds, X, want);
  return { ...d, start: Math.round((at / g.n) * START_Q) % START_Q };
}

/** Where the start line would really land if dropped at `s` (metres along the current lap). Cheap: use while dragging. */
export function snapStartLine(track: Track, s: number): number {
  const X: Crossing[] = track.bridges.map(b => ({ i: Math.min(b.over, b.under), j: Math.max(b.over, b.under), x: 0, y: 0, angle: b.angle }));
  return snapStart(Float64Array.from(track.k), track.ds, X, mod(Math.round(s / track.ds), track.n)) * track.ds;
}
/** The same circuit with the start line moved to `s` metres (snapped to the nearest place a grid fits). */
export function moveStart(track: Track, s: number): Track {
  const d = readCode(track.code), f = mod(d.start / START_Q + s / track.length, 1), e = withStart({ ...d, start: Math.round(f * START_Q) % START_Q }, false);
  const code = writeCode(e); return assemble(e, code, track.name, false);
}
/** The same circuit driven the other way, with a start line chosen for the new direction. */
export function flipTrack(track: Track): Track {
  const d = readCode(track.code), m = d.cp.length >> 1, cp = new Int32Array(d.cp.length);
  for (let i = 0; i < m; i++) { cp[2 * i] = d.cp[2 * (m - 1 - i)]; cp[2 * i + 1] = d.cp[2 * (m - 1 - i) + 1]; }
  const e = withStart({ ...d, cp }, true), code = writeCode(e); return assemble(e, code, track.name, false);
}
