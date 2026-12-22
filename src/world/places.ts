// What makes each setting itself: water and boats, a harbour town, mountain chalets, park buildings, marsh huts and posts.
import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial, Vector2 } from 'three';
import type { Field } from './field';
import { at, Chunks, frame, shift, skin, tint, type Frame, type V3 } from './geo';
import { Pat, patch, type Shared } from './materials';
import type { Block } from './shade';
import { hash2, lerp, rng } from './util';

export function buildSea(f: Field, u: Shared, reach = 3600): Mesh | null {
  if (!f.mood.sea) return null;
  // polar sheet centred on the lap so waves near the shore get the triangles
  const cx = (f.minX + f.maxX) / 2, cz = (f.minZ + f.maxZ) / 2, RI = 10, SE = 48, pos: number[] = [], aS: number[] = [], nor: number[] = [], idx: number[] = [];
  for (let r = 0; r <= RI; r++) for (let s = 0; s <= SE; s++) { const R = reach * Math.pow(r / RI, 1.4), a = s / SE * 6.28319; const x = cx + Math.cos(a) * R, z = cz + Math.sin(a) * R; pos.push(x, f.sea, z); nor.push(0, 1, 0); aS.push(f.nearest(x, z).s); if (r && s) { const k = r * (SE + 1) + s, p = k - SE - 1; idx.push(p - 1, p, k - 1, p, k, k - 1); } }
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3)); g.setAttribute('aS', new BufferAttribute(new Float32Array(aS), 1)); g.setIndex(idx);
  const deep = f.mood.name === 'marsh' ? 'vec3(.035,.05,.048)' : 'vec3(.012,.045,.058)';
  const m = patch(new MeshStandardMaterial({ roughness: .1, metalness: 0 }), 'sea' + f.mood.name, { ...u, uSeaDir: { value: new Vector2(...f.seaDir) } }, {
    fPars: 'uniform vec2 uSeaDir; vec4 nz(vec2 p){ return texture2D(tNoise,p); }',
    surface: /* glsl */`vec2 p = vWP.xz; float t = uTime; float fade = 1./( 1. + wsDist*.0045 ); vec2 e = vec2( .004, 0. );
      #define SWELL(q) ( nz( (q)*.011 + uSeaDir*t*.006 ).r*1.2 + nz( (q)*.037 - uSeaDir.yx*t*.009 ).g*.55 + nz( (q)*.13 + uSeaDir*t*.021 ).a*.2 )
      float h0 = SWELL(p), hx = SWELL(p+vec2(.5,0.)), hz = SWELL(p+vec2(0.,.5)); wsNormal = normalize( vec3( ( h0-hx )*.55*fade, 1., ( h0-hz )*.55*fade ) );
      float chop = nz( p*.0021 + t*.0007 ).r; diffuseColor.rgb = ${deep}*( .8 + .5*chop ); wsRough = mix( .09, .32, smoothstep( 40., 900., wsDist ) ) + .12*smoothstep( .45, .6, chop ); float cap = smoothstep( .78, .84, h0*.5 + chop*.42 )*fade; diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .55 ), cap*.5 );`,
  });
  const mesh = new Mesh(g, m); mesh.matrixAutoUpdate = false; mesh.receiveShadow = false; mesh.name = 'sea'; mesh.frustumCulled = false; return mesh;
}

