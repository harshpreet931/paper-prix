// Per-vertex ambient occlusion, baked once per level of detail by marching a coarse voxel copy of the car. Stored in aInfo.y.
import type { BufferGeometry } from 'three';
import { K } from './kit.ts';
const H = 0.032, X0 = -1.12, Y0 = -0.02, Z0 = -2.5, NX = 70, NY = 36, NZ = 172;
export function bakeAO(g: BufferGeometry, rays: number): void {
  const p = g.getAttribute('position').array as Float32Array, n = g.getAttribute('normal').array as Float32Array, info = g.getAttribute('aInfo').array as Float32Array, idx = g.getIndex()!.array;
  const vox = new Uint8Array(NX * NY * NZ);
  for (let t = 0; t < idx.length; t += 3) {
    const kd = info[idx[t] * 4]; if (kd === K.TRIM || kd === K.METAL) continue;      // hair-thin parts would smudge the panel under them
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const m = Math.max(Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]), Math.hypot(p[a] - p[c], p[a + 1] - p[c + 1], p[a + 2] - p[c + 2]), Math.hypot(p[b] - p[c], p[b + 1] - p[c + 1], p[b + 2] - p[c + 2]));
    const k = Math.max(1, Math.ceil(m / H));
    for (let i = 0; i <= k; i++) for (let j = 0; j <= k - i; j++) {
      const u = i / k, v = j / k, w = 1 - u - v;
      const x = ((p[a] * w + p[b] * u + p[c] * v) - X0) / H | 0, y = ((p[a + 1] * w + p[b + 1] * u + p[c + 1] * v) - Y0) / H | 0, z = ((p[a + 2] * w + p[b + 2] * u + p[c + 2] * v) - Z0) / H | 0;
      if (x >= 0 && y >= 0 && z >= 0 && x < NX && y < NY && z < NZ) vox[(z * NY + y) * NX + x] = 1;
    }
  }
  const dirs: number[] = []; for (let i = 0; i < rays; i++) { const y = 1 - (i + .5) / rays * 2, r = Math.sqrt(1 - y * y), a = i * 2.399963; dirs.push(Math.cos(a) * r, y, Math.sin(a) * r); }
  const steps = 14;
  for (let v = 0; v < p.length; v += 3) {
    const nx = n[v], ny = n[v + 1], nz = n[v + 2], ox = p[v] + nx * H * 1.7, oy = p[v + 1] + ny * H * 1.7, oz = p[v + 2] + nz * H * 1.7; let sum = 0, wt = 0;
    for (let d = 0; d < dirs.length; d += 3) {
      const dx = dirs[d], dy = dirs[d + 1], dz = dirs[d + 2], c = dx * nx + dy * ny + dz * nz; if (c < 0.08) continue;
      wt += c; let vis = 1;
      for (let s = 1; s <= steps; s++) {
        const q = s * H * 1.05, y = oy + dy * q; if (y < 0) { vis = Math.min(1, .42 + q * .9); break; }
        const x = (ox + dx * q - X0) / H | 0, yi = (y - Y0) / H | 0, z = (oz + dz * q - Z0) / H | 0;
        if (x < 0 || x >= NX || yi >= NY || z < 0 || z >= NZ) break;
        if (vox[(z * NY + yi) * NX + x]) { vis = Math.min(1, (s - 1) / steps * .85); break; }
      }
      sum += c * vis;
    }
    info[v / 3 * 4 + 1] = wt ? Math.pow(sum / wt, .9) : 1;
  }
}
