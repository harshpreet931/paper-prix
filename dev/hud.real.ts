// The real race core under the interface, with a crude line-follower standing in for the drivers.
import type { Track } from '../src/contracts';
import { createRace, type Race } from '../src/race';
import type { DriverInput } from '../src/sim';
import type { HudSource } from '../src/ui/hud';
export function realRace(track: Track, laps: number): Race {
  const v = new Float32Array(track.n); for (let i = 0; i < track.n; i++) v[i] = Math.min(75, Math.sqrt(15 / Math.max(1e-4, Math.abs(track.k[i]))));
  for (let q = 0; q < 2; q++) for (let i = track.n - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[(i + 1) % track.n] ** 2 + 2 * 14 * track.ds));
  const race = createRace(track, { laps, rivals: 7, pace: 'pro', seed: 3 }, i => { const o: DriverInput = { throttle: 0, brake: 0, steer: 0, device: 'pad', shift: 0 }; return { update(c, r) {
    const l = r.locs[i], a = (l.i + Math.round(Math.max(8, c.u * .45) / track.ds)) % track.n, off = (i % 3 - 1) * 2.2, tx = track.x[a] - track.tz[a] * off - c.x, tz = track.z[a] + track.tx[a] * off - c.z;
    let e = Math.atan2(tx, tz) - c.yaw; e = Math.atan2(Math.sin(e), Math.cos(e)); o.steer = Math.max(-1, Math.min(1, e * 3.2)); const d = v[l.i] * (.9 + i * .012) - c.u; o.throttle = d > 0 ? Math.min(1, d / 5) : 0; o.brake = d < -1 ? Math.min(1, -d / 8) : 0; return o; } }; });
  race.autopilot = true; const check: HudSource = race; void check; return race;
}
