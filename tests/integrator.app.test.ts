import { afterEach, describe, expect, it, vi } from 'vitest';
import { blankView, createGhostRun, standAt } from '../src/app/ghost';
import { mustPlaySafe, readPrefs, running, tierFor, writePrefs } from '../src/app/support';
import { buildPreset } from '../src/track/presets';
import { createGround } from '../src/sim';
import type { PathSample } from '../src/contracts';

describe('starting quality', () => {
  it('knows fast, ordinary and software graphics', () => {
    expect(tierFor('ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro, Unspecified Version)', false)).toBe('high');
    expect(tierFor('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)', false)).toBe('high');
    expect(tierFor('ANGLE (Intel, Intel(R) UHD Graphics 620)', false)).toBe('low');
    expect(tierFor('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics)', false)).toBe('medium');
    expect(tierFor('Google SwiftShader', false)).toBe('low');
    expect(tierFor('Apple M4 Pro', true)).toBe('low');                          // touch first: start light
  });
});
describe('kept choices', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('survive a round trip and ignore junk', () => {
    const m = new Map<string, string>(); vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } });
    writePrefs({ quality: 'medium', camera: 'cockpit', hud: 'minimal' }); expect(readPrefs()).toMatchObject({ quality: 'medium', camera: 'cockpit', hud: 'minimal' });
    m.set([...m.keys()][0], '{"quality":"ultra","camera":7,"hud":null}'); const p = readPrefs(); expect(p.quality).toBeUndefined(); expect(p.camera).toBeUndefined(); expect(p.hud).toBeUndefined();
    m.set([...m.keys()][0], 'not json'); expect(() => readPrefs()).not.toThrow();
  });
  it('remember a crash for two weeks, but not a page that was closed properly', () => {
    const m = new Map<string, string>(); vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } });
    running(true); running(false); expect(mustPlaySafe()).toBe(false); running(true); expect(mustPlaySafe()).toBe(true); expect(mustPlaySafe()).toBe(true); expect(mustPlaySafe(Date.now() + 15 * 864e5)).toBe(false);
  });
  it('do not need storage', () => { vi.stubGlobal('localStorage', { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } }); expect(() => { writePrefs({}); readPrefs(); }).not.toThrow(); });
});
describe('ghost', () => {
  const t = buildPreset('col-de-verre'), g = createGround(t), at = (i: number, time: number): PathSample => ({ t: time, s: i * t.ds, x: t.x[i], z: t.z[i], yaw: Math.atan2(t.tx[i], t.tz[i]), v: 50, throttle: 1, brake: 0, latG: 0 }) as unknown as PathSample;
  it('stands on the road surface everywhere', () => {
    const v = blankView(1); let worst = 0; for (let i = 0; i < t.n; i += 7) { standAt(v, t, g, i * t.ds, t.x[i], t.z[i], Math.atan2(t.tx[i], t.tz[i]), 40); worst = Math.max(worst, Math.abs(v.pos.y - t.y[i])); expect(Number.isFinite(v.pitch + v.roll)).toBe(true); }
    expect(worst).toBeLessThan(.25);
  });
  it('plays the lap back in time order, rewinds, and hides outside it', () => {
    const r = createGhostRun([at(0, 0), at(20, 1), at(40, 2)], t, g); expect(r.at(1.5, 1 / 60)).toBe(true); expect(r.view.pos.x).toBeCloseTo((t.x[20] + t.x[40]) / 2, 3);
    expect(r.at(.5, 1 / 60)).toBe(true); expect(r.view.pos.z).toBeCloseTo((t.z[0] + t.z[20]) / 2, 3); expect(r.at(2.5, 1 / 60)).toBe(false); expect(r.at(-1, 1 / 60)).toBe(false);
  });
});
