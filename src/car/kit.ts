// Geometry kit for the car. Authoring space is (xf, y, z): metres behind the front axle, to the LEFT, up.
// World space of the model: X = y (left), Y = z (up), Z = 1.7 - xf (forward). Origin: ground under mid-wheelbase.
import { BufferAttribute, BufferGeometry, Sphere, Vector3 } from 'three';

export type V = [number, number, number];
export type Row = V[];
export const HALF_WB = 1.7;

/** Surface kinds. The body shader looks up colour, roughness, metalness and coat by kind. */
export const K = {
  PAINT: 0, CARBON: 1, FLOOR: 2, BLACK: 3, METAL: 4, SUIT: 5, TCAM: 6, VISOR: 7, MIRROR: 8, LIGHT: 9, HELMET: 10,
  TYRE: 11, RIM: 12, SPOKE: 13, DISC: 14, WING: 15, GLOVE: 16, NUT: 17, TRIM: 18, HOT: 19, FWING: 20, BUTTON: 21, PAD: 22, CALIPER: 23, WHEELBODY: 24,
} as const;
/** Moving groups, resolved in the vertex shader. 1-4 spinning wheels FL FR RL RR, 5-8 uprights, 9 steering wheel, 10 head. */
export const HUB = { NONE: 0, SPIN: 1, UPRIGHT: 5, STEER: 9, HEAD: 10 } as const;

export interface LoftOpts {
  kind: number | ((i: number, j: number) => number);
  hub?: number;
  weight?: (i: number, j: number) => number;   // 1 = fully follows the hub
  caps?: boolean | [boolean, boolean];
  capKind?: number;
  open?: boolean;                              // section is an open strip, not a ring
  flip?: boolean;
  uv?: (i: number, j: number) => [number, number];
  normal?: (p: V, n: V) => V;                  // override, authoring space
}

