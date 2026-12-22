import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { CarView, Track } from '../src/contracts';
import { createCameraRig, newPose, type CameraPose } from '../src/render/cameras';
import { createGovernor, decideScale, decideTier, heldAt30, isCap } from '../src/render/governor';
import { phoneOf, pixelRatioFor, tierOf } from '../src/render/tiers';
import { handoverView, orbit, sheetWorldRect, track1 } from '../src/render/revealMove';
import { nearestField } from '../src/render/field';
import { Spring } from '../src/render/spring';
import { groundOf } from '../src/sim';
import { buildPreset, PRESETS } from '../src/track';

const track = buildPreset(PRESETS[0].id), ground = groundOf(track), f4 = () => new Float64Array(4);
const car = (): CarView => ({ id: 0, isPlayer: true, pos: new Vector3(), yaw: 0, pitch: 0, roll: 0, speed: 0, vx: 0, vz: 0, steer: 0, wheelAngle: f4(), wheelY: f4(), wheelUse: f4(), wheelSurf: new Uint8Array(4), wheelOmega: f4(), wheelLoad: f4().fill(2000), rpm: 0, gear: 1, throttle: 0, brake: 0, latG: 0, longG: 0, tow: 0, hit: 0 });
const at = { x: 0, y: 0, z: 0, yaw: 0 };
const put = (v: CarView, s: number, n: number, sp: number) => { ground.place(s, n, at); v.pos.set(at.x, at.y, at.z); v.yaw = at.yaw; v.speed = sp; v.vx = Math.sin(at.yaw) * sp; v.vz = Math.cos(at.yaw) * sp; return v; };
const rigAt = (o = {}) => { const camera = new PerspectiveCamera(58, 1.6, 0.3, 4000); return { camera, rig: createCameraRig({ camera, track, ground, ...o }) }; };

describe('spring', () => {
  it('gives the same answer at any frame rate, for a moving target', () => {
    const run = (hz: number, ff: boolean) => { const s = new Spring(0); for (let i = 1; i <= hz; i++) s.to(20 * i / hz, 8, 1 / hz, ff); return s.x; };
    expect(run(30, false)).toBeCloseTo(run(240, false), 9); expect(run(30, true)).toBeCloseTo(20, 1);
  });
});

