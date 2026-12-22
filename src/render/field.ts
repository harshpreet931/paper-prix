// Track distance field for the reveal: R = nearest lap distance s, G = distance to the centreline, B = signed offset near the road.
import { ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat } from 'three';
import type { Track } from '../contracts';

export interface TrackField { tex: DataTexture; x0: number; z0: number; w: number; h: number; nx: number; nz: number; near: Int32Array }

type Lap = Pick<Track, 'n' | 'ds' | 'x' | 'z' | 'tx' | 'tz'>;
const ROWS = 48;                                                                 // rows of work between two chances to stop
/** Nearest centreline sample per cell, by seeding the line and sweeping (8SSED style). About 30 ms for a 6 km lap, in steps of about 1 ms. */
function* nearestSteps(t: Lap, margin = 260, cells = 640) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < t.n; i++) { x0 = Math.min(x0, t.x[i]); x1 = Math.max(x1, t.x[i]); z0 = Math.min(z0, t.z[i]); z1 = Math.max(z1, t.z[i]); }
  x0 -= margin; x1 += margin; z0 -= margin; z1 += margin;
  const w = x1 - x0, h = z1 - z0, c = Math.max(w, h) / cells, nx = Math.ceil(w / c), nz = Math.ceil(h / c), near = new Int32Array(nx * nz).fill(-1);
  const X = (i: number) => x0 + (i + 0.5) * c, Z = (j: number) => z0 + (j + 0.5) * c;
  const d2 = (k: number, i: number, j: number) => k < 0 ? Infinity : (t.x[k] - X(i)) ** 2 + (t.z[k] - Z(j)) ** 2;
  for (let k = 0; k < t.n; k++) {
    const ci = Math.floor((t.x[k] - x0) / c), cj = Math.floor((t.z[k] - z0) / c);
    for (let j = Math.max(0, cj - 2); j <= Math.min(nz - 1, cj + 2); j++) for (let i = Math.max(0, ci - 2); i <= Math.min(nx - 1, ci + 2); i++) {
      const q = j * nx + i; if (d2(k, i, j) < d2(near[q], i, j)) near[q] = k;
    }
  }
  const tryAt = (i: number, j: number, a: number, b: number) => {
    if (a < 0 || b < 0 || a >= nx || b >= nz) return; const k = near[b * nx + a]; if (k < 0) return;
    if (d2(k, i, j) < d2(near[j * nx + i], i, j)) near[j * nx + i] = k;
  };
  yield;
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < nz; j++) { if (j % ROWS === 0) yield; for (let i = 0; i < nx; i++) { tryAt(i, j, i - 1, j); tryAt(i, j, i, j - 1); tryAt(i, j, i - 1, j - 1); tryAt(i, j, i + 1, j - 1); } for (let i = nx - 1; i >= 0; i--) tryAt(i, j, i + 1, j); }
    for (let j = nz - 1; j >= 0; j--) { if (j % ROWS === 0) yield; for (let i = nx - 1; i >= 0; i--) { tryAt(i, j, i + 1, j); tryAt(i, j, i, j + 1); tryAt(i, j, i + 1, j + 1); tryAt(i, j, i - 1, j + 1); } for (let i = 0; i < nx; i++) tryAt(i, j, i - 1, j); }
  }
  return { x0, z0, w: nx * c, h: nz * c, nx, nz, near, cell: c };
}

const finish = <T>(g: Generator<void, T>): T => { let r = g.next(); while (!r.done) r = g.next(); return r.value; };
export const nearestField = (t: Lap, margin?: number, cells?: number) => finish(nearestSteps(t, margin, cells));

function* fieldSteps(t: Track): Generator<void, TrackField> {
  const f = yield* nearestSteps(t), { nx, nz, near, cell, x0, z0 } = f, data = new Uint16Array(nx * nz * 4), H = DataUtils.toHalfFloat;
  for (let j = 0; j < nz; j++) { if (j % ROWS === 0) yield; for (let i = 0; i < nx; i++) {
    const q = j * nx + i, k = near[q], dx = x0 + (i + 0.5) * cell - t.x[k], dz = z0 + (j + 0.5) * cell - t.z[k];
    const along = dx * t.tx[k] + dz * t.tz[k], off = dx * -t.tz[k] + dz * t.tx[k], dist = Math.abs(along) < t.ds * 1.5 ? Math.abs(off) : Math.hypot(dx, dz);
    data[q * 4] = H(k * t.ds); data[q * 4 + 1] = H(dist); data[q * 4 + 2] = H(Math.max(-30, Math.min(30, off))); data[q * 4 + 3] = H(1);
  } }
  const tex = new DataTexture(data, nx, nz, RGBAFormat, HalfFloatType);
  tex.minFilter = tex.magFilter = LinearFilter; tex.wrapS = tex.wrapT = ClampToEdgeWrapping; tex.needsUpdate = true;
  return { tex, x0, z0, w: f.w, h: f.h, nx, nz, near };
}

export const buildField = (t: Track): TrackField => finish(fieldSteps(t));
/** The same field a few milliseconds at a time, so nothing on screen waits for it. */
export async function buildFieldSlowly(t: Track, slice = 4): Promise<TrackField> {
  const g = fieldSteps(t);
  for (;;) { const t0 = performance.now(); do { const r = g.next(); if (r.done) return r.value; } while (performance.now() - t0 < slice); await new Promise(r => setTimeout(r)); }
}
