// Pure input arithmetic. The car applies its own rate limits and steering exponent, so nothing here smooths or curves.
export const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;
/** Dead zone with a rescale, so output starts at 0 on the edge and still reaches 1. */
export function deadzone(v: number, lo: number, hi = .98): number { const a = Math.abs(v); return a <= lo ? 0 : Math.sign(v) * Math.min(1, (a - lo) / (hi - lo)); }
export const LOCK_PX = 72;
/** Drag steering. The origin follows once past full lock, so turning back always answers at once. Returns the new origin. */
export function dragOrigin(origin: number, x: number, lock = LOCK_PX): number { return x - origin > lock ? x - lock : origin - x > lock ? x + lock : origin; }
/** Right thumb: above the seam is throttle, below is brake, both growing with distance. Any touch gives at least 25%. */
export function pedal(y: number, seam: number, up: number, down: number, out: { throttle: number; brake: number }): void {
  const d = seam - y; out.throttle = d >= 0 ? clamp(.25 + .75 * d / (up * .62), 0, 1) : 0; out.brake = d < 0 ? clamp(.25 - .75 * d / (down * .62), 0, 1) : 0;
}
