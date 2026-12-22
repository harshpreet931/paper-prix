// Port of docs/prototypes/physics/{test,robust,dist,rev}.ts. Bands are the measured numbers of physics.md section 8 with a little room.
import { describe, expect, it } from 'vitest';
import { Car, DT, P, engineTorque, slipstream, collideCars, collideWall } from '../src/sim/car';
import type { Ground, GroundSample } from '../src/sim/car';

const flatOf = (surf: number | ((x: number, z: number) => number)): Ground => ({ sample(x, z, _h, o) { o.h = 0; o.nx = 0; o.ny = 1; o.nz = 0; o.surf = typeof surf === 'number' ? surf : surf(x, z); o.grip = 1; return 0; } });
const flat = flatOf(0);
function mk(kmh = 0, warm = 100) { const c = new Car(); c.u = kmh / 3.6; c.w.fill(c.u / P.R); c.Ts.fill(warm); c.Tc.fill(warm); while (c.gear < 8 && kmh > P.vGear[c.gear - 1] * .95) c.gear++; const q = .6 * c.u * c.u * P.ClA; c.y = P.h - q / 4 / 180e3; c.comp.fill(P.h - c.y); return c; }
const run = (c: Car, s: number, g = flat) => { for (let i = 0; i < s / DT; i++) c.step(g); };
const near = (x: number, want: number, tol: number) => { expect(x).toBeGreaterThan(want - tol); expect(x).toBeLessThan(want + tol); };
const total = (c: Car) => c.N[0] + c.N[1] + c.N[2] + c.N[3];

