// What the drivers see of each other. One shared record per race: every car's place on the road as it was a tenth of a second ago,
// carried forward at the speed it had then. Sudden moves are therefore noticed late, exactly as they are by people.
import type { Race } from '../race/race';
import { wrap } from './pilot';

const LAG = 12;                                             // timing ticks of 1/120 s
const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;
export const ODD = { free: 1.8, slow: 0.8, from: 0.75, span: 1.1 };
export class Eyes {
  readonly s: Float64Array; readonly n: Float64Array; readonly v: Float64Array; readonly nd: Float64Array; readonly a: Float64Array;
  /** 0 = drives like a racing driver, 1 = weaving or braking for no reason. Learned over a few seconds, forgotten again later. */
  readonly odd: Float64Array;
  private hist: Float64Array; private head = 0; private seen = 0; private last = -1; private va: Float64Array; private ema: Float64Array; private trend: Float64Array; private way: Float64Array; private turns: Float64Array; private readonly nc: number; private readonly L: number;
  constructor(race: Race) { this.L = race.track.length; const c = this.nc = race.cars.length, f = () => new Float64Array(c); this.s = f(); this.n = f(); this.v = f(); this.nd = f(); this.a = f(); this.odd = f(); this.va = f(); this.ema = f(); this.trend = f(); this.way = f(); this.turns = f(); this.hist = new Float64Array(c * LAG * 5); }
  /** Is there someone just ahead to brake for? */
  private blocked(i: number) { for (let j = 0; j < this.nc; j++) if (j !== i) { let d = this.s[j] - this.s[i]; if (d < -this.L / 2) d += this.L; if (d > 0 && d < 60) return true; } return false; }
  /** Safe to call from every driver: does its work once per tick. */
  look(race: Race) {
    if (race.time === this.last) return; const dt = this.last < 0 ? 0 : Math.min(0.05, race.time - this.last); this.last = race.time;
    const { track } = race, L = track.length, l0 = track.lines[0], h = this.hist, old = this.seen < LAG ? 0 : (this.head + 1) % LAG, delay = this.seen < LAG ? this.head / 120 : (LAG - 1) / 120;
    for (let i = 0; i < this.nc; i++) {
      const c = race.cars[i], l = race.locs[i], V = Math.hypot(c.u, c.v), dev = wrap(c.yaw + (V > 1.5 ? Math.atan2(c.v, c.u) : 0) - l.heading), sd = V * Math.cos(dev), nd = -V * Math.sin(dev);
      if (dt > 0) { this.a[i] += ((sd - this.va[i]) / dt - this.a[i]) * Math.min(1, dt / 0.06); } this.va[i] = sd;
      const o = (i * LAG + this.head) * 5; h[o] = l.s; h[o + 1] = l.n; h[o + 2] = sd; h[o + 3] = nd; h[o + 4] = this.a[i];
      const q = (i * LAG + old) * 5, u = this.seen ? q : o; let s = h[u] + h[u + 2] * delay; s -= L * Math.floor(s / L);
      this.s[i] = s; this.n[i] = h[u + 1] + clamp(h[u + 3] * delay, -0.6, 0.6); this.v[i] = Math.max(0, h[u + 2] + h[u + 4] * delay * 0.5); this.nd[i] = h[u + 3];
      if (dt > 0 && race.time > 6) { // sideways movement that the road does not explain, and slowing where nobody slows
        const k = l.i, slope = (l0.off[(k + 1) % track.n] - l0.off[k]) / track.ds, drift = nd - slope * sd; this.trend[i] += (drift - this.trend[i]) * dt / 1.6; // a steady drift is only another line; quick reversals are weaving
        const x = drift - this.trend[i]; if (Math.abs(x) > ODD.free && x * this.way[i] <= 0) { if (this.way[i]) this.turns[i]++; this.way[i] = Math.sign(x); } this.turns[i] -= this.turns[i] * dt / 5;
        let need = 1e9; if (this.a[i] < -9) for (let q = 0; q < 5; q++) need = Math.min(need, l0.v[(k + Math.round(sd * 0.12 * q / track.ds)) % track.n]); const stamp = this.a[i] < -9 && sd < ODD.slow * need && !this.blocked(i); // braking with nothing to brake for
        const wander = clamp((this.turns[i] - 2) * 1.2, 0, 4) + (stamp ? 5 : 0) + (sd < 0.35 * l0.v[k] ? 1.6 : 0);
        this.ema[i] += (wander - this.ema[i]) * dt / (wander > this.ema[i] ? (stamp ? 0.7 : 2) : 6); this.odd[i] = clamp((this.ema[i] - ODD.from) / ODD.span, 0, 1);
      }
    }
    this.head = (this.head + 1) % LAG; if (this.seen < LAG) this.seen++;
  }
}
const seen = new WeakMap<Race, Eyes>();
export const eyesOf = (race: Race): Eyes => { let e = seen.get(race); if (!e) seen.set(race, e = new Eyes(race)); return e; };
