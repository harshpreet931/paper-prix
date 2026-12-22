// Road ribbon with verge, kerbs, and the land around it.
import { BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, Mesh, RepeatWrapping, RGBAFormat, type Material } from 'three';
import { KERB_W, Surf } from '../sim';
import type { Field } from './field';
import { Chunks, skin, type V3 } from './geo';
import { Pat } from './materials';
import { clamp, fbm, lerp, mod, ss } from './util';

/** Per-sample road facts for the shader: see ROAD in materials.ts for the layout. */
export function lapTexture(f: Field): DataTexture {
  const { track, N } = f, S = f.ground.surface, ds = track.ds, a = new Uint16Array(N * 4 * 4), H = DataUtils.toHalfFloat;
  let off = track.lines[0]?.off; let mx = 0; if (off) for (const v of off) mx = Math.max(mx, Math.abs(v));
  if (!off || mx < .05) { off = new Float32Array(N); for (let i = 0; i < N; i++) { let s = 0; for (let q = -20; q <= 20; q++) s += track.k[mod(i + q, N)]; off[i] = clamp(s / 41 * 900, -5.2, 5.2); } }
  const load = new Float32Array(N); for (let i = 0; i < N; i++) { const v = S.speed[i], dv = (S.speed[(i + 1) % N] ** 2 - v * v) / (2 * ds); load[i] = clamp(Math.max(v * v * Math.abs(track.k[i]) / 32, -dv / 34, dv / 26), 0, 1); }
  const put = (r: number, i: number, x: number, y: number, z: number, w: number) => { const k = (r * N + i) * 4; a[k] = H(x); a[k + 1] = H(y); a[k + 2] = H(z); a[k + 3] = H(w); };
  for (let i = 0; i < N; i++) {
    let ld = 0, gl = 0, gr = 0; for (let q = -8; q <= 8; q++) ld += load[mod(i + q, N)] / 17; for (let q = -3; q <= 3; q++) { gl += +(S.runL[mod(i + q, N)] === Surf.Gravel) / 7; gr += +(S.runR[mod(i + q, N)] === Surf.Gravel) / 7; }
    const s = i * ds, p = f.pit, q = i > N / 2 ? i - N : i, yard = (side: number) => p && p.side === side && q >= p.from - 1 && q <= p.to + 1 ? p.apron : 0;
    put(0, i, track.halfW[i], off[i], Math.max(ld, ss(110, 20, Math.min(track.length - s, 999))), f.occ[i]);
    put(1, i, S.kerb(s, -1), S.apronL[i], gl, f.wall[0][i]); put(2, i, S.kerb(s, 1), S.apronR[i], gr, f.wall[1][i]);
    put(3, i, yard(-1), yard(1), S.parapet[i] ? 1 : 0, 0);
  }
  const t = new DataTexture(a, N, 4, RGBAFormat, HalfFloatType); t.wrapS = RepeatWrapping; t.wrapT = ClampToEdgeWrapping; t.magFilter = t.minFilter = LinearFilter; t.needsUpdate = true; return t;
}

