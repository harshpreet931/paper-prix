// Line arithmetic for the drawing sheet. Pure: no DOM, no randomness.

export type P = ArrayLike<number>;                                       // [x, y, ...]
export const lengthOf = (p: P[]) => { let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return l; };

/** n equal steps. Closed lines return n points without repeating the first; open lines return n + 1. */
export function resample(p: P[], n: number, closed = false, channels = 2): number[][] {
  const q = closed ? [...p, p[0]] : p, L = lengthOf(q), out: number[][] = [];
  if (!q.length) return out;
  const total = closed ? n : n + 1; let i = 1, acc = 0;
  for (let k = 0; k < total; k++) {
    const want = (L * k) / n;
    while (i < q.length - 1 && acc + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]) < want) { acc += Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]); i++; }
    if (i >= q.length) { out.push(Array.from({ length: channels }, (_, c) => q[0][c] ?? 0)); continue; }
    const a = q[i - 1], b = q[i], seg = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, t = Math.min(1, Math.max(0, (want - acc) / seg)), r: number[] = [];
    for (let c = 0; c < channels; c++) r.push(a[c] + (b[c] - a[c]) * t);
    out.push(r);
  }
  return out;
}

export function gauss(p: number[][], sigma: number, closed: boolean): number[][] {
  const R = Math.ceil(sigma * 2.6); if (R < 1) return p;
  const w: number[] = []; for (let i = -R; i <= R; i++) w.push(Math.exp(-.5 * (i / sigma) ** 2));
  const n = p.length;
  return p.map((_, i) => {
    // Near an open end the window shrinks symmetrically, so the ends stay put.
    const lim = closed ? R : Math.min(R, i, n - 1 - i); let x = 0, y = 0, s = 0;
    for (let j = -lim; j <= lim; j++) { const q = p[closed ? (i + j + n * 4) % n : i + j], k = w[j + R]; x += q[0] * k; y += q[1] * k; s += k; }
    return [x / s, y / s];
  });
}

/** Where segment ab meets cd: [t, u] or null. */
export function meet(a: P, b: P, c: P, d: P): [number, number] | null {
  const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1], den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
  return t >= 0 && t < 1 && u >= 0 && u < 1 ? [t, u] : null;
}

/** A finger often sails past the start. If the last part of the line crosses the first part, cut both tails there. */
export function trimOvershoot<T extends P>(p: T[]): T[] {
  const n = p.length, L = lengthOf(p); if (n < 12) return p;
  let i1 = 0, l = 0; while (i1 < n - 1 && l < L * .15) { l += Math.hypot(p[i1 + 1][0] - p[i1][0], p[i1 + 1][1] - p[i1][1]); i1++; }
  let j0 = n - 1; l = 0; while (j0 > i1 + 1 && l < L * .15) { l += Math.hypot(p[j0][0] - p[j0 - 1][0], p[j0][1] - p[j0 - 1][1]); j0--; }
  for (let j = n - 2; j >= j0; j--) for (let i = 0; i < i1; i++) if (meet(p[j], p[j + 1], p[i], p[i + 1])) return p.slice(i + 1, j + 1);
  return p;
}

/** Points that bridge the gap from the end back to the start, leaving and arriving along the line. */
export function closingCurve(p: P[]): number[][] {
  const n = p.length, e = p[n - 1], s = p[0], gap = Math.hypot(e[0] - s[0], e[1] - s[1]);
  if (n < 6 || gap < 1) return [];
  const back = (from: number, dir: 1 | -1) => { let i = from, l = 0; while (i + dir >= 0 && i + dir < n && l < 24) { l += Math.hypot(p[i + dir][0] - p[i][0], p[i + dir][1] - p[i][1]); i += dir; } const dx = (p[from][0] - p[i][0]) * -dir, dy = (p[from][1] - p[i][1]) * -dir, q = Math.hypot(dx, dy) || 1; return [dx / q, dy / q]; };
  const te = back(n - 1, -1), ts = back(0, 1), m = gap * 1.1, out: number[][] = [], steps = Math.max(3, Math.ceil(gap / 6));
  for (let i = 1; i < steps; i++) {
    const t = i / steps, a = 2 * t ** 3 - 3 * t * t + 1, b = t ** 3 - 2 * t * t + t, c = -2 * t ** 3 + 3 * t * t, d = t ** 3 - t * t;
    out.push([a * e[0] + b * m * te[0] + c * s[0] + d * m * ts[0], a * e[1] + b * m * te[1] + c * s[1] + d * m * ts[1]]);
  }
  return out;
}

/** Smooth closed loop through keyboard points (centripetal enough for hand-placed spacing). */
export function loopThrough(p: P[], per = 14): number[][] {
  const n = p.length, out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = p[(i - 1 + n) % n], b = p[i], c = p[(i + 1) % n], d = p[(i + 2) % n];
    for (let j = 0; j < per; j++) { const t = j / per, f = (k: number) => .5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3); out.push([f(0), f(1)]); }
  }
  return out;
}

/** Lines two closed loops up index by index: rotation of b that sits closest to a. */
export function align(a: number[][], b: number[][]): number[][] {
  const n = a.length; let best = 0, bd = 1e18;
  const cost = (o: number, st: number) => { let d = 0; for (let i = 0; i < n; i += st) { const p = a[i], q = b[(i + o) % n]; d += (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2; } return d * st; };
  for (let o = 0; o < n; o += 8) { const d = cost(o, 8); if (d < bd) { bd = d; best = o; } }
  const c = best; for (let o = c - 8; o <= c + 8; o++) { const w = (o + n) % n, d = cost(w, 4); if (d < bd) { bd = d; best = w; } }
  return a.map((_, i) => b[(i + best) % n]);
}

export function bounds(p: P[]) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const q of p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); } return { x0, y0, x1, y1 }; }
