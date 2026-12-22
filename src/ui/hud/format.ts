/** Lap time, always m:ss.mmm. 0, NaN and Infinity read as no time. */
export function fmtLap(s: number): string {
  if (!(s > 0) || !isFinite(s)) return '-:--.---';
  const ms = Math.round(s * 1000), m = Math.floor(ms / 60000), r = ms - m * 60000;
  return `${m}:${String(Math.floor(r / 1000)).padStart(2, '0')}.${String(r % 1000).padStart(3, '0')}`;
}
/** Seconds with three decimals, or m:ss.mmm past a minute. */
export function fmtSec(s: number, dp = 3): string {
  if (!isFinite(s)) return '';
  return Math.abs(s) >= 60 && dp === 3 ? fmtLap(Math.abs(s)) : Math.abs(s).toFixed(dp);
}
/** Signed gap. The minus is U+2212 so it lines up with the plus. */
export function fmtGap(s: number, dp = 3): string {
  if (!isFinite(s)) return '';
  const a = fmtSec(s, dp); return (s < 0 && +a !== 0 ? '\u2212' : '+') + a;
}
export const fmtKm = (m: number) => (m / 1000).toFixed(3) + ' km';
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** Read a CSS colour we only trust if it looks like one. */
export const safeColour = (c: string) => /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#5B6770';