const CHUNK = 256;
export function buildRoad(f: Field, mat: Material): Mesh[] {
  const { track, N, ground } = f, ds = track.ds, S = ground.surface, out: Mesh[] = [], per = Math.round(CHUNK / ds), g = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0, grip: 1 };
  // lateral stations per side: road, edge, kerb zone, run-off, barrier, verge, sunk hem
  const lat = (i: number, sd: number): number[] => { const h = track.halfW[i], w = f.wall[sd][i], e = Math.max(f.ext[sd][i], w + .3), a = h + KERB_W; return [h * .5, h, h + .6, h + .8, h + .95, a, a + .25 * (w - a), a + .6 * (w - a), w - .2, w + .3, Math.max(w + .35, Math.min(w + 2.5, e)), lerp(w + .4, e, .85) > w + 2.6 ? lerp(w + .4, e, .85) : Math.max(w + .4, e), Math.max(w + .45, e + .4)]; };
  const M = 13, W = M * 2 + 1, P = { x: 0, y: 0, z: 0, yaw: 0 };
  for (let c = 0; c * per < N; c++) {
    const i0 = c * per, i1 = Math.min(N, i0 + per), rows = i1 - i0 + 1, pos = new Float32Array(rows * W * 3), nor = new Float32Array(rows * W * 3), ns = new Float32Array(rows * W * 2), as = new Float32Array(rows * W), idx: number[] = [];
    for (let r = 0; r < rows; r++) {
      const i = (i0 + r) % N, s = (i0 + r) * ds, L = lat(i, 0), R = lat(i, 1), onDeck = f.deck[i] === 1;
      for (let k = 0; k < W; k++) {
        const n = k < M ? -L[M - 1 - k] : k === M ? 0 : R[k - M - 1], v = r * W + k, an = Math.abs(n), sd = n > 0 ? 1 : 0, w = f.wall[sd][i];
        ground.place(i * ds, n, P); let y = P.y; ground.sample(P.x, P.z, i, g); let nx = g.nx, ny = g.ny, nz = g.nz;
        const kq = k < M ? M - 1 - k : k - M - 1;
        if (!onDeck && k !== M && kq >= 10) {
          y = f.height(P.x, P.z); const e = .8, a = f.height(P.x + e, P.z) - f.height(P.x - e, P.z), b = f.height(P.x, P.z + e) - f.height(P.x, P.z - e), l = Math.hypot(a, 2 * e, b); nx = -a / l; ny = 2 * e / l; nz = -b / l; if (kq === 12) y -= .55;
        }
        if (onDeck && an > w) y = S.height(i * ds, n);
        pos[v * 3] = P.x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = P.z; nor[v * 3] = nx; nor[v * 3 + 1] = ny; nor[v * 3 + 2] = nz; ns[v * 2] = n; ns[v * 2 + 1] = s; as[v] = Math.min(s, track.length);
        if (r && k) { const a = v - W - 1, b = v - W, d = v - 1; idx.push(a, d, b, b, d, v); }
      }
    }
    // winding: lateral index grows to the right, rows grow forward -> check once and flip if the first normal points down
    const [a, b, d] = [idx[0], idx[1], idx[2]].map(q => q * 3), ux = pos[b] - pos[a], uz = pos[b + 2] - pos[a + 2], vx = pos[d] - pos[a], vz = pos[d + 2] - pos[a + 2]; if (uz * vx - ux * vz < 0) for (let q = 0; q < idx.length; q += 3) { const t = idx[q + 1]; idx[q + 1] = idx[q + 2]; idx[q + 2] = t; }
    const geo = new BufferGeometry(); geo.setAttribute('position', new BufferAttribute(pos, 3)); geo.setAttribute('normal', new BufferAttribute(nor, 3)); geo.setAttribute('aNS', new BufferAttribute(ns, 2)); geo.setAttribute('aS', new BufferAttribute(as, 1)); geo.setIndex(idx); geo.computeBoundingSphere();
    const m = new Mesh(geo, mat); m.receiveShadow = true; m.matrixAutoUpdate = false; m.name = 'road'; out.push(m);
  }
  return out;
}

