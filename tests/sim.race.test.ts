import { describe, expect, it } from 'vitest';
import type { RaceEvent, Track } from '../src/contracts';
import { createRace, sampleAt, type Race, type RaceSetup } from '../src/race/index';
import { DT, P, placeCar, type DriverInput } from '../src/sim/index';
import { buildPreset, PRESETS } from '../src/track/index';
import { circuit, eight, follower, NONE } from './sim.fixture';

const FR = 1 / 60;
type Log = { e: RaceEvent; at: number }[];
function mk(t: Track, o: Partial<RaceSetup> = {}, pace = (i: number) => 0.74 + i * 0.008) {
  const r = createRace(t, { laps: 2, rivals: 7, pace: 'pro', seed: 5, ...o }, i => follower(t, i, pace(i), i % 2 ? -2.2 : 2.2)); const log: Log = [];
  const go = (sec: number, input: DriverInput | (() => DriverInput) = NONE, dt = FR, stop?: () => boolean) => { for (let q = 0; q < sec / dt && !stop?.(); q++) { r.step(dt, typeof input === 'function' ? input() : input); for (const e of r.events) log.push({ e, at: r.time }); r.events.length = 0; } };
  const toGreen = () => { r.start(); go(10, NONE, FR, () => r.phase === 'racing'); };
  return { r, log, go, toGreen, of: <K extends RaceEvent['t']>(k: K) => log.filter(l => l.e.t === k).map(l => l.e as Extract<RaceEvent, { t: K }>) };
}
const check = (r: Race) => { for (const v of r.views) for (const x of [v.pos.x, v.pos.y, v.pos.z, v.yaw, v.pitch, v.roll, v.speed, v.rpm, v.latG]) expect(Number.isFinite(x)).toBe(true); };

describe('start', () => {
  it('lights five lamps one per second, holds a seeded random time, and nobody moves', () => {
    const holds = new Set<number>();
    for (const seed of [1, 2, 3]) { const m = mk(circuit(), { seed }); let t = 0, prev = 0; const when: number[] = []; const x = m.r.cars.map(c => c.x), z = m.r.cars.map(c => c.z); m.r.start(); while (m.r.phase !== 'racing') { m.go(FR); t += FR; const n = m.of('lamp').length; if (n > prev) { when.push(t); prev = n; } }
      expect(when.map(Math.round)).toEqual([1, 2, 3, 4, 5]); expect(t).toBeGreaterThan(5.55); expect(t).toBeLessThan(7.5); holds.add(Math.round(t * 100)); expect(m.of('jump').length).toBe(0);
      m.r.cars.forEach((c, i) => expect(Math.hypot(c.x - x[i], c.z - z[i])).toBeLessThan(0.05)); }
    expect(holds.size).toBe(3);
  });
  it('puts the player last by default and honours a given grid', () => { const t = circuit(); expect(mk(t).r.state[0].pos).toBe(8); expect(mk(t, { rivals: 3 }).r.state[0].pos).toBe(4); expect(mk(t, { grid: [0, 3, 2, 1, 4, 5, 6, 7] }).r.order().slice(0, 3)).toEqual([0, 3, 2]); });
  it('starts a Club player in the middle of the grid, in proportion with fewer rivals', () => { const t = circuit(), at = (rivals: number) => mk(t, { pace: 'club', rivals }).r.state[0].pos; expect([at(7), at(5), at(3), at(0)]).toEqual([5, 4, 3, 1]); expect(mk(t, { pace: 'ace' }).r.state[0].pos).toBe(8); });
  it('holds a Club player on the grid until lights out, then lets go', () => { const m = mk(circuit(), { rivals: 0, pace: 'club' }), x = m.r.cars[0].x, z = m.r.cars[0].z; m.r.start(); m.go(10, { ...NONE, throttle: 1 }, FR, () => m.r.phase === 'racing'); expect(m.of('jump').length).toBe(0); expect(Math.hypot(m.r.cars[0].x - x, m.r.cars[0].z - z)).toBeLessThan(.05); m.go(2, { ...NONE, throttle: 1 }); expect(m.r.cars[0].u).toBeGreaterThan(10); });
  it('penalises a jump start once', () => { const m = mk(circuit(), { rivals: 0 }); m.r.start(); m.go(1.5); m.go(1.2, { ...NONE, throttle: 1 }); expect(m.of('jump').length).toBe(1); expect(m.r.state[0].penalty).toBe(5); });
  it('does not select reverse when the brake is held on the grid', () => { const m = mk(circuit(), { rivals: 0 }); m.r.start(); m.go(4, { ...NONE, brake: 1 }); expect(m.r.cars[0].gear).toBe(1); expect(Math.abs(m.r.cars[0].u)).toBeLessThan(0.05); });
});

