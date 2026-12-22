// Long shadows of trees and buildings, painted once from above. They take over where the live shadow map ends.
import { CanvasTexture, ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter, Vector4, type Vector3 } from 'three';
import type { Field } from './field';
import type { Spot } from './trees';
import { clamp, hash2 } from './util';
export interface Block { x: number; z: number; yaw: number; w: number; d: number; h: number; inside?: { L: number; D: number; lit(a: number, d: number): boolean } } // building footprint; for a grandstand, which seats the sun reaches
export function bakeShade(f: Field, sun: Vector3, spots: Spot[], blocks: Block[], size: number): { tex: CanvasTexture; xf: Vector4; dispose(): void } {
  const pad = 70, x0 = f.minX - pad, z0 = f.minZ - pad, w = f.maxX - f.minX + pad * 2, h = f.maxZ - f.minZ + pad * 2, cv = document.createElement('canvas'); cv.width = size; cv.height = Math.max(256, Math.round(size * h / w / 64) * 64);
  const g = cv.getContext('2d')!, kx = cv.width / w, kz = cv.height / h, hl = Math.hypot(sun.x, sun.z), ux = -sun.x / hl, uz = -sun.z / hl, run = hl / sun.y; g.fillStyle = '#000'; g.fillRect(0, 0, cv.width, cv.height); g.setTransform(kx, 0, 0, kz, -x0 * kx, -z0 * kz);
  const a = Math.atan2(uz, ux);
  for (const s of spots) {
    if (s.x < x0 - 60 || s.x > x0 + w + 60 || s.z < z0 - 60 || s.z > z0 + h + 60) continue;
    const mid = Math.min(s.h * .62 * run, 62), long = clamp(Math.hypot(s.r, s.h * .36 * run), s.r, 36); g.fillStyle = 'rgba(255,255,255,.34)';
    g.beginPath(); g.ellipse(s.x, s.z, s.r * .8, s.r * .8, 0, 0, 7); g.fill();
    for (let q = 0; q < 5; q++) { const t = (hash2(s.x * 10, s.z * 10, q) - .5) * 1.3, o = (hash2(s.x * 10, s.z * 10, q + 9) - .5) * .9; g.fillStyle = 'rgba(255,255,255,.36)'; g.beginPath(); g.ellipse(s.x + ux * (mid + t * long * .8) - uz * o * s.r, s.z + uz * (mid + t * long * .8) + ux * o * s.r, long * .52, s.r * .62, a, 0, 7); g.fill(); }
  }
  for (const b of blocks) { // sweep the footprint along the sun direction
    const L = Math.min(b.h * run, 70), c = Math.cos(b.yaw), s = Math.sin(b.yaw), P: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => [b.x + c * p * b.w / 2 + s * q * b.d / 2, b.z - s * p * b.w / 2 + c * q * b.d / 2]);
    const all = [...P, ...P.map(([x, z]) => [x + ux * L, z + uz * L] as [number, number])].sort((p, q) => p[0] - q[0] || p[1] - q[1]), cr = (o: number[], p: number[], q: number[]) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]), half = (l: [number, number][]) => { const o: [number, number][] = []; for (const p of l) { while (o.length > 1 && cr(o[o.length - 2], o[o.length - 1], p) <= 0) o.pop(); o.push(p); } o.pop(); return o; };
    const hull = [...half(all), ...half([...all].reverse())]; g.fillStyle = 'rgba(255,255,255,.95)'; g.beginPath(); hull.forEach(([x, z], q) => q ? g.lineTo(x, z) : g.moveTo(x, z)); g.fill();
  }
  for (const b of blocks) if (b.inside) { // a stand carries its own pattern of sun and shade, or it would sit in its own shadow from afar
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw), { L, D, lit } = b.inside;
    for (let a = -L / 2; a < L / 2; a += 2) for (let d = 0; d < D; d += .82) { g.fillStyle = lit(a + 1, d + .4) ? '#000' : '#f2f2f2'; g.beginPath(); for (const [q, [p, r]] of [[a, d - D / 2], [a + 2.3, d - D / 2], [a + 2.3, d - D / 2 + 1], [a, d - D / 2 + 1]].entries()) { const X = b.x + c * p + s * r, Z = b.z - s * p + c * r; q ? g.lineTo(X, Z) : g.moveTo(X, Z); } g.fill(); }
  }
  const tex = new CanvasTexture(cv); tex.flipY = false; tex.wrapS = tex.wrapT = ClampToEdgeWrapping; tex.minFilter = LinearMipmapLinearFilter; tex.magFilter = LinearFilter; tex.anisotropy = 4;
  return { tex, xf: new Vector4(x0, z0, 1 / w, 1 / h), dispose() { tex.dispose(); cv.width = cv.height = 0; } };
}
