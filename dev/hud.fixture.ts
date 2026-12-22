// Fake circuit and fake race, only for looking at the interface.
import { Vector3 } from 'three';
import type { CarRace, CarView, PathSample, RaceEvent, RacePhase, Track, Vec2 } from '../src/contracts';

const CTRL: Vec2[] = [[420, 800], [760, 815], [1080, 800], [1270, 730], [1300, 600], [1190, 520], [1040, 540], [930, 470], [980, 350], [1130, 300], [1180, 190], [1060, 130], [860, 170], [760, 290], [640, 340], [520, 270], [430, 170], [290, 190], [250, 330], [350, 440], [390, 540], [290, 620], [270, 740]];
export function fakeTrack(portrait = false): Track {
  const P = portrait ? CTRL.map(([x, y]) => [1000 - y, x] as Vec2) : CTRL, N = P.length, fine: Vec2[] = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < 60; j++) { const t = j / 60, [a, b, c, d] = [P[(i + N - 1) % N], P[i], P[(i + 1) % N], P[(i + 2) % N]], q = (k: 0 | 1) => .5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3); fine.push([q(0), q(1)]); }
  const m = 1.75, cx = portrait ? 500 : 800, cy = portrait ? 800 : 500, cum = [0]; for (let i = 1; i <= fine.length; i++) cum.push(cum[i - 1] + Math.hypot(fine[i % fine.length][0] - fine[i - 1][0], fine[i % fine.length][1] - fine[i - 1][1]) * m);
  const L = cum.at(-1)!, n = Math.round(L / 2), ds = L / n, F = () => new Float32Array(n), x = F(), y = F(), z = F(), tx = F(), tz = F(), k = F(); let j = 0; const line: Vec2[] = [];
  const s0 = 330 * m; for (let i = 0; i < n; i++) { const s = (i * ds + s0) % L; if (s < cum[j]) j = 0; while (cum[j + 1] < s) j++; const u = (s - cum[j]) / (cum[j + 1] - cum[j]), a = fine[j], b = fine[(j + 1) % fine.length], p: Vec2 = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]; line.push(p); x[i] = (p[0] - cx) * m; z[i] = (p[1] - cy) * m; }
  for (let i = 0; i < n; i++) { const a = (i + n - 1) % n, b = (i + 1) % n, l = Math.hypot(x[b] - x[a], z[b] - z[a]); tx[i] = (x[b] - x[a]) / l; tz[i] = (z[b] - z[a]) / l; }
  for (let i = 0; i < n; i++) { let s = 0; for (let q = -8; q < 8; q++) { const a = (i + q + n) % n, b = (a + 1) % n; s += Math.asin(Math.max(-1, Math.min(1, tx[a] * tz[b] - tz[a] * tx[b]))); } k[i] = s / 16 / ds; }
  const corners: Track['corners'] = []; let from = -1; for (let i = 0; i < n; i++) { const on = Math.abs(k[i]) > .0052, same = from >= 0 && Math.sign(k[i]) === Math.sign(k[from]); if (on && from < 0) from = i; else if (from >= 0 && (!on || !same)) { let ap = from; for (let q = from; q < i; q++) if (Math.abs(k[q]) > Math.abs(k[ap])) ap = q; if ((i - from) * ds > 24) corners.push({ num: corners.length + 1, entry: from, apex: ap, exit: i, dir: k[ap] > 0 ? 1 : -1, minR: 1 / Math.abs(k[ap]), turn: 1 }); from = on ? i : -1; } }
  const rl = () => ({ off: F(), k: F(), v: F(), q: F() });
  return { version: 1, seed: 1, name: 'Saltmarsh', code: 'Zm9vYmFyMTIzNDU2', n, ds, length: L, x, y, z, tx, tz, k, grade: F(), bank: F(), halfW: F().fill(7), runoffL: F().fill(8), runoffR: F().fill(8), lines: [rl(), rl(), rl()], corners, kerbs: [], bridges: [], sectors: [L * .33, L * .68], grid: [], sheet: { mPerUnit: m, cx, cy }, sheetLine: line };
}
/** One plausible lap: grip-limited speed, smoothed offset towards the inside. */
export function fakeLap(t: Track, pace = 1, h?: (s: number, n: number) => number): PathSample[] {
  const n = t.n, v = new Float32Array(n), off = new Float32Array(n), o2 = new Float32Array(n); for (let i = 0; i < n; i++) { v[i] = Math.min(88, Math.sqrt(26 * pace / Math.max(1e-4, Math.abs(t.k[i])))); off[i] = Math.max(-5, Math.min(5, t.k[i] * 700)); }
  for (let r = 0; r < 60; r++) { for (let i = 0; i < n; i++) o2[i] = (off[(i + n - 4) % n] + off[i] + off[(i + 4) % n]) / 3; off.set(o2); }
  for (let q = 0; q < 2; q++) { for (let i = n - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[(i + 1) % n] ** 2 + 2 * 36 * t.ds)); for (let i = 0; i < n; i++) v[i] = Math.min(v[i], Math.sqrt(v[(i + n - 1) % n] ** 2 + 2 * (15 - v[i] * .13) * t.ds)); }
  const o: PathSample[] = []; let tm = 0; for (let i = 0; i <= n; i++) { const a = i % n, b = (i + 1) % n, dv = v[b] - v[a]; o.push({ t: tm, s: i * t.ds, x: t.x[a] - t.tz[a] * off[a], y: h ? h(a * t.ds, off[a]) : t.y[a], z: t.z[a] + t.tx[a] * off[a], yaw: Math.atan2(t.tx[a], t.tz[a]), v: v[a], brake: Math.max(0, Math.min(1, -dv * v[a] / t.ds / 34)), latG: -t.k[a] * v[a] ** 2 / 9.8 }); tm += t.ds / v[a]; } return o;
}
const CODES = ['YOU', 'HOL', 'BRN', 'OKO', 'VEY', 'TAL', 'RUZ', 'MIR'], COL = ['#ffffff', '#1D3B6F', '#0E6B5C', '#E0A100', '#5B6770', '#7B2D52', '#C9CDD0', '#2F2F33'];
export class FakeRace {
  phase: RacePhase = 'racing'; time = 0; state: CarRace[] = []; views: CarView[] = []; events: RaceEvent[] = []; T: number; private off: number[] = []; private lastSec = new Int8Array(8);
  constructor(readonly t: Track, readonly lap: PathSample[], at = 100) {
    this.T = lap.at(-1)!.t; const order = [3, 0, 1, 2, 4, 5, 6, 7];
    for (let i = 0; i < 8; i++) { this.state.push({ id: i, code: CODES[i], colour: COL[i], isPlayer: i === 0, pos: order[i] + 1, lap: 1, s: 0, progress: 0, lapTime: 0, lastLap: 0, bestLap: 0, sectorTimes: [], gap: 0, finished: false, finishTime: 0, penalty: 0, offTrack: false, wrongWay: false }); this.off.push(order[i] * 1.13 + (i % 3) * .2);
      this.views.push({ id: i, isPlayer: i === 0, pos: new Vector3(), yaw: 0, pitch: 0, roll: 0, speed: 0, vx: 0, vz: 0, steer: 0, wheelAngle: new Float64Array(4), wheelY: new Float64Array(4), wheelUse: new Float64Array(4), wheelSurf: new Uint8Array(4), wheelOmega: new Float64Array(4), wheelLoad: new Float64Array(4), rpm: 0, gear: 1, throttle: 0, brake: 0, latG: 0, longG: 0, tow: 0, hit: 0 }); }
    this.step(at);
  }
  step(dt: number) {
    this.time += dt; const { lap, T } = this;
    for (let i = 0; i < 8; i++) {
      const c = this.state[i], d = this.off[i] + Math.sin(this.time * .11 + i * 2) * .75, tt = Math.max(0, this.time - d), l = Math.floor(tt / T), u = tt - l * T; let a = 0, b = lap.length - 1; while (a < b) { const m = a + b >> 1; if (lap[m].t < u) a = m + 1; else b = m; } const p = lap[a], v = this.views[i];
      if (l + 1 > c.lap) { c.lastLap = T + Math.sin(i * 3 + l) * .4; c.bestLap = c.bestLap ? Math.min(c.bestLap, c.lastLap) : c.lastLap; if (i === 0 && dt < 1) this.events.push({ t: 'lap', car: 0, time: c.lastLap, valid: true, cue: 'best' }); }
      c.lap = l + 1; c.s = p.s; c.lapTime = u; c.progress = l * this.t.length + p.s; c.gap = d;
      const sec = p.s < this.t.sectors[0] ? 0 : p.s < this.t.sectors[1] ? 1 : 2; if (sec !== this.lastSec[i] && i === 0) { const done = (sec + 2) % 3 as 0 | 1 | 2; this.events.push({ t: 'sector', car: 0, index: done, time: T * [.34, .33, .33][done], cue: (['personal', 'slower', 'best'] as const)[done] }); } this.lastSec[i] = sec;
      v.pos.set(p.x, 0, p.z); v.yaw = p.yaw; v.speed = p.v; v.brake = p.brake; v.throttle = p.brake > .02 ? 0 : Math.min(1, .35 + p.v / 110); v.gear = Math.max(1, Math.min(8, Math.ceil(p.v / 11.2))); v.rpm = 7600 + (p.v / 11.2 % 1) * 4500; v.latG = p.latG;
    }
    const st = [...this.state].sort((a, b) => b.progress - a.progress); st.forEach((c, i) => { c.pos = i + 1; }); const g0 = st[0].gap; for (const c of st) c.gap -= g0;
  }
  finish(pos = 1) { this.phase = 'finished'; const me = this.state[0]; const st = [...this.state].sort((a, b) => a.pos - b.pos).filter(c => c !== me); st.splice(pos - 1, 0, me); st.forEach((c, i) => { c.pos = i + 1; c.lap = 3; c.finished = i < 7; c.finishTime = this.T * 3 + 2 + i * 1.609 + (i % 2) * .3; c.bestLap = this.T + (c.isPlayer ? 0 : .31 + i * .07) - (c.id === 3 ? .5 : 0); c.lastLap = c.bestLap; }); }
}
