/** Critically damped spring. The step is the exact solution for a target that moves in a straight line during the frame,
 *  so the result is the same at 30, 60 or 144 Hz. */
export class Spring {
  v = 0; private t = 0;
  constructor(public x = 0) { this.t = x; }
  set(x: number) { this.x = this.t = x; this.v = 0; return x; }
  /** ff = true follows a steadily moving target with no lag; false lags by 2 v / w. */
  to(target: number, w: number, dt: number, ff = false) {
    if (dt <= 0) return this.x;
    const tv = (target - this.t) / dt, off = ff ? 0 : -2 * tv / w, e0 = this.x - this.t - off, v0 = this.v - tv, c = v0 + w * e0, k = Math.exp(-w * dt);
    this.x = target + off + (e0 + c * dt) * k; this.v = tv + (v0 - w * c * dt) * k; this.t = target;
    return this.x;
  }
}
export const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;
export const smooth = (x: number) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
export const smoother = (x: number) => { x = clamp(x, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); };
export const ramp = (x: number, a: number, b: number) => smooth((x - a) / (b - a));
export const wrap = (a: number) => { a = (a + Math.PI) % (2 * Math.PI); return a < 0 ? a + Math.PI : a - Math.PI; };
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** Smooth 1D noise in -1..1 with a continuous slope. */
export const wobble = (t: number, seed: number) => (Math.sin(t * 1.0 + seed) + 0.6 * Math.sin(t * 2.17 + seed * 2.3) + 0.35 * Math.sin(t * 4.31 + seed * 0.7)) / 1.95;
