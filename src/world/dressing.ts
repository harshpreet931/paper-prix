// What fills the ground between the corners: places where people stand and watch, with their cars, vans and tents; field fences,
// overhead lines, street lamps. Everything is low-polygon and goes into the shared scenery chunks, so it adds no draw calls.
import type { Quality } from '../contracts';
import type { Field } from './field';
import { at, Chunks, frame, shift, skin, tint, type Frame, type Geo, type Skin, type V3 } from './geo';
import { Pat } from './materials';
import { STANDING, type Person } from './people';
import { fbm, hash2, lerp, mod, rng } from './util';

type Z = [number, number]; // metres along, height
interface Shape { half: number; roof: number; belt: number; line: Z[]; glass: number[]; side: [Z, Z, Z, Z]; wheels: [number, number]; r: number }
const CAR: Shape = { half: .87, roof: .66, belt: .93, line: [[-2.12, .36], [-2.14, .82], [-1.78, .95], [-1.22, 1.42], [.3, 1.44], [1.02, .97], [2.02, .8], [2.14, .36]], glass: [2, 4], side: [[-1.6, .95], [.86, .95], [.24, 1.36], [-1.16, 1.36]], wheels: [-1.32, 1.34], r: .33 };
const VAN: Shape = { half: .98, roof: .9, belt: 1.25, line: [[-2.6, .42], [-2.64, 1.3], [-2.58, 2.22], [1.35, 2.28], [2.02, 1.34], [2.64, 1.1], [2.7, .42]], glass: [3], side: [[.45, 1.3], [1.72, 1.3], [1.22, 1.95], [.45, 1.95]], wheels: [-1.62, 1.72], r: .35 };
const CAMPER: Shape = { half: 1.1, roof: 1.08, belt: 1.35, line: [[-3.3, .5], [-3.34, 1.4], [-3.3, 2.85], [2.3, 2.95], [2.55, 2.2], [2.6, 1.4], [3.2, 1.15], [3.25, .5]], glass: [4], side: [[-1.9, 1.5], [-.2, 1.5], [-.2, 2.2], [-1.9, 2.2]], wheels: [-1.9, 2.3], r: .37 };
const GLASS = skin('#1a2126', .12), TYRE = skin('#191a1b', .9), UNDER = skin('#101112', .9);
/** A parked vehicle: body lofted along its side profile. About 110 triangles. */
export function vehicle(G: Geo, F: Frame, v: Shape, paint: Skin) {
  const w = (y: number) => y <= v.belt ? v.half : lerp(v.half, v.roof, Math.min(1, (y - v.belt) / (Math.max(...v.line.map(q => q[1])) - v.belt)));
  for (let k = 0; k + 1 < v.line.length; k++) { const [a, b] = [v.line[k], v.line[k + 1]], g = v.glass.includes(k); G.quad(at(F, -w(a[1]), a[1], a[0]), at(F, w(a[1]), a[1], a[0]), at(F, w(b[1]), b[1], b[0]), at(F, -w(b[1]), b[1], b[0]), g ? GLASS : paint); }
  const z0 = v.line[0][0], z1 = v.line[v.line.length - 1][0], top = v.line.filter(q => q[1] > v.belt + .15);
  for (const e of [-1, 1]) {
    G.quad(at(F, e * v.half, v.line[0][1], z0), at(F, e * v.half, v.line[0][1], z1), at(F, e * v.half, v.belt - .1, z1 - .1), at(F, e * v.half, v.belt, z0), paint, 0, 0, 1, 1, .55, 1);
    const a = top[0], b = top[top.length - 1], bz = v === CAR ? 1.0 : v.line[v.line.length - 3][0]; G.quad(at(F, e * v.half, v.belt - .02, z0 + .1), at(F, e * v.half, v.belt - .02, bz), at(F, e * w(b[1]), b[1], b[0]), at(F, e * w(a[1]), a[1], a[0]), paint);
    const [p, q, r, s] = v.side.map(([z, y]) => at(F, e * (w(y) + .012), y, z)); G.quad(p, q, r, s, GLASS);
    for (const z of v.wheels) G.bar(at(F, e * (v.half - .24), v.r, z), at(F, e * (v.half + .015), v.r, z), v.r, v.r, TYRE, 8, true);
  }
  G.quad(at(F, -v.half, .3, z0), at(F, v.half, .3, z0), at(F, v.half, .3, z1), at(F, -v.half, .3, z1), UNDER);
}
/** Peaked canopy on four legs. */
function tent(G: Geo, F: Frame, w: number, d: number, h: number, roof: Skin) {
  const P = skin('#d8d8d4', .5, .3, Pat.Steel), c: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]], peak = at(F, 0, h + w * .32, 0);
  for (let k = 0; k < 4; k++) { const [a, b] = c[k], [e, g] = c[(k + 1) % 4], A = at(F, a * w / 2, h, b * d / 2), B = at(F, e * w / 2, h, g * d / 2); G.bar(at(F, a * w / 2, -.4, b * d / 2), A, .03, .03, P, 4); const n: V3 = [(a + e) / 2 * F.r[0] + (b + g) / 2 * F.f[0], 1.4, (a + e) / 2 * F.r[2] + (b + g) / 2 * F.f[2]]; G.tri(G.v(A, n, roof, 0, 0, .85), G.v(B, n, roof, 1, 0, .85), G.v(peak, n, roof, .5, 1)); G.quad([A[0], A[1] - .28, A[2]], [B[0], B[1] - .28, B[2]], B, A, tint(roof, .9)); }
}

