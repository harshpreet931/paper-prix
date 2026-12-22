// Growable vertex buffers and a few solid shapes. Scenery is written into one Geo per stretch of lap, then becomes one mesh.
import { BufferAttribute, BufferGeometry, Color, Mesh, type Material } from 'three';
import { castReveal } from './materials';

export type V3 = [number, number, number];
export interface Frame { o: V3; r: V3; u: V3; f: V3 } // origin, right, up, forward
export const frame = (x: number, y: number, z: number, fx: number, fz: number): Frame => { const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l; return { o: [x, y, z], f: [fx, 0, fz], u: [0, 1, 0], r: [-fz, 0, fx] }; };
export const at = (F: Frame, a: number, b: number, c: number): V3 => [F.o[0] + F.r[0] * a + F.u[0] * b + F.f[0] * c, F.o[1] + F.r[1] * a + F.u[1] * b + F.f[1] * c, F.o[2] + F.r[2] * a + F.u[2] * b + F.f[2] * c];
export const shift = (F: Frame, a: number, b: number, c: number): Frame => ({ ...F, o: at(F, a, b, c) });
export interface Skin { c: V3; rough: number; metal: number; pat: number }
const col = new Color();
/** Skin from an sRGB hex colour. */
export const skin = (hex: string | number, rough = .8, metal = 0, pat = 0): Skin => { col.set(hex as any); return { c: [col.r, col.g, col.b], rough, metal, pat }; };
export const tint = (s: Skin, k: number): Skin => ({ ...s, c: [s.c[0] * k, s.c[1] * k, s.c[2] * k] });

