// window.__pp, for automated play and for filming. Loaded only in development or with ?debug in the address.
import type { CameraMode, Quality, TimeOfDay } from '../contracts';
import type { Sheet } from '../ui/sheet';
import type { Game } from './game';

export interface FixedCamera { pos: [number, number, number]; look: [number, number, number]; fov?: number; /** Metres left, up and ahead of the player's car instead of world metres. */ car?: boolean }
export function installDebug(sheet: Sheet, game: () => Promise<Game>) {
  let g: Game | null = null, n = 0; const cpu = new Float32Array(1200), dts = new Float32Array(1200), calls = new Float32Array(1200), tris = new Float32Array(1200), gpu = new Float32Array(1200);
  const inside = () => { if (!g) throw new Error('game not loaded'); return g.inside; };
  const q = (a: Float32Array, p: number) => { const m = Math.min(n, a.length); if (!m) return 0; const s = Array.from(a.subarray(0, m)).sort((x, y) => x - y); return +s[Math.min(m - 1, Math.floor(m * p))].toFixed(2); };
  const until = async (ok: () => boolean, ms = 60000) => { const t0 = performance.now(); while (!ok()) { if (performance.now() - t0 > ms) throw new Error(`timed out in ${g?.phase ?? 'load'}`); await new Promise(r => setTimeout(r, 30)); } };
  const api = {
    sheet, get game() { return g; }, get inside() { return inside(); },
    async ready() { g = await game(); g.inside.timing = (c, dt) => { const i = n++ % cpu.length, x = g!.inside.pipe; cpu[i] = c; dts[i] = dt * 1000; calls[i] = x.renderer.info.render.calls; tris[i] = x.renderer.info.render.triangles; gpu[i] = x.gpuMs; }; return true; },
    get state() {
      const i = g?.inside, r = i?.run?.race;
      return { sheet: sheet.state, phase: g?.phase ?? 'loading', track: i?.place?.track.name ?? sheet.track?.name, quality: i?.quality, scale: i?.pipe.renderScale, race: r && { phase: r.phase, time: +r.time.toFixed(2), cars: r.state.map(c => ({ id: c.id, pos: c.pos, lap: c.lap, s: Math.round(c.s), best: +c.bestLap.toFixed(3), fin: c.finished, gap: +c.gap.toFixed(2) })), me: { v: +(r.views[0].speed * 3.6).toFixed(0), off: r.state[0].offTrack } }, memory: i && { ...i.pipe.renderer.info.memory, programs: i.pipe.renderer.info.programs?.length } };
    },
    /** Loads a printed circuit and presses the button. */
    async preset(id: string, o: { tod?: TimeOfDay } = {}) { const { trackClient } = await import('../track'); const m = await trackClient.preset(id as never); sheet.load(m.track, { instant: true, ready: m.ready }); if (o.tod) (sheet.settings as { tod: TimeOfDay }).tod = o.tod; return m.ready; },
    async race() { await api.ready(); (document.querySelector('.sh-acts .btn') as HTMLButtonElement).click(); await until(() => g!.phase !== 'sheet'); },
    until: (p: string, ms?: number) => until(() => g?.phase === p, ms),
    async land() { await until(() => g!.phase === 'reveal' && !!g!.inside.run); g!.inside.reveal?.skip(); await until(() => g!.phase === 'grid'); },
    /** The AI drives the player's car. */
    autopilot(on = true) { const r = inside().run; if (r) r.race.autopilot = on; },
    /** Runs the race ahead without drawing. */
    ahead(seconds: number, step = 1 / 60) { const i = inside(), draw = i.pipe.render; i.pipe.render = () => {}; try { for (let t = 0; t < seconds; t += step) i.frame(step); } finally { i.pipe.render = draw; } return api.state; },
    freeze() { inside().stop(); }, thaw() { inside().start(); },
    /** One drawn frame while frozen. */
    draw(steps = 1, dt = 1 / 60) { for (let k = 0; k < steps; k++) inside().frame(dt); },
    camera(m: CameraMode | FixedCamera | null) {
      const i = inside(); if (!m) { i.camHook = null; return; } if (typeof m === 'string') { i.camHook = null; i.setCamera(m); return; }
      i.camHook = (c, v) => { const sn = Math.sin(v.yaw), cs = Math.cos(v.yaw), w = (p: [number, number, number]): [number, number, number] => m.car ? [v.pos.x + cs * p[0] + sn * p[2], v.pos.y + p[1], v.pos.z - sn * p[0] + cs * p[2]] : p; c.position.set(...w(m.pos)); c.lookAt(...w(m.look)); c.fov = m.fov ?? 45; c.near = .2; c.updateProjectionMatrix(); c.updateMatrixWorld(); };
    },
    quality(v: Quality) { inside().gov.lock(true); inside().pipe.setQuality(v); inside().setTier(v); },
    perf(reset = true) { const r = { frames: n, frame: [q(dts, .5), q(dts, .95), q(dts, .99), q(dts, 1)], cpu: [q(cpu, .5), q(cpu, .95), q(cpu, .99), q(cpu, 1)], gpu: [q(gpu, .5), q(gpu, .95)], calls: [q(calls, .5), q(calls, 1)], tris: [q(tris, .5), q(tris, 1)] }; if (reset) n = 0; return r; },
  };
  Object.assign(window, { __pp: api });
}
