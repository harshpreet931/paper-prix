// Everything that stands on the barrier line, and the bridges. The visible face is always the physics wall.
import { BufferAttribute, DoubleSide, InstancedBufferAttribute, InstancedMesh, LatheGeometry, Matrix4, Vector2, type Material, type Mesh } from 'three';
import type { Field } from './field';
import { Chunks, frame, Geo, skin, tint, type Skin, type V3 } from './geo';
import { castReveal, Pat } from './materials';
import { clamp, lerp, mod, ss } from './util';

export interface TyreRun { sd: 0 | 1; from: number; to: number } // sample range (from may be negative)
export interface BarrierPlan { back: [Float32Array, Float32Array]; fence: [Uint8Array, Uint8Array]; tyres: TyreRun[] }

export function planBarriers(f: Field, stands: { sd: number; from: number; to: number }[]): BarrierPlan {
  const { N, track } = f, ds = track.ds, S = f.ground.surface, back: BarrierPlan['back'] = [new Float32Array(N), new Float32Array(N)], fence: BarrierPlan['fence'] = [new Uint8Array(N), new Uint8Array(N)], tyres: TyreRun[] = [];
  const pitSd = f.pit ? (f.pit.side > 0 ? 1 : 0) : -1, inPit = (i: number) => { const q = i > N / 2 ? i - N : i; return f.pit && q > f.pit.from - 3 && q < f.pit.to + 3; };
  for (const c of track.corners) {
    const sd = c.dir > 0 ? 0 : 1, len = mod(c.exit - c.entry, N), vmin = Math.min(...Array.from({ length: len + 1 }, (_, q) => S.speed[mod(c.entry + q, N)])), vin = S.speed[mod(c.entry - Math.round(120 / ds), N)], drop = vin - vmin;
    for (let q = -Math.round(20 / ds); q <= len + Math.round(30 / ds); q++) if (drop > 8 || vmin > 45) fence[sd][mod(c.entry + q, N)] = 1;
    if (drop < 16) continue; // tyres where a car that fails to stop would arrive
    const mid = c.entry + Math.round(len * .42), half = Math.round(clamp(len * ds * .45, 14, 34) / ds); let a = 0, b = 0;
    const ok = (q: number) => { const i = mod(q, N); return !f.deck[i] && !S.parapet[i] && f.room[sd][i] > f.wall[sd][i] + 4.5 && !(sd === pitSd && inPit(i)); };
    if (!ok(mid)) continue; while (a > -half && ok(mid + a - 1)) a--; while (b < half && ok(mid + b + 1)) b++; if ((b - a) * ds < 16) continue; tyres.push({ sd, from: mid + a, to: mid + b });
  }
  for (const t of tyres) for (let q = t.from - 6; q <= t.to + 6; q++) back[t.sd][mod(q, N)] = 1.55 * ss(0, 6, Math.min(q - t.from + 6, t.to + 6 - q));
  for (const s of stands) for (let q = s.from - 3; q <= s.to + 3; q++) fence[s.sd][mod(q, N)] = 1;
  for (let q = -40; q <= 25; q++) for (const sd of [0, 1]) if (sd !== pitSd) fence[sd][mod(q, N)] = 1;
  if (f.mood.wall === 'concrete') { fence[0].fill(1); fence[1].fill(1); }
  for (let i = 0; i < N; i++) for (const sd of [0, 1]) if (f.deck[i] || S.parapet[i] || f.room[sd][i] < f.wall[sd][i] + 1.6 || (sd === pitSd && inPit(i))) fence[sd][i] = 0;
  return { back, fence, tyres };
}

