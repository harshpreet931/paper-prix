// Trees. Near: trunk, branches and leaf-cluster cards whose normals follow the crown, so it shades as a volume.
// Far: the same tree photographed at load from 8 directions and 2 heights, with its normals, drawn as one quad and lit live.
import { BufferAttribute, BufferGeometry, Color, DataTexture, DoubleSide, DynamicDrawUsage, FrontSide, InstancedBufferAttribute, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace, Matrix4, Mesh, MeshStandardMaterial, NoBlending, OrthographicCamera, PlaneGeometry, RGBAFormat, Scene, ShaderMaterial, SRGBColorSpace, UnsignedByteType, Vector3, WebGLRenderTarget, type Texture, type WebGLRenderer } from 'three';
import type { FrameCtx, Quality } from '../contracts';
import { offscreen } from './bake';
import type { Field } from './field';
import { orient } from './geo';
import type { Mood, Species } from './moods';
import { castReveal, patch, type Shared } from './materials';
import { clamp, fbm, hash2, lerp, rng, ss } from './util';

// ------------------------------------------------------------------ foliage atlas: 3 leaf sprays and bark on one 1024 sheet
type RGB = [number, number, number];
interface Leafy { kind: 'broad' | 'needle' | 'tuft' | 'reed'; base: RGB; vary: number; size: number; bark: RGB; birch?: boolean } // sRGB 0-255
const LEAF: Record<Species, Leafy> = {
  oak: { kind: 'broad', base: [88, 104, 46], vary: 26, size: 20, bark: [92, 80, 68] },
  birch: { kind: 'broad', base: [112, 126, 58], vary: 28, size: 14, bark: [206, 202, 194], birch: true },
  poplar: { kind: 'broad', base: [98, 114, 52], vary: 24, size: 15, bark: [116, 108, 94] },
  shrub: { kind: 'broad', base: [104, 110, 66], vary: 24, size: 13, bark: [96, 82, 66] },
  reed: { kind: 'reed', base: [146, 136, 98], vary: 20, size: 30, bark: [120, 104, 70] },
  fern: { kind: 'reed', base: [112, 118, 70], vary: 20, size: 30, bark: [96, 90, 60] },
  spruce: { kind: 'needle', base: [54, 76, 48], vary: 15, size: 7, bark: [94, 76, 64] },
  pine: { kind: 'tuft', base: [78, 96, 58], vary: 18, size: 34, bark: [142, 96, 68] },
  stonepine: { kind: 'tuft', base: [78, 98, 48], vary: 18, size: 32, bark: [118, 92, 76] },
};
const SHEET = 1024, TILE = 512;
/** Mip chain whose alpha keeps the same coverage at every size, so crowns do not dissolve with distance. */
function coverageTexture(img: ImageData): DataTexture {
  type Mip = { data: Uint8Array<ArrayBuffer>; width: number; height: number };
  const cover = (d: Uint8Array, k: number) => { let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] * k > 127) n++; return n / (d.length / 4); };
  let cur: Mip = { data: new Uint8Array(img.data), width: img.width, height: img.height }; const want = cover(cur.data, 1), mips: Mip[] = [cur];
  while (cur.width > 1) {
    const w = cur.width >> 1, o = new Uint8Array(w * w * 4), s = cur.data, W = cur.width;
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) for (let c = 0, a = (y * 2 * W + x * 2) * 4; c < 4; c++) o[(y * w + x) * 4 + c] = (s[a + c] + s[a + 4 + c] + s[a + W * 4 + c] + s[a + W * 4 + 4 + c] + 2) >> 2;
    cur = { data: o, width: w, height: w }; mips.push(cur);
  }
  for (let l = 1; l < mips.length - 2; l++) { let lo = .5, hi = 4; for (let q = 0; q < 9; q++) { const m = (lo + hi) / 2; cover(mips[l].data, m) < want ? (lo = m) : (hi = m); } const d = mips[l].data; for (let i = 3; i < d.length; i += 4) d[i] = Math.min(255, d[i] * lo); }
  // averaging leaves also flattens light and dark into paint: give each level back most of the first one's contrast
  const stat = (d: Uint8Array) => { let n = 0, a = 0, b = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 127) { const v = d[i + 1]; n++; a += v; b += v * v; } a /= n || 1; return [a, Math.sqrt(Math.max(1, b / (n || 1) - a * a))]; }, [, s0] = stat(mips[0].data);
  for (let l = 1; l < mips.length - 3; l++) { const d = mips[l].data, [m, sd] = stat(d), k = Math.min(2.4, s0 * .9 / sd) - 1; for (let i = 0; i < d.length; i += 4) { const q = clamp(1 + (d[i + 1] / m - 1) * k, .4, 1.9); d[i] = Math.min(255, d[i] * q); d[i + 1] = Math.min(255, d[i + 1] * q); d[i + 2] = Math.min(255, d[i + 2] * q); } }
  const t = new DataTexture(mips[0].data, SHEET, SHEET, RGBAFormat, UnsignedByteType); t.mipmaps = mips as never; t.generateMipmaps = false; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.colorSpace = SRGBColorSpace; t.anisotropy = 4; t.needsUpdate = true; return t;
}
function foliageSheet(sp: Species): DataTexture {
  const L = LEAF[sp], R = rng(sp.length * 977 + sp.charCodeAt(0)), cv = document.createElement('canvas'); cv.width = cv.height = SHEET; const g = cv.getContext('2d', { willReadFrequently: true })!;
  const shade = (k: number, warm = 0) => `rgb(${clamp(L.base[0] * k + warm * 22, 0, 255) | 0},${clamp(L.base[1] * k + warm * 8, 0, 255) | 0},${clamp(L.base[2] * k - warm * 8, 0, 255) | 0})`;
  const leaf = (x: number, y: number, a: number, s: number, k: number) => {
    const w = s * (.3 + .12 * R()), warm = (R() - .5) * 1.4; g.save(); g.translate(x, y); g.rotate(a);
    g.fillStyle = shade(k, warm); g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(s * .25, -w * 1.25, s * .72, -w, s, 0); g.bezierCurveTo(s * .72, w, s * .25, w * 1.25, 0, 0); g.fill();
    g.fillStyle = shade(k * 1.17, warm); g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(s * .25, -w * 1.25, s * .72, -w, s, 0); g.closePath(); g.fill(); g.restore();
  };
  const twig = (x: number, y: number, a: number, len: number, w: number) => { g.strokeStyle = `rgb(${L.bark.map(v => v * .62 | 0).join()})`; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y); const bx = x + Math.cos(a) * len, by = y + Math.sin(a) * len; g.quadraticCurveTo((x + bx) / 2 + (R() - .5) * len * .2, (y + by) / 2 + (R() - .5) * len * .2, bx, by); g.stroke(); return [bx, by]; };
  for (let t = 0; t < 3; t++) {
    const ox = (t % 2) * TILE, oy = (t >> 1) * TILE, cx = ox + 256, cy = oy + 256; g.save(); g.beginPath(); g.rect(ox + 3, oy + 3, TILE - 6, TILE - 6); g.clip(); 
    if (L.kind === 'broad') { // a bough seen from outside: forked twigs carrying leaves, with sky between them
      const bough = (x: number, y: number, a: number, len: number, d: number, k: number) => {
        const [ex, ey] = twig(x, y, a, len, 1.2 + d * 1.5), n = Math.max(3, Math.round(len / (L.size * .5)));
        for (let q = 1; q <= n; q++) { const v = q / n, px = lerp(x, ex, v), py = lerp(y, ey, v); if (d > 0 && q % 3 === 0) bough(px, py, a + (q % 2 ? 1 : -1) * (.5 + .55 * R()), len * .52 * (1.1 - v * .5), d - 1, k * (.86 + .3 * R())); for (const s of [-1, 1]) if (R() < .8) leaf(px, py, a + s * (.5 + .8 * R()), L.size * (.7 + .55 * R()), k * (.6 + .75 * R())); }
      };
      for (let ring = 0; ring < 3; ring++) { const n = 4 + ring, k = [.5, .78, 1.08][ring]; for (let q = 0; q < n; q++) { const a = (q + ring * .37 + R() * .5) / n * 6.283, r0 = [20, 30, 6][ring]; bough(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0, a, [186, 150, 104][ring] * (.8 + .3 * R()), ring < 2 ? 1 : 1, k); } }
    } else if (L.kind === 'reed') { // stems from the lower edge, some with plumes
      for (let q = 0; q < 190; q++) { const f = q / 190, x0 = ox + 116 + R() * 280, off = (x0 - cx) / 140, h = (190 + 300 * R()) * (1 - .42 * off * off), lean = (R() - .5) * 90 + off * 95, x1 = x0 + lean, y1 = oy + 508 - h, green = R() < .3; g.strokeStyle = green ? `rgb(${104 * (.6 + .5 * f) | 0},${116 * (.6 + .5 * f) | 0},${60 * (.6 + .5 * f) | 0})` : shade(.5 + .6 * f + (R() - .5) * .2, R() - .5); g.lineWidth = 2 + R() * 3.4; g.beginPath(); g.moveTo(x0, oy + 510); g.quadraticCurveTo(x0 + lean * .1, oy + 510 - h * .6, x1, y1); g.stroke(); if (sp === 'reed' && R() < .28) { g.fillStyle = `rgb(${128 + 50 * R() | 0},${98 + 34 * R() | 0},${66 + 20 * R() | 0})`; g.beginPath(); g.ellipse(x1, y1 + 14, 6 + 3 * R(), 28 + 10 * R(), Math.atan2(lean, h) * 1.4, 0, 7); g.fill(); } }
    } else if (L.kind === 'needle') { // a flat spray hanging from the left edge to the right
      // foxtails: a thin twig wrapped in short needles, with air between one and the next
      const tail = (x: number, y: number, a: number, len: number, k: number) => { const [ex, ey] = twig(x, y, a, len, 1.4); for (let q = 0; q < len * .95; q++) { const u = Math.pow(R(), .85), w = (R() < .5 ? -1 : 1) * (.5 + .7 * R()), nl = L.size * (.75 + .6 * R()) * (1 - .45 * u), px = lerp(x, ex, u), py = lerp(y, ey, u); g.strokeStyle = shade(k * (.62 + .7 * R()), (R() - .5) * .8); g.lineWidth = 1.5 + .8 * R(); g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(a + w) * nl, py + Math.sin(a + w) * nl); g.stroke(); } };
      if (t < 2) { // a bough from above: side twigs swept forward, each with its own smaller ones
        for (let u = .05; u < .97; u += .036) for (const e of [-1, 1]) { if (R() < .1) continue; const px = lerp(ox + 10, ox + 500, u), len = 205 * Math.pow(1 - u, .62) * Math.min(1, .45 + u * 2.4) * (.72 + .5 * R()) + 14, an = e * (.72 + .24 * R()), py = cy + 3 * Math.sin(u * 9 + t); tail(px, py, an, len, .8 + .3 * R()); for (let v = .22; v < .9; v += 26 / len) tail(px + Math.cos(an) * len * v, py + Math.sin(an) * len * v, an + (R() < .5 ? -1 : 1) * (.45 + .3 * R()), len * .34 * (1.15 - v), .8 + .35 * R()); }
        tail(ox + 10, cy, 0, 488, 1.05);
      } else { // the same bough from the side: twigs hanging like a fringe
        for (let u = .03; u < .98; u += .021) { const px = lerp(ox + 10, ox + 500, u), len = 330 * Math.pow(1 - u, .55) * Math.min(1, .4 + u * 3) * (.5 + .6 * R()) + 26; tail(px, oy + 60 + 14 * Math.sin(u * 4), 1.15 + .5 * R(), len, .72 + .4 * R()); }
        tail(ox + 10, oy + 60, .03, 488, 1);
      }
    } else { // pine: small brushes of needles set along forking twigs
      const brush = (x: number, y: number, a: number, k: number) => { for (let n = 0; n < 46; n++) { const na = a + (R() - .5) * 4.6, nl = L.size * (.5 + .6 * R()) * (1 - .25 * Math.abs(na - a)); g.strokeStyle = shade(k * (.66 + .62 * R()), (R() - .5) * .9); g.lineWidth = 1.3 + R() * .8; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(na) * nl, y + Math.sin(na) * nl); g.stroke(); } };
      const bough = (x: number, y: number, a: number, len: number, d: number, k: number) => { const [ex, ey] = twig(x, y, a, len, 1.6 + d * 1.6), n = Math.max(2, Math.round(len / 25)); for (let q = 1; q <= n; q++) { const v = q / n, px = lerp(x, ex, v), py = lerp(y, ey, v); if (d > 0 && q % 2) bough(px, py, a + (R() < .5 ? -1 : 1) * (.45 + .5 * R()), len * .5, d - 1, k * (.85 + .3 * R())); brush(px, py, a + (R() - .5) * 1.5, k * (.8 + .4 * R())); } };
      for (let ring = 0; ring < 3; ring++) { const n = 5 + ring, k = [.46, .72, 1.02][ring]; for (let q = 0; q < n; q++) { const a = (q + ring * .4 + R() * .5) / n * 6.283; bough(cx, cy, a, [182, 146, 92][ring] * (.8 + .3 * R()), 1, k); } }
    }
    g.restore();
  }
  { const [r, gg, b] = L.bark; g.fillStyle = `rgb(${r},${gg},${b})`; g.fillRect(TILE, TILE, TILE, TILE); g.save(); g.beginPath(); g.rect(TILE, TILE, TILE, TILE); g.clip();
    for (let q = 0; q < 900; q++) { const x = TILE + R() * TILE, y = TILE + R() * TILE, l = 26 + R() * 90, k = L.birch ? .82 + .24 * R() : .28 + 1.1 * R(); g.strokeStyle = `rgba(${r * k | 0},${gg * k | 0},${b * k | 0},.5)`; g.lineWidth = 1.5 + R() * 5; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + (R() - .5) * 22, y + l / 2, x + (R() - .5) * 14, y + l); g.stroke(); }
    if (L.birch) for (let q = 0; q < 60; q++) { g.fillStyle = `rgba(38,34,32,${.4 + .5 * R()})`; g.beginPath(); g.ellipse(TILE + R() * TILE, TILE + R() * TILE, 10 + R() * 40, 2 + R() * 6, 0, 0, 7); g.fill(); } g.restore(); }
  const im = g.getImageData(0, 0, SHEET, SHEET), d = im.data, [r, gg, b] = L.base; for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 250) { const a = d[i + 3] / 255; d[i] = lerp(r * .8, d[i], a); d[i + 1] = lerp(gg * .8, d[i + 1], a); d[i + 2] = lerp(b * .8, d[i + 2], a); }
  return coverageTexture(im);
}