/** Winding must agree with the stored normals: the shader flips normals on back faces. */
export function orient(p: ArrayLike<number>, n: ArrayLike<number>, idx: number[], from = 0) {
  for (let q = from; q < idx.length; q += 3) { const a = idx[q] * 3, b = idx[q + 1] * 3, c = idx[q + 2] * 3, ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    if ((uy * vz - uz * vy) * (n[a] + n[b] + n[c]) + (uz * vx - ux * vz) * (n[a + 1] + n[b + 1] + n[c + 1]) + (ux * vy - uy * vx) * (n[a + 2] + n[b + 2] + n[c + 2]) < 0) { const t = idx[q + 1]; idx[q + 1] = idx[q + 2]; idx[q + 2] = t; } }
}
export class Geo {
  p: number[] = []; n: number[] = []; c: number[] = []; m: number[] = []; t: number[] = []; s: number[] = []; i: number[] = [];
  lap = 0; // current aS
  map = false; // also expose the coordinates as the standard uv
  get count() { return this.p.length / 3; }
  v(p: V3, n: V3, k: Skin, u = 0, v = 0, ao = 1): number { this.p.push(p[0], p[1], p[2]); this.n.push(n[0], n[1], n[2]); this.c.push(k.c[0] * ao, k.c[1] * ao, k.c[2] * ao); this.m.push(k.rough, k.metal, k.pat); this.t.push(u, v); this.s.push(this.lap); return this.p.length / 3 - 1; }
  tri(a: number, b: number, c: number) { this.i.push(a, b, c); }
  /** Four corners counter-clockwise seen from outside. */
  quad(a: V3, b: V3, c: V3, d: V3, k: Skin, u0 = 0, v0 = 0, u1 = 1, v1 = 1, aoLow = 1, aoHigh = 1) {
    const e: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], g: V3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let n: V3 = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]]; const l = Math.hypot(...n) || 1; n = [n[0] / l, n[1] / l, n[2] / l];
    const A = this.v(a, n, k, u0, v0, aoLow), B = this.v(b, n, k, u1, v0, aoLow), C = this.v(c, n, k, u1, v1, aoHigh), D = this.v(d, n, k, u0, v1, aoHigh); this.i.push(A, B, C, A, C, D);
  }
  /** Box centred on x and z, standing on y. Sizes along right, up, forward. uv in metres. */
  box(F: Frame, w: number, h: number, d: number, k: Skin, faces = 63, aoLow = 1) {
    const a = w / 2, c = d / 2, P = (x: number, y: number, z: number) => at(F, x, y, z);
    // F is (right, up, forward) = left-handed order here, so corners are wound for outward normals explicitly
    if (faces & 1) this.quad(P(a, 0, -c), P(a, h, -c), P(a, h, c), P(a, 0, c), k, 0, 0, h, d, 1, 1);
    if (faces & 2) this.quad(P(-a, 0, c), P(-a, h, c), P(-a, h, -c), P(-a, 0, -c), k, 0, 0, h, d, 1, 1);
    if (faces & 4) this.quad(P(a, 0, c), P(a, h, c), P(-a, h, c), P(-a, 0, c), k, 0, 0, h, w, 1, 1);
    if (faces & 8) this.quad(P(-a, 0, -c), P(-a, h, -c), P(a, h, -c), P(a, 0, -c), k, 0, 0, h, w, 1, 1);
    if (faces & 16) this.quad(P(-a, h, -c), P(-a, h, c), P(a, h, c), P(a, h, -c), k, 0, 0, d, w);
    if (faces & 32) this.quad(P(-a, 0, c), P(-a, 0, -c), P(a, 0, -c), P(a, 0, c), k, 0, 0, d, w, .6, .6);
    if (aoLow !== 1) { const from = this.c.length / 3 - 4 * ([1, 2, 4, 8, 16, 32].filter(b => faces & b).length); for (let q = from; q < this.c.length / 3; q++) { const y = this.p[q * 3 + 1] - F.o[1]; if (y < h * .5) for (let e = 0; e < 3; e++) this.c[q * 3 + e] *= aoLow; } }
  }
  /** Wall quad with explicit uv, from a to b along the ground, rising h. Outward side is to the right of a->b seen from above... both sides render. */
  wall(a: V3, b: V3, h: number, k: Skin, u0: number, v0: number, u1: number, v1: number, aoLow = 1) { this.quad(a, b, [b[0], b[1] + h, b[2]], [a[0], a[1] + h, a[2]], k, u0, v0, u1, v1, aoLow, 1); }
  /** Round bar between two points. */
  bar(a: V3, b: V3, r0: number, r1: number, k: Skin, seg = 6, cap = false) {
    let d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const L = Math.hypot(...d) || 1; d = [d[0] / L, d[1] / L, d[2] / L];
    const h: V3 = Math.abs(d[1]) > .9 ? [1, 0, 0] : [0, 1, 0]; let u: V3 = [d[1] * h[2] - d[2] * h[1], d[2] * h[0] - d[0] * h[2], d[0] * h[1] - d[1] * h[0]]; const ul = Math.hypot(...u); u = [u[0] / ul, u[1] / ul, u[2] / ul];
    const w: V3 = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]], base = this.count;
    for (let q = 0; q <= seg; q++) { const t = q / seg * Math.PI * 2, c = Math.cos(t), s = Math.sin(t), n: V3 = [u[0] * c + w[0] * s, u[1] * c + w[1] * s, u[2] * c + w[2] * s]; this.v([a[0] + n[0] * r0, a[1] + n[1] * r0, a[2] + n[2] * r0], n, k, q / seg, 0); this.v([b[0] + n[0] * r1, b[1] + n[1] * r1, b[2] + n[2] * r1], n, k, q / seg, L); }
    for (let q = 0; q < seg; q++) { const e = base + q * 2; this.i.push(e, e + 2, e + 1, e + 1, e + 2, e + 3); }
    if (cap) { const m = this.v(b, d, k); const r: number[] = []; for (let q = 0; q < seg; q++) { const t = q / seg * Math.PI * 2, c = Math.cos(t), s = Math.sin(t); r.push(this.v([b[0] + (u[0] * c + w[0] * s) * r1, b[1] + (u[1] * c + w[1] * s) * r1, b[2] + (u[2] * c + w[2] * s) * r1], d, k)); } for (let q = 0; q < seg; q++) this.i.push(m, r[q], r[(q + 1) % seg]); }
  }
  geometry(): BufferGeometry {
    orient(this.p, this.n, this.i);
    const g = new BufferGeometry(); const f = (a: number[], n: number) => new BufferAttribute(new Float32Array(a), n);
    g.setAttribute('position', f(this.p, 3)); g.setAttribute('normal', f(this.n, 3)); g.setAttribute('color', f(this.c, 3)); g.setAttribute('aMat', f(this.m, 3)); g.setAttribute('aUV', f(this.t, 2)); if (this.map) g.setAttribute('uv', g.getAttribute('aUV')); g.setAttribute('aS', f(this.s, 1));
    g.setIndex(this.count > 65535 ? new BufferAttribute(new Uint32Array(this.i), 1) : new BufferAttribute(new Uint16Array(this.i), 1)); g.computeBoundingSphere(); return g;
  }
  mesh(mat: Material, cast: boolean, receive = true): Mesh { const m = new Mesh(this.geometry(), mat); m.castShadow = cast; m.receiveShadow = receive; if (cast) castReveal(m, { side: 2 }); m.matrixAutoUpdate = false; return m; }
}
/** One Geo per stretch of lap. */
export class Chunks {
  list: Geo[]; constructor(public len: number, public size: number) { this.list = Array.from({ length: Math.max(1, Math.ceil(len / size)) }, () => new Geo()); }
  at(s: number): Geo { s = ((s % this.len) + this.len) % this.len; const g = this.list[Math.min(this.list.length - 1, Math.floor(s / this.size))]; g.lap = s; return g; }
}