describe.each([['circuit', circuit()], ['eight with a bridge', eight()]] as [string, Track][])('full race on %s', (_n, t) => {
  const m = mk(t); m.r.autopilot = true; m.toGreen();
  let minP = 0, order = true, clear = 0, tilt = 0; const last = m.r.state.map(s => s.progress);
  m.go(400, NONE, FR, () => { m.r.state.forEach((s, i) => { minP = Math.min(minP, s.progress - last[i]); last[i] = s.progress; }); const o = m.r.order(); for (let i = 0; i < 8; i++) if (m.r.state[o[i]].pos !== i + 1) order = false;
    const a = { x: 0, y: 0, z: 0, yaw: 0 }; for (const v of m.r.views) { const l = m.r.locs[v.id]; m.r.ground.place(l.s, l.n, a); clear = Math.max(clear, Math.abs(v.pos.y - a.y)); tilt = Math.max(tilt, Math.abs(v.pitch)); } return m.r.allFinished(); });
  it('everyone finishes, rivals included, and is classified once', () => {
    expect(m.r.allFinished()).toBe(true); expect(m.of('finish').length).toBe(8); expect(m.of('finish').map(e => e.pos)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]); expect(m.r.phase).toBe('finished');
    const s = m.r.order().map(i => m.r.state[i]); for (let i = 1; i < 8; i++) { expect(s[i].finishTime + s[i].penalty).toBeGreaterThan(s[i - 1].finishTime + s[i - 1].penalty); expect(s[i].gap).toBeCloseTo(s[i].finishTime - s[0].finishTime, 6); }
  });
  it('progress is monotonic, order matches pos, cars stay on their deck', () => { expect(minP).toBeGreaterThanOrEqual(0); expect(order).toBe(true); expect(clear).toBeLessThan(0.15); expect(tilt).toBeLessThan(0.15); check(m.r); });
  it('sectors add up to laps and laps to the finish time', () => {
    for (let i = 0; i < 8; i++) { const S = m.of('sector').filter(e => e.car === i), Lp = m.of('lap').filter(e => e.car === i); expect(S.map(e => e.index)).toEqual([0, 1, 2, 0, 1, 2]); expect(Lp.length).toBe(2);
      for (let l = 0; l < 2; l++) expect(S[l * 3].time + S[l * 3 + 1].time + S[l * 3 + 2].time).toBeCloseTo(Lp[l].time, 9); expect(Lp[0].time + Lp[1].time).toBeCloseTo(m.r.state[i].finishTime, 9); }
    expect(m.of('lastlap').length).toBe(1); expect(m.of('lap').filter(e => e.cue === 'best').at(-1)!.time).toBeCloseTo(Math.min(...m.of('lap').filter(e => e.valid).map(e => e.time)), 9);
  });
  it('no resets, no spins into walls, few contacts', () => { expect(m.of('reset').length).toBe(0); expect(m.of('hit').filter(e => e.force > 5).length).toBe(0); });
  it('records at 30 Hz and returns the best lap with exact ends', () => {
    const a = m.r.recording(0), b = m.r.bestLapPath(0), s = m.r.state[0]; expect(a[1].t - a[0].t).toBeCloseTo(1 / 30, 9); expect(a[0].t).toBe(0); expect(a.every(p => p.s >= 0 && p.s < t.length)).toBe(true);
    expect(b[0].t).toBe(0); expect(b.at(-1)!.t).toBeCloseTo(s.bestLap, 9); expect(b[0].s).toBeCloseTo(0, 1); expect(b.at(-1)!.s).toBeCloseTo(t.length, 1); expect(sampleAt(b, s.bestLap / 2)!.v).toBeGreaterThan(5);
  });
});

