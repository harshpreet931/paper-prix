// Twelve synthetic strokes, from sensible to hostile, on an 800x600 canvas scaled to sheet units.
import type { Vec2 } from '../src/contracts';
export { rng } from '../src/track/math';
type R = () => number;
const line = (P: number[][], st = 5) => { const o: number[][] = []; for (let i = 0; i < P.length - 1; i++) { const [a, b] = [P[i], P[i + 1]], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / st)); for (let k = 0; k < n; k++) o.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]); } return o; };
const par = (f: (t: number) => number[], n: number, t0 = 0, t1 = 1) => Array.from({ length: n }, (_, i) => f(t0 + ((t1 - t0) * i) / (n - 1)));
const T = 2 * Math.PI, { cos, sin } = Math;
export const wobble = (p: number[][], amp: number, r: R): Vec2[] => { let x = 0, y = 0; return p.map(v => { x = x * 0.9 + (r() - 0.5) * amp; y = y * 0.9 + (r() - 0.5) * amp; return [(v[0] + x) * 1.7 + 120, (v[1] + y) * 1.7 - 10]; }); };
export const STROKES: Record<string, (r: R) => number[][]> = {
  tinyScribble: () => par(t => [400 + 30 * cos(T * t) + 18 * sin(5 * T * t), 300 + 22 * sin(T * t) + 14 * cos(7 * T * t)], 120),
  figureEight: () => par(t => [400 + 300 * sin(T * t), 300 + 170 * sin(2 * T * t)], 240, 0, 0.99),
  nearSquare: () => line([[150, 100], [650, 110], [640, 560], [160, 550], [150, 115]]),
  spiral: () => par(t => [400 + (40 + 240 * t) * cos(3.2 * T * t), 300 + (40 + 240 * t) * sin(3.2 * T * t)], 300),
  jagged: r => line(par(t => { const R = 140 + r() * 180; return [400 + R * cos(T * t), 300 + R * sin(T * t)]; }, 34, 0, 0.97)),
  longThin: () => line([[60, 300], [740, 306], [742, 318], [60, 314], [58, 302]]),
  openArc: () => par(t => [400 + 250 * cos(T * t), 300 + 180 * sin(T * t)], 150, 0, 0.6),
  retrace: () => line([[100, 300], [600, 320], [110, 310], [600, 300], [120, 330], [600, 330], [100, 302]]),
  curls: () => par(t => [400 + 280 * cos(T * t) + 42 * cos(9 * T * t), 300 + 200 * sin(T * t) + 42 * sin(9 * T * t)], 500, 0, 0.995),
  tripleCross: () => par(t => [400 + 280 * sin(3 * T * t), 300 + 220 * sin(2 * T * t + 0.4)], 500, 0, 0.995),
  circuitLike: () => line([[120, 480], [620, 500], [700, 450], [690, 380], [560, 360], [540, 300], [640, 240], [620, 140], [480, 110], [430, 200], [340, 230], [300, 120], [180, 100], [110, 180], [200, 290], [190, 360], [90, 400], [118, 470]]),
  star: () => line([...Array(11)].map((_, i) => { const R = i % 2 ? 90 : 280, a = (T * i) / 10; return [400 + R * cos(a), 300 + R * sin(a)]; })),
};