/** Kerbs sit exactly on the physics kerb (road edge to +1.2 m, 50 mm crest) and carry a sawtooth on their outer half. */
export function buildKerbs(f: Field, ch: Chunks) {
  const { track, N, ground } = f, S = ground.surface, white = skin('#ffffff', .6, 0, Pat.Kerb), P = { x: 0, y: 0, z: 0, yaw: 0 };
  const LAT = [-.01, .1, .42, .72, .9, 1.06, 1.2, 1.26], step = .25, PITCH = 1;
  for (const k of track.kerbs) {
    const len = mod(k.to - k.from, N) * track.ds, s0 = k.from * track.ds, cnt = Math.round(len / step), G = ch.at(s0); let prev: number[] | null = null;
    for (let q = 0; q <= cnt; q++) {
      const s = s0 + q * step, h = S.halfW(s), kf = S.kerb(s, k.side), ph = (q * step) % PITCH / PITCH, saw = (ph < .8 ? ph / .8 : (1 - ph) / .2) * .017 - .006, row: number[] = []; G.lap = mod(s, track.length);
      for (let e = 0; e < LAT.length; e++) {
        const l = LAT[e], n = (h + l) * k.side; ground.place(s, n, P); const amp = ss(.2, .72, l) * (1 - ss(1.05, 1.2, l));
        const y = e === LAT.length - 1 ? P.y - .06 : P.y + .004 * Math.min(1, kf * 4) + saw * amp * kf;
        const e1 = .12, gn = (S.height(s, n + e1) - S.height(s, n - e1)) / (2 * e1), tilt = amp * kf * (ph < .8 ? .017 / .8 : -.017 / .2) * .9, fx = Math.sin(P.yaw), fz = Math.cos(P.yaw);
        const nx = gn * fz - tilt * fx, nz = -gn * fx - tilt * fz, L = Math.hypot(nx, 1, nz);
        row.push(G.v([P.x, y, P.z] as V3, [nx / L, 1 / L, nz / L], white, l / KERB_W, s));
      }
      if (prev) for (let e = 0; e + 1 < LAT.length; e++) { const a = prev[e], b = prev[e + 1], c = row[e], d = row[e + 1]; k.side > 0 ? G.i.push(a, b, c, b, d, c) : G.i.push(a, c, b, b, c, d); }
      prev = row;
    }
  }
}