const STEEL = skin('#9aa0a3', .52, .82, Pat.Steel), POST = skin('#8b9093', .6, .75, Pat.Steel), CONC = skin('#a9a59b', .92, 0, Pat.Concrete);
export function buildBarriers(f: Field, plan: BarrierPlan, props: Chunks, mesh: Chunks, posts: Chunks, low: boolean) {
  const { N, track } = f, ds = track.ds, S = f.ground.surface, P = { x: 0, y: 0, z: 0, yaw: 0 }, accent = skin(f.mood.accent, .7, 0, Pat.Concrete), white = skin('#d9d6cc', .75, 0, Pat.Concrete);
  const pitSd = f.pit ? (f.pit.side > 0 ? 1 : 0) : -1;
  // rail section: [out from the face, height]
  const RAIL: [number, number][] = low ? [[.03, 0], [0, .15], [.03, .31]] : [[.075, 0], [.0, .035], [.0, .1], [.07, .135], [.07, .175], [.0, .21], [.0, .275], [.075, .31]];
  for (const sd of [0, 1] as const) {
    const sg = sd ? 1 : -1; const spot = (i: number, out: number): V3 => { const k = mod(i, N), n = f.wall[sd][k] + out; f.ground.place(k * ds, n * sg, P); return [P.x, out > 2.4 ? f.height(P.x, P.z) : P.y, P.z]; };
    const kind = (i: number) => { const k = mod(i, N), q = k > N / 2 ? k - N : k; if (f.deck[k]) return 3; if (S.parapet[k]) return 2; if (sd === pitSd && f.pit && q >= f.pit.from && q < f.pit.to) return 2; return f.mood.wall === 'concrete' ? 1 : 0; };
    for (let i = 0; i < N; i++) {
      const kd = kind(i), s = i * ds, G = props.at(s), k1 = (i + 1) % N, b0 = plan.back[sd][i], b1 = plan.back[sd][k1], a = spot(i, b0), b = spot(k1, b1); if (kd === 3) continue; // parapets belong to the bridge
      const fx = b[0] - a[0], fz = b[2] - a[2], L = Math.hypot(fx, fz) || 1, ox = -fz / L * sg, oz = fx / L * sg; // outward
      if (kd === 0) {
        for (let r = 0; r < (low ? 2 : 3); r++) { const y0 = .16 + r * .325; let pa = -1, pb = -1;
          for (let q = 0; q < RAIL.length; q++) { const [d, h] = RAIL[q], pv = RAIL[Math.max(0, q - 1)], nx = RAIL[Math.min(RAIL.length - 1, q + 1)], dd = nx[0] - pv[0], dh = nx[1] - pv[1], l = Math.hypot(dd, dh), no = -dh / l, nu = dd / l, nr: V3 = [ox * no, nu, oz * no], K = q === 0 || q === RAIL.length - 1 ? tint(STEEL, .72) : STEEL;
            const va = G.v([a[0] + ox * d, a[1] + y0 + h, a[2] + oz * d], nr, K, s, h, .82 + .06 * r), vb = G.v([b[0] + ox * d, b[1] + y0 + h, b[2] + oz * d], nr, K, s + ds, h, .82 + .06 * r); if (q) { sg > 0 ? G.i.push(pa, pb, va, va, pb, vb) : G.i.push(pa, va, pb, va, vb, pb); } pa = va; pb = vb; } }
        if (i % (low ? 4 : 2) === 0) { const F = frame(a[0] + ox * .17, a[1] - .1, a[2] + oz * .17, fx, fz); G.box(F, .16, 1.28, .09, POST, 31, .7); }
      } else {
        const h = kd === 2 ? 1.1 : 1.0, th = .42, block = (i >> 1) % 2 === 0, K: Skin = kd === 1 ? CONC : i % 12 < 6 && sd === pitSd ? white : CONC;
        const A = (o: number, y: number): V3 => [a[0] + ox * o, a[1] + y, a[2] + oz * o], B = (o: number, y: number): V3 => [b[0] + ox * o, b[1] + y, b[2] + oz * o], gap = i % 2 === 1 && kd === 1 ? .985 : 1, C = (o: number, y: number): V3 => { const p = A(o, y), q = B(o, y); return [lerp(p[0], q[0], gap), lerp(p[1], q[1], gap), lerp(p[2], q[2], gap)]; }; void block;
        G.quad(A(0, -.2), C(0, -.2), C(.07, h * .3), A(.07, h * .3), K, s, 0, s + ds, .3, .62, .9); G.quad(A(.07, h * .3), C(.07, h * .3), C(.13, h), A(.13, h), K, s, .3, s + ds, 1, .95, 1); G.quad(A(.13, h), C(.13, h), C(th - .1, h), A(th - .1, h), K, s, 0, s + ds, .3); G.quad(C(th, -.4), A(th, -.4), A(th - .1, h), C(th - .1, h), K, s, 0, s + ds, 1, .6, 1);
        if (kd === 1 && i % 60 < 8 && !low) G.quad(A(.068, h * .38), C(.068, h * .38), C(.112, h * .82), A(.112, h * .82), accent, s, 0, s + ds, 1);
      }
      if (plan.fence[sd][i]) { // debris fence: posts, two cables, mesh panel leaning over at the top
        const fa = spot(i, b0 + .62), fb = spot(k1, b1 + .62), H = 3.3, M = mesh.at(s), T = posts.at(s), pf = plan.fence[sd][k1]; const lean = (p: V3, y: number, o: number): V3 => [p[0] - ox * o, p[1] + y, p[2] - oz * o];
        if (i % 2 === 0) { T.bar([fa[0], fa[1] - .3, fa[2]], lean(fa, H, 0), .045, .04, POST, low ? 3 : 5); T.bar(lean(fa, H, 0), lean(fa, H + .62, .55), .04, .03, POST, low ? 3 : 5); }
        if (pf) { const u0 = s / .4, u1 = (s + ds) / .4; for (const y of [1.1, 2.2, H]) if (!low) T.bar(lean(fa, y, 0), lean(fb, y, 0), .008, .008, POST, 3); M.quad(lean(fa, .9, 0), lean(fb, .9, 0), lean(fb, H, 0), lean(fa, H, 0), STEEL, u0, 0, u1, 6); M.quad(lean(fa, H, 0), lean(fb, H, 0), lean(fb, H + .62, .55), lean(fa, H + .62, .55), STEEL, u0, 6, u1, 8); }
      }
    }
  }
}