describe('timing', () => {
  it('interpolates crossings: a constant-speed lap is right to a tenth of a millisecond, at any frame rate', () => {
    for (const fr of [1 / 30, 1 / 60, 1 / 144, 0.0137]) { const t = circuit(), m = mk(t, { rivals: 0, laps: 2 }), c = m.r.cars[0]; m.toGreen(); c.step = function () { const v = 50, l = m.r.locs[0]; void l; pos += v * DT; m.r.ground.place(pos, 0, at); this.x = at.x; this.y = at.y + P.h; this.z = at.z; this.yaw = at.yaw; this.u = v; this.hint.fill(m.r.ground.locate(at.x, at.z, this.hint[0], loc)); };
      let pos = m.r.state[0].progress; const at = { x: 0, y: 0, z: 0, yaw: 0 }, loc = { i: 0, s: 0, n: 0, heading: 0 }, start = pos; m.go(200, NONE, fr, () => m.r.state[0].finished);
      const L = m.of('lap'); expect(Math.abs(L[1].time - t.length / 50)).toBeLessThan(1e-4); expect(Math.abs(L[0].time - (t.length - start) / 50)).toBeLessThan(DT + 1e-4); }
  });
  it('gap to the leader is the time since the leader was here', () => { const t = circuit(), m = mk(t, { rivals: 1 }, i => i ? 0.8 : 0.7); m.r.autopilot = true; m.toGreen(); m.go(40); const s = m.r.state[m.r.order()[1]], lead = m.r.recording(m.r.order()[0]); expect(m.r.order()[0]).toBe(1); let d = -8, prev = lead[0].s - t.length, tm = 0; for (let i = 1; i < lead.length; i++) { const raw = prev + (((lead[i].s - ((prev % t.length + t.length) % t.length)) + t.length * 1.5) % t.length - t.length / 2); if (raw >= s.progress) { tm = lead[i].t; break; } prev = raw; } void d; expect(Math.abs(m.r.time - tm - s.gap)).toBeLessThan(0.08); });
  it('is deterministic', () => { const f = () => { const m = mk(circuit(), { seed: 9 }); m.toGreen(); m.go(20); return m.r.cars.map(c => [c.x, c.z, c.yaw]).flat(); }; expect(f()).toEqual(f()); });
});

