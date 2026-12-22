// The rivals plan with measured numbers. If the car changes, these tests say so before the racing gets worse.
import { describe, expect, it } from 'vitest';
import { brakeCap, driveCap, latCap, speedToStopIn, stopDist } from '../src/ai/grip';
import { Car, P } from '../src/sim/index';

const flat = { sample(_x: number, _z: number, _h: number, o: { h: number; nx: number; ny: number; nz: number; surf: number; grip: number }) { o.h = 0; o.nx = 0; o.ny = 1; o.nz = 0; o.surf = 0; o.grip = 1; return 0; } } as unknown as Parameters<Car['step']>[0];
function rolling(v: number) {
  const c = new Car(); c.input.device = 'pad'; c.u = v; c.w.fill(v / P.R); c.Ts.fill(90); c.Tc.fill(90); while (c.gear < 8 && v * 3.6 > P.vGear[c.gear - 1] * 0.95) c.gear++;
  const q = 0.6 * v * v * P.ClA / 4 / 180e3; c.y = P.h - q; c.comp.fill(q); return c;
}
function corner(v: number) {
  let best = 0; for (const amt of [0.7, 0.85, 1]) {
    const c = rolling(v); let s = 0, k = 0;
    for (let i = 0; i < 1056; i++) { c.input.throttle = Math.min(1, 0.2 + v / 250); c.input.steer = Math.pow(Math.min(1, i / 200) * amt, 1 / 1.6); c.step(flat); const q = v / c.speed(); c.u *= q; c.v *= q; for (let j = 0; j < 4; j++) c.w[j] *= q; if (i > 768) { s += c.r * v; k++; } }
    best = Math.max(best, s / k);
  } return best;
}
function brakes(v: number) { const c = rolling(v); let s = 0, k = 0; for (let i = 0; i < 480; i++) { c.input.brake = 1; c.step(flat); const d = v - c.u; c.u = v; for (let q = 0; q < 4; q++) c.w[q] += d / P.R; if (i > 300) { s -= c.ax; k++; } } return s / k; }

describe('grip table against the real car', () => {
  for (const v of [20, 40, 60, 80]) {
    it(`cornering at ${v} m/s`, () => { expect(latCap(v) / corner(v)).toBeGreaterThan(0.93); expect(latCap(v) / corner(v)).toBeLessThan(1.05); });
    it(`braking from ${v} m/s`, () => { expect(brakeCap(v) / brakes(v)).toBeGreaterThan(0.93); expect(brakeCap(v) / brakes(v)).toBeLessThan(1.05); });
  }
  it('time to 80 m/s from rest', () => {
    const c = new Car(); c.input.device = 'pad'; c.y = P.h; c.Ts.fill(90); c.Tc.fill(90); let t = 0; while (c.u < 80 && t < 30) { c.input.throttle = 1; c.step(flat); t += 1 / 480; }
    let v = 0, q = 0; while (v < 80 && q < 30) { v += driveCap(v, 1) / 480; q += 1 / 480; } expect(q / t).toBeGreaterThan(0.93); expect(q / t).toBeLessThan(1.09);
  });
  it('stopping distance and its inverse agree', () => { for (let v = 1; v < 95; v += 3.7) expect(speedToStopIn(stopDist(v))).toBeCloseTo(v, 1); expect(speedToStopIn(-1)).toBe(0); });
  it('a wake and a crest cost grip, a compression adds it', () => { expect(latCap(60, 0, 0.2)).toBeLessThan(latCap(60)); expect(latCap(60, -5)).toBeLessThan(latCap(60)); expect(latCap(60, 5)).toBeGreaterThan(latCap(60)); });
});
