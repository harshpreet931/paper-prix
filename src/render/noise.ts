// Small procedural textures, generated once. Seeded, so every run looks the same.
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping, UnsignedByteType } from 'three';

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Tiling value noise, `cells` lattice cells across the tile. */
export function tileNoise(size: number, cells: number, seed: number): Float32Array {
  const r = rng(seed), g = new Float32Array(cells * cells), out = new Float32Array(size * size);
  for (let i = 0; i < g.length; i++) g[i] = r();
  for (let y = 0; y < size; y++) {
    const fy = y / size * cells, y0 = fy | 0, ty = fy - y0, sy = ty * ty * (3 - 2 * ty), a = (y0 % cells) * cells, b = ((y0 + 1) % cells) * cells;
    for (let x = 0; x < size; x++) {
      const fx = x / size * cells, x0 = fx | 0, tx = fx - x0, sx = tx * tx * (3 - 2 * tx), c = x0 % cells, d = (x0 + 1) % cells;
      const p = g[a + c] + (g[a + d] - g[a + c]) * sx, q = g[b + c] + (g[b + d] - g[b + c]) * sx;
      out[y * size + x] = p + (q - p) * sy;
    }
  }
  return out;
}
export function fbm(size: number, cells: number, oct: number, seed: number): Float32Array {
  const out = new Float32Array(size * size); let amp = 0.5, sum = 0;
  for (let o = 0; o < oct && cells << o <= size; o++) { const n = tileNoise(size, cells << o, seed + o * 101); for (let i = 0; i < out.length; i++) out[i] += n[i] * amp; sum += amp; amp *= 0.5; }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}
const tex = (data: Uint8Array, size: number) => {
  const t = new DataTexture(data as Uint8Array<ArrayBuffer>, size, size, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
};
/** R broad fbm, G paper tooth, B pencil hatch, A fine white noise. */
export function paperNoise(): DataTexture {
  const S = 256, a = fbm(S, 4, 5, 11), b = fbm(S, 32, 3, 23), r = rng(5), d = new Uint8Array(S * S * 4);
  const phase = tileNoise(S, 8, 77), weight = tileNoise(S, 16, 91);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, k = Math.sin((x + y) / S * Math.PI * 2 * 24 + (phase[i] - 0.5) * 5) * 0.5 + 0.5;
    d[i * 4] = Math.min(255, Math.max(0, (a[i] - 0.5) * 1.9 * 255 + 128)); d[i * 4 + 1] = Math.min(255, Math.max(0, (b[i] - 0.5) * 2 * 255 + 128));
    d[i * 4 + 2] = Math.min(255, k * (0.55 + 0.45 * weight[i]) * 255 + (b[i] - 0.5) * 60); d[i * 4 + 3] = r() * 255;
  }
  return tex(d, S);
}
/** 2x2 atlas of smoke puffs. RG = normal, B = density, A = erosion noise. */
export function puffAtlas(): DataTexture {
  const F = 128, S = F * 2, d = new Uint8Array(S * S * 4), n = fbm(S, 6, 5, 41), w = fbm(S, 5, 3, 57);
  const h = new Float32Array(F * F);
  for (let f = 0; f < 4; f++) {
    const ox = (f & 1) * F, oy = (f >> 1) * F, sx = f * 61, sy = f * 37;
    const N = (a: Float32Array, x: number, y: number) => a[((y + sy) & (S - 1)) * S + ((x + sx) & (S - 1))];
    for (let y = 0; y < F; y++) for (let x = 0; x < F; x++) {
      const u = (x + 0.5) / F * 2 - 1, v = (y + 0.5) / F * 2 - 1, r = Math.hypot(u + (N(w, x, y) - 0.5) * 0.7, v + (N(w, x + 90, y + 40) - 0.5) * 0.7);
      const body = Math.max(0, 1 - r * r * 1.35), edge = Math.min(1, Math.max(0, (1 - Math.hypot(u, v)) * 5));
      h[y * F + x] = Math.max(0, body * 1.25 - (1 - N(n, x, y)) * 0.85) * edge;
    }
    for (let y = 0; y < F; y++) for (let x = 0; x < F; x++) {
      const at = (X: number, Y: number) => h[Math.min(F - 1, Math.max(0, Y)) * F + Math.min(F - 1, Math.max(0, X))];
      const nx = (at(x - 2, y) - at(x + 2, y)) * 3, ny = (at(x, y - 2) - at(x, y + 2)) * 3, i = ((y + oy) * S + x + ox) * 4;
      d[i] = Math.min(255, Math.max(0, nx * 127 + 128)); d[i + 1] = Math.min(255, Math.max(0, ny * 127 + 128));
      d[i + 2] = Math.min(255, h[y * F + x] * 1.5 * 255); d[i + 3] = N(n, x * 2, y * 2) * 255;
    }
  }
  return tex(d, S);
}