describe('rules and recovery', () => {
  const solo = (o: Partial<RaceSetup> = {}) => { const m = mk(circuit(), { rivals: 0, laps: 3, ...o }); m.toGreen(); return m; };
  it('deletes a lap only when all four wheels are past the limit, once per lap', () => {
    const m = solo(), t = m.r.track, s = t.length * 0.05, w = m.r.ground.surface.halfW(s); expect(m.r.ground.surface.kerb(s, 1)).toBe(0);
    placeCar(m.r.cars[0], m.r.ground, s, w); m.go(0.2); expect(m.of('limits').length).toBe(0); expect(m.r.state[0].offTrack).toBe(false);
    placeCar(m.r.cars[0], m.r.ground, s, w + 1.3); m.go(0.2); expect(m.of('limits').length).toBe(1); expect(m.r.state[0].offTrack).toBe(true);
    placeCar(m.r.cars[0], m.r.ground, s, 0); m.go(0.2); placeCar(m.r.cars[0], m.r.ground, s, w + 1.3); m.go(0.2); expect(m.of('limits').length).toBe(1);
  });
  it('a lap over the limit does not count as best', () => { const m = solo({ laps: 1 }); m.r.autopilot = true; m.go(8); const c = m.r.cars[0]; placeCar(c, m.r.ground, m.r.locs[0].s, 8.6, 20); m.go(0.05); placeCar(c, m.r.ground, m.r.locs[0].s, 0, 20); m.go(200, NONE, FR, () => m.r.state[0].finished); expect(m.of('lap')[0].valid).toBe(false); expect(m.r.state[0].bestLap).toBe(0); expect(m.r.bestLapPath(0)).toEqual([]); });
  it('flags wrong way and clears it', () => { const m = solo(), c = m.r.cars[0]; placeCar(c, m.r.ground, 100, 0, 20); c.yaw += Math.PI; m.go(1.5, { ...NONE, throttle: 0.4 }); expect(m.r.state[0].wrongWay).toBe(true); m.r.resetCar(0); m.go(0.1); expect(m.r.state[0].wrongWay).toBe(false); });
  it('driving backwards over the line does not gain a lap', () => { const m = solo(), c = m.r.cars[0]; m.go(3, { ...NONE, throttle: 0.6 }); expect(m.r.state[0].progress).toBeGreaterThan(0); m.go(3, { ...NONE, brake: 1 }); for (let q = 0; q < 2; q++) { m.go(8, () => ({ ...NONE, brake: 1 })); m.go(4, { ...NONE, throttle: 0.6 }); } expect(m.r.state[0].lap).toBe(1); expect(m.of('lap').length).toBe(0); void c; });
  it('resetCar uses a free spot behind and never gains distance', () => {
    const m = mk(circuit()); m.r.autopilot = true; m.toGreen(); m.go(15); const p = m.r.state[0].progress, s = m.r.locs[0].s; m.r.resetCar(0); const L = m.r.track.length; let d = m.r.locs[0].s - s; d -= L * Math.round(d / L); expect(d).toBeLessThanOrEqual(0.01);
    for (let i = 1; i < 8; i++) { let q = m.r.locs[i].s - m.r.locs[0].s; q -= L * Math.round(q / L); expect(Math.abs(q) >= 8 || Math.abs(m.r.locs[i].n - m.r.locs[0].n) > 2.5).toBe(true); } expect(m.r.state[0].progress).toBe(p); m.go(2); check(m.r);
  });
  it('frees a stuck rival after about four seconds, but leaves a parked player alone', () => { const m = mk(circuit(), { rivals: 1 }); m.toGreen(); m.go(4); const n0 = m.of('reset').length; const c = m.r.cars[1]; const w = m.r.ground.surface.wallAt(m.r.locs[1].s, 1); placeCar(c, m.r.ground, m.r.locs[1].s, w - 2.8); c.yaw -= Math.PI / 2; const st = c.step; c.step = function (g, dt) { this.input.throttle = 0; this.input.brake = 0.4; st.call(this, g, dt); }; m.go(5); c.step = st; const e = m.of('reset').slice(n0); expect(e.length).toBeGreaterThan(0); expect(e.every(q => q.car === 1)).toBe(true); });
  it('recovers a car whose state is destroyed', () => { const m = solo(), c = m.r.cars[0]; m.go(1); c.x = NaN; c.u = NaN; m.go(0.2); expect(Number.isFinite(c.x + c.u + c.y + c.Ts[0])).toBe(true); expect(m.of('reset').length).toBeGreaterThan(0); m.go(1, { ...NONE, throttle: 1 }); check(m.r); });
  it('barriers hold at any speed and angle, and report the hit', () => {
    let worst = -1e9, hits = 0; for (const v of [20, 50, 85]) for (const a of [0.2, 0.7, 1.3]) for (const side of [1, -1]) { const m = solo(), c = m.r.cars[0], s = 60 + 400 * a; placeCar(c, m.r.ground, s, 0, v); c.yaw -= side * a; c.w.fill(v / P.R); m.go(3, NONE, FR, () => { const l = m.r.locs[0]; worst = Math.max(worst, Math.abs(l.n) - m.r.ground.surface.wallAt(l.s, l.n > 0 ? 1 : -1)); return false; }); hits += m.of('hit').length; check(m.r); }
    expect(worst).toBeLessThan(0); expect(hits).toBeGreaterThan(10);
  });
  it('cars on the two bridge levels never touch', () => { const t = eight(), b = t.bridges[0], m = mk(t, { rivals: 1 }); m.toGreen(); placeCar(m.r.cars[0], m.r.ground, b.over * t.ds, 0); placeCar(m.r.cars[1], m.r.ground, b.under * t.ds, 0); m.go(0.3); expect(m.of('hit').length).toBe(0); expect(m.r.cars[0].y - m.r.cars[1].y).toBeGreaterThan(5); });
});