export function buildTyres(f: Field, plan: BarrierPlan, mat: Material, low: boolean): Mesh[] {
  const out: Mesh[] = [], prof: Vector2[] = [];
  for (let t = 0; t < 4; t++) for (const [r, y] of low ? [[.29, 0], [.335, .13]] : [[.275, 0], [.335, .06], [.335, .2]]) prof.push(new Vector2(r, t * .262 + y)); prof.push(new Vector2(.17, 1.045), new Vector2(.16, .8));
  const P = { x: 0, y: 0, z: 0, yaw: 0 }, ds = f.track.ds, M = new Matrix4();
  for (const run of plan.tyres) {
    const g = new LatheGeometry(prof, low ? 6 : 8), vc = g.attributes.position.count, sg = run.sd ? 1 : -1, len = (run.to - run.from) * ds, cnt = Math.floor(len / .68), n = cnt * 2, mt = new Float32Array(vc * 3), wh = new Float32Array(vc * 3).fill(1); for (let q = 0; q < vc; q++) { mt.set([.86, 0, Pat.Rubber], q * 3); const y = g.attributes.position.getY(q), e = (y / .262) % 1; wh.fill(e < .08 || e > .95 ? .4 : lerp(.7, 1, y), q * 3, q * 3 + 3); }
    g.setAttribute('aMat', new BufferAttribute(mt, 3)); g.setAttribute('aUV', new BufferAttribute(new Float32Array(vc * 2), 2)); g.setAttribute('color', new BufferAttribute(wh, 3));
    const aS = new Float32Array(n), col = new Float32Array(n * 3), m = new InstancedMesh(g, mat, n), black = skin('#1b1b1c').c, red = skin('#b3191e').c, white = skin('#dcdad2').c;
    for (let q = 0; q < n; q++) { const row = q % 2, s = run.from * ds + ((q >> 1) + .5 + row * .5) * .68, w = f.ground.surface.wallAt(s, sg as 1); f.ground.place(s, (w + .36 + row * .6) * sg, P); M.makeRotationY(q * 2.1); M.setPosition(P.x, P.y - .01, P.z); m.setMatrixAt(q, M); aS[q] = mod(s, f.track.length); const b = Math.floor((q >> 1) / 5) % 3; col.set(row ? black : b === 0 ? red : b === 1 ? white : black, q * 3); }
    g.setAttribute('aS', new InstancedBufferAttribute(aS, 1)); m.instanceColor = new InstancedBufferAttribute(col, 3); m.computeBoundingSphere(); m.receiveShadow = true; m.castShadow = !low; castReveal(m, { side: DoubleSide }); m.matrixAutoUpdate = false; m.name = 'tyres'; out.push(m);
  }
  return out;
}