describe('camera rig', () => {
  it('chase is frame-rate independent and never leaves the 0.5 m lag limit', () => {
    const run = (hz: number) => { const { camera, rig } = rigAt(), v = put(car(), 200, 0, 60); rig.snap(v); for (let i = 1; i <= hz * 6; i++) { put(v, 200 + 60 * i / hz, 0, 60); rig.update(1 / hz, v); const d = Math.hypot(camera.position.x - v.pos.x, camera.position.z - v.pos.z); expect(Math.abs(d - 5.4)).toBeLessThan(0.6); } return camera.position.clone(); };
    expect(run(30).distanceTo(run(120))).toBeLessThan(0.03);
  });
  it('stays above the ground and inside the barriers all the way round', () => {
    const { camera, rig } = rigAt(), v = put(car(), 0, 6, 50), gs = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0, grip: 1 }, w = { d: 0, nx: 0, nz: 0 }; rig.snap(v); let h = -1;
    for (let s = 0; s < track.length; s += 1) { put(v, s, 6 * Math.sin(s / 60), 60); rig.update(1 / 60, v); h = ground.sample(camera.position.x, camera.position.z, h, gs); expect(camera.position.y - gs.h).toBeGreaterThan(0.5); ground.wall(camera.position.x, camera.position.z, h, w); expect(w.d).toBeLessThan(-0.2); }
  });
  it('grid shot starts exactly at the landing pose, from rest, and ends exactly in chase', () => {
    const { camera, rig } = rigAt(), g = track.grid[7], v = put(car(), g.s, g.n, 0), land: CameraPose = rig.landing(v, newPose()), start = land.pos.clone();
    rig.startGrid(3.6); rig.update(1e-6, v); expect(camera.position.distanceTo(start)).toBeLessThan(1e-3); expect(camera.quaternion.angleTo(land.quat)).toBeLessThan(1e-3); expect(camera.fov).toBeCloseTo(land.fov, 3);
    let last = camera.position.clone(), lastV = 0, peak = 0; const q = new Quaternion().copy(camera.quaternion);
    for (let i = 0; i < 260; i++) { rig.update(1 / 60, v); const sp = camera.position.distanceTo(last) * 60; expect(Math.abs(sp - lastV)).toBeLessThan(1.6); expect(camera.quaternion.angleTo(q)).toBeLessThan(0.06); q.copy(camera.quaternion); last = camera.position.clone(); lastV = sp; peak = Math.max(peak, sp); }
    expect(peak).toBeGreaterThan(2); expect(lastV).toBeLessThan(1e-3); expect(rig.shot).toBe('none');
  });
  it('leaving the grid shot early glides, it does not jump', () => {
    const { camera, rig } = rigAt(), v = put(car(), track.grid[7].s, track.grid[7].n, 0); rig.landing(v, newPose()); rig.startGrid(4); for (let i = 0; i < 100; i++) rig.update(1 / 60, v);
    rig.endGrid(0.7); let last = camera.position.clone(); for (let i = 0; i < 60; i++) { rig.update(1 / 60, v); expect(camera.position.distanceTo(last)).toBeLessThan(0.35); last = camera.position.clone(); }
    expect(camera.fov).toBeCloseTo(58, 1);
  });
  it('television keeps the car in frame and announces every cut', () => {
    let cuts = 0; const { camera, rig } = rigAt({ onCut: () => cuts++ }), v = put(car(), 0, 0, 70); rig.setMode('tv'); rig.snap(v); cuts = 0; const p = new Vector3(), last = new Vector3().copy(camera.position); let jumps = 0;
    for (let s = 0; s < track.length; s += 70 / 60) { put(v, s, 0, 70); rig.update(1 / 60, v); if (camera.position.distanceTo(last) > 1) jumps++; last.copy(camera.position); p.copy(v.pos).project(camera); expect(Math.abs(p.x)).toBeLessThan(1); expect(Math.abs(p.y)).toBeLessThan(1); expect(camera.fov).toBeGreaterThanOrEqual(4.5); expect(camera.fov).toBeLessThanOrEqual(35); }
    expect(jumps).toBeGreaterThan(5); expect(cuts).toBe(jumps);
  });
  it('reduced motion holds the field of view', () => { const { camera, rig } = rigAt({ reducedMotion: true }), v = put(car(), 0, 0, 20); rig.snap(v); for (let i = 0; i < 200; i++) { put(v, i, 0, 20 + i / 3); rig.update(1 / 60, v); } expect(camera.fov).toBeCloseTo(62, 0); });
});

describe('reveal geometry', () => {
  it('places every sheet pixel on its world point', () => {
    const plane = { canvas: null as never, rect: { x: 12, y: 30, width: 1300, height: 800 }, scale: 0.77, ox: 40, oy: 22 }, w = 1440, h = 900, v = handoverView(track, plane, w, h, 34), cam = new PerspectiveCamera(34, w / h, 1, 9000), p = newPose();
    orbit(v.x, 5, v.z, v.height, 0, Math.PI, p); cam.position.copy(p.pos); cam.quaternion.copy(p.quat); cam.updateMatrixWorld(); const q = new Vector3();
    for (let i = 0; i < track.n; i += 97) { const [ux, uy] = track.sheetLine[Math.floor(i / track.n * track.sheetLine.length)], m = track.sheet; q.set((ux - m.cx) * m.mPerUnit, 5, (uy - m.cy) * m.mPerUnit).project(cam); expect((q.x + 1) / 2 * w).toBeCloseTo(12 + 40 + ux * 0.77, 3); expect((1 - q.y) / 2 * h).toBeCloseTo(30 + 22 + uy * 0.77, 3); }
    expect(sheetWorldRect(track, plane).w).toBeCloseTo(1300 / 0.77 * track.sheet.mPerUnit, 6);
  });
  it('timing curves are monotone and rest at both ends', () => { const f = track1([[0, 0], [1, 0.1], [2, 0.7], [3, 1]]); let a = -1; for (let t = -1; t < 4; t += 0.01) { const b = f(t); expect(b).toBeGreaterThanOrEqual(a - 1e-9); a = b; } expect(f(-0.15)).toBe(0); expect(f(3.15)).toBeCloseTo(1, 12); expect(Math.abs(f(3.12) - f(3.1))).toBeLessThan(1e-3); });
  it('distance field finds the true nearest sample', () => { const f = nearestField(track, 260, 200); let worst = 0; for (let k = 0; k < 300; k++) { const i = (k * 7919) % f.nx, j = (k * 104729) % f.nz, x = f.x0 + (i + 0.5) * f.cell, z = f.z0 + (j + 0.5) * f.cell; let b = Infinity; for (let q = 0; q < track.n; q++) b = Math.min(b, Math.hypot(track.x[q] - x, track.z[q] - z)); const g = f.near[j * f.nx + i]; worst = Math.max(worst, Math.hypot(track.x[g] - x, track.z[g] - z) - b); } expect(worst).toBeLessThan(1.5); });
});