export class Bin {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; info: number[] = []; idx: number[] = [];
  private vert(p: V, n: V, u: [number, number], kind: number, hub: number, w: number) {
    this.pos.push(p[1], p[2], HALF_WB - p[0]); this.nor.push(n[1], n[2], -n[0]); this.uv.push(u[0], u[1]); this.info.push(kind, 1, hub, w);
    return this.pos.length / 3 - 1;
  }
  /** Skin a stack of sections. Normals are smooth across the skin and creased at the caps. Orientation is fixed by signed volume. */
  loft(rows: Row[], o: LoftOpts): void {
    const R = rows.length, C = rows[0].length, open = !!o.open, cols = open ? C - 1 : C;
    const cap = Array.isArray(o.caps) ? o.caps : [!!o.caps, !!o.caps];
    const nx = new Float64Array(R * C * 3);
    let cx = 0, cy = 0, cz = 0; for (const r of rows) for (const p of r) { cx += p[0]; cy += p[1]; cz += p[2]; }
    const N = R * C; cx /= N; cy /= N; cz /= N;
    let vol = 0;
    const face = (a: V, b: V, c: V, ids: number[] | null) => {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
      vol += (a[0] - cx) * fx + (a[1] - cy) * fy + (a[2] - cz) * fz;
      if (ids) for (const k of ids) { nx[k * 3] += fx; nx[k * 3 + 1] += fy; nx[k * 3 + 2] += fz; }
    };
    for (let i = 0; i < R - 1; i++) for (let j = 0; j < cols; j++) {
      const k = (j + 1) % C, a = rows[i][j], b = rows[i][k], c = rows[i + 1][k], d = rows[i + 1][j];
      face(a, b, c, [i * C + j, i * C + k, (i + 1) * C + k]); face(a, c, d, [i * C + j, (i + 1) * C + k, (i + 1) * C + j]);
    }
    const zip = (r: Row, f: (a: number, b: number, c: number) => void) => { let a = 0, b = C - 1; while (b - a > 1) { f(a, b, a + 1); a++; if (b - a > 1) { f(a, b, b - 1); b--; } } };
    if (cap[0]) zip(rows[0], (a, b, c) => face(rows[0][a], rows[0][b], rows[0][c], null));
    if (cap[1]) zip(rows[R - 1], (a, b, c) => face(rows[R - 1][a], rows[R - 1][c], rows[R - 1][b], null));
    // the authoring frame is mirrored relative to world space, so a positive volume here means inward in world winding
    let sg = vol >= 0 ? 1 : -1; if (o.flip) sg = -sg;
    const hub = o.hub ?? 0, wt = o.weight;
    const map = new Map<number, number>();
    const get = (i: number, j: number, jw: number, kind: number) => {
      const key = (i * (C + 1) + jw) * 64 + kind; let v = map.get(key);
      if (v === undefined) {
        const q = (i * C + j) * 3; let x = nx[q] * sg, y = nx[q + 1] * sg, z = nx[q + 2] * sg; const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
        v = this.vert(rows[i][j], o.normal && kind === 0 ? o.normal(rows[i][j], [x, y, z]) : [x, y, z], o.uv ? o.uv(i, jw) : [jw / cols, i / (R - 1)], kind, hub, wt ? wt(i, j) : hub ? 1 : 0); map.set(key, v);
      }
      return v;
    };
    const tri = (a: number, b: number, c: number) => { if (sg > 0) this.idx.push(a, c, b); else this.idx.push(a, b, c); };
    for (let i = 0; i < R - 1; i++) for (let j = 0; j < cols; j++) {
      const kd = typeof o.kind === 'number' ? o.kind : o.kind(i, j), k = (j + 1) % C;
      const a = get(i, j, j, kd), b = get(i, k, j + 1, kd), c = get(i + 1, k, j + 1, kd), d = get(i + 1, j, j, kd);
      tri(a, b, c); tri(a, c, d);
    }
    for (const e of [0, 1]) if (cap[e]) {
      const r = rows[e ? R - 1 : 0], ri = e ? R - 1 : 0, kd = o.capKind ?? (typeof o.kind === 'number' ? o.kind : o.kind(e ? R - 2 : 0, 0));
      let x = 0, y = 0, z = 0;
      for (let j = 0; j < C; j++) { const a = r[j], b = r[(j + 1) % C]; x += (a[1] - b[1]) * (a[2] + b[2]); y += (a[2] - b[2]) * (a[0] + b[0]); z += (a[0] - b[0]) * (a[1] + b[1]); }
      const f = (e ? 1 : -1) * sg, l = Math.hypot(x, y, z) || 1, n: V = [x / l * f, y / l * f, z / l * f];
      const base = r.map((p, j) => this.vert(p, n, o.uv ? o.uv(ri, j) : [j / C, e], kd, hub, wt ? wt(ri, j) : hub ? 1 : 0));
      zip(r, (a, b, c) => { if (e) tri(base[a], base[c], base[b]); else tri(base[a], base[b], base[c]); });
    }
  }
  build(): BufferGeometry {
    const g = new BufferGeometry(), n = this.pos.length / 3;
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('aInfo', new BufferAttribute(new Float32Array(this.info), 4));
    g.setIndex(new BufferAttribute(n > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx), 1));
    g.boundingSphere = new Sphere(new Vector3(0, 0.45, 0), 2.95);
    return g;
  }
}

