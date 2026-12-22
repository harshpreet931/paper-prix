// One lap in about 350 characters: elapsed time (10 ms) and lateral offset (0.2 m) every 20 m, both delta-coded.
import type { PathSample, Track } from '../contracts';
import { BitReader, BitWriter } from './bits';
import { clamp, mod, smoothstep } from './math';
import { locate, makeLoc } from './locate';

const bins = (L: number) => clamp(Math.round(L / 20), 64, 500);
const tag = (t: Track) => { let h = 7; for (let i = 0; i < t.code.length; i++) h = (Math.imul(h, 31) + t.code.charCodeAt(i)) | 0; return h & 0xfff; };
const OFF = 0.2, TICK = 0.01;

/**
 * path = one lap from the start line (s from about 0 to track.length, or wrapped). Returns '' when it is not a complete lap.
 * lapMs defaults to the time at the end of the path.
 */
export function encodeGhost(track: Track, path: readonly PathSample[], lapMs?: number): string {
  if (path.length < 8) return '';
  const L = track.length, N = bins(L), T = new Float64Array(N + 1).fill(-1), O = new Float64Array(N + 1), loc = makeLoc(), t0 = path[0].t;
  const far = ((path[0].s % L) + L) % L; let run = far > L / 2 ? far - L : far, top = run, prev = path[0].s, hint = -1, pn = 0, pt = 0;
  if (run > L * 0.03) return '';
  for (let i = 0; i < path.length; i++) {
    const p = path[i]; let d = p.s - prev; d -= Math.round(d / L) * L; prev = p.s; const was = run; run += d;
    const q = locate(track, p.x, p.z, hint, loc); hint = q.i; const n = q.n, t = p.t - t0;
    for (let b = Math.max(0, Math.ceil((top * N) / L)); b <= N && (b * L) / N <= run; b++) if (T[b] < 0) { const f = run > was ? clamp(((b * L) / N - was) / (run - was), 0, 1) : 1; T[b] = pt + (t - pt) * f; O[b] = i ? pn + (n - pn) * f : n; }
    top = Math.max(top, run); pn = n; pt = t;
  }
  if (run < L * 0.985) return '';
  const lap = lapMs !== undefined && lapMs > 0 ? lapMs / 1000 : pt; if (T[0] < 0) { T[0] = 0; O[0] = O[1]; }
  for (let b = 1; b <= N; b++) if (T[b] < 0) { T[b] = T[b - 1] + (lap - T[b - 1]) / (N - b + 1); O[b] = O[b - 1]; }
  const ti = Array.from(T, (t, b) => (b === 0 ? 0 : Math.round(t / TICK))), oi = Array.from(O, v => Math.round(clamp(v, -40, 40) / OFF));
  for (let b = 1; b <= N; b++) ti[b] = Math.max(ti[b], ti[b - 1] + 1);
  const w = new BitWriter(); w.put(1, 4); w.put(tag(track), 12); w.put(clamp(Math.round(lap * 1000), 0, 0xffffff), 24);
  w.rice(ti.slice(2).map((t, i) => t - 2 * ti[i + 1] + ti[i])); w.put(ti[1], 16);
  w.rice(oi.map((v, i) => (i ? v - oi[i - 1] : v))); return w.finish();
}

