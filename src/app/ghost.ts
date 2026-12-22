// Turns recorded paths into cars: the challenger's ghost, and still poses for the share card. No allocation per frame.
import { Vector3 } from 'three';
import type { CarView, PathSample, Track } from '../contracts';
import type { Ground } from '../sim';

const f4 = () => new Float64Array(4);
export const blankView = (id: number): CarView => ({ id, isPlayer: false, pos: new Vector3(), yaw: 0, pitch: 0, roll: 0, speed: 0, vx: 0, vz: 0, steer: 0, wheelAngle: f4(), wheelY: f4(), wheelUse: f4(), wheelSurf: new Uint8Array(4), wheelOmega: f4(), wheelLoad: f4().fill(1960), rpm: 9000, gear: 5, throttle: .5, brake: 0, latG: 0, longG: 0, tow: 0, hit: 0 });
const gs = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0, grip: 1 }, H = new Float64Array(4), R = .33, WB = 3.4;

/** Stands a view on the road at x, z. `s` picks the right deck of a bridge. */
export function standAt(v: CarView, track: Track, ground: Ground, s: number, x: number, z: number, yaw: number, speed: number) {
  const sn = Math.sin(yaw), cs = Math.cos(yaw), L = track.length, i0 = Math.min(track.n - 1, Math.floor((((s % L) + L) % L) / track.ds));
  for (let k = 0; k < 4; k++) { const a = k < 2 ? 1.7 : -1.7, b = k & 1 ? -.8 : .8; ground.sample(x + sn * a + cs * b, z + cs * a - sn * b, i0, gs); H[k] = gs.h; }
  v.pos.set(x, (H[0] + H[1] + H[2] + H[3]) / 4, z); v.yaw = yaw; v.pitch = Math.atan((H[2] + H[3] - H[0] - H[1]) / 2 / WB); v.roll = Math.atan((H[0] - H[1] + H[2] - H[3]) / 2 / 1.6);
  v.speed = speed; v.vx = sn * speed; v.vz = cs * speed; v.steer = -track.k[i0] * WB * 1.15;
  for (let k = 0; k < 4; k++) { v.wheelOmega[k] = speed / R; v.wheelY[k] = 0; v.wheelUse[k] = .5; v.wheelSurf[k] = 0; }
}

export interface GhostRun { view: CarView; /** False when the lap time is outside the recorded lap. */ at(t: number, dt: number): boolean }
export function createGhostRun(path: readonly PathSample[], track: Track, ground: Ground): GhostRun {
  const v = blankView(99), n = path.length; let j = 1;
  return {
    view: v,
    at(t, dt) {
      if (n < 2 || t < 0 || t > path[n - 1].t) return false;
      if (t < path[j - 1].t) j = 1; while (j < n - 1 && path[j].t < t) j++;
      const a = path[j - 1], b = path[j], u = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0, m = (p: number, q: number) => p + (q - p) * u;
      standAt(v, track, ground, Math.abs(b.s - a.s) > track.length / 2 ? b.s : m(a.s, b.s), m(a.x, b.x), m(a.z, b.z), m(a.yaw, b.yaw), m(a.v, b.v)); v.brake = m(a.brake, b.brake); v.latG = m(a.latG, b.latG); v.throttle = v.brake > .05 ? 0 : 1;
      for (let k = 0; k < 4; k++) v.wheelAngle[k] += v.wheelOmega[k] * dt; return true;
    },
  };
}