describe('governor', () => {
  const fake = () => ({ quality: 'low', renderScale: 1, gpuMs: 0, gpuTimer: false, contextLost: false, setQuality() { throw new Error('tier changed'); } }) as never as import('../src/render').Pipeline;
  it('leaves a phone in low power mode alone, and still helps one that cannot keep 30', () => {
    const p = fake(), g = createGovernor(p, { locked: true }), run = (n: number, ms: number, ph: 'still' | 'grid' | 'race') => { for (let i = 0; i < n; i++) g.frame(ms / 1000, ph); };
    run(15, 33.3, 'still'); run(150, 33.4, 'grid'); run(900, 33.3, 'race'); expect(p.renderScale).toBe(1); expect(g.slow).toBe(false);
    run(900, 52, 'race'); expect(p.renderScale).toBe(.7); expect(g.slow).toBe(true);
    const q = fake(), h = createGovernor(q, { locked: true }); for (let i = 0; i < 30; i++) h.frame(.0167, 'still'); for (let i = 0; i < 600; i++) h.frame(.045, 'race'); expect(q.renderScale).toBe(.7); expect(h.slow).toBe(true);
    const r = fake(), k = createGovernor(r, { locked: true }); for (let i = 0; i < 30; i++) k.frame(.0167, 'still'); for (let i = 0; i < 1200; i++) k.frame(.0333, 'race'); expect(r.renderScale).toBe(1); expect(k.slow).toBe(false);   // power saving switched on during the race
  });
  it('needs a steady 33 ms to call it a cap', () => { expect(heldAt30([33, 33, 33.5, 34, 33, 33.2, 33, 50], 8)).toBe(true); expect(heldAt30([33, 16, 50, 33, 16, 40, 33, 33], 8)).toBe(false); expect(heldAt30([33, 33], 2)).toBe(false); });
  it('tells a display held at 30 from a slow GPU', () => { expect(isCap(33.3, 33.4)).toBe(true); expect(isCap(50, 33.3)).toBe(false); expect(isCap(33.3, 25)).toBe(false); });
  it('keeps Low sharp on a phone and cheap on a laptop', () => { expect(pixelRatioFor('low', 3, 844, 390, phoneOf(900))).toBeCloseTo(1.65, 1); expect(pixelRatioFor('low', 3, 844, 390, phoneOf(100))).toBeCloseTo(1, 1); expect(pixelRatioFor('low', 3, 844, 390, phoneOf(5000))).toBe(2); expect(tierOf('low', phoneOf(900)).bloom).toBe(true); expect(tierOf('low', phoneOf(900, true)).bloom).toBe(false); expect(pixelRatioFor('low', 2, 1440, 900)).toBe(1); expect(pixelRatioFor('low', .8, 1440, 900)).toBe(.8); expect(pixelRatioFor('high', 2, 1440, 900)).toBe(1.5); });
  it('picks tiers from the brief', () => { expect(decideTier('medium', 16.7, 6)).toBe('high'); expect(decideTier('medium', 16.7, 0)).toBe('medium'); expect(decideTier('medium', 8, 0)).toBe('high'); expect(decideTier('high', 30, 20)).toBe('medium'); expect(decideTier('low', 40, 30)).toBe('low'); expect(decideTier('high', 16.7, 12)).toBe('high'); expect(decideTier('high', 16.7, 18)).toBe('high'); expect(decideTier('high', 22, 0)).toBe('medium'); });
  it('moves the render scale one step and stays in range', () => { expect(decideScale(1, 25, 20)).toBe(0.9); expect(decideScale(0.7, 40, 30)).toBe(0.7); expect(decideScale(0.8, 16.7, 6)).toBe(0.9); expect(decideScale(1, 16.7, 6)).toBe(1); expect(decideScale(0.9, 16.7, 12)).toBe(0.9); });
});