describe('straight line', () => {
  it('has about 1000 hp', () => { let m = 0; for (let r = 3000; r < 13000; r += 50) m = Math.max(m, engineTorque(r) * r * Math.PI / 30); near(m / 1e3, 744, 5); });
  it('accelerates like the reference', () => {
    const c = mk(0); run(c, .5); c.input.throttle = 1; const at: Record<number, number> = {}; let t = 0;
    while (t < 45) { c.step(flat); t += DT; for (const s of [100, 200, 300]) if (c.u * 3.6 >= s && !at[s]) at[s] = t; }
    near(at[100], 2.67, .12); near(at[200], 4.77, .15); near(at[300], 9.54, .3); near(c.u * 3.6, 341, 4);
  });
  const brake = (v0: number, abs = true) => { const c = mk(v0); c.assists.abs = abs; c.input.throttle = .3; for (let i = 0; i < .5 / DT; i++) { c.step(flat); c.u = v0 / 3.6; } c.input.throttle = 0; c.input.brake = 1; const z = c.z; let pk = 0, t = 0; while (c.u > .1 && t < 9) { c.step(flat); t += DT; pk = Math.max(pk, -c.ax / 9.81); } return { d: c.z - z, t, pk }; };
  it('brakes like the reference', () => { near(brake(100).d, 19.1, 1); const b = brake(200); near(b.d, 57.5, 2); near(b.t, 2.37, .12); const h = brake(300); near(h.d, 99.4, 3); near(h.pk, 5.5, .5); });
  it('stops longer with locked wheels', () => near(brake(200, false).d, 73.7, 4));
  it('gives the same answer at half the step', () => {
    const f = (dt: number) => { const c = mk(0); c.input.throttle = 1; let t = 0; while (c.u < 200 / 3.6) { c.step(flat, dt); t += dt; } return t; };
    expect(Math.abs(f(DT) / f(DT / 2) - 1)).toBeLessThan(.01);
  });
});
describe('cornering', () => {
  const lat = (v0: number) => { const c = mk(v0); c.input.device = 'pad'; let t = 0, best = 0; const acc: number[] = []; let sum = 0; while (t < 5) { c.input.throttle = c.speed() * 3.6 < v0 ? 1 : 0; c.input.steer = t > .5 ? 1 : 0; c.step(flat); t += DT; const g = Math.abs(c.ay) / 9.81; acc.push(g); sum += g; if (acc.length > .3 / DT) sum -= acc.shift()!; if (t > .9 && Math.abs(c.speed() * 3.6 - v0) < v0 * .03) best = Math.max(best, sum / acc.length); expect(Math.abs(Math.atan2(c.v, c.u))).toBeLessThan(.6); } return best; };
  it.each([[100, 2.3], [200, 3.5], [300, 5.0]])('at %i km/h holds about %f g', (v, g) => near(lat(v), g, .2));
  it('turns left for positive steer', () => { const c = mk(120); c.input.steer = 1; run(c, .6); expect(c.yaw).toBeGreaterThan(.1); expect(c.x).toBeGreaterThan(0); });
  it.each([[.2, 6.5], [.33, 11.7], [.5, 17.6]])('a %f s tap at 200 km/h turns %f degrees and settles', (t, deg) => { const c = new Car(); c.u = 200 / 3.6; c.w.fill(c.u / P.R); c.gear = 4; for (let i = 0; i < 960; i++) { c.input.throttle = .5; c.input.steer = i > 240 && i < 240 + t * 480 ? 1 : 0; c.step(flat); } near(c.yaw * 57.3, deg, 1.2); expect(Math.abs(c.r)).toBeLessThan(.03); });
  it('gains grip from banking', () => {
    const f = (deg: number) => { const s = Math.tan(deg / 57.3), c = mk(150); c.input.device = 'pad'; c.roll = -s; const n = Math.hypot(1, s), g: Ground = { sample(x, z, _h, o) { const lx = Math.cos(c.yaw), lz = -Math.sin(c.yaw); o.h = -((x - c.x) * lx + (z - c.z) * lz) * s; o.nx = lx * s / n; o.nz = lz * s / n; o.ny = 1 / n; o.surf = 0; o.grip = 1; return 0; } };
      let sum = 0, k = 0; for (let i = 0; i < 4 * 480; i++) { c.input.throttle = c.speed() < 150 / 3.6 ? 1 : 0; c.input.steer = i > 240 ? 1 : 0; c.step(g); if (i > 1440) { sum += Math.abs(c.r * c.u) / 9.81; k++; } } return sum / k; };
    near(f(0), 2.76, .12); near(f(6), 2.92, .12); near(f(12), 3.13, .14);
  });
});
describe('gradients and surfaces', () => {
  const slope = (s: number): Ground => { const n = Math.hypot(1, s); return { sample(_x, z, _h, o: GroundSample) { o.h = z * s; o.nx = 0; o.ny = 1 / n; o.nz = -s / n; o.surf = 0; o.grip = 1; return 0; } }; };
  it('does not creep on an 8% slope with the brake on', () => { const c = mk(0); c.pitch = -.08; c.input.brake = 1; c.assists.autoShift = false; run(c, 1, slope(.08)); const z = c.z; run(c, 10, slope(.08)); expect(Math.abs(c.z - z)).toBeLessThan(.02); near(c.pitch, -.08, .01); });
  it('goes light over a crest without falling over', () => { const c = mk(250); const R = 300, g: Ground = { sample(_x, z, _h, o) { const k = Math.min(Math.max(z - 80, 0), 60), s = -k / R, n = Math.hypot(1, s); o.h = z < 140 ? -k * k / 2 / R : -6 - (z - 140) * .2; o.nx = 0; o.ny = 1 / n; o.nz = -s / n; o.surf = 0; o.grip = 1; return 0; } }; let mn = 1e9; c.input.throttle = .5; for (let i = 0; i < 1440; i++) { c.step(g); mn = Math.min(mn, total(c)); } expect(mn).toBeLessThan(total(c) * .75); expect(Math.abs(c.pitch - .2)).toBeLessThan(.03); });
  it.each([[2, 133, 9], [3, 96, 8]])('surface %i stops from 200 in about %i m', (surf, d, tol) => { const c = mk(200), g = flatOf(surf); c.input.brake = 1; let t = 0; while (c.u > 1 && t < 20) { c.step(g); t += DT; } near(c.z, d, tol); });
  it.each([1, 2, 3])('two wheels on surface %i at 200, hands off, does not spin', surf => { const c = mk(200); run(c, 2, flatOf((x, z) => x > .3 && z > 30 ? surf : 0)); expect(Math.abs(Math.atan2(c.v, c.u))).toBeLessThan(.2); });
});
describe('contacts', () => {
  it('a 12 degree wall hit scrubs speed and leaves parallel', () => { const c = mk(200); c.input.device = 'pad'; c.yaw = 12 / 57.3; for (let i = 0; i < 480; i++) { c.step(flat); collideWall(c, (x, _z, o) => { o.d = x - 5; o.nx = -1; o.nz = 0; }); } near(c.speed() * 3.6, 170, 12); expect(Math.abs(c.yaw * 57.3)).toBeLessThan(6); near(c.hit, 2.48, .2); });
  it('a head-on hit hardly rebounds', () => { const c = mk(100); for (let i = 0; i < 480; i++) { c.step(flat); collideWall(c, (_x, z, o) => { o.d = z - 20; o.nx = 0; o.nz = -1; }); } expect(c.speed() * 3.6).toBeLessThan(12); expect(c.z).toBeLessThan(17.4); });
  it('rear-ending keeps both cars straight and conserves momentum', () => { const a = mk(200), b = mk(170); b.z = 8; b.x = .9; let k = 0; for (let i = 0; i < 960; i++) { a.step(flat); b.step(flat); const m = a.u + b.u; if (collideCars(a, b)) { k++; expect(a.u + b.u).toBeCloseTo(m, 1); } } expect(k).toBeGreaterThan(0); expect(Math.abs(a.yaw * 57)).toBeLessThan(3); expect(Math.abs(b.yaw * 57)).toBeLessThan(3); expect(b.z - a.z).toBeGreaterThan(5.3); });
  it('side by side rubbing neither sticks nor spins', () => { const a = mk(200), b = mk(200); b.x = 2.4; a.yaw = .05; for (let i = 0; i < 960; i++) { a.step(flat); b.step(flat); collideCars(a, b); } expect(Math.abs(a.yaw)).toBeLessThan(.2); expect(Math.abs(b.yaw)).toBeLessThan(.2); expect(a.speed() * 3.6).toBeGreaterThan(160); });
  it.each([[10, 363], [40, 349]])('tow at %i m raises top speed to about %i', (gap, v) => { const a = mk(290), b = mk(290); b.z = gap + 5.4; a.input.throttle = 1; for (let i = 0; i < 30 * 480; i++) { if (i % 8 === 0) slipstream([a, b]); a.step(flat); b.step(flat); b.z = a.z + gap + 5.4; b.u = a.u; } near(a.u * 3.6, v, 5); });
});
describe('controls', () => {
  it.each([100, 180, 260])('a held arrow key at %i km/h corners smoothly and lets go without a snap', kmh => {
    const c = mk(kmh), u0 = c.u, r: number[] = []; for (let i = 0; i < 4.5 * 480; i++) { const t = i / 480 - 1; c.input.throttle = Math.min(1, Math.max(0, (u0 - c.u) * .5 + .35)); c.input.steer = t > 0 && t < 2 ? 1 : 0; c.step(flat); if (t >= 0) r.push(c.r); }
    const settled = r[Math.round(1.9 * 480)]; expect(settled).toBeGreaterThan(.4);
    expect(Math.max(...r.slice(0, 960))).toBeLessThan(settled * 1.08);              // no overshoot
    expect(Math.min(...r.slice(288, 960))).toBeGreaterThan(settled * .95);          // no sag or hunting
    expect(Math.min(...r.slice(960))).toBeGreaterThan(-.03);                        // no swing the other way
  });
  it('reverses after the brake is held at rest, and drives off again', () => { const c = new Car(); c.input.brake = 1; run(c, 4); expect(c.gear).toBe(-1); expect(c.u).toBeLessThan(-2); expect(c.u).toBeGreaterThan(-9); c.input.brake = 0; c.input.throttle = 1; run(c, 3); expect(c.gear).toBeGreaterThan(0); expect(c.u).toBeGreaterThan(5); });
  it.each(['keys', 'pad'] as const)('survives random %s mashing: no spin with assists, never a NaN without', dev => {
    let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (const help of [true, false]) { let spins = 0, bad = 0;
      for (let n = 0; n < 40; n++) { const c = mk(80 + rnd() * 220, 95); c.assists = { tc: help ? 1 : 0, abs: help, stability: help, autoShift: true }; c.input.device = dev; let spun = false;
        for (let i = 0; i < 20 * 480; i++) { if (i % 120 === 0) { const a = rnd(), b = rnd(); c.input.steer = a < .33 ? -1 : a < .66 ? 1 : 0; c.input.throttle = b < .6 ? 1 : 0; c.input.brake = b > .8 ? 1 : 0; } c.step(flat); if (c.speed() > 8 && Math.abs(Math.atan2(c.v, c.u)) > .8) spun = true; }
        if (spun) spins++; if (![c.x, c.y, c.z, c.u, c.v, c.r, c.pitch, c.roll, ...c.w].every(Number.isFinite) || c.speed() > 120) bad++; }
      expect(bad).toBe(0); if (help) expect(spins).toBe(0); }
  }, 60000);
});