// ---------------------------------------------------------------- curves
/** Monotone cubic through rows of numbers. C1, never overshoots, so panels do not bulge. */
export function pchip(t: number[], v: number[][]): (x: number) => number[] {
  const n = t.length, m = v[0].length, d = v.map(() => new Array<number>(m).fill(0));
  for (let q = 0; q < m; q++) {
    const s: number[] = []; for (let i = 0; i < n - 1; i++) s.push((v[i + 1][q] - v[i][q]) / (t[i + 1] - t[i]));
    for (let i = 1; i < n - 1; i++) if (s[i - 1] * s[i] > 0) { const h0 = t[i] - t[i - 1], h1 = t[i + 1] - t[i], a = 2 * h1 + h0, b = h1 + 2 * h0; d[i][q] = (a + b) / (a / s[i - 1] + b / s[i]); }
    d[0][q] = s[0]; d[n - 1][q] = s[n - 2];
  }
  return x => {
    let i = 0; while (i < n - 2 && x > t[i + 1]) i++;
    const h = t[i + 1] - t[i], u = Math.min(1, Math.max(0, (x - t[i]) / h)), a = v[i], b = v[i + 1], u2 = u * u, u3 = u2 * u;
    return a.map((p, q) => (2 * u3 - 3 * u2 + 1) * p + (u3 - 2 * u2 + u) * h * d[i][q] + (3 * u2 - 2 * u3) * b[q] + (u3 - u2) * h * d[i + 1][q]);
  };
}
/** Resample stations along accumulated length so that no gap exceeds `step`. Works for sections that double back (lips). */
export function refine(st: number[][], step: number, maxK = 14): number[][] {
  const t = [0]; for (let i = 1; i < st.length; i++) t.push(t[i - 1] + Math.max(0.004, Math.hypot(st[i][0] - st[i - 1][0], (st[i][2] - st[i - 1][2]) * 0.8)));
  const f = pchip(t, st), out: number[][] = [];
  for (let i = 0; i < st.length - 1; i++) { const k = Math.max(1, Math.min(maxK, Math.round((t[i + 1] - t[i]) / step))); for (let j = 0; j < k; j++) out.push(f(t[i] + (t[i + 1] - t[i]) * j / k)); }
  out.push(st[st.length - 1].slice()); return out;
}
export const sampler = (st: number[][]) => pchip(st.map(s => s[0]), st);
export function catmull(p: V[], n: number): V[] {
  const o: V[] = [], m = p.length - 1;
  for (let i = 0; i <= n; i++) {
    const f = i / n * m, k = Math.min(m - 1, Math.floor(f)), t = f - k, a = p[Math.max(0, k - 1)], b = p[k], c = p[k + 1], d = p[Math.min(m, k + 2)];
    o.push([0, 1, 2].map(q => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t * t)) as V);
  }
  return o;
}
export const clamp = (x: number, a = 0, b = 1) => x < a ? a : x > b ? b : x;
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: V): V => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// ---------------------------------------------------------------- sections
/** Superellipse station: [xf, yc, halfW, zBottom, zTop, nTop, nBottom, undercut] */
export function sePoint(s: number[], a: number): [number, number] {
  const [, yc, w, zb, zt, nt, nb, u = 0] = s, zc = (zb + zt) / 2, h = (zt - zb) / 2, c = Math.cos(a), sn = Math.sin(a), n = sn > 0 ? nt : nb;
  let y = Math.sign(c) * Math.abs(c) ** (2 / n) * w; const z = Math.sign(sn) * Math.abs(sn) ** (2 / n) * h;
  if (sn < 0) y *= 1 - u * Math.abs(z / h);
  return [yc + y, zc + z];
}
export function seRing(s: number[], N: number): Row { const r: Row = []; for (let i = 0; i < N; i++) { const [y, z] = sePoint(s, (i + 0.5) / N * Math.PI * 2); r.push([s[0], y, z]); } return r; }
/** Approximate signed distance to a superellipse station (negative inside). */
export function seDist(s: number[], y: number, z: number): number {
  const [, yc, w, zb, zt, nt, nb, u = 0] = s, zc = (zb + zt) / 2, h = (zt - zb) / 2, n = z > zc ? nt : nb, zz = Math.abs(z - zc) / h;
  const ww = z < zc ? w * Math.max(0.05, 1 - u * Math.min(zz, 1.2)) : w, yy = Math.abs(y - yc) / ww;
  return ((yy ** n + zz ** n) ** (1 / n) - 1) * Math.min(w, h);
}
export const smin = (a: number, b: number, k: number) => { if (k <= 1e-4) return Math.min(a, b); const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };

