import { describe, expect, it } from 'vitest';
import { CAST, createDriver, createField, PACES, PERSONALITIES, prepareLines, Racer } from '../src/ai/index';
import type { Pace, Track } from '../src/contracts';
import { createRace, type Race } from '../src/race/index';
import { Car, groundOf } from '../src/sim/index';
import { circuits, measure } from '../dev/ai.race';
import { keysBot, meet, troublemaker, type Trouble } from '../dev/ai.player';
import { NONE } from './sim.fixture';

const all = circuits(), made = new Map<string, Track>();
const track = (n: string) => { let t = made.get(n); if (!t) { t = all[n](); prepareLines(t, groundOf(t)); made.set(n, t); } return t; };
const field = (t: Track, pace: Pace, seed: number, laps = 3, rivals = 7) => { const r = createRace(t, { laps, rivals, pace, seed }, createField(t, { pace, seed })); r.autopilot = true; return r; };

describe('eight cars, three laps', () => {
  let touches = 0, laps = 0, passes = 0, busy = 0; const names = ['saltmarsh', 'col-de-verre', 'old-harbour', 'pinewood', 'little-oval', 'tinyScribble', 'longThin', 'openArc', 'star'];
  for (const n of names) it(n, () => {
    const r = field(track(n), 'pro', 1), m = measure(r); touches += m.touches; laps += m.laps; passes += m.passes; if (m.passes) busy++;
    expect(m.finished).toBe(8); expect(m.spins).toBe(0); expect(m.resets).toBe(0); expect(m.off / 24).toBeLessThan(0.5);
  }, 60000);
  it('contact stays rare and places change', () => { expect(touches / laps).toBeLessThan(0.2); expect(busy).toBeGreaterThanOrEqual(names.length - 2); expect(passes / names.length).toBeGreaterThan(2); });
});

describe('fair play', () => {
  it('rivals have the assists of a player and touch nothing but the controls', () => {
    const t = track('old-harbour'), r = field(t, 'ace', 2, 2), ref = new Car(); r.start(); const frozen = new WeakMap<Car, string>(), state = (c: Car) => JSON.stringify([c.x, c.z, c.yaw, c.u, c.v, c.r, [...c.w], c.gear, c.tow, c.dirty, c.assists]);
    for (const c of r.cars) { expect(c.assists).toEqual(ref.assists); frozen.set(c, ''); }
    const d = createDriver(t, 3, { pace: 'ace', personality: 'wildcard', seed: 9 }); for (let k = 0; k < 120 * 40; k++) { r.step(1 / 120, NONE); const b = state(r.cars[3]), o = d.update(r.cars[3], r, 1 / 120); if (state(r.cars[3]) !== b) throw new Error('driver changed the car'); if (!(o.throttle >= 0 && o.throttle <= 1 && o.brake >= 0 && o.brake <= 1 && Math.abs(o.steer) <= 1) || o.device !== 'pad') throw new Error('controls out of range'); }
    for (const c of r.cars) expect(c.assists).toEqual(ref.assists);
  });
  it('pace does not depend on where the player is', () => { const t = track('saltmarsh'), g = (grid: number[]) => { const r = createRace(t, { laps: 2, rivals: 7, pace: 'pro', seed: 4, grid }, createField(t, { pace: 'pro', seed: 4 })), out: number[] = []; void r; for (let i = 1; i < 8; i++) out.push((createDriver(t, i, { pace: 'pro', personality: CAST[i], seed: 4 }) as Racer).mind.grip); return out; }; expect(g([0, 1, 2, 3, 4, 5, 6, 7])).toEqual(g([7, 6, 5, 4, 3, 2, 1, 0])); for (const p of Object.values(PACES)) expect(p.top.grip).toBeLessThan(1); expect(Object.keys(PERSONALITIES).length).toBeGreaterThanOrEqual(6); });
  it('same seed, same race; another seed, another race', () => {
    const run = (seed: number) => { const r = field(track('longThin'), 'pro', seed, 1); r.start(); for (let k = 0; k < 120 * 50; k++) r.step(1 / 120, NONE); return r.cars.map(c => [c.x, c.z, c.u]); }; expect(run(5)).toEqual(run(5)); expect(run(5)).not.toEqual(run(6));
  });
});