// ------------------------------------------------------------------ growing a tree
interface Proto { sp: Species; /** index entries before the first leaf */ wood: number; geo: BufferGeometry; h: number; r: number; span: number; tex: DataTexture }
class Grow {
  p: number[] = []; n: number[] = []; t: number[] = []; c: number[] = []; i: number[] = []; dark = 0; wood = 0; cards: number[][] = []; constructor(public R: () => number) {}
  tube(pts: number[][], r0: number, r1: number, seg: number, ao = 1) {
    const base = this.p.length / 3; let len = 0;
    for (let k = 0; k < pts.length; k++) {
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)], d = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize(), u = new Vector3(d.y, -d.x, 0).lengthSq() > .02 ? new Vector3(d.y, -d.x, 0).normalize() : new Vector3(1, 0, 0), w = new Vector3().crossVectors(d, u), f = k / (pts.length - 1), rr = lerp(r0, r1, Math.pow(f, .75)); if (k) len += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1], pts[k][2] - pts[k - 1][2]);
      for (let s = 0; s <= seg; s++) { const q = s / seg * 6.28318, c = Math.cos(q), sn = Math.sin(q), nx = u.x * c + w.x * sn, ny = u.y * c + w.y * sn, nz = u.z * c + w.z * sn; this.p.push(pts[k][0] + nx * rr, pts[k][1] + ny * rr, pts[k][2] + nz * rr); this.n.push(nx, ny, nz); this.t.push(.51 + .48 * s / seg, .505 + .49 * ((len * .22) % 1)); const lo = this.dark * (1 - clamp(pts[k][1] / 7, 0, 1)); this.c.push(ao * (1 - lo * .5), ao * (1 - lo * .34), ao * (1 - lo * .22), 0); }
    }
    const i0 = this.i.length; for (let k = 0; k + 1 < pts.length; k++) for (let s = 0; s < seg; s++) { const a = base + k * (seg + 1) + s, b = a + seg + 1; this.i.push(a, b, a + 1, a + 1, b, b + 1); } orient(this.p, this.n, this.i, i0);
  }
  /** Leaf card. c = centre, x/y = half axes, tile 0-2. `lit` gives the shading normal and openness at each corner, so neighbouring cards agree and the crown reads as one volume. bend lifts the outer edge. */
  card(c: Vector3, x: Vector3, y: Vector3, lit: (p: Vector3) => [Vector3, number], tile: number, tint: number, warm: number, bend?: Vector3) {
    const u0 = (tile % 2) * .5 + .004, v0 = tile >> 1 ? .504 : .004, s = .492, b = this.p.length / 3, C = new Vector3(), W = bend ? [-1, .1, 1] : [-1, 1];
    for (const a of W) for (const q of [-1, 1]) { C.copy(c).addScaledVector(x, a).addScaledVector(y, q); if (bend) C.addScaledVector(bend, a > .5 ? 1 : a > -.5 ? -.55 : .2); const [m, ao] = lit(C); this.p.push(C.x, C.y, C.z); this.n.push(m.x, m.y, m.z); this.t.push(u0 + s * (a + 1) / 2, v0 + s * (q + 1) / 2); this.c.push(ao * tint * (1 + warm * .1), ao * tint, ao * tint * (1 - warm * .14), 1); }
    for (let k = 0; k + 1 < W.length; k++) { const a = b + k * 2; this.cards.push([a, a + 2, a + 1, a + 1, a + 2, a + 3]); }
  }
  /** Wood first, then the cards in shuffled order: any leading share of the index is a thinner version of the whole tree, which is all a shadow needs. */
  finish() { this.wood = this.i.length; for (let q = this.cards.length - 1; q > 0; q--) { const j = Math.floor(this.R() * (q + 1)), t = this.cards[q]; this.cards[q] = this.cards[j]; this.cards[j] = t; } for (const q of this.cards) this.i.push(...q); return this.geometry(); }
  geometry() { const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(this.p), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(this.n), 3)); g.setAttribute('uv', new BufferAttribute(new Float32Array(this.t), 2)); g.setAttribute('aTint', new BufferAttribute(new Float32Array(this.c), 4)); g.setIndex(this.i); g.computeBoundingSphere(); return g; }
}
interface Crown { h: number; trunk: number; r: number; rh: number; cy: number; puffs: number; pr: number; flat: number; cards: number; size: number; fill: number }
const CROWN: Partial<Record<Species, Crown>> = {
  oak: { h: 13, trunk: .42, r: 5.6, rh: 4.6, cy: 7.9, puffs: 19, pr: 2.45, flat: .82, cards: 17, size: 1.4, fill: .74 },
  birch: { h: 13.5, trunk: .16, r: 2.7, rh: 4.9, cy: 8.2, puffs: 14, pr: 1.5, flat: 1.15, cards: 13, size: 1, fill: .74 },
  poplar: { h: 18, trunk: .3, r: 1.75, rh: 8, cy: 9.7, puffs: 20, pr: 1.35, flat: 1.5, cards: 12, size: 1, fill: .55 },
  pine: { h: 17, trunk: .27, r: 3.2, rh: 3.7, cy: 13, puffs: 17, pr: 1.45, flat: .5, cards: 13, size: 1.05, fill: .84 },
  stonepine: { h: 11.5, trunk: .34, r: 5.4, rh: 1.7, cy: 9.6, puffs: 21, pr: 1.95, flat: .5, cards: 14, size: 1.15, fill: .8 },
  shrub: { h: 2.5, trunk: .06, r: 1.7, rh: 1, cy: 1.15, puffs: 8, pr: .85, flat: .85, cards: 8, size: .72, fill: .7 },
};
function growTree(sp: Species, seed: number, lite: boolean): { geo: BufferGeometry; h: number; r: number; wood: number } {
  const R = rng(seed * 131 + sp.charCodeAt(0) * 7 + sp.length), G = new Grow(R), v = (x: number, y: number, z: number) => new Vector3(x, y, z), rn = () => R() * 2 - 1;
  if (sp === 'spruce') {
    const H = 17 + 3 * rn(), rad = 2.9 + .5 * R(); G.tube([[0, -.4, 0], [.05, H * .3, 0], [0, H * .7, .05], [0, H, 0]], .24, .03, lite ? 4 : 6);
    let y = H * .06, a = R() * 6; const step = lite ? .9 : .5, reach = (yy: number) => rad * Math.pow(Math.max(0, 1 - yy / H), .82) + .3, up = v(0, 1, 0);
    const lit = (p: Vector3): [Vector3, number] => { const q = Math.hypot(p.x, p.z), f = clamp(q / reach(p.y), 0, 1); return [v(p.x / (q + .15), .42 + .25 * p.y / H, p.z / (q + .15)).normalize(), lerp(.3, 1, ss(.12, 1, f)) * lerp(.62, 1, ss(0, .6, p.y / H))]; };
    while (y < H * .985) { const f = y / H, L = reach(y) * (.78 + .34 * R()), n = Math.max(3, Math.round(lerp(lite ? 5 : 7, 3, f))); for (let q = 0; q < n; q++) { a += 6.283 / n + rn() * .25; const d = v(Math.cos(a), 0, Math.sin(a)), l = L * (.74 + .42 * R()), droop = lerp(.5, -.32, f) + rn() * .1, dir = v(d.x, -droop, d.z).normalize(), side = v(-d.z, 0, d.x), over = v(0, 0, 0).crossVectors(side, dir).normalize(), roll = rn() * .45, w = side.clone().multiplyScalar(Math.cos(roll)).addScaledVector(over, Math.sin(roll)), c = v(0, y, 0).addScaledVector(dir, l * .52), tint = .93 + .14 * R();
        G.card(c, dir.clone().multiplyScalar(l * .53), w.multiplyScalar(l * .46), lit, q % 2, tint, rn(), v(0, l * .1, 0)); const hang = l * .34; G.card(c.clone().addScaledVector(up, -hang * .74), dir.clone().multiplyScalar(l * .5), side.clone().multiplyScalar(rn() * .3 * hang).addScaledVector(up, -hang), lit, 2, tint * .92, rn()); } y += step * (1 - .5 * f) * (.85 + .3 * R()); }
    return { geo: G.finish(), h: H, r: rad, wood: G.wood };
  }
  if (sp === 'reed' || sp === 'fern') {
    const H = sp === 'reed' ? 1 : .56;
    const n = lite ? 5 : 9; for (let q = 0; q < n; q++) { const a = q / n * 6.283 + rn() * .3, o = q ? .3 + .75 * R() : 0, h = .8 + .42 * R(), w = .85 + .4 * R(), yaw = a + 1.57 + rn() * .8, d = v(Math.cos(a), 0, Math.sin(a)); G.card(v(d.x * o, (h - .06) * H, d.z * o), v(Math.cos(yaw) * w, 0, Math.sin(yaw) * w), v(d.x * .1, -h * H, d.z * .1), p => [v(p.x * .5, .8, p.z * .5).normalize(), lerp(.55, 1, clamp(p.y / H, 0, 1))], q % 3, .9 + .2 * R(), rn()); }
    return { geo: G.finish(), h: 2.1 * H, r: 1.5, wood: G.wood };
  }
  const C = CROWN[sp]!, k = .9 + .2 * R(), cc = v(rn() * .4 * C.trunk, C.cy * k, rn() * .4 * C.trunk), puffs: { c: Vector3; r: number }[] = [], n = lite ? Math.round(C.puffs * .62) : C.puffs;
  for (let q = 0; q < n; q++) { const u = (q + .5) / n, th = q * 2.39996 + rn() * .5, yy = 1 - 2 * u, s = Math.sqrt(1 - yy * yy), f = C.fill * (.62 + .66 * R()); puffs.push({ c: v(cc.x + Math.cos(th) * s * C.r * f, cc.y + yy * C.rh * k * f * (yy < 0 ? .85 : 1), cc.z + Math.sin(th) * s * C.r * f), r: C.pr * (.52 + .55 * R()) * (lite ? 1.12 : 1) }); }
  if (sp === 'pine') G.dark = 1; if (sp !== 'shrub') {
    const top = sp === 'pine' ? cc.y + C.rh * .55 : cc.y + C.rh * .15, bend = rn() * .35, t: number[][] = []; for (let q = 0; q <= 5; q++) { const f = q / 5; t.push([Math.sin(f * 2.4) * bend * C.trunk * 3 + cc.x * f, -.4 + (top + .4) * f, Math.cos(f * 2 + 1) * bend * C.trunk * 2 + cc.z * f]); } G.tube(t, C.trunk * k, C.trunk * .32, lite ? 5 : 8, .85);
    for (const p of puffs) { if (lite && R() < .5) continue; const f = clamp((p.c.y - C.rh * .75) / top, .34, .9) * (.85 + .1 * R()), a = t[Math.min(4, Math.floor(f * 5))], b = t[Math.min(5, Math.floor(f * 5) + 1)], w = f * 5 % 1, s = [lerp(a[0], b[0], w), lerp(a[1], b[1], w), lerp(a[2], b[2], w)]; G.tube([s, [lerp(s[0], p.c.x, .5), lerp(s[1], p.c.y, .5) - .25 * p.r, lerp(s[2], p.c.z, .5)], [lerp(s[0], p.c.x, .86), lerp(s[1], p.c.y, .86), lerp(s[2], p.c.z, .86)]], C.trunk * .34, .03, lite ? 3 : 4, .7); }
  }
  const cards = Math.round(C.cards * (lite ? .7 : 1.55)); let maxR = 0, maxY = 0; const O = v(0, 0, 0);
  for (const p of puffs) { const lit = (q: Vector3): [Vector3, number] => { O.set((q.x - cc.x) / C.r, (q.y - cc.y) / C.rh, (q.z - cc.z) / C.r); const depth = O.length(), below = O.y, dy = (q.y - p.c.y) / p.r; return [O.normalize().multiplyScalar(.7).add(v((q.x - p.c.x) / p.r * .42, dy * .42 + .16, (q.z - p.c.z) / p.r * .42)).normalize().clone(), lerp(.36, 1, ss(.3, 1.02, depth)) * lerp(.62, 1, ss(-1, .5, below)) * lerp(.74, 1, ss(-.9, .4, dy))]; };
   for (let q = 0; q < cards; q++) {
    const yy = 1 - 2 * (q + .5) / cards, th = q * 2.39996 + R() * 2, s = Math.sqrt(1 - yy * yy), d = v(Math.cos(th) * s, yy * (yy < 0 ? .7 : 1), Math.sin(th) * s), k2 = .5 + .42 * R(), c = p.c.clone().add(v(d.x * p.r * k2, d.y * p.r * C.flat * k2, d.z * p.r * k2)), sz = C.size * (.62 + .42 * R()) * (lite ? 1.45 : 1);
    const f = d.clone().multiplyScalar(.6).add(v(rn() * .9, rn() * .9, rn() * .9)).normalize(), x = v(-f.z, 0, f.x).normalize(), y = v(0, 0, 0).crossVectors(f, x).normalize(), roll = R() * 6.283, X = x.clone().multiplyScalar(Math.cos(roll)).addScaledVector(y, Math.sin(roll)), Y = v(0, 0, 0).crossVectors(f, X);
    G.card(c, X.multiplyScalar(sz), Y.multiplyScalar(sz), lit, q % 3, .93 + .14 * R(), rn()); maxR = Math.max(maxR, Math.hypot(c.x, c.z) + sz * .6); maxY = Math.max(maxY, c.y + sz * .6);
  } }
  return { geo: G.finish(), h: maxY, r: maxR, wood: G.wood };
}

