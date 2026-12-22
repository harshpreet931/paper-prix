import { Car, P } from './car';
import type { Ground } from './surface';

const at = { x: 0, y: 0, z: 0, yaw: 0 }, gs = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0, grip: 1 };
/** Puts a car on the road at lap distance s, offset n (right +), facing along the track, settled on the slope, rolling at `speed` m/s.
 *  Clears every other piece of state; tyre temperature is kept unless `warm` is given. */
export function placeCar(c: Car, ground: Ground, s: number, n: number, speed = 0, warm?: number) {
  ground.place(s, n, at);
  const i0 = Math.floor((((s % ground.length) + ground.length) % ground.length) / ground.ds);
  c.x = at.x; c.z = at.z; c.yaw = at.yaw;
  c.u = speed; c.v = c.r = c.dp = c.dr = 0; c.ax = c.ay = 0; c.tow = c.dirty = 0; c.hit = 0;
  c.thr = c.brk = c.st = c.delta = 0; c.revT = c.shiftT = c.gapT = 0; c.tcCut = 0; c.absOn = false;
  c.sx.fill(0); c.sy.fill(0); c.use.fill(0); c.Fx.fill(0); c.Fy.fill(0); c.w.fill(speed / P.R);
  if (warm !== undefined) { c.Ts.fill(warm); c.Tc.fill(warm); }
  c.gear = 1; while (c.gear < 8 && speed * 3.6 > P.vGear[c.gear - 1] * 0.95) c.gear++;
  const sn = Math.sin(c.yaw), cs = Math.cos(c.yaw), h = c.comp; // comp borrowed for the four ground heights
  for (let i = 0; i < 4; i++) {
    const xi = i < 2 ? P.a : -P.b, yi = (i & 1 ? -1 : 1) * (i < 2 ? P.tf : P.tr);
    c.hint[i] = ground.sample(c.x + sn * xi + cs * yi, c.z + cs * xi - sn * yi, i0, gs); h[i] = gs.h;
  }
  const L = P.a + P.b;
  c.pitch = (h[2] + h[3] - h[0] - h[1]) / 2 / L;
  c.roll = ((h[0] - h[1]) / P.tf + (h[2] - h[3]) / P.tr) / 4;
  c.vy = -speed * c.pitch;
  const base = (h[0] + h[1]) / 2 * P.b / L + (h[2] + h[3]) / 2 * P.a / L; // plane height under the centre of gravity
  const sink = 0.6 * speed * speed * P.ClA / (2 * (P.kf + P.kr));
  c.y = base + P.h - sink;
  for (let i = 0; i < 4; i++) { const xi = i < 2 ? P.a : -P.b, yi = (i & 1 ? -1 : 1) * (i < 2 ? P.tf : P.tr); h[i] -= c.y - P.h - c.pitch * xi + c.roll * yi; c.N[i] = P.m * P.g / 4; }
}