export interface DressingIn { f: Field; props: Chunks; quality: Quality; keepOut: { x: number; z: number; r: number }[]; people: Person[]; poles: { p: V3; h: number; s: number; k: number }[]; clear(sd: number, i: number, need?: number): boolean; inStand(sd: number, i: number): unknown }
export function buildDressing({ f, props, quality, keepOut, people, poles, clear, inStand }: DressingIn) {
  const { track, N } = f, ds = track.ds, S = f.ground.surface, mood = f.mood, R = rng(track.seed * 29 + 11), low = quality === 'low', P = { x: 0, y: 0, z: 0, yaw: 0 }, town = mood.name === 'harbour';
  /** Standing on the land, r pointing away from the road. */
  const spot = (s: number, n: number, sg: number): Frame => { f.ground.place(s, n * sg, P); const F = frame(P.x, f.height(P.x, P.z), P.z, Math.sin(P.yaw), Math.cos(P.yaw)); return { ...F, r: [F.r[0] * sg, 0, F.r[2] * sg] }; };
  const turn = (F: Frame, a: number): Frame => { const c = Math.cos(a), s = Math.sin(a), d: V3 = [F.f[0] * c + F.r[0] * s, 0, F.f[2] * c + F.r[2] * s], x = F.o[0], z = F.o[2], rise = (f.height(x + d[0] * 1.6, z + d[2] * 1.6) - f.height(x - d[0] * 1.6, z - d[2] * 1.6)) / 3.2, G = frame(x, F.o[1], z, d[0], d[2]); return { ...G, f: [G.f[0], rise, G.f[2]] }; };
  const open = (sd: number, i: number, need: number) => clear(sd, i, need) && !inStand(sd, i), blocked = (x: number, z: number, r: number) => keepOut.some(k => (k.x - x) ** 2 + (k.z - z) ** 2 < (k.r + r) ** 2);
  const PAINT = ['#d9dad8', '#d9dad8', '#aeb3b6', '#7d8488', '#2a2d31', '#1d2a3c', '#6e1f20', '#3b4a40', '#8b8478', '#31485e'].map(c => skin(c, .32, .15)), CLOTH = [skin('#e4e2db', .8), skin('#e4e2db', .8), skin(mood.accent, .8), skin('#8c2f28', .8)], used: { sd: number; from: number; to: number }[] = [];
  const busy = (sd: number, i: number, pad = 0) => used.some(u => u.sd === sd && mod(i - u.from + pad, N) <= mod(u.to - u.from, N) + 2 * pad);

  // ---------------------------------------------------------------- where people stand and watch
  const zone = (sd: 0 | 1, mid: number, len: number, crowd: number): boolean => {
    const h = Math.round(len / 2 / ds), sg = sd ? 1 : -1; for (let q = -h; q <= h; q += 2) { const i = mod(mid + q, N); if (!open(sd, i, 24) || busy(sd, i, 30)) return false; }
    for (const q of [-h, 0, h]) for (const n of [7, 20]) { const F = spot((mid + q) * ds, f.wall[sd][mid] + n, sg); if (F.o[1] < f.sea + 1.4 || f.outside(F.o[0], F.o[2]) < 5) return false; const G = spot((mid + q) * ds, f.wall[sd][mid] + n + 4, sg); if (Math.abs(G.o[1] - F.o[1]) > 1.6) return false; }
    used.push({ sd, from: mod(mid - h, N), to: mod(mid + h, N) }); const s0 = (mid - h) * ds, L = 2 * h * ds, RAIL = skin('#c9ccca', .5, .5, Pat.Steel);
    let prev: Frame | null = null; for (let a = 0; a <= L; a += 2.4) { const s = s0 + a, F = spot(s, S.wallAt(s, sg as 1) + 4.6, sg), G = props.at(s); G.bar(F.o, at(F, 0, 1.1, 0), .03, .03, RAIL, 4); if (prev) for (const y of [.55, 1.08]) G.bar(at(prev, 0, y, 0), at(F, 0, y, 0), .022, .022, RAIL, 3); prev = F; } // crowd barrier
    for (let q = 0; q < crowd; q++) { const a = R() * L, thick = fbm(a / 7 + mid, sd, 2, 21); if (thick < .3 + .25 * R()) continue; const depth = 5.1 + Math.pow(R(), 1.8) * 6.5, s = s0 + a, F = spot(s, S.wallAt(s, sg as 1) + depth, sg); people.push({ p: F.o, yaw: Math.atan2(-F.r[0], -F.r[2]) + (R() - .5) * (depth > 8 ? 2.4 : .8), s, fig: STANDING[Math.floor(R() * STANDING.length)] }); }
    for (let a = 5; a < L - 4; ) { // tents and vehicles behind them
      const s = s0 + a, kind = R(), n = S.wallAt(s, sg as 1) + 15 + R() * 2.5, F = spot(s, n, sg), G = props.at(s); if (blocked(F.o[0], F.o[2], 3)) { a += 6; continue; }
      if (kind < .34) { const w = 3 + (R() < .4 ? 2 : 0); tent(G, F, w, w, 2.25, CLOTH[Math.floor(R() * 4)]); a += w + 1.4; } else { const v = kind < .7 ? CAR : kind < .88 ? VAN : CAMPER, nose = R() < .5 ? 1 : -1; vehicle(G, turn(F, nose * Math.PI / 2 + (R() - .5) * .14), v, v === CAMPER ? PAINT[0] : PAINT[Math.floor(R() * PAINT.length)]); a += (v === CAMPER ? 3.6 : 2.9) + R() * 1.6; }
      if (R() < .22) a += 5 * R(); }
    if (!low) for (let a = 3; a < L - 3; a += 2.75) { if (R() < .32) continue; const s = s0 + a, F = spot(s, S.wallAt(s, sg as 1) + 23, sg); if (!blocked(F.o[0], F.o[2], 2)) vehicle(props.at(s), turn(F, (R() < .5 ? 1 : -1) * Math.PI / 2 + (R() - .5) * .1), R() < .82 ? CAR : VAN, PAINT[Math.floor(R() * PAINT.length)]); }
    for (let k = 0, m = 2 + Math.floor(R() * 3); k < m; k++) { const s = s0 + L * (k + .5) / m, F = spot(s, S.wallAt(s, sg as 1) + 12.6, sg), T = at(F, 0, 5.2, 0); props.at(s).bar(F.o, T, .045, .03, skin('#dcdad3', .6), 5); poles.push({ p: F.o, h: 5.2, s, k: Math.floor(R() * 3) }); }
    for (let k = 0; k <= Math.ceil(L / 11); k++) { const s = s0 + Math.min(L, k * 11); for (const n of [9, 19]) { const F = spot(s, S.wallAt(s, sg as 1) + n, sg); keepOut.push({ x: F.o[0], z: F.o[2], r: 7.5 }); } }
    return true;
  };
  { const many = low ? 2 : quality === 'medium' ? 6 : 10, each = low ? 40 : quality === 'medium' ? 170 : 290, turnIn = track.corners.map((c, k) => ({ c, v: S.speed[mod(c.entry - Math.round(110 / ds), N)] - Math.min(S.speed[c.apex], S.speed[c.exit]) + 6 * hash2(k, 3, track.seed) })).sort((a, b) => b.v - a.v); let n = 0;
    for (const { c } of turnIn) { if (n >= many - 4) break; const out: 0 | 1 = c.dir > 0 ? 0 : 1, len = mod(c.exit - c.entry, N); for (const [sd, mid] of [[out, c.entry + (len >> 1)], [out, c.exit + Math.round(45 / ds)], [out ? 0 : 1, c.exit + Math.round(38 / ds)], [out ? 0 : 1, c.entry - Math.round(60 / ds)]] as [0 | 1, number][]) if (zone(sd, mod(mid, N), 62, each) || zone(sd, mod(mid, N), 40, each * .6)) { n++; break; } }
    for (let g = 0; g < 80 && n < many; g++) { const i = Math.floor(R() * N); if (Math.abs(track.k[i]) < 1 / 500 && zone(R() < .5 ? 0 : 1, i, 54, each * .45)) n++; } }

  // ---------------------------------------------------------------- lines that follow the road: field fences, overhead wires, street lamps
  const POST = skin(town ? '#4a4e50' : '#7b6b56', town ? .55 : .92, town ? .5 : 0, town ? Pat.Steel : Pat.Wood), WHITE = skin('#cfcdc4', .75, 0, Pat.Render), WIRE = skin('#26282a', .7, .4), LAMP = skin('#d9d8cf', .5);
  for (const sd of [0, 1] as const) {
    const sg = sd ? 1 : -1;
    if (town) { for (let s = 14 + sd * 17; s < track.length - 20; s += 34) { const i = mod(Math.round(s / ds), N); if (!open(sd, i, 4) || busy(sd, i, 2)) continue; const F = spot(s, S.wallAt(s, sg as 1) + 2.4, sg), G = props.at(s); if (blocked(F.o[0], F.o[2], 0)) continue; G.bar(at(F, 0, -.3, 0), at(F, 0, 7.4, 0), .085, .05, POST, 6); G.bar(at(F, 0, 7.4, 0), at(F, -1.5, 7.85, 0), .045, .035, POST, 5); G.box(shift(F, -1.75, 7.78, 0), .75, .1, .28, POST); G.quad(at(F, -2.05, 7.775, -.1), at(F, -1.45, 7.775, -.1), at(F, -1.45, 7.775, .1), at(F, -2.05, 7.775, .1), LAMP); } }
    if (town && !low) for (let s = 30 + sd * 9; s < track.length - 30; s += 5.6) { const i = mod(Math.round(s / ds), N); if (fbm(s / 40, sd * 9, 2, track.seed) < .5 || !open(sd, i, 7) || busy(sd, i, 6)) continue; const F = spot(s, S.wallAt(s, sg as 1) + 4.7, sg); if (F.o[1] < f.sea + 1.2 || blocked(F.o[0], F.o[2], 1)) continue; if (R() < .84) vehicle(props.at(s), turn(F, R() < .8 ? 0 : Math.PI), R() < .82 ? CAR : VAN, PAINT[Math.floor(R() * PAINT.length)]); } // parked along the kerb
    if (!town) { // fence: lengths of it, a constant distance back, stopping at woods and buildings
      const back = 11.5, gap = 3.2, rail = mood.name === 'parkland' ? WHITE : POST; let prev: Frame | null = null;
      for (let s = 20; s < track.length - 20; s += gap) { const i = mod(Math.round(s / ds), N), on = fbm(s / 170 + 3, sd * 7 + 1, 2, track.seed + 5) > (mood.name === 'forest' ? .56 : .44); if (!on || !open(sd, i, back + 5) || busy(sd, i, 8) || (low && prev === null && R() < .5)) { prev = null; continue; } const F = spot(s, S.wallAt(s, sg as 1) + back, sg), G = props.at(s); if (F.o[1] < f.sea + 1.2 || blocked(F.o[0], F.o[2], 1)) { prev = null; continue; }
        G.bar(at(F, 0, -.3, 0), at(F, 0, 1.18, 0), .055, .05, rail, 4); if (prev && Math.abs(prev.o[1] - F.o[1]) < 1.4) for (const y of [.5, .8, 1.08]) { if (rail === WHITE && y === .8) continue; const a = at(prev, -.06, y, 0), b = at(F, -.06, y, 0); G.quad(a, b, [b[0], b[1] + .1, b[2]], [a[0], a[1] + .1, a[2]], rail, 0, 0, .3, gap); } prev = F; }
    }
    if (mood.name === 'marsh' || mood.name === 'parkland' || mood.name === 'alpine') { // telegraph line
      const back = 17, gap = 46; let prev: Frame | null = null; for (let s = 40 + sd * 23; s < track.length - 30; s += gap) { const i = mod(Math.round(s / ds), N), on = fbm(s / 420 + 8, sd * 5 + 2, 1, track.seed + 9) > .56; if (!on || !open(sd, i, back + 3) || busy(sd, i, 5)) { prev = null; continue; } const F = spot(s, S.wallAt(s, sg as 1) + back, sg), G = props.at(s); if (F.o[1] < f.sea + 1 || blocked(F.o[0], F.o[2], 2)) { prev = null; continue; }
        const H = 8.2; G.bar(at(F, 0, -.5, 0), at(F, 0, H + .3, 0), .13, .09, POST, 6); G.box(shift(F, 0, H - .25, 0), 1.7, .11, .1, POST); keepOut.push({ x: F.o[0], z: F.o[2], r: 4 });
        if (prev && !low) for (const o of [-.75, 0, .75]) { const a = at(prev, o, H - .1 + (o ? 0 : .4), 0), b = at(F, o, H - .1 + (o ? 0 : .4), 0); let c = a; for (let q = 1; q <= 5; q++) { const u = q / 5, d: V3 = [lerp(a[0], b[0], u), lerp(a[1], b[1], u) - 4 * u * (1 - u) * .85, lerp(a[2], b[2], u)]; G.bar(c, d, .011, .011, WIRE, 3); c = d; } } prev = F; }
    }
  }
}
export { CAR, VAN, CAMPER };