// ------------------------------------------------------------------ impostor atlas
const AZ = 8, CELL = 256, EL = [.09, .92];
/** The finished picture is in the texture: give back the many-sample copy and its depth, over 200 MB each. Nothing may be drawn into `rt` afterwards. */
function freeSamples(r: WebGLRenderer, rt: WebGLRenderTarget) {
  const gl = r.getContext() as WebGL2RenderingContext, p = r.properties.get(rt) as { __webglMultisampledFramebuffer?: WebGLFramebuffer; __webglColorRenderbuffer?: WebGLRenderbuffer[]; __webglDepthRenderbuffer?: WebGLRenderbuffer };
  for (const b of p.__webglColorRenderbuffer ?? []) gl.deleteRenderbuffer(b); if (p.__webglDepthRenderbuffer) gl.deleteRenderbuffer(p.__webglDepthRenderbuffer);
  if (p.__webglMultisampledFramebuffer) gl.deleteFramebuffer(p.__webglMultisampledFramebuffer);
}
function photograph(r: WebGLRenderer, protos: Proto[]): { albedo: Texture; normal: Texture; dispose(): void } {
  const W = AZ * CELL, H = protos.length * 2 * CELL, mk = (srgb: boolean) => { const t = new WebGLRenderTarget(W, H, { samples: 4, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, format: RGBAFormat, type: UnsignedByteType, anisotropy: 2 }); t.texture.colorSpace = LinearSRGBColorSpace; void srgb; return t; };
  const al = mk(true), no = mk(false), sc = new Scene(), cam = new OrthographicCamera(-1, 1, 1, -1, .1, 200);
  const mat = new ShaderMaterial({ side: DoubleSide, blending: NoBlending, uniforms: { map: { value: null }, uMode: { value: 0 } },
    vertexShader: 'attribute vec4 aTint; varying vec2 vU; varying vec3 vN; varying vec4 vT; void main(){ vU=uv; vT=aTint; vN=normalize((modelViewMatrix*vec4(normal,0.)).xyz); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    // albedo is stored as its square root (about display gamma) for precision in the darks
    fragmentShader: 'uniform sampler2D map; uniform float uMode; varying vec2 vU; varying vec3 vN; varying vec4 vT; void main(){ vec4 c=texture2D(map,vU); if(c.a<.45) discard; float ao=clamp(max(vT.r,max(vT.g,vT.b)),0.,1.3)/1.3; if(uMode<.5) gl_FragColor=vec4(sqrt(clamp(c.rgb*vT.rgb,0.,1.)),1.); else { vec3 n=normalize(vN); if(vT.a<.5&&!gl_FrontFacing) n=-n; gl_FragColor=vec4(n*.5+.5,1.); } }' });
  offscreen(r, () => {
    for (const [mode, rt] of [[0, al], [1, no]] as const) {
      mat.uniforms.uMode.value = mode; r.setRenderTarget(rt); rt.scissorTest = false; rt.viewport.set(0, 0, W, H); r.setClearColor(0, 0); r.clear(true, true, false); rt.texture.generateMipmaps = false;
      protos.forEach((p, k) => { const m = new Mesh(p.geo, mat); sc.add(m); mat.uniforms.map.value = p.tex; const h = p.span / 2; cam.left = cam.bottom = -h; cam.right = cam.top = h; cam.updateProjectionMatrix();
        for (let e = 0; e < 2; e++) for (let a = 0; a < AZ; a++) { const q = a / AZ * Math.PI * 2, c = Math.cos(EL[e]), s = Math.sin(EL[e]); cam.position.set(Math.sin(q) * c * 60, p.h / 2 + s * 60, Math.cos(q) * c * 60); cam.lookAt(0, p.h / 2, 0); cam.updateMatrixWorld(); if (k === protos.length - 1 && e === 1 && a === AZ - 1) rt.texture.generateMipmaps = true; rt.viewport.set(a * CELL, (k * 2 + e) * CELL, CELL, CELL); rt.scissor.set(a * CELL, (k * 2 + e) * CELL, CELL, CELL); rt.scissorTest = true; r.setRenderTarget(rt); r.render(sc, cam); }
        sc.remove(m); });
      r.setRenderTarget(null); freeSamples(r, rt);
    }
  });
  mat.dispose(); return { albedo: al.texture, normal: no.texture, dispose() { al.dispose(); no.dispose(); } };
}

