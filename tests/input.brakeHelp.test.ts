// A beginner: throttle flat all lap, never brakes, steers only by pressing and releasing the arrow keys.
import { describe, expect, it } from 'vitest';
import { buildPreset, PRESETS } from '../src/track';
import { prepareLines } from '../src/ai';
import { groundOf } from '../src/sim';
import { createRace } from '../src/race';
import { brakeHelp } from '../src/input/brakeHelp';

function lap(id: string, help: boolean) {
  const track = buildPreset(id as any), ground = groundOf(track); prepareLines(track, ground);
  const race = createRace(track, { laps: 2, rivals: 0, pace: 'pro', seed: 3 }, () => ({ update: (c: any) => c.input }) as any);
  const you = { throttle: 0, brake: 0, steer: 0, device: 'keys' as const, shift: 0 as const }, line = track.lines[0]; let off = 0, resets = 0, key = 0, spin = 0, last = 0, worst = '';
  race.start();
  for (let f = 0; f < 60 * 330 && race.phase !== 'finished'; f++) {
    const c = race.cars[0], l = race.locs[0], racing = race.phase === 'racing', v = Math.hypot(c.u, c.v);
    const d = Math.min(60, Math.max(9, v * .42)), j = Math.floor((l.s + d) / track.ds) % track.n, tx = track.x[j] - track.tz[j] * line.off[j], tz = track.z[j] + track.tx[j] * line.off[j];
    const dx = tx - c.x, dz = tz - c.z, side = dx * Math.cos(c.yaw) - dz * Math.sin(c.yaw), want = 2 * side / (dx * dx + dz * dz) * v * v / Math.max(15, 9.81 * (1.9 + v * v / 2300)); // + left, share of grip
    if (f % 4 === 0) { const e = want - c.st; key = Math.abs(want) < .06 && Math.abs(c.st) < .1 ? 0 : Math.abs(e) < .08 ? 0 : Math.sign(e) === Math.sign(want) ? Math.sign(want) : 0; }   // press until it turns enough, let go when it turns too much
    you.throttle = racing ? 1 : 0; you.brake = 0; you.steer = racing ? key : 0; if (help && racing) brakeHelp(track, l, v, c.yaw, you);
    race.step(1 / 60, you); if (Math.abs(race.locs[0].n) > track.halfW[race.locs[0].i] + 1.2) { if (off === 0) worst = `s${l.s.toFixed(0)} v${(v * 3.6).toFixed(0)} line${(line.v[l.i] * 3.6).toFixed(0)} n${l.n.toFixed(1)}`; off += 1 / 60; } if (v > 12 && Math.abs(Math.atan2(c.v, c.u)) > .7) spin++;
    if (!racing) last = f; if (f - last > 300 && v < 2 && racing) { race.resetCar(0); resets++; last = f; } race.events.length = 0;
  }
  return { id, worst, off: +off.toFixed(1), resets, spin, best: +race.state[0].bestLap.toFixed(1), last: +race.state[0].lastLap.toFixed(1), done: race.phase === 'finished' };
}
describe('braking help', () => {
  it.each(PRESETS.map((p: any) => p.id))('gets a flat-out beginner round %s', id => {
    const on = lap(id, true), without = lap(id, false);
    expect(on.done).toBe(true); expect(on.resets).toBe(0); expect(on.spin).toBe(0); expect(on.off).toBeLessThan(Math.max(4, without.off * .5));
  }, 60000);
});