/** Land: 256 m tiles at 4 m near the lap, coarser further out. Cells hidden under the road ribbon are left out. */
export function buildLand(f: Field, mat: Material, low: boolean): Mesh[] {
  const out: Mesh[] = [], mood = f.mood, cx = (f.minX + f.maxX) / 2, cz = (f.minZ + f.maxZ) / 2, half = Math.max(f.maxX - f.minX, f.maxZ - f.minZ) / 2 + 1150, ROOT = 1024, k = Math.ceil(2 * half / ROOT), x0 = cx - k * ROOT / 2, z0 = cz - k * ROOT / 2;
  let base = 0; for (let i = 0; i < f.N; i += 8) base += f.track.y[i] / Math.ceil(f.N / 8);
  const tile = (x: number, z: number, size: number, cells: number) => {
    const W = cells + 3, q = size / cells, h = new Float32Array(W * W), inn = new Uint8Array(W * W), as = new Float32Array(W * W), beyond = new Float32Array(W * W);
    for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) { const px = x + (c - 1) * q, pz = z + (r - 1) * q, v = r * W + c, nr = f.nearest(px, pz), sd = nr.n >= 0 ? 1 : 0, e = nr.d - f.ext[sd][nr.i]; as[v] = nr.s; beyond[v] = nr.d - f.wall[sd][nr.i]; inn[v] = e < -q * 1.45 ? 2 : e < .2 ? 1 : 0; h[v] = f.height(px, pz) - (e < .2 ? .7 : 0); }
    const map = new Int32Array(W * W).fill(-1), pos: number[] = [], nor: number[] = [], land: number[] = [], aS: number[] = [], idx: number[] = [];
    const vert = (r: number, c: number, drop: number) => {
      const v = r * W + c; if (!drop && map[v] >= 0) return map[v];
      const px = x + (c - 1) * q, pz = z + (r - 1) * q, rr = clamp(r, 1, W - 2), cc = clamp(c, 1, W - 2), v2 = rr * W + cc, dx = (h[v2 + 1] - h[v2 - 1]) / (2 * q), dz = (h[v2 + W] - h[v2 - W]) / (2 * q), l = Math.hypot(dx, 1, dz), sl = 1 - 1 / l, y = h[v], hh = y - base;
      pos.push(px, y - drop, pz); nor.push(-dx / l, 1 / l, -dz / l); aS.push(as[v]);
      const ew = beyond[v], snowLine = mood.snow + (fbm(px / 140, pz / 140, 2, 5) - .5) * 120;
      const rock = mood.rock ? mood.rock * Math.max(ss(.11, .24, sl), ss(mood.hills * .42, mood.hills * .62, hh)) : ss(.2, .3, sl) * .7;
      const wood = ss(55, 260, ew) * mood.farTrees * .6 * ss(.4, .56, fbm(px / 210, pz / 210, 2, 77) + (mood.farTrees - 1) * .14) * (1 - rock) * (1 - ss(mood.hills * .3, mood.hills * .5, hh) * mood.rock);
      const shore = mood.sea ? 1 - ss(f.sea + .6, f.sea + 2.1, y) : 0;
      const dust = mood.name === 'harbour' ? .52 * (1 - ss(20, 70, ew)) : 0; land.push(rock, clamp(wood, 0, 1) * (1 - shore), mood.snow ? ss(snowLine - 40, snowLine + 70, hh) * (1 - ss(.22, .42, sl)) : 0, Math.max(shore, dust));
      const id = pos.length / 3 - 1; if (!drop) map[v] = id; return id;
    };
    let water = true;
    for (let r = 1; r < W - 2; r++) for (let c = 1; c < W - 2; c++) {
      const v = r * W + c; if (inn[v] === 2 && inn[v + 1] === 2 && inn[v + W] === 2 && inn[v + W + 1] === 2) continue;
      if (h[v] > f.sea - 3 || h[v + 1] > f.sea - 3 || h[v + W] > f.sea - 3 || h[v + W + 1] > f.sea - 3) water = false; else continue;
      const a = vert(r, c, 0), b = vert(r, c + 1, 0), d = vert(r + 1, c, 0), e = vert(r + 1, c + 1, 0);
      if ((r + c) & 1) idx.push(a, d, b, b, d, e); else idx.push(a, d, e, a, e, b);
    }
    if (water || !idx.length) return;
    const drop = q * .9, hem = (r0: number, c0: number, r1: number, c1: number, flip: boolean) => { const a = map[r0 * W + c0], b = map[r1 * W + c1]; if (a < 0 || b < 0) return; const c = vert(r0, c0, drop), d = vert(r1, c1, drop); flip ? idx.push(a, b, c, b, d, c) : idx.push(a, c, b, b, c, d); };
    for (let q2 = 1; q2 < W - 2; q2++) { hem(1, q2, 1, q2 + 1, true); hem(W - 2, q2, W - 2, q2 + 1, false); hem(q2, 1, q2 + 1, 1, false); hem(q2, W - 2, q2 + 1, W - 2, true); }
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3)); g.setAttribute('aLand', new BufferAttribute(new Float32Array(land), 4)); g.setAttribute('aS', new BufferAttribute(new Float32Array(aS), 1)); g.setIndex(idx); g.computeBoundingSphere();
    const m = new Mesh(g, mat); m.receiveShadow = size < 600; m.matrixAutoUpdate = false; m.name = 'land'; out.push(m);
  };
  const visit = (x: number, z: number, size: number) => {
    const nr = f.nearest(x + size / 2, z + size / 2), d = nr.d - size * .71;
    if (size > 256 && d < (size > 512 ? 260 : 60)) { const h = size / 2; visit(x, z, h); visit(x + h, z, h); visit(x, z + h, h); visit(x + h, z + h, h); return; }
    tile(x, z, size, size === 256 ? (d < 45 ? (low ? 42 : 64) : 16) : 32);
  };
  for (let r = 0; r < k; r++) for (let c = 0; c < k; c++) visit(x0 + c * ROOT, z0 + r * ROOT, ROOT);
  return out;
}