// ------------------------------------------------------------------ species kits are kept between worlds
interface Kit { protos: Proto[]; shots: ReturnType<typeof photograph> }
const kits = new WeakMap<WebGLRenderer, Map<string, Kit>>();
function kitOf(r: WebGLRenderer, mood: Mood, lite: boolean): { kit: Kit; pick: number[] } {
  const total = mood.species.reduce((a, s) => a + s[1], 0), list: Species[] = [], weight: number[] = [];
  mood.species.forEach(([s, w], q) => { if (q === 0) { list.push(s, s); weight.push(w / 2 / total, w / 2 / total); } else { list.push(s); weight.push(w / total); } }); if (!list.includes(mood.scrub)) { list.push(mood.scrub); weight.push(0); }
  const key = list.join() + lite; let m = kits.get(r); if (!m) kits.set(r, m = new Map()); let kit = m.get(key);
  if (!kit) { const tex = new Map<Species, DataTexture>(); const protos = list.map((sp, q): Proto => { let t = tex.get(sp); if (!t) tex.set(sp, t = foliageSheet(sp)); const g = growTree(sp, q + 3, lite); return { sp, wood: g.wood, geo: g.geo, h: g.h, r: g.r, span: Math.max(g.h, g.r * 2) * 1.08, tex: t }; }); kit = { protos, shots: photograph(r, protos) }; m.set(key, kit); }
  return { kit, pick: weight };
}

