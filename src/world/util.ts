// Deterministic helpers. No Math.random anywhere in the world module: a shared link must grow the same trees.
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const mod = (i: number, n: number) => ((i % n) + n) % n;
export const ss = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export function rng(seed: number): () => number {
  let s = seed | 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function hash2(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Value noise, 0..1. */
export function vnoise(x: number, y: number, seed = 0): number {
  const X = Math.floor(x), Y = Math.floor(y), fx = x - X, fy = y - Y;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash2(X, Y, seed), b = hash2(X + 1, Y, seed), c = hash2(X, Y + 1, seed), d = hash2(X + 1, Y + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Fractal noise, about 0..1, mean 0.5. */
export function fbm(x: number, y: number, oct: number, seed = 0): number {
  let s = 0, a = 0.5, t = 0;
  for (let o = 0; o < oct; o++) { s += a * vnoise(x, y, seed + o * 17); t += a; const nx = 1.6 * x + 1.2 * y, ny = -1.2 * x + 1.6 * y; x = nx + 3.1; y = ny + 7.7; a *= 0.5; }
  return s / t;
}
/** Ridged noise 0..1 with sharp crests, for mountains. */
export function ridged(x: number, y: number, oct: number, seed = 0): number {
  let s = 0, a = 0.5, t = 0, w = 1;
  for (let o = 0; o < oct; o++) {
    let r = 1 - Math.abs(2 * vnoise(x, y, seed + o * 31) - 1); r *= r; s += a * r * w; t += a; w = clamp(r * 1.6, 0, 1);
    const nx = 1.6 * x + 1.2 * y, ny = -1.2 * x + 1.6 * y; x = nx + 5.3; y = ny + 1.9; a *= 0.5;
  }
  return s / t;
}