/** Aerofoil section between a leading and trailing edge point. n = direction of thickness and camber. */
export function foil(le: V, te: V, n: V, t: number, cam: number, N: number): Row {
  const r: Row = [], c = Math.hypot(...sub(te, le));
  for (let i = 0; i < 2 * N; i++) {
    const top = i < N, k = top ? 1 - i / (N - 0.5) : (i - N + 1) / (N - 0.5), kk = clamp(top ? k : k - 0.5 / (N - 0.5), 0, 1), u = (1 - Math.cos(kk * Math.PI)) / 2;
    const th = 5 * t * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u ** 3 - 0.1015 * u ** 4) + 0.0009 / c * u, o = (cam * 4 * u * (1 - u) + (top ? th : -th)) * c;
    r.push([le[0] + (te[0] - le[0]) * u + n[0] * o, le[1] + (te[1] - le[1]) * u + n[1] * o, le[2] + (te[2] - le[2]) * u + n[2] * o]);
  }
  return r;
}
/** Flat plate section with rounded edges, constant thickness T in metres, optional bow. */
export function slab(le: V, te: V, n: V, T: number, N: number, bow = 0): Row {
  const r: Row = [], c = Math.hypot(...sub(te, le)), e = Math.min(0.45, T * 0.6 / c);
  const us = [0, e * 0.15, e * 0.55, e]; for (let i = 1; i < N; i++) us.push(e + (1 - 2 * e) * i / N); us.push(1 - e, 1 - e * 0.55, 1 - e * 0.15, 1);
  const h = (u: number) => { const d = Math.min(u, 1 - u) / e; return d >= 1 ? 1 : Math.sqrt(Math.max(0, 1 - (1 - d) ** 2)); };
  const put = (u: number, s: number) => { const o = s * h(u) * T / 2 + bow * 4 * u * (1 - u); r.push([le[0] + (te[0] - le[0]) * u + n[0] * o, le[1] + (te[1] - le[1]) * u + n[1] * o, le[2] + (te[2] - le[2]) * u + n[2] * o]); };
  for (let i = us.length - 1; i >= 0; i--) put(us[i], 1);
  for (let i = 1; i < us.length - 1; i++) put(us[i], -1);
  return r;
}
/** Sweep an elliptical section along a path. radii(t) = [along `side`, along `up`]. */
export function sweep(path: V[], radii: (t: number, i: number) => [number, number], N: number, upHint: V = [0, 0, 1], pow = 2): Row[] {
  return path.map((p, i) => {
    const T = unit(sub(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)]));
    const S = unit(cross(T, upHint)), U = cross(S, T), [a, b] = radii(i / (path.length - 1), i), r: Row = [];
    for (let j = 0; j < N; j++) { const q = j / N * Math.PI * 2, c0 = Math.cos(q), s0 = Math.sin(q), c = Math.sign(c0) * Math.abs(c0) ** (2 / pow) * a, s = Math.sign(s0) * Math.abs(s0) ** (2 / pow) * b; r.push([p[0] + S[0] * c + U[0] * s, p[1] + S[1] * c + U[1] * s, p[2] + S[2] * c + U[2] * s]); }
    return r;
  });
}
/** Ellipsoid as a loft along y. */
export function blob(c: V, r: V, nu: number, nv: number): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i <= nv; i++) { const a = clamp(i / nv, 0.004, 0.996) * Math.PI, y = -Math.cos(a), s = Math.sin(a); const q: Row = []; for (let j = 0; j < nu; j++) { const b = j / nu * Math.PI * 2; q.push([c[0] + Math.cos(b) * s * r[0], c[1] + y * r[1], c[2] + Math.sin(b) * s * r[2]]); } rows.push(q); }
  return rows;
}
/** Revolve a profile [offset along axle (outward +), radius] about the axle through (xf, y, z). side = +1 left. */
export function lathe(c: V, side: number, prof: [number, number][], N: number, closed = false): Row[] {
  const p = closed ? [...prof, prof[0]] : prof;
  return p.map(([o, r]) => { const q: Row = []; for (let j = 0; j < N; j++) { const a = j / N * Math.PI * 2; q.push([c[0] - Math.cos(a) * r, c[1] + side * o, c[2] + Math.sin(a) * r]); } return q; });
}
export const mirror = (rows: Row[]): Row[] => rows.map(r => r.map(p => [p[0], -p[1], p[2]] as V));