const WIND = /* glsl */`{ float sw = position.y*.012; vec3 io = instanceMatrix[3].xyz; float ph = uTime*1.3 + io.x*.21 + io.z*.17; transformed.x += (sin(ph)+.5*sin(ph*2.3))*sw; transformed.z += cos(ph*.8)*sw*.7; transformed += aTint.a*.028*sin(uTime*4.1 + position.yzx*2.7 + io.x); }`;
const TREELIGHT = /* glsl */`{ vec3 V = normalize( cameraPosition - vWP ); float through = pow( clamp( dot( -V, uSunW ), 0., 1. ), 3. ) * wsBack * vThru;
  float under = mix( 1., smoothstep( .1, .85, vHt ), vOcc.x ); reflectedLight.directDiffuse *= under; reflectedLight.directSpecular *= under*.15; reflectedLight.indirectSpecular *= .12; reflectedLight.indirectDiffuse *= 1.3*mix( 1., .42 + .58*vHt, vOcc.y );
  reflectedLight.directDiffuse += diffuseColor.rgb * vec3( 1.15, 1.05, .5 ) * uSunC * uSunI * .22 * through * under; }`;

const thru = (sp?: Species) => sp === 'spruce' ? '.12' : sp === 'pine' || sp === 'stonepine' ? '.35' : '1.';
export interface Spot { x: number; y: number; z: number; r: number; h: number }  // for baked shadows and exclusion
export interface Forest { meshes: Mesh[]; spots: Spot[]; nearDist: number; update(f: FrameCtx, moved: boolean): void; dispose(): void; count: number }
export function buildForest(f: Field, r: WebGLRenderer, u: Shared, sunPower: number, quality: Quality, keepOut: { x: number; z: number; r: number }[]): Forest {
  const CUT = `\n#define CUT ${quality === 'low' ? '.5' : '.02'}\n`, mood = f.mood, lite = quality === 'low', { kit, pick } = kitOf(r, mood, lite), R = rng(f.track.seed * 31 + 5), max = quality === 'high' ? 10500 : quality === 'medium' ? 6000 : 2200;
  // ---- planting
  type T = { x: number; y: number; z: number; k: number; s: number; yaw: number; aS: number; tint: number; occ: number; e: number };
  const trees: T[] = [], cell = new Map<number, number[]>(), ck = (x: number, z: number) => (Math.floor(x / 16) + 8192) * 16384 + Math.floor(z / 16) + 8192;
  const choose = (v: number) => { let k = 0; while (k < pick.length - 1 && v > pick[k]) v -= pick[k++]; return k; };
  const scrub = kit.protos.findIndex(p => p.sp === mood.scrub);
  const plant = (x: number, z: number, e: number, small: boolean, fixed = -1) => {
    if (keepOut.some(q => (q.x - x) ** 2 + (q.z - z) ** 2 < q.r ** 2)) return; const y = f.height(x, z); if (y < f.sea + 1.6) return;
    let k = choose(hash2(Math.round(x), Math.round(z), 3)); if (small) { const low = kit.protos.map((p, q) => p.sp === 'shrub' || p.sp === 'reed' ? q : -1).filter(q => q >= 0); if (low.length) k = low[Math.floor(R() * low.length)]; }
    if (fixed >= 0) k = fixed; const p = kit.protos[k]; if (p.r * .55 > e) return; const slope = Math.hypot(f.height(x + 3, z) - y, f.height(x, z + 3) - y) / 3; if (slope > .75) return;
    const s = lerp(.72, 1.24, R()) * (e < 26 ? .94 : 1), q = trees.length, c = ck(x, z), l = cell.get(c); l ? l.push(q) : cell.set(c, [q]); trees.push({ x, y: y - .12, z, k, s, yaw: R() * 6.2832, aS: f.nearest(x, z).s, tint: lerp(.86, 1.12, R()), occ: 0, e });
  };
  const x0 = f.minX - 330, x1 = f.maxX + 330, z0 = f.minZ - 330, z1 = f.maxZ + 330, step = 8.2;
  const cand: [number, number, number][] = [];
  for (let z = z0; z < z1; z += step) for (let x = x0; x < x1; x += step) {
    const px = x + (R() - .5) * step * 1.1, pz = z + (R() - .5) * step * 1.1, roll = R(), e = f.outside(px, pz); if (e < mood.treeNear || e > 330) continue;
    const cl = fbm(px / 88, pz / 88, 3, f.track.seed + 41); let d; const wood = ss(lerp(.2, .53, mood.clump), lerp(.34, .66, mood.clump), cl); d = mood.trees * lerp(.05, 1, wood) * lerp(1, .55, ss(60, 330, e)) * lerp(.55, 1, ss(mood.treeNear, mood.treeNear + 14, e)); if (e < 40 && mood.belts) { const r = f.nearest(px, pz); if (hash2(Math.floor(r.s / 85), r.n > 0 ? 1 : 0, f.track.seed + 5) < mood.belts) d = Math.max(d, e > 13 ? .62 : .3); } // belts of trees along the lap
    if (roll < d * .82) cand.push([px, pz, e]);
  }
  const low: [number, number, number][] = [], sg = quality === 'high' ? 4.6 : 6.5; if (!lite) for (let z = f.minZ - 60; z < f.maxZ + 60; z += sg) for (let x = f.minX - 60; x < f.maxX + 60; x += sg) {
    const px = x + (R() - .5) * sg * 1.3, pz = z + (R() - .5) * sg * 1.3, roll = R(); if (roll > mood.scrubby) continue; const e = f.outside(px, pz); if (e < 2.2 || e > 58) continue; if (roll < mood.scrubby * ss(.36, .62, fbm(px / 23, pz / 23, 2, 311)) * lerp(1, .4, ss(20, 58, e))) low.push([px, pz, e]);
  }
  const lowMax = quality === 'high' ? 6000 : 2500, lowKeep = lowMax / Math.max(lowMax, low.length); for (const [x, z, e] of low) if (R() < lowKeep) plant(x, z, e, true, scrub); const lowN = trees.length;
  // when there are more spots than the budget, thin evenly
  const keep = Math.min(1, max * .68 / Math.max(1, cand.length)); for (const [x, z, e] of cand) if (e < 40 ? R() < Math.max(keep, .8) : R() < keep) plant(x, z, e, e < 14 && R() < .5);
  const nearN = trees.length, far = 21; for (let z = f.minZ - 1050; z < f.maxZ + 1050; z += far) for (let x = f.minX - 1050; x < f.maxX + 1050; x += far) {
    const px = x + (R() - .5) * far * 1.2, pz = z + (R() - .5) * far * 1.2, roll = R(); if (trees.length >= max + lowN) continue; const e = f.outside(px, pz); if (e < 330) continue;
    const w = ss(.4, .56, fbm(px / 210, pz / 210, 2, 77) + (mood.farTrees - 1) * .14); if (roll < w * .42 * Math.min(1.3, mood.farTrees) * (quality === 'high' ? 1 : .5)) { if (mood.snow && f.height(px, pz) > mood.snow * .62) continue; plant(px, pz, e, false); }
  }
  void nearN;
  // ---- how much each tree is shut in by its neighbours, overall and towards the sun
  const sun = u.uSunW.value as Vector3, occ = new Float32Array(trees.length * 2), sx = sun.x / Math.hypot(sun.x, sun.z), sz = sun.z / Math.hypot(sun.x, sun.z);
  trees.forEach((t, q) => { let all = 0, lit = 0; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const j of cell.get(ck(t.x + a * 16, t.z + b * 16)) ?? []) if (j !== q) { const o = trees[j], dx = o.x - t.x, dz = o.z - t.z, d = Math.hypot(dx, dz), hh = kit.protos[o.k].h * o.s / (kit.protos[t.k].h * t.s); if (d > 20) continue; const w = Math.min(1, hh) * (1 - d / 22); all += w; if ((dx * sx + dz * sz) / d > .6) lit += w * 1.6; } occ[q * 2] = clamp(lit * .55, 0, .92); occ[q * 2 + 1] = clamp(all * .16, 0, .9); });

  // ---- far: every tree is one quad
  const uF: Shared = { ...u, uSunI: { value: sunPower }, uSwap: { value: 70 }, tAlb: { value: kit.shots.albedo }, tNor: { value: kit.shots.normal }, uRows: { value: kit.protos.length * 2 }, uTreeCam: { value: new Vector3() }, uThru: { value: Array.from({ length: 8 }, (_, q) => +thru(kit.protos[q]?.sp)) } };
  const quad = new PlaneGeometry(1, 1), n = trees.length, a0 = new Float32Array(n * 4), a1 = new Float32Array(n * 4), aS = new Float32Array(n);
  trees.forEach((t, q) => { const p = kit.protos[t.k]; a0.set([t.yaw, t.k, p.span * t.s, p.h * t.s], q * 4); a1.set([t.tint, (t.tint * 7.7) % 1, occ[q * 2], occ[q * 2 + 1]], q * 4); aS[q] = t.aS; });
  quad.setAttribute('aS', new InstancedBufferAttribute(aS, 1)); quad.setAttribute('aA', new InstancedBufferAttribute(a0, 4)); quad.setAttribute('aB', new InstancedBufferAttribute(a1, 4));
  const farM = patch(new MeshStandardMaterial({ roughness: .95, side: FrontSide, alphaToCoverage: quality !== 'low' }), 'treefar' + (lite ? 'l' : ''), uF, {
    vPars: 'attribute vec4 aA, aB; uniform float uTime, uRows, uSwap, uThru[8]; uniform vec3 uTreeCam; varying vec2 vU; varying vec3 vR, vUp, vF; varying float vHt, vFade, vThru; varying vec2 vOcc, vHue;',
    // the quad is placed in world space here; instanceMatrix only carries the root position
    vMain: 'vU = uv; vThru = uThru[ int( aA.y + .5 ) ]; vOcc = aB.zw; vHue = aB.xy;',
    vEnd: /* glsl */`{ vec3 root = instanceMatrix[3].xyz; float grow = 1. - pow( 1. - clamp( ( uReveal - aS ) / 120., 0., 1. ), 3. ); vec3 ctr = root + vec3( 0., aA.w*.5, 0. ); vec3 tc = uTreeCam - ctr; float hd = max( length( tc.xz ), .01 ), el = atan( tc.y, hd ), row = step( .42, el ), az = atan( tc.x, tc.z );
      float slot = floor( mod( ( az - aA.x ) / 6.2831853 * 8. + .5, 8. ) ); vec3 h = vec3( tc.x/hd, 0., tc.z/hd ); float e = mix( 0., .92, row ), ce = cos( e ), se = sin( e );
      vR = vec3( h.z, 0., -h.x ); vUp = vec3( 0., ce, 0. ) - h*se; vF = h*ce + vec3( 0., se, 0. ); vec2 q = position.xy*aA.z; vec3 w = ctr + vR*q.x + vUp*q.y; w = root + ( w - root )*grow; float sway = max( w.y - root.y, 0. )*.006; w.x += sin( uTime*1.3 + root.x*.21 + root.z*.17 )*sway;
      vHt = clamp( ( w.y - root.y )/aA.w, 0., 1. ); wsPos = vec4( w, 1. ); vWP = w; vU = ( vec2( slot, aA.y*2. + row ) + clamp( uv, .004, .996 ) )/vec2( 8., uRows ); float dist = length( uTreeCam - root ); vFade = smoothstep( uSwap - 14., uSwap - 8., dist ); }`,
    fPars: `uniform sampler2D tAlb, tNor; uniform vec3 uSunW, uSunC; uniform float uSunI; varying vec2 vU; varying vec3 vR, vUp, vF; varying float vHt, vFade, vThru; varying vec2 vOcc, vHue; ${CUT}`,
    surface: /* glsl */`if( vFade < .02 ) discard; vec4 al = texture2D( tAlb, vU ); float af = clamp( ( al.a - .42 )/max( fwidth( al.a ), .001 ) + .5, 0., 1. )*vFade; if( af < CUT ) discard; diffuseColor.a = af; al.rgb = max( al.rgb/max( al.a, .2 ), 0. ); // the atlas is cleared to nothing, so dividing by coverage removes the dark rim
      vec4 nt = texture2D( tNor, vU ); vec3 nn = nt.xyz/max( nt.a, .2 )*2. - 1.; wsNormal = normalize( vR*nn.x + vUp*nn.y + vF*nn.z ); diffuseColor.rgb = al.rgb*al.rgb*vHue.x*mix( vec3( .94, 1.02, .96 ), vec3( 1.16, 1., .72 ), vHue.y*vHue.y ); wsRough = .95; wsBack = .8;`,
    ao: TREELIGHT + ' reflectedLight.directDiffuse *= .56; reflectedLight.indirectDiffuse *= .67;', // what the leaves of a real crown take from each other, measured against the near trees
  });
  // project from the world position computed above, not from the instance matrix
  { const prev = farM.onBeforeCompile; farM.onBeforeCompile = (sh, rr) => { prev.call(farM, sh, rr); sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * wsPos; gl_Position = projectionMatrix * mvPosition;'); sh.fragmentShader = sh.fragmentShader.replace('farShade( vWP.xz, wsDist )', '1.'); }; }
  const farMesh = new InstancedMesh(quad, farM, n), M = new Matrix4(); farMesh.frustumCulled = false; farMesh.name = 'trees-far'; farMesh.receiveShadow = false; farMesh.matrixAutoUpdate = false;
  // the vertex shader reads the camera from a uniform so the shadow passes cannot turn the quads
  trees.forEach((t, q) => { M.makeTranslation(t.x, t.y, t.z); farMesh.setMatrixAt(q, M); });

  // ---- near: real geometry, refilled as the camera moves
  const CAP = quality === 'high' ? 420 : quality === 'medium' ? 240 : 90, near = kit.protos.map((p, k) => {
    const g = new BufferGeometry(); for (const a of ['position', 'normal', 'uv', 'aTint']) g.setAttribute(a, p.geo.getAttribute(a)); g.setIndex(p.geo.index); g.boundingSphere = p.geo.boundingSphere;
    const iS = new InstancedBufferAttribute(new Float32Array(CAP), 1), iB = new InstancedBufferAttribute(new Float32Array(CAP * 4), 4); iS.setUsage(DynamicDrawUsage); iB.setUsage(DynamicDrawUsage); g.setAttribute('aS', iS); g.setAttribute('aB', iB);
    const m = patch(new MeshStandardMaterial({ map: p.tex, side: DoubleSide, roughness: .9, alphaToCoverage: quality !== 'low' }), 'treenear' + (lite ? 'l' : ''), uF, {
      vPars: `attribute vec4 aTint, aB; uniform float uTime, uSwap; uniform vec3 uTreeCam; varying vec4 vT; varying vec2 vOcc, vHue; varying float vHt, vFade, vThru;`, vMain: `vThru = ${thru(p.sp)}; vT = aTint; vOcc = vec2( aB.z*.55, aB.w ); vHue = aB.xy; vHt = clamp( position.y/${p.h.toFixed(2)}, 0., 1. ); vFade = smoothstep( uSwap - 8., uSwap - 1., length( uTreeCam - instanceMatrix[3].xyz ) ); ${WIND}`,
      fPars: `uniform vec3 uSunW, uSunC; uniform float uSunI; varying vec4 vT; varying vec2 vOcc, vHue; varying float vHt, vFade, vThru; ${CUT}`,
      surface: /* glsl */`if( vT.a > .5 ) diffuseColor.a *= smoothstep( .02, .26, abs( dot( normalize( cross( dFdx( vWP ), dFdy( vWP ) ) ), normalize( cameraPosition - vWP ) ) ) ); // a card seen edge-on thins out instead of drawing a streak
        float af = vT.a > .5 ? clamp( ( diffuseColor.a - .45 )/max( fwidth( diffuseColor.a ), .001 ) + .5, 0., 1. ) : 1.; af *= 1. - vFade; if( af < CUT ) discard; diffuseColor.a = af; 
        if( vT.a > .5 ){ wsNormal = normalize( vWN ); diffuseColor.rgb *= vT.rgb*vHue.x*mix( vec3( .94, 1.02, .96 ), vec3( 1.16, 1., .72 ), vHue.y*vHue.y ); wsBack = 1.; wsAO = clamp( vT.g, .3, 1. ); } else { diffuseColor.rgb *= vT.rgb; }`,
      ao: TREELIGHT + ' reflectedLight.directDiffuse *= 1.1; reflectedLight.indirectDiffuse *= 1.12;',
    });
    const prev = m.onBeforeCompile; m.onBeforeCompile = (sh, rr) => { prev.call(m, sh, rr); sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', 'diffuseColor *= texture2D( map, vMapUv, -.8 );'); }; // four samples a pixel can carry a sharper level
    const mesh = new InstancedMesh(g, m, CAP); mesh.instanceMatrix.setUsage(DynamicDrawUsage); mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = !lite; mesh.receiveShadow = true; mesh.name = 'trees-near-' + k; mesh.matrixAutoUpdate = false; castReveal(mesh, { map: p.tex, alphaTest: .5, side: DoubleSide });
    const all = g.index!.count, part = p.wood + Math.round((all - p.wood) * .4 / 6) * 6; mesh.onBeforeShadow = () => g.setDrawRange(0, part); mesh.onAfterShadow = () => g.setDrawRange(0, all); return { mesh, iS, iB };
  });
  const byCell = new Map<number, number[]>(); trees.forEach((t, q) => { const c = ck(t.x / 4, t.z / 4), l = byCell.get(c); l ? l.push(q) : byCell.set(c, [q]); });
  const last = new Vector3(1e9, 0, 0), dir = new Vector3(), qv = new Vector3(), up = new Vector3(0, 1, 0), sc = new Vector3(); let swap = 0; void qv; void up; void sc;
  const base = quality === 'high' ? (mood.trees > 1 ? 56 : 68) : quality === 'medium' ? 46 : 26;
  const refill = (cam: Vector3, d: Vector3) => {
    for (const q of near) q.mesh.count = 0; const c = Math.floor(cam.x / 64), e = Math.floor(cam.z / 64);
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (const q of byCell.get((c + a + 8192) * 16384 + e + b + 8192) ?? []) {
      const t = trees[q], dx = t.x - cam.x, dy = t.y - cam.y, dz = t.z - cam.z, D = Math.sqrt(dx * dx + dy * dy + dz * dz); if (D > swap + 5 || (D > 34 && (dx * d.x + dz * d.z) / D < -.15)) continue;
      const o = near[t.k], k = o.mesh.count; if (k >= CAP) continue; o.mesh.count++; M.makeRotationY(t.yaw); M.scale(sc.set(t.s, t.s, t.s)); M.setPosition(t.x, t.y, t.z); o.mesh.setMatrixAt(k, M); o.iS.setX(k, t.aS); o.iB.setXYZW(k, t.tint, (t.tint * 7.7) % 1, occ[q * 2], occ[q * 2 + 1]);
    }
    for (const o of near) { for (const at of [o.mesh.instanceMatrix, o.iS, o.iB]) { at.clearUpdateRanges(); at.addUpdateRange(0, o.mesh.count * at.itemSize); at.needsUpdate = true; } o.mesh.visible = o.mesh.count > 0; }
  };
  const lastDir = new Vector3();
  return {
    meshes: [farMesh, ...near.map(q => q.mesh)], count: n, nearDist: base, spots: trees.filter(t => t.e < 330 && t.k !== scrub).map(t => ({ x: t.x, y: t.y, z: t.z, r: kit.protos[t.k].r * t.s * .86, h: kit.protos[t.k].h * t.s })),
    update(fc) { const cam = fc.camera; (uF.uTreeCam.value as Vector3).copy(cam.position); const zoom = clamp(Math.tan(31 * Math.PI / 180) / Math.tan(cam.fov * Math.PI / 360), .8, 1.9); cam.getWorldDirection(dir); const want = base * zoom; if (Math.abs(want - swap) > 4) { swap = want; uF.uSwap.value = swap; last.x = 1e9; } if (last.distanceToSquared(cam.position) > 16 || lastDir.dot(dir) < .94) { last.copy(cam.position); lastDir.copy(dir); refill(cam.position, dir); } },
    dispose() { quad.dispose(); farM.dispose(); farMesh.dispose(); for (const q of near) { (q.mesh.material as MeshStandardMaterial).dispose(); q.mesh.dispose(); q.mesh.geometry.dispose(); } },
  };
}
