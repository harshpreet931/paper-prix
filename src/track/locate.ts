// Where is this point on the circuit? Allocation-free. The hint keeps a car on its own deck of a bridge.
import type { Loc, Track } from '../contracts';

const CELL = 32;
interface Hash { x0: number; z0: number; w: number; h: number; head: Int32Array; next: Int32Array }
const hashes = new WeakMap<Track, Hash>();
function hashOf(t: Track): Hash {
  let q = hashes.get(t); if (q) return q;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (let i = 0; i < t.n; i++) { x0 = Math.min(x0, t.x[i]); x1 = Math.max(x1, t.x[i]); z0 = Math.min(z0, t.z[i]); z1 = Math.max(z1, t.z[i]); }
  const w = Math.floor((x1 - x0) / CELL) + 1, h = Math.floor((z1 - z0) / CELL) + 1; q = { x0, z0, w, h, head: new Int32Array(w * h).fill(-1), next: new Int32Array(t.n) };
  for (let i = 0; i < t.n; i++) { const c = Math.floor((t.z[i] - z0) / CELL) * w + Math.floor((t.x[i] - x0) / CELL); q.next[i] = q.head[c]; q.head[c] = i; }
  hashes.set(t, q); return q;
}
/** Nearest sample anywhere on the circuit. Pass `y` (height) to pick the right deck of a bridge. */
export function nearest(t: Track, x: number, z: number, y = NaN): number {
  const q = hashOf(t), cx = Math.floor((x - q.x0) / CELL), cz = Math.floor((z - q.z0) / CELL); let best = Infinity, at = 0;
  const lim = q.w + q.h + Math.max(0, -cx, cx - q.w) + Math.max(0, -cz, cz - q.h);
  for (let r = 0; r <= lim; r++) {
    if (r > 0 && best <= ((r - 1) * CELL) ** 2) break;
    for (let b = -r; b <= r; b++) { const Z = cz + b; if (Z < 0 || Z >= q.h) continue; const step = b === -r || b === r ? 1 : 2 * r || 1;
      for (let a = -r; a <= r; a += step) { const X = cx + a; if (X < 0 || X >= q.w) continue;
        for (let i = q.head[Z * q.w + X]; i >= 0; i = q.next[i]) { const dx = t.x[i] - x, dz = t.z[i] - z; let d = dx * dx + dz * dz; if (y === y && Math.abs(t.y[i] - y) > 3) d += 1e4; if (d < best) { best = d; at = i; } } } }
  }
  return at;
}

export const makeLoc = (): Loc => ({ i: -1, s: 0, n: 0, heading: 0 });
/**
 * Project a world point on the centreline. `hint` = last known sample index, or -1 to search everywhere.
 * out.i = nearest sample (pass it back as the next hint), out.s in [0, length), out.n > 0 to the right,
 * out.heading = yaw of the track tangent (0 faces +Z). s and n are continuous between samples, to third order in ds.
 */
export function locate(t: Track, x: number, z: number, hint: number, out: Loc = makeLoc()): Loc {
  const n = t.n; let b: number;
  if (hint < 0 || hint >= n || hint !== hint) b = nearest(t, x, z);
  else {
    b = hint | 0; let dx = t.x[b] - x, dz = t.z[b] - z, best = dx * dx + dz * dz;
    // look a little way both ways, and keep walking while it gets closer
    for (let dir = -1; dir <= 1; dir += 2) for (let i = hint | 0, miss = 0; miss < 6;) { i += dir; if (i < 0) i += n; else if (i >= n) i -= n; dx = t.x[i] - x; dz = t.z[i] - z; const d = dx * dx + dz * dz; if (d < best) { best = d; b = i; miss = 0; } else miss++; }
    if (best > 900) { const g = nearest(t, x, z); dx = t.x[g] - x; dz = t.z[g] - z; if (dx * dx + dz * dz < best * 0.25) b = g; }
  }
  const tx = t.tx[b], tz = t.tz[b], k = t.k[b], rx = x - t.x[b], rz = z - t.z[b], along = rx * tx + rz * tz, c = -rx * tz + rz * tx, den = Math.max(0.2, 1 - c * k);
  let u = along / den; const lim = t.ds; u = u > lim ? lim : u < -lim ? -lim : u;
  let s = b * t.ds + u; if (s < 0) s += t.length; else if (s >= t.length) s -= t.length;
  out.i = b; out.s = s; out.n = c - 0.5 * k * along * along / den; out.heading = Math.atan2(tx, tz) - k * u;
  return out;
}