export interface BridgeSign { a: V3; b: V3; h: number; s: number }
/** Upper road as a structure: deck, soffit, beams, parapets, retained approaches and abutments either side of the road below. */
export function buildBridges(f: Field, props: Chunks): BridgeSign[] {
  const signs: BridgeSign[] = [], { track, N } = f, ds = track.ds, S = f.ground.surface, P = { x: 0, y: 0, z: 0, yaw: 0 }, stone = f.mood.name === 'alpine' || f.mood.name === 'parkland';
  const FACE = stone ? skin('#9a9184', .93, 0, Pat.Stone) : CONC, CAP = skin(stone ? '#a8a092' : '#b7b3a8', .9, 0, Pat.Concrete), RAILS = skin('#6f7678', .5, .7, Pat.Steel), BEAM = skin('#8d8a82', .9, 0, Pat.Concrete);
  for (const br of track.bridges) {
    const G = new Geo(); props.list.push(G); G.lap = br.over * ds; const Lz = 78, st = .5, M = Math.round(Lz / st), s0 = br.over * ds;
    // offset of a point from the lower road, searched only around the crossing
    const lat = (x: number, z: number) => { let b = 0, bd = 1e18; for (let q = -45; q <= 45; q++) { const i = mod(br.under + q, N), d = (track.x[i] - x) ** 2 + (track.z[i] - z) ** 2; if (d < bd) { bd = d; b = i; } } const n = (z - track.z[b]) * track.tx[b] - (x - track.x[b]) * track.tz[b]; return { n, room: f.wall[n >= 0 ? 1 : 0][b] + .55 }; };
    const T = 1.15; type Cross = { p: V3; top: number }; const cross: Record<string, Cross[] | undefined> = {};
    for (const sd of [0, 1] as const) {
      const sg = sd ? 1 : -1; let prev: { in: V3; out: V3; open: boolean; n: number } | null = null;
      for (let q = -M; q <= M; q++) {
        const s = s0 + q * st, w = S.wallAt(s, sg as 1), F = f.ground; F.place(s, w * sg, P); const inn: V3 = [P.x, P.y, P.z]; F.place(s, (w + .4) * sg, P); const o: V3 = [P.x, P.y, P.z], l = lat(o[0], o[2]), open = Math.abs(l.n) < l.room; G.lap = mod(s, track.length);
        if (prev) {
          const a: V3 = prev.in, b: V3 = inn, c: V3 = prev.out, d: V3 = o, U = (p: V3, y: number): V3 => [p[0], p[1] + y, p[2]], u0 = s - st, H = .92;
          G.quad(U(a, -.05), U(b, -.05), U(b, H), U(a, H), CAP, u0, 0, s, H, .7, 1); G.quad(U(a, H), U(b, H), U(d, H), U(c, H), CAP, u0, 0, s, .4);
          if (open && prev.open) G.quad(U(c, -T), U(d, -T), U(d, H), U(c, H), FACE, u0, 0, s, 2.1);
          else { const ga = Math.min(f.height(c[0], c[2]), c[1]) - 1.2, gb = Math.min(f.height(d[0], d[2]), d[1]) - 1.2; G.quad([c[0], ga, c[2]], [d[0], gb, d[2]], U(d, H - .02), U(c, H - .02), FACE, u0, ga - c[1], s, H, .75, 1); }
          if (open !== prev.open) { const k = (open ? l.n : lat(c[0], c[2]).n) > 0 ? 'p' : 'm'; const list: Cross[] = cross[k] ?? []; cross[k] = list; list.push({ p: [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2, (c[2] + d[2]) / 2], top: (c[1] + d[1]) / 2 }); }
          G.bar(U([lerp(a[0], c[0], .5), a[1], lerp(a[2], c[2], .5)], 1.22), U([lerp(b[0], d[0], .5), b[1], lerp(b[2], d[2], .5)], 1.22), .035, .035, RAILS, 5);
          if (q % 4 === 0) G.bar(U([lerp(b[0], d[0], .5), b[1], lerp(b[2], d[2], .5)], .9), U([lerp(b[0], d[0], .5), b[1], lerp(b[2], d[2], .5)], 1.24), .025, .025, RAILS, 4);
        }
        prev = { in: inn, out: o, open, n: l.n };
      }
    }
    G.lap = s0; const under = track.y[br.under];
    for (const k of ['m', 'p']) { const c: Cross[] | undefined = cross[k]; if (!c || c.length < 2) continue; const [a, b] = c; for (let q = 0; q < 6; q++) { const A = q / 6, B = (q + 1) / 6, L = (t: number, y: number): V3 => [lerp(a.p[0], b.p[0], t), y, lerp(a.p[2], b.p[2], t)], len = Math.hypot(a.p[0] - b.p[0], a.p[2] - b.p[2]); G.quad(L(A, under - 1.2), L(B, under - 1.2), L(B, lerp(a.top, b.top, B) - .3), L(A, lerp(a.top, b.top, A) - .3), FACE, A * len, 0, B * len, a.top - under, .4, .26); } }
    // soffit and beams, only across the opening
    const wide = Math.round(26 / 1); for (let q = -wide; q < wide; q++) { const s = s0 + q, pt = (n: number, ss2: number): V3 => { f.ground.place(ss2, n, P); return [P.x, P.y - T, P.z]; }, w = S.wallAt(s, 1) + .4, mid = pt(0, s), l = lat(mid[0], mid[2]); if (Math.abs(l.n) > l.room + 9) continue;
      const dark = tint(BEAM, .42); G.quad(pt(-w, s), pt(w, s), pt(w, s + 1), pt(-w, s + 1), dark, 0, s, 2 * w, s + 1); for (const n of [-6, -3, 0, 3, 6]) { const a = pt(n - .3, s), b = pt(n + .3, s), c = pt(n + .3, s + 1), d = pt(n - .3, s + 1), dn = (p: V3): V3 => [p[0], p[1] - .6, p[2]]; G.quad(dn(a), dn(b), dn(c), dn(d), dark); G.quad(dn(b), b, c, dn(c), dark); G.quad(a, dn(a), dn(d), d, dark); } }
    for (const sd of [0, 1] as const) { const w = S.wallAt(s0, sd ? 1 : -1) + .42, sg = sd ? 1 : -1; f.ground.place(s0 - 3.5, w * sg, P); const a: V3 = [P.x, P.y - .55, P.z]; f.ground.place(s0 + 3.5, w * sg, P); const b: V3 = [P.x, P.y - .55, P.z]; signs.push(sd ? { a: b, b: a, h: 1.1, s: s0 } : { a, b, h: 1.1, s: s0 }); }
  }
  return signs;
}
