import { describe, expect, it } from 'vitest';
import { Car, createGround, placeCar, P, Surf, KERB_H, groundOf, groundHeight, surfaceAt } from '../src/sim/index';
import type { Track } from '../src/contracts';
import { circuit, eight } from './sim.fixture';

const gs = () => ({ h: 0, nx: 0, ny: 1, nz: 0, surf: 0, grip: 1 }), loc = () => ({ i: 0, s: 0, n: 0, heading: 0 });
const T: [string, Track][] = [['circuit', circuit()], ['eight', eight()]];
describe.each(T)('ground on %s', (_name, t) => {
  const g = createGround(t), at = { x: 0, y: 0, z: 0, yaw: 0 };
  const lims = (s: number) => [-g.surface.wallAt(s, -1) + 0.1, g.surface.wallAt(s, 1) - 0.1];
  it('place and locate are inverses, everywhere up to the barriers', () => {
    let es = 0, en = 0; const l = loc();
    for (let s = 0.7; s < t.length; s += 3.37) { const [a, b] = lims(s); for (let q = 0; q <= 8; q++) { const n = a + (b - a) * q / 8; g.place(s, n, at); g.locate(at.x, at.z, Math.floor(s / t.ds), l); let d = l.s - s; d -= t.length * Math.round(d / t.length); es = Math.max(es, Math.abs(d)); en = Math.max(en, Math.abs(l.n - n)); } }
    expect(es).toBeLessThan(1e-3); expect(en).toBeLessThan(1e-3);
  });
  it('the normal is the derivative of the height, and neither has steps', () => {
    const o = gs(), a = gs(), b = gs(), e = 1e-3; let err = 0, jh = 0, jn = 0;
    for (const off of [-9, -7.9, -7.5, -3, 0, 2, 6.9, 7.3, 7.7, 8.1, 10]) {
      let ph = NaN, px = 0, pz = 0, pnx = 0, pnz = 0; const st = 0.05;
      for (let s = 0; s < t.length; s += st) {
        g.place(s, off, at); const i = Math.floor(s / t.ds); g.sample(at.x, at.z, i, o);
        const sx = -o.nx / o.ny, sz = -o.nz / o.ny;
        if (Math.round(s / st) % 23 === 0) {
          g.sample(at.x + e, at.z, i, a); g.sample(at.x - e, at.z, i, b); err = Math.max(err, Math.abs((a.h - b.h) / 2 / e - sx));
          g.sample(at.x, at.z + e, i, a); g.sample(at.x, at.z - e, i, b); err = Math.max(err, Math.abs((a.h - b.h) / 2 / e - sz));
        }
        if (ph === ph) { jh = Math.max(jh, Math.abs(o.h - ph - (sx * (at.x - px) + sz * (at.z - pz)))); jn = Math.max(jn, Math.hypot(o.nx - pnx, o.nz - pnz)); }
        ph = o.h; px = at.x; pz = at.z; pnx = o.nx; pnz = o.nz;
      }
    }
    expect(err).toBeLessThan(2e-3);       // slope error against central differences
    expect(jh).toBeLessThan(5e-4);        // height change over 5 cm not explained by the slope
    expect(jn).toBeLessThan(0.012);       // normal change over 5 cm along the lap, kerb ramps included
  });
  it('is continuous across the kerb, apron and verge', () => {
    let step = 0; for (let s = 0; s < t.length; s += 5.3) { let p = g.surface.height(s, -20); for (let n = -20; n < 20; n += 0.01) { const h = g.surface.height(s, n); step = Math.max(step, Math.abs(h - p)); p = h; } }
    expect(step).toBeLessThan(0.0045);
  });
  it('kerbs are 50 mm, ramped, and lie where the track says', () => {
    const k = t.kerbs[0], m = (k.from + ((k.to - k.from + t.n) % t.n) / 2) % t.n * t.ds, w = g.surface.halfW(m);
    const flat = g.surface.height(m, k.side * w) + (g.surface.height(m, k.side * w) - g.surface.height(m, k.side * (w - 1))) * 0.87;
    expect(g.surface.height(m, k.side * (w + 0.87)) - flat).toBeCloseTo(KERB_H, 3);
    expect(g.surface.surf(m, k.side * (w + 0.6))).toBe(Surf.Kerb); expect(g.surface.surf(m, 0)).toBe(Surf.Asphalt); expect(g.surface.kerb(k.from * t.ds, k.side)).toBeLessThan(1e-6);
  });
  it('wall distance has a unit normal that is its gradient', () => {
    const o = { d: 0, nx: 0, nz: 0 }, a = { ...o }, b = { ...o }, e = 1e-3; let err = 0;
    for (let s = 1; s < t.length; s += 4.1) for (const side of [1, -1] as const) {
      const w = g.surface.wallAt(s, side); g.place(s, side * (w + 0.05), at); const i = Math.floor(s / t.ds); g.wall(at.x, at.z, i, o);
      expect(o.d).toBeGreaterThan(0.04); expect(o.d).toBeLessThan(0.0501); expect(Math.hypot(o.nx, o.nz)).toBeCloseTo(1, 6);
      g.wall(at.x + e, at.z, i, a); g.wall(at.x - e, at.z, i, b); err = Math.max(err, Math.abs((a.d - b.d) / 2 / e + o.nx));
    }
    expect(err).toBeLessThan(0.02);
  });
  it('a car placed on it stands still on the brake and carries its own weight', () => {
    for (const s of [0, t.length * 0.2, t.length * 0.55, t.length * 0.8]) {
      const c = new Car(); placeCar(c, g, s, 2); c.input.brake = 0.45; const x = c.x, z = c.z;
      for (let i = 0; i < 960; i++) c.step(g);
      expect(Math.hypot(c.x - x, c.z - z)).toBeLessThan(0.05); expect(c.N.reduce((a, b) => a + b) / (P.m * P.g)).toBeCloseTo(1, 2);
    }
  });
});
describe('surfaces', () => {
  it('gravel only outside fast approaches, otherwise grass, and an apron before it', () => {
    const t = circuit(), g = groundOf(t); let gravel = 0; for (let i = 0; i < t.n; i++) { if (g.surface.runL[i] === Surf.Gravel) gravel++; if (g.surface.runR[i] === Surf.Gravel) gravel++; }
    expect(gravel).toBeGreaterThan(20); expect(gravel).toBeLessThan(t.n * 0.6);
    const i = g.surface.runL.indexOf(Surf.Gravel), side = i >= 0 ? -1 : 1, j = i >= 0 ? i : g.surface.runR.indexOf(Surf.Gravel);
    expect(surfaceAt(t, j * t.ds, side * 14)).toBe(Surf.Gravel); expect(surfaceAt(t, j * t.ds, side * 9.5)).toBe(Surf.Asphalt);
    expect(Number.isFinite(groundHeight(t, 10, 3))).toBe(true);
  });
  it('barriers never step: at most 0.3 m sideways per metre', () => { const t = circuit(), s = groundOf(t).surface; for (const w of [s.wallL, s.wallR]) for (let i = 0; i < t.n; i++) expect(Math.abs(w[(i + 1) % t.n] - w[i])).toBeLessThanOrEqual(0.3 * t.ds + 1e-9); });
});
describe('bridge', () => {
  const t = eight(), g = groundOf(t), b = t.bridges[0];
  it('has clearance and parapets', () => {
    expect(b).toBeTruthy(); expect(t.y[b.over] - t.y[b.under]).toBeGreaterThan(5.5);
    expect(g.surface.wallAt(b.over * t.ds, 1)).toBeLessThan(8.4); expect(g.surface.wallAt(b.under * t.ds, -1)).toBeLessThan(9.8);
  });
  it('keeps a point on its own deck while it follows either road, wide or narrow', () => {
    for (const mid of [b.over, b.under]) for (const n of [-7, 0, 7]) {
      let hint = mid - 60; const o = gs(), at = { x: 0, y: 0, z: 0, yaw: 0 };
      for (let s = (mid - 60) * t.ds; s < (mid + 60) * t.ds; s += 0.17) { g.place(s, n, at); hint = g.sample(at.x, at.z, hint, o); expect(Math.abs(o.h - at.y)).toBeLessThan(0.01); }
    }
  });
});
