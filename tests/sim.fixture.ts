// Small self-contained Track builder and a plain path-following driver, so sim tests do not depend on other modules.
import type { Corner, Kerb, RacingLine, Track, Vec2 } from '../src/contracts';
import type { Car, DriverInput } from '../src/sim/index';
import type { Race } from '../src/race/index';

const mod = (i: number, n: number) => ((i % n) + n) % n;
function smooth(a: Float64Array, sig: number) { const n = a.length, r = Math.ceil(3 * sig), w: number[] = []; let S = 0; for (let k = -r; k <= r; k++) { const e = Math.exp(-k * k / (2 * sig * sig)); w.push(e); S += e; } return a.map((_, i) => { let x = 0; for (let k = -r; k <= r; k++) x += a[mod(i + k, n)] * w[k + r]; return x / S; }); }
const DS = 2;
function resample(p: Vec2[]): Vec2[] {
  const L: number[] = [0]; for (let i = 1; i <= p.length; i++) { const a = p[i - 1], b = p[i % p.length]; L.push(L[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const T = L[p.length], n = Math.round(T / DS), out: Vec2[] = []; let j = 0;
  for (let i = 0; i < n; i++) { const s = i * T / n; while (L[j + 1] < s) j++; const f = (s - L[j]) / (L[j + 1] - L[j]), a = p[j], b = p[(j + 1) % p.length]; out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]); }
  return out;
}
/** Smooth closed track through pts (metres). The first point is the start line. bridge: crossing sample search is automatic. */
export function makeTrack(pts: Vec2[], o: { sigma?: number; seed?: number; elev?: number; bankDeg?: number; runoff?: number } = {}): Track {
  let p = resample(pts); const sg = (o.sigma ?? 24) / DS;
  { const x = smooth(Float64Array.from(p, q => q[0]), sg), z = smooth(Float64Array.from(p, q => q[1]), sg); p = resample(p.map((_, i) => [x[i], z[i]])); p = resample(p); }
  const n = p.length, f32 = () => new Float32Array(n), t = { x: f32(), y: f32(), z: f32(), tx: f32(), tz: f32(), k: f32(), grade: f32(), bank: f32(), halfW: f32().fill(7), runoffL: f32(), runoffR: f32() };
  let len = 0; for (let i = 0; i < n; i++) len += Math.hypot(p[(i + 1) % n][0] - p[i][0], p[(i + 1) % n][1] - p[i][1]);
  const ds = len / n, kk = new Float64Array(n);
  for (let i = 0; i < n; i++) { const a = p[mod(i - 1, n)], b = p[i], c = p[(i + 1) % n], dx = c[0] - a[0], dz = c[1] - a[1], l = Math.hypot(dx, dz); t.x[i] = b[0]; t.z[i] = b[1]; t.tx[i] = dx / l; t.tz[i] = dz / l; }
  for (let i = 0; i < n; i++) { const a = mod(i - 1, n), c = (i + 1) % n; kk[i] = (-(t.tz[i]) * (t.tx[c] - t.tx[a]) + t.tx[i] * (t.tz[c] - t.tz[a])) / (2 * ds); }
  const k = smooth(kk, 2); t.k.set(k);
  // elevation from position, plus a bridge at the first self-crossing
  const E = o.elev ?? 6, y = new Float64Array(n); for (let i = 0; i < n; i++) y[i] = E * (Math.sin(p[i][0] / 170) + Math.cos(p[i][1] / 140)) / 2;
  const bridges: Track['bridges'] = [];
  for (let i = 0; i < n && !bridges.length; i++) for (let j = i + 60; j < n - (i < 60 ? 60 : 0); j++) if (Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]) < 1.6) {
    const c = Math.abs(t.tx[i] * t.tx[j] + t.tz[i] * t.tz[j]); bridges.push({ over: j, under: i, angle: Math.acos(Math.min(1, c)) }); const R = Math.round(170 / ds);
    for (let q = -R; q <= R; q++) { const w = 0.5 * (1 + Math.cos(Math.PI * q / R)); y[mod(j + q, n)] += 3.96 * w; y[mod(i + q, n)] -= 3.24 * w; } break;
  }
  t.y.set(smooth(y, 20 / ds)); for (let i = 0; i < n; i++) t.grade[i] = (t.y[(i + 1) % n] - t.y[mod(i - 1, n)]) / (2 * ds);
  const bk = new Float64Array(n); for (let i = 0; i < n; i++) { const a = Math.abs(k[i]), q = Math.min(1, Math.max(0, (a - 1 / 400) / (1 / 60 - 1 / 400))); bk[i] = Math.sign(k[i]) * (o.bankDeg ?? 3.5) * Math.PI / 180 * q * q * (3 - 2 * q); } t.bank.set(smooth(bk, 20 / ds));
  // corners, kerbs, run-off
  const corners: Corner[] = [], kerbs: Kerb[] = []; let s0 = 0; while (s0 < n && Math.abs(k[s0]) > 1 / 380) s0++;
  for (let j = 0; j < n; j++) { let i = mod(s0 + j, n); if (Math.abs(k[i]) < 1 / 220) continue; const dir = k[i] > 0 ? 1 : -1, entry = i; let apex = i, turn = 0; while (j < n && k[i] * dir > 1 / 380) { if (Math.abs(k[i]) > Math.abs(k[apex])) apex = i; turn += k[i] * ds; j++; i = mod(s0 + j, n); } if (Math.abs(turn) > 0.2) corners.push({ num: corners.length + 1, entry, apex, exit: i, dir, minR: 1 / Math.abs(k[apex]), turn }); }
  t.runoffL.fill(6); t.runoffR.fill(6);
  for (const c of corners) { kerbs.push({ side: c.dir, from: mod(c.apex - 8, n), to: mod(c.apex + 8, n) }, { side: -c.dir as 1 | -1, from: mod(c.exit - 10, n), to: mod(c.exit + 6, n) }); const r = c.dir > 0 ? t.runoffL : t.runoffR; for (let j = -10; j < mod(c.exit - c.entry, n) + 25; j++) r[mod(c.entry + j, n)] = o.runoff ?? 20; }
  const line = (): RacingLine => ({ off: f32(), k: f32(), v: f32(), q: f32().fill(1) });
  return { version: 1, seed: o.seed ?? 1, name: 'fixture', code: '', n, ds, length: len, ...t, lines: [line(), line(), line()], corners, kerbs, bridges, sectors: [len * 0.31, len * 0.68],
    grid: Array.from({ length: 8 }, (_, i) => ({ s: len - 8 - i * 8, n: i % 2 ? -3 : 3 })), sheet: { mPerUnit: 1.75, cx: 0, cy: 0 }, sheetLine: p.map(q => [q[0] / 1.75, q[1] / 1.75]) };
}
/** 2.6 km circuit with a long straight and a hairpin. */
export const circuit = () => makeTrack([[0, 0], [0, 420], [60, 520], [220, 500], [260, 380], [420, 340], [520, 420], [640, 380], [640, 160], [470, 90], [460, -60], [600, -160], [540, -300], [300, -280], [120, -330], [0, -240]]);
/** Figure eight with one flyover; the start is on a straight arm. */
export const eight = () => makeTrack(Array.from({ length: 400 }, (_, i): Vec2 => { const a = 2 * Math.PI * i / 400 + 0.75; return [430 * Math.sin(a), 240 * Math.sin(2 * a)]; }), { sigma: 6 });

