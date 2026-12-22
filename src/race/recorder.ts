// 30 Hz path recording in typed chunks, so a race never allocates objects while it runs.
import type { PathSample } from '../contracts';
const W = 9, CHUNK = 30 * 60; // one minute per chunk

export function createRecorder(length: number) {
  const chunks: Float64Array[] = []; let count = 0;
  const get = (i: number): PathSample => {
    const c = chunks[Math.floor(i / CHUNK)], o = (i % CHUNK) * W;
    return { t: c[o], s: c[o + 1], x: c[o + 2], y: c[o + 3], z: c[o + 4], yaw: c[o + 5], v: c[o + 6], brake: c[o + 7], latG: c[o + 8] };
  };
  const time = (i: number) => chunks[Math.floor(i / CHUNK)][(i % CHUNK) * W];
  const wrap = (p: PathSample) => { p.s = ((p.s % length) + length) % length; return p; };
  return {
    get count() { return count; },
    /** `s` is unwrapped race distance; it is stored as given. */
    push(t: number, s: number, x: number, y: number, z: number, yaw: number, v: number, brake: number, latG: number) {
      const k = Math.floor(count / CHUNK); if (k === chunks.length) chunks.push(new Float64Array(CHUNK * W));
      const c = chunks[k], o = (count % CHUNK) * W; count++;
      c[o] = t; c[o + 1] = s; c[o + 2] = x; c[o + 3] = y; c[o + 4] = z; c[o + 5] = yaw; c[o + 6] = v; c[o + 7] = brake; c[o + 8] = latG;
    },
    all(): PathSample[] { const a: PathSample[] = []; for (let i = 0; i < count; i++) a.push(wrap(get(i))); return a; },
    /** Samples from t0 to t1 with exact interpolated ends. t is rebased to 0, s to the lap that starts at distance s0. */
    slice(t0: number, t1: number, s0: number): PathSample[] {
      if (count < 2) return [];
      let lo = 0, hi = count; while (lo < hi) { const m = (lo + hi) >> 1; if (time(m) <= t0) lo = m + 1; else hi = m; }
      const out: PathSample[] = [], cut = (i: number, t: number) => { i = Math.min(count - 2, Math.max(0, i)); return lerpSample(get(i), get(i + 1), t); };
      out.push(cut(lo - 1, t0));
      for (; lo < count && time(lo) < t1; lo++) out.push(get(lo));
      out.push(cut(lo - 1, t1));
      for (const p of out) { p.t -= t0; p.s -= s0; }
      return out;
    },
  };
}
function lerpSample(a: PathSample, b: PathSample, t: number): PathSample {
  const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0, m = (k: keyof PathSample) => a[k] + (b[k] - a[k]) * f;
  return { t, s: m('s'), x: m('x'), y: m('y'), z: m('z'), yaw: m('yaw'), v: m('v'), brake: m('brake'), latG: m('latG') };
}
/** Pose on a recorded path at time t, for ghosts and replays. Clamps at both ends. */
export function sampleAt(path: PathSample[], t: number): PathSample | null {
  if (!path.length) return null;
  if (t <= path[0].t || path.length < 2) return { ...path[0] };
  let lo = 1, hi = path.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (path[m].t < t) lo = m + 1; else hi = m; }
  return lerpSample(path[lo - 1], path[lo], Math.min(t, path[lo].t));
}