export function buildPlaces(f: Field, props: Chunks, taken: { x: number; z: number; r: number }[], low: boolean): Block[] {
  const blocks: Block[] = [], R = rng(f.track.seed * 13 + 77), mood = f.mood, { track, N } = f, FOUND = 1.6;
  const free = (x: number, z: number, r: number) => !taken.some(t => (t.x - x) ** 2 + (t.z - z) ** 2 < (t.r + r) ** 2);
  const put = (x: number, z: number, r: number, fx: number, fz: number): Frame | null => { if (!free(x, z, r)) return null; let lo = 1e9, hi = -1e9; for (const [a, b] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) { const h = f.height(x + a * .7, z + b * .7); lo = Math.min(lo, h); hi = Math.max(hi, h); if (f.outside(x + a * .8, z + b * .8) < 3) return null; } if (lo < f.sea + 1.2 || hi - lo > 5) return null; taken.push({ x, z, r }); return frame(x, (lo + hi) / 2, z, fx, fz); };
  const lapAt = (x: number, z: number) => props.at(f.nearest(x, z).s);
  /** House: w along the street (f), d deep (r). Ridge along f. */
  const house = (F: Frame, w: number, d: number, floors: number, wall: string, roof: string, pitch: number, eave: number, base = 'plain', winPitch = 2.6, road = 0) => {
    const G = lapAt(F.o[0], F.o[2]), h = floors * 3, W = skin(wall, .92, 0, Pat.Facade), P0 = skin(wall, .92, 0, Pat.Render), RO = skin(roof, .85, 0, Pat.Roof), q = (a: number, y: number, b: number): V3 => at(F, b, y, a), bw = Math.max(1, Math.round(w / winPitch)), bd = Math.max(1, Math.round(d / winPitch)), rh = d / 2 * pitch;
    const B = skin(base === 'plain' ? wall : base, .92, 0, base === 'plain' ? Pat.Render : Pat.Stone); G.box({ ...F, o: [F.o[0], F.o[1] - FOUND, F.o[2]] }, d + .1, FOUND + .5, w + .1, B, 15);
    const key = 16 * Math.floor(R() * 60); let u0 = 0; // every house gets its own row of doors, shutters and blinds
    for (const [a, b, c, e, n] of [[w / 2, -d / 2, -w / 2, -d / 2, bw], [-w / 2, d / 2, w / 2, d / 2, bw], [-w / 2, -d / 2, -w / 2, d / 2, bd], [w / 2, d / 2, w / 2, -d / 2, bd]]) { G.quad(q(a, 0, b), q(c, 0, e), q(c, h, e), q(a, h, b), W, key + u0, 0, key + u0 + n, floors, .82, 1); u0 += 3; }
    for (const e of [-1, 1]) { const A = q(e * w / 2, h, -d / 2), Bb = q(e * w / 2, h, d / 2), C = q(e * w / 2, h + rh, 0); const n: V3 = [F.f[0] * e, 0, F.f[2] * e], a = G.v(A, n, P0), b = G.v(Bb, n, P0), c = G.v(C, n, P0); G.tri(a, b, c); }
    const ed = d / 2 + eave, ew = w / 2 + eave * .7, drop = eave * pitch; for (const e of [-1, 1]) { G.quad(q(-ew, h - drop, ed * e), q(ew, h - drop, ed * e), q(ew, h + rh + .02, 0), q(-ew, h + rh + .02, 0), RO, 0, 0, 2 * ew, Math.hypot(ed, rh + drop), .92, 1.05); G.quad(q(ew, h - drop - .16, ed * e), q(-ew, h - drop - .16, ed * e), q(-ew, h - drop, ed * e), q(ew, h - drop, ed * e), tint(P0, .6)); }
    const EDGE = skin('#8d857a', .85, 0, Pat.Wood); for (const s of [-1, 1]) for (const e of [-1, 1]) G.quad(q(s * ew, h - drop - .2, ed * e), q(s * ew, h + rh - .2, 0), q(s * ew, h + rh + .05, 0), q(s * ew, h - drop + .05, ed * e), EDGE, 0, 0, .2, 4); // barge boards close the roof's thin edge
    if (road && !low) { // the street side: awnings over the shops, balconies above
      const y = 2.35, cloth = skin(['#b9b2a0', '#8c3a30', '#3f5a4c', '#c9a65a', '#d8d2c4'][Math.floor(R() * 5)], .85), IRON = skin('#2b2d2e', .6, .4), bay = w / bw, z = road * d / 2;
      for (let k = 0; k < bw; k++) { const c = -w / 2 + (k + .5) * bay; if (R() < .34) { G.quad(q(c - bay * .42, y - .45, z + road * 1.15), q(c + bay * .42, y - .45, z + road * 1.15), q(c + bay * .42, y + .15, z), q(c - bay * .42, y + .15, z), cloth); G.quad(q(c - bay * .42, y - .68, z + road * 1.15), q(c + bay * .42, y - .68, z + road * 1.15), q(c + bay * .42, y - .45, z + road * 1.15), q(c - bay * .42, y - .45, z + road * 1.15), tint(cloth, .85)); } }
      if (R() < .6) for (let fl = 1; fl < floors; fl++) for (let k = 0; k < bw; k++) { if (hash2(k, key, 3) < .5) continue; const c = -w / 2 + (k + .5) * bay, H = fl * 3 + .72, o = z + road * .75, s = bay * .36; G.box(shift(F, z + road * .4, H - .12, c), .78, .12, s * 2, tint(P0, .85), 63); G.bar(q(c - s, H + .92, o), q(c + s, H + .92, o), .03, .03, IRON, 3); for (let b = 0; b <= 4; b++) G.bar(q(c - s + b * s / 2, H, o), q(c - s + b * s / 2, H + .92, o), .014, .014, IRON, 3); for (const e of [-1, 1]) G.bar(q(c + e * s, H + .92, o), q(c + e * s, H + .92, z), .025, .025, IRON, 3); }
    }
    if (R() > .3) G.box(shift(F, d * .16, h + rh * .45, (R() - .5) * w * .5), .55, rh * .5 + .8, .75, P0, 31); return G;
  };
  const TOWN = ['#c2ae8d', '#b08060', '#c9bfac', '#b19567', '#a57a64', '#c2b9a4', '#979d94', '#bb977c'], TILE = ['#7d4c37', '#875743', '#6f4535'];
  if (mood.name === 'harbour') {
    // streets of houses one and two rows back from the barrier, facing the road
    for (let i = 0; i < N; i += 5) for (const sd of [0, 1] as const) for (const row of low ? [0] : [0, 1]) {
      if (hash2(i, sd * 7 + row, track.seed) > (row ? .55 : .72)) continue; const sg = sd ? 1 : -1, w = 8 + 7 * hash2(i, 2 + sd, 4), d = 9 + 3 * R(), n = f.wall[sd][i] + (row ? 26 : 9.5) + d / 2 + 2 * R(); if (f.deck[i] || f.room[sd][i] < n + d / 2) continue;
      const x = f.px(i, n * sg), z = f.pz(i, n * sg), F = put(x, z, Math.max(w, d) * .55, track.tx[i], track.tz[i]); if (!F) continue; const fl = 2 + Math.floor(R() * 2.4) + row; house(F, w, d, fl, TOWN[Math.floor(R() * TOWN.length)], TILE[Math.floor(R() * 3)], .42, .5, 'plain', 2.6, row ? 0 : -sg); blocks.push({ x, z, yaw: Math.atan2(-track.tz[i], track.tx[i]), w, d, h: fl * 3 + 2 });
    }
    // the town climbs the hill behind
    for (let q = 0; q < (low ? 60 : 190); q++) { const a = R() * 6.283, r = lerp(.35, 1, Math.sqrt(R())), x = (f.minX + f.maxX) / 2 + Math.cos(a) * r * ((f.maxX - f.minX) / 2 + 420), z = (f.minZ + f.maxZ) / 2 + Math.sin(a) * r * ((f.maxZ - f.minZ) / 2 + 420); if (f.outside(x, z) < 45) continue; const w = 9 + 8 * R(), d = 9 + 4 * R(), t = Math.round(R() * 4) * .39 + 1, F = put(x, z, w * .6, Math.cos(t), Math.sin(t)); if (!F) continue; const fl = 2 + Math.floor(R() * 2.5); house(F, w, d, fl, TOWN[Math.floor(R() * TOWN.length)], TILE[Math.floor(R() * 3)], .42, .5); blocks.push({ x, z, yaw: Math.atan2(-Math.sin(t), Math.cos(t)), w, d, h: fl * 3 + 2 }); }
  }
  if (mood.name === 'alpine' || mood.name === 'parkland') {
    const n = mood.name === 'alpine' ? 26 : 9; for (let q = 0, g = 0; q < n && g < 400; g++) { const i = Math.floor(R() * N), sd = R() > .5 ? 1 : 0, sg = sd ? 1 : -1, n0 = f.wall[sd][i] + 22 + R() * 130; if (f.room[sd][i] < 60) continue; const x = f.px(i, n0 * sg), z = f.pz(i, n0 * sg); if (f.outside(x, z) < 16) continue; const F = put(x, z, 10, track.tx[i] + R() - .5, track.tz[i] + R() - .5); if (!F) continue; q++;
      if (mood.name === 'alpine') house(F, 11 + 4 * R(), 9, 2, ['#7c5a3e', '#8a6748', '#e0d8c8'][Math.floor(R() * 3)], ['#5b5650', '#6a4a3a'][Math.floor(R() * 2)], .5, 1.4, '#a39c90', 2.9); else house(F, 13 + 5 * R(), 8, 2, ['#b98f6c', '#d8ccb4', '#a87358'][Math.floor(R() * 3)], ['#6b5a4e', '#7d4b3a'][Math.floor(R() * 2)], .85, .35); blocks.push({ x, z, yaw: Math.atan2(-F.f[2], F.f[0]), w: 13, d: 9, h: 8 }); }
  }
  if (mood.name === 'forest') for (let q = 0, g = 0; q < 14 && g < 200; g++) { // stacked timber
    const i = Math.floor(R() * N), sd = R() > .5 ? 1 : 0, sg = sd ? 1 : -1, n0 = f.wall[sd][i] + 7 + R() * 9; if (f.room[sd][i] < n0 + 6) continue; const F = put(f.px(i, n0 * sg), f.pz(i, n0 * sg), 5, track.tx[i], track.tz[i]); if (!F) continue; q++; const G = lapAt(F.o[0], F.o[2]); for (let r = 0; r < 5; r++) for (let k = 0; k < 9 - r; k++) { const c = shift(F, (k - (8 - r) / 2) * .46, .2 + r * .4, (R() - .5) * .4), e = .19 + .05 * R(); G.bar(at(c, 0, 0, -2.4), at(c, 0, 0, 2.4), e, e, skin('#80614a', .95, 0, Pat.Wood), 7, true); G.bar(at(c, 0, 0, 2.4), at(c, 0, 0, -2.41), e, e, skin('#b99566', .9), 7, true); } }
  if (mood.name === 'marsh') {
    // fishing huts on posts along the shore, and rows of old groyne posts running into the water
    for (let q = 0, g = 0; q < 16 && g < 700; g++) { const a = (R() - .5) * 2400, b = R() * 900 - 200, x = (f.minX + f.maxX) / 2 + f.seaDir[0] * ((f.maxX - f.minX) / 2 + b) - f.seaDir[1] * a, z = (f.minZ + f.maxZ) / 2 + f.seaDir[1] * ((f.maxZ - f.minZ) / 2 + b) + f.seaDir[0] * a, h = f.height(x, z); if (h < f.sea + 1.3 || h > f.sea + 4.5 || f.outside(x, z) < 14) continue; const F = put(x, z, 6, -f.seaDir[1], f.seaDir[0]); if (!F) continue; q++; const G = house({ ...F, o: [F.o[0], F.o[1] + 1, F.o[2]] }, 5.5 + 2 * R(), 4.4, 1, ['#3a3b3a', '#cfcac0', '#7a3a30', '#5d7280'][q % 4], '#55534f', .75, .3); for (const p of [-2, 2]) for (const s of [-1.8, 1.8]) G.bar(at(F, s, -2, p), at(F, s, 1, p), .1, .1, skin('#4a443c', .95, 0, Pat.Wood), 5); }
  }
  if (f.sea > -1e8) { // boats, a breakwater light
    const cx = (f.minX + f.maxX) / 2, cz = (f.minZ + f.maxZ) / 2, ext = Math.max(f.maxX - f.minX, f.maxZ - f.minZ) / 2; let done = 0; const want = mood.name === 'harbour' ? 70 : 12;
    for (let g = 0; g < 1600 && done < want; g++) { const a = (R() - .5) * ext * 2.6, b = R() * 560 + ext * .55, x = cx + f.seaDir[0] * b - f.seaDir[1] * a, z = cz + f.seaDir[1] * b + f.seaDir[0] * a, h = f.height(x, z); if (h > f.sea - 1.6 || !free(x, z, 9)) continue; if (mood.name === 'harbour' && h < f.sea - 4.9 && R() > .22) continue; taken.push({ x, z, r: 9 }); done++;
      const y = R() * .5 + (mood.name === 'harbour' ? 0 : R() * 6), F = frame(x, f.sea - .15, z, f.seaDir[0] + Math.sin(y), f.seaDir[1] + Math.cos(y) * .4), G = lapAt(x, z), L = 7 + 6 * R(), W = L * .3, hull = skin(['#e6e3da', '#23344a', '#e6e3da', '#7b2620', '#2f5a4a'][Math.floor(R() * 5)], .35), deck = skin('#b99a72', .8, 0, Pat.Wood);
      const st = [[-L / 2, .8], [-L / 4, 1], [L / 6, .92], [L * .38, .5], [L / 2, .02]]; for (let e = 0; e < 4; e++) { const [p0, w0] = st[e], [p1, w1] = st[e + 1], t0 = 1 + .35 * (e / 4) ** 2, t1 = 1 + .35 * ((e + 1) / 4) ** 2; for (const s of [-1, 1]) G.quad(at(F, s * w0 * W * .32, -.4, p0), at(F, s * w1 * W * .32, -.4, p1), at(F, s * w1 * W / 2, t1, p1), at(F, s * w0 * W / 2, t0, p0), hull); G.quad(at(F, -w0 * W / 2, t0 - .05, p0), at(F, -w1 * W / 2, t1 - .05, p1), at(F, w1 * W / 2, t1 - .05, p1), at(F, w0 * W / 2, t0 - .05, p0), deck); } G.quad(at(F, -W * .26, -.4, -L / 2), at(F, W * .26, -.4, -L / 2), at(F, W * .4, 1, -L / 2), at(F, -W * .4, 1, -L / 2), hull); G.box(shift(F, 0, .95, -L * .08), W * .55, .8, L * .32, skin('#e9e6dd', .4)); G.box(shift(F, 0, 1.25, -L * .08), W * .56, .28, L * .3, skin('#1d2830', .1));
      if (R() > .25) { const M = L * 1.25; G.bar(at(F, 0, 1, L * .06), at(F, 0, M, L * .06), .07, .045, skin('#d8d8d4', .4, .5), 5); G.bar(at(F, 0, 2, L * .06), at(F, 0, 1.9, -L * .4), .09, .09, skin('#ddd8cc', .8), 5); G.bar(at(F, 0, M, L * .06), at(F, 0, 1.3, L / 2), .012, .012, skin('#777'), 3); G.bar(at(F, 0, M, L * .06), at(F, 0, 1.2, -L / 2), .012, .012, skin('#777'), 3); } }
    // lighthouse on a rocky mole
    const e = ext + 300, x = cx + f.seaDir[0] * e - f.seaDir[1] * ext * .35, z = cz + f.seaDir[1] * e + f.seaDir[0] * ext * .35, F = frame(x, f.sea, z, f.seaDir[0], f.seaDir[1]), G = lapAt(x, z), RK = skin('#6e6a63', .95, 0, Pat.Stone); for (let q = 0; q < 60; q++) { const p = shift(F, (R() - .5) * 11, -1.4 + R() * .8, (q / 60 - .75) * 120), s = 2.4 + 2.4 * R(); G.box({ ...p, ...(() => { const y = R() * 3; return frame(0, 0, 0, Math.cos(y), Math.sin(y)); })(), o: p.o }, s, s * .9, s, RK, 31); }
    const T = shift(F, 0, 1.6, 26); G.bar(T.o, at(T, 0, 17, 0), 2.6, 1.7, skin('#e8e5dc', .7, 0, Pat.Render), 16); G.bar(at(T, 0, 6, 0), at(T, 0, 10.4, 0), 2.32, 2.08, skin('#a5281f', .7, 0, Pat.Render), 16); G.bar(at(T, 0, 17, 0), at(T, 0, 17.5, 0), 2.4, 2.4, skin('#4a4d50', .6), 14, true); G.bar(at(T, 0, 17.5, 0), at(T, 0, 20, 0), 1.2, 1.2, skin('#33434c', .1), 10); G.bar(at(T, 0, 20, 0), at(T, 0, 21.3, 0), 1.5, .1, skin('#a5281f', .6), 10);
  }
  return blocks;
}
