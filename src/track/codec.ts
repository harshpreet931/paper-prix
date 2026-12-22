// The shared code IS the track: integer control points plus every choice that shapes the circuit.
import { BitReader, BitWriter } from './bits';
import { TrackError } from './errors';

/** relief 0 flat .. 7 mountain; walls 0 street .. 3 wide open; bank 0 flat .. 3 speedway. */
export interface TrackStyle { relief: number; walls: number; bank: number }
export interface CodeData {
  seed: number;                 // 16 bits
  style: TrackStyle;
  start: number;                // start line as 0..4095 / 4096 of the lap from control point 0
  mPerUnit: number;             // multiple of 1 / 2048
  cx: number; cy: number;       // multiples of 1 / 16 sheet unit
  cp: Int32Array;               // interleaved x, z in decimetres, world space
}
export const MPU_Q = 2048, C_Q = 16, START_Q = 4096, CP_MIN = 24, CP_MAX = 1023, MAX_CODE = 6000;
const BIAS = 65536;

export function writeCode(d: CodeData): string {
  const w = new BitWriter(), n = d.cp.length >> 1;
  w.put(1, 4); w.put(d.seed & 0xffff, 16); w.put(d.style.relief & 7, 3); w.put(d.style.walls & 3, 2); w.put(d.style.bank & 3, 2); w.put(0, 3);
  w.put(d.start & 4095, 12); w.put(Math.round(d.mPerUnit * MPU_Q), 16); w.put(Math.round(d.cx * C_Q) + BIAS, 17); w.put(Math.round(d.cy * C_Q) + BIAS, 17); w.put(n, 10);
  for (const ax of [0, 1]) {
    const x = (i: number) => d.cp[2 * i + ax], dd: number[] = [];
    for (let i = 2; i < n; i++) dd.push(x(i) - 2 * x(i - 1) + x(i - 2));
    w.put(x(0) + BIAS, 17); w.put(x(1) + BIAS, 17); w.rice(dd);
  }
  return w.finish();
}

export function readCode(code: string): CodeData {
  const bad = (m = 'This track code is damaged.'): never => { throw new TrackError('bad-code', m); };
  const r = new BitReader(code, MAX_CODE);
  if (r.get(4) !== 1) bad('This track was made with a newer version.');
  const seed = r.get(16), style = { relief: r.get(3), walls: r.get(2), bank: r.get(2) }; r.get(3);
  const start = r.get(12), mPerUnit = r.get(16) / MPU_Q, cx = (r.get(17) - BIAS) / C_Q, cy = (r.get(17) - BIAS) / C_Q, n = r.get(10);
  if (n < CP_MIN || mPerUnit < 0.05) bad();
  const cp = new Int32Array(2 * n);
  for (const ax of [0, 1]) {
    let a = r.get(17) - BIAS, b = r.get(17) - BIAS; cp[ax] = a; cp[2 + ax] = b;
    const dd = r.rice(n - 2);
    for (let i = 2; i < n; i++) { const c = 2 * b - a + dd[i - 2]; if (!(Math.abs(c) < BIAS)) bad(); cp[2 * i + ax] = c; a = b; b = c; }
  }
  r.done();
  // Real tracks have evenly spaced points. This also bounds the cost of everything that follows.
  for (let i = 0; i < n; i++) { const q = (i + 1) % n, dx = cp[2 * q] - cp[2 * i], dy = cp[2 * q + 1] - cp[2 * i + 1], e = Math.sqrt(dx * dx + dy * dy); if (e < 50 || e > 260) bad(); }
  return { seed, style, start, mPerUnit, cx, cy, cp };
}