/** Follows the centreline (plus a fixed offset) with an analogue stick. Same Car, same inputs a player has. */
export function follower(track: Track, id: number, pace = 0.8, offset = 0) {
  const at = { x: 0, y: 0, z: 0, yaw: 0 }, out: DriverInput = { throttle: 0, brake: 0, steer: 0, device: 'pad', shift: 0 };
  return { update(c: Car, race: Race): DriverInput {
    const l = race.locs[id], v = Math.hypot(c.u, c.v), la = 6 + v * 0.32; race.ground.place(l.s + la, offset, at);
    const dx = at.x - c.x, dz = at.z - c.z, lx = dx * Math.cos(c.yaw) - dz * Math.sin(c.yaw), need = 2 * lx / (dx * dx + dz * dz), e = need - c.r / Math.max(c.u, 5);
    const q = Math.max(-1, Math.min(1, e * 50)); out.steer = Math.sign(q) * Math.abs(q) ** (1 / 1.6);
    const tv = race.ground.surface.speed[Math.floor(mod(l.s + v * 0.1, track.length) / track.ds) % track.n] * pace, rear = Math.max(c.use[2], c.use[3]);
    let gap = 1e9; for (const o of race.locs) if (o !== l) { const d = mod(o.s - l.s, track.length); if (Math.abs(o.n - l.n) < 2.4) gap = Math.min(gap, d); }
    const t = gap < 7 + v * 0.35 ? Math.min(tv, v - 3) : tv;
    out.throttle = v < t ? Math.max(0, Math.min(1, (1 - rear) * 3 + 0.15)) : 0; out.brake = Math.max(0, Math.min(1, (v - t) * 0.35)) * Math.min(0.75, 0.2 + v / 110); return out;
  } };
}
export const NONE: DriverInput = { throttle: 0, brake: 0, steer: 0, device: 'keys', shift: 0 };
