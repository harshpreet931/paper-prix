// Braking help. It works the real pedals, early enough for the corner ahead. It never adds grip, steers, or changes the car.
import type { DriverInput } from '../sim/car';
import type { Loc, Track } from '../contracts';

/** lead: seconds of warning. margin: share of the ideal line's speed. soft: m/s over the target for a full pedal. ease: m/s below it where the throttle starts to close. */
export const HELP = { lead: 0.15, margin: 0.97, soft: 6, ease: 1 };
/** Edits `input` in place. Returns the pedal it added, 0..1. The player can always brake harder than the help does. */
export function brakeHelp(track: Track, loc: Loc, speed: number, yaw: number, input: DriverInput): number {
  if (speed < 12 || Math.abs(loc.n) > track.halfW[loc.i] + 2 || Math.cos(yaw - loc.heading) < 0.3) return 0;
  const v = track.lines[0].v, n = track.n, a = loc.s / track.ds, b = a + speed * HELP.lead / track.ds;
  const at = (x: number) => { const i = Math.floor(x), f = x - i; return v[i % n] * (1 - f) + v[(i + 1) % n] * f; };
  const target = Math.min(at(a), at(b)) * HELP.margin; if (!(target > 5)) return 0;   // lines not prepared
  const over = speed - target;
  if (over > -HELP.ease) input.throttle = Math.min(input.throttle, Math.max(0, -over / HELP.ease));
  const pedal = Math.min(1, Math.max(0, over / HELP.soft)); if (pedal > input.brake) input.brake = pedal;
  return pedal;
}