describe('views', () => {
  it('match the road plane under a parked car on banked, sloping road, wheels touching the ground', () => {
    const t = eight(), m = mk(t, { rivals: 0 }); m.toGreen(); let banked = 0; const o = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0, grip: 1 };
    for (let s = 40; s < t.length; s += 173) { placeCar(m.r.cars[0], m.r.ground, s, 1); m.go(1, { ...NONE, brake: 0.45 }); const v = m.r.views[0], c = m.r.cars[0]; m.r.ground.sample(v.pos.x, v.pos.z, c.hint[0], o);
      const cp = Math.cos(v.pitch), sp = Math.sin(v.pitch), cr = Math.cos(v.roll), sr = Math.sin(v.roll), sy = Math.sin(v.yaw), cy = Math.cos(v.yaw);
      const up = [cy * -sr + sy * cr * sp, cr * cp, sy * sr + cy * cr * sp];  // up axis of Euler YXZ
      expect(Math.hypot(up[0] - o.nx, up[2] - o.nz)).toBeLessThan(0.006); expect(Math.abs(v.pos.y - o.h)).toBeLessThan(0.01); banked = Math.max(banked, Math.hypot(o.nx, o.nz)); }
    expect(banked).toBeGreaterThan(0.04);
  });
  it('move smoothly at 144 Hz', () => { const m = mk(circuit(), { rivals: 0 }); m.toGreen(); placeCar(m.r.cars[0], m.r.ground, 20, 0, 60); m.go(0.1); const v = m.r.views[0]; let px = v.pos.x, pz = v.pos.z, w = 0; for (let i = 0; i < 200; i++) { m.go(1 / 144, NONE, 1 / 144); const d = Math.hypot(v.pos.x - px, v.pos.z - pz); w = Math.max(w, Math.abs(d * 144 / v.speed - 1)); px = v.pos.x; pz = v.pos.z; } expect(w).toBeLessThan(0.02); });
});

it('costs well under 1.5 ms per 60 Hz frame for eight cars', () => { const m = mk(circuit()); m.r.autopilot = true; m.toGreen(); m.go(5); const a = performance.now(); m.go(10); const ms = (performance.now() - a) / 600; console.log('ms per frame', ms.toFixed(3)); expect(ms).toBeLessThan(1); });

describe('shipped circuits', () => {
  it.each(PRESETS.map(p => p.id))('%s: eight cars finish, nobody is reset or leaves the ground', id => {
    const t = buildPreset(id), m = mk(t, { laps: 1, seed: 3 }, i => 0.72 + 0.01 * i); m.r.autopilot = true; m.toGreen(); let gap = 0; const a = { x: 0, y: 0, z: 0, yaw: 0 };
    m.go(300, NONE, FR, () => { for (const v of m.r.views) { const l = m.r.locs[v.id]; m.r.ground.place(l.s, l.n, a); gap = Math.max(gap, Math.abs(v.pos.y - a.y)); } return m.r.allFinished(); });
    expect(m.r.allFinished()).toBe(true); expect(m.of('reset').length).toBe(0); expect(gap).toBeLessThan(0.15); expect(m.of('hit').filter(e => e.force > 5).length).toBe(0);
  });
});