export interface Ghost { lapMs: number; path: PathSample[] }
/** Rebuild a drivable-looking path for the same track. Returns null for damaged codes and for ghosts of another circuit. */
export function decodeGhost(track: Track, code: string): Ghost | null {
  try {
    const r = new BitReader(code, 4000, 'ghost'); if (r.get(4) !== 1 || r.get(12) !== tag(track)) return null;
    const lapMs = r.get(24), L = track.length, N = bins(L), dd = r.rice(N - 1), first = r.get(16), T = new Float64Array(N + 1), O = new Float64Array(N + 1);
    T[1] = first; for (let i = 2; i <= N; i++) T[i] = dd[i - 2] + 2 * T[i - 1] - T[i - 2];
    let o = 0; r.rice(N + 1).forEach((d, i) => { o += d; O[i] = o * OFF; }); r.done();
    if (!(lapMs > 0) || Math.abs(T[N] * TICK - lapMs / 1000) > 1.5) return null;
    for (let i = 0; i <= N; i++) { if ((i && T[i] <= T[i - 1]) || Math.abs(O[i]) > 40.1) return null; T[i] *= TICK; } T[N] = lapMs / 1000; if (T[N] <= T[N - 1]) return null;
    // a light filter hides the 0.2 m and 10 ms steps
    const F = O.slice(); for (let i = 1; i < N; i++) O[i] = (F[i - 1] + 2 * F[i] + F[i + 1]) / 4;
    const h = L / N, m = new Float64Array(N + 1), P = new Float64Array(N + 1);          // monotone cubic slopes: time never runs backwards
    const sl = (i: number) => (T[i + 1] - T[i]) / h;
    for (let i = 0; i <= N; i++) { if (i === 0) m[i] = sl(0); else if (i === N) m[i] = sl(N - 1); else { const a = sl(i - 1), b = sl(i); m[i] = (2 * a * b) / (a + b); } P[i] = i === 0 ? (O[1] - O[0]) / h : i === N ? (O[N] - O[N - 1]) / h : (O[i + 1] - O[i - 1]) / (2 * h); }
    const M = N * 4, path: PathSample[] = [];
    for (let j = 0; j <= M; j++) {
      const s = (j * L) / M, i = Math.min(N - 1, j >> 2), u = (s - i * h) / h, u2 = u * u, u3 = u2 * u, h0 = 2 * u3 - 3 * u2 + 1, h1 = u3 - 2 * u2 + u, h2 = 3 * u2 - 2 * u3, h3 = u3 - u2, g = 6 * u2 - 6 * u;
      const mix = (A: Float64Array, S: Float64Array) => h0 * A[i] + h1 * h * S[i] + h2 * A[i + 1] + h3 * h * S[i + 1];
      const der = (A: Float64Array, S: Float64Array) => (g * (A[i] - A[i + 1])) / h + (3 * u2 - 4 * u + 1) * S[i] + (3 * u2 - 2 * u) * S[i + 1];
      const n = mix(O, P), dn = der(O, P), f = s / track.ds, a = Math.floor(f) % track.n, b = (a + 1) % track.n, w = f - Math.floor(f), at = (q: Float32Array) => q[a] + (q[b] - q[a]) * w;
      let tx = at(track.tx), tz = at(track.tz); const l = Math.sqrt(tx * tx + tz * tz); tx /= l; tz /= l;
      const k = at(track.k), e = 1 - n * k, v = Math.sqrt(e * e + dn * dn) / Math.max(1e-4, der(T, m));
      path.push({ t: mix(T, m), s, x: at(track.x) - tz * n, y: at(track.y) - n * Math.tan(at(track.bank)), z: at(track.z) + tx * n, yaw: Math.atan2(tx, tz) - Math.atan2(dn, e), v: Math.min(v, 120), brake: 0, latG: (-v * v * k) / 9.81 });
    }
    const v = path.map(p => p.v); for (let j = 0; j <= M; j++) { let q = 0; for (let k = -4; k <= 4; k++) q += v[mod(j + k, M + 1)]; path[j].v = q / 9; }
    for (let j = 1; j < M; j++) { const a = (path[j + 1].v - path[j - 1].v) / Math.max(1e-3, path[j + 1].t - path[j - 1].t); path[j].brake = smoothstep(6, 32, -a); }
    for (let j = 1; j <= M; j++) { let d = path[j].yaw - path[j - 1].yaw; d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI; path[j].yaw = path[j - 1].yaw + d; } // unwrapped, so it can be interpolated
    return { lapMs, path };
  } catch { return null; }
}