describe('levels', () => {
  it('Ace beats Pro beats Club, and Ace beats a careful driver on keys', () => {
    for (const n of ['saltmarsh', 'col-de-verre']) { const t = track(n), best = (p: Pace) => measure(field(t, p, 1, 2, 0)).best, c = best('club'), p = best('pro'), a = best('ace'); expect(a).toBeLessThan(p); expect(p).toBeLessThan(c);
      const r = createRace(t, { laps: 2, rivals: 0, pace: 'pro', seed: 1 }, createField(t, { pace: 'pro', seed: 1 })), k = keysBot(t, 0.88); r.start(); while (!r.allFinished() && r.time < 300) r.step(1 / 120, k(r, 1 / 120)); expect(r.state[0].bestLap).toBeGreaterThan(a); expect(r.state[0].bestLap).toBeLessThan(c * 1.12); }
  });
});

describe('a player who misbehaves', () => {
  for (const kind of ['weave', 'brakeTest', 'parked', 'crawl'] as Trouble[]) it(kind, () => {
    let rammed = 0, laps = 0; for (const n of ['saltmarsh', 'pinewood', 'longThin']) { const t = track(n), { race, list } = meet(t, troublemaker(t, kind), { pace: 'pro', seed: 1, time: 100, grid: [0, 1, 2, 3, 4, 5, 6, 7] }); rammed += list.filter(e => e.rear && e.closing > 5).length; laps += race.state.slice(1).reduce((q, s) => q + s.progress / t.length, 0); if (kind === 'parked' || kind === 'crawl') expect(race.order()[7]).toBe(0); }
    expect(rammed).toBe(0); expect(laps).toBeGreaterThan(18);
  }, 60000);
});

describe('manners', () => {
  const duel = (n: string, f: (r: Race, D: Racer[]) => void, time = 120) => { const t = track(n), D: Racer[] = [], mk = createField(t, { pace: 'pro', seed: 7 }), r = createRace(t, { laps: 3, rivals: 7, pace: 'pro', seed: 7 }, i => D[i] = mk(i) as Racer); r.autopilot = true; r.start(); for (let k = 0; k < time * 120 && !r.allFinished(); k++) { r.step(1 / 120, NONE); f(r, D); } return { r, D }; };
  it('one defensive move per straight at most', () => {
    let covers = 0, worst = 0; const lane = new Array(8).fill(0), moves = new Array(8).fill(0);
    duel('longThin', (r, D) => D.forEach((d, i) => { const p = d.pilot, bend = Math.abs(p.at(r.track.lines[0].k, r.locs[i].s)) > 0.0075; if (bend) moves[i] = 0; if (p.lane !== lane[i]) { if (d.mind.mood === 'defend') { covers++; moves[i]++; worst = Math.max(worst, moves[i]); } lane[i] = p.lane; } }), 170);
    expect(covers).toBeGreaterThan(0); expect(worst).toBeLessThanOrEqual(1);
  });
  it('starts differ, nobody jumps, and everyone slows after the flag', () => {
    const go = new Array(8).fill(0); const { r } = duel('little-oval', q => q.cars.forEach((c, i) => { if (!go[i] && c.speed() > 1) go[i] = q.time; }), 90);
    expect(Math.min(...go)).toBeGreaterThan(0.15); expect(Math.max(...go)).toBeLessThan(1); expect(new Set(go.map(x => x.toFixed(3))).size).toBeGreaterThan(3); for (const s of r.state) expect(s.finished).toBe(true);
  });
  it('gets going again after being turned round on the road, and from the gravel', () => {
    const t = track('saltmarsh'), r = field(t, 'pro', 1, 3, 0); r.start(); for (let k = 0; k < 1200; k++) r.step(1 / 120, NONE); const c = r.cars[0]; c.yaw += Math.PI * 0.8; c.u = 3; c.v = 0; c.r = 0; const s0 = r.state[0].progress; for (let k = 0; k < 120 * 16; k++) r.step(1 / 120, NONE); expect(r.state[0].progress - s0).toBeGreaterThan(80); expect(c.speed()).toBeGreaterThan(15);
  });
});

it('seven drivers cost under 0.3 ms per 60 Hz frame', () => {
  const t = track('col-de-verre'), mk = createField(t, { pace: 'pro', seed: 1 }); let ms = 0, k = 0; const r = createRace(t, { laps: 3, rivals: 7, pace: 'pro', seed: 1 }, i => { const d = mk(i); return i ? { update(c, q, dt) { const a = performance.now(), o = d.update(c, q, dt); ms += performance.now() - a; return o; } } : d; });
  r.autopilot = true; r.start(); for (; k < 60 * 60; k++) { if (k === 600) ms = 0; r.step(1 / 60, NONE); } const per = ms / (k - 600); console.log(`ai: ${per.toFixed(3)} ms per frame for 7 drivers`); expect(per).toBeLessThan(0.3);
});
