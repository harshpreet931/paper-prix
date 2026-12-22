// Test page for src/render. ?mode=reveal|drive &track=<preset id> &q=high &tod=golden &cam=chase &world=0 &kind=smoke|gravel|grass|sparks
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, Vector2, Vector3 } from 'three';
import type { CameraMode, CarModel, CarView, FrameCtx, Quality, TimeOfDay, WorldHandle } from '../src/contracts';
import { createCameraRig, createEffects, createGovernor, createPipeline, createReveal, type SheetPlane } from '../src/render';
import { groundOf } from '../src/sim';
import { buildPreset, PRESETS } from '../src/track';
import { drawPencilLine, paintPaper, GRAPHITE } from '../src/ui/sheet';
import { createCarModel } from '../src/car';
import { createEnv, createWorld } from '../src/world';

const Q = new URLSearchParams(location.search), get = (k: string, d: string) => Q.get(k) ?? d;
const quality = get('q', 'high') as Quality, tod = get('tod', 'golden') as TimeOfDay;
const canvas = document.getElementById('c') as HTMLCanvasElement, info = document.getElementById('i')!;
const pipe = createPipeline(canvas, quality), track = buildPreset(get('track', PRESETS[0].id) as never), ground = groundOf(track);

export function makeSheet(w: number, h: number, dpr = 1): SheetPlane {
  const c = document.createElement('canvas'); c.width = w * dpr; c.height = h * dpr; const x = c.getContext('2d')!;
  const scale = Math.min(w / 1600, h / 1000), ox = (w - 1600 * scale) / 2, oy = (h - 1000 * scale) / 2;
  paintPaper(x, w, h, { scale, ox, oy, dpr }); x.setTransform(dpr, 0, 0, dpr, 0, 0);
  const step = Math.max(1, Math.round(4 / track.ds)); drawPencilLine(x, track.sheetLine.filter((_, i) => i % step === 0).map(p => [ox + p[0] * scale, oy + p[1] * scale, .72]), { colour: GRAPHITE, closed: true, dpr });
  return { canvas: c, rect: { x: 0, y: 0, width: w, height: h }, scale, ox, oy };
}
// ---------------------------------------------------------------- stand-in cars
function boxCar(colour: string): CarModel {
  const root = new Group(), m = new MeshStandardMaterial({ color: colour, roughness: .35 }), k = new MeshStandardMaterial({ color: '#111', roughness: .8 }), body = new Group(); root.add(body);
  const box = (w: number, h: number, l: number, x: number, y: number, z: number, mat = m) => { const b = new Mesh(new BoxGeometry(w, h, l), mat); b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; body.add(b); };
  box(.5, .4, 3.6, 0, .35, .6); box(1.3, .4, 1.8, 0, .3, -.4); box(1.8, .05, .5, 0, .12, 2.6); box(1.1, .06, .4, 0, .85, -2.4); box(.05, .5, .5, .55, .65, -2.4); box(.05, .5, .5, -.55, .65, -2.4); box(.3, .5, 1, 0, .7, -.8);
  for (const [x, z, w] of [[.8, 1.7, .28], [-.8, 1.7, .28], [.77, -1.7, .37], [-.77, -1.7, .37]]) { const c = new Mesh(new CylinderGeometry(.35, .35, w, 32), k); c.rotation.z = Math.PI / 2; c.position.set(x, .35, z); c.castShadow = true; root.add(c); }
  return { root, update(v) { root.position.copy(v.pos); root.rotation.set(v.pitch, v.yaw, v.roll, 'YXZ'); }, setCockpit(b) { body.visible = !b; }, dispose() { root.removeFromParent(); } };
}
const f4 = () => new Float64Array(4), COL = ['#e8e8e4', '#1D3B6F', '#0E6B5C', '#E0A100', '#5B6770', '#7B2D52', '#C9CDD0', '#2F2F33'];
const views: CarView[] = track.grid.map((_, i) => ({ id: i, isPlayer: i === 0, pos: new Vector3(), yaw: 0, pitch: 0, roll: 0, speed: 0, vx: 0, vz: 0, steer: 0, wheelAngle: f4(), wheelY: f4(), wheelUse: f4(), wheelSurf: new Uint8Array(4), wheelOmega: f4(), wheelLoad: f4().fill(2000), rpm: 4000, gear: 1, throttle: 0, brake: 0, latG: 0, longG: 0, tow: 0, hit: 0 }));
const at = { x: 0, y: 0, z: 0, yaw: 0 }, a2 = { ...at }, gs = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0, grip: 1 };
/** Puts a stand-in car on the road, with the attitude of the surface. */
function put(v: CarView, s: number, n: number, speed: number, slip = 0) {
  ground.place(s, n, at); ground.place(s + 1.7, n, a2); const f = a2.y; ground.place(s - 1.7, n, a2); const r = a2.y; ground.place(s, n - .8, a2); const l = a2.y; ground.place(s, n + .8, a2);
  v.pos.set(at.x, at.y, at.z); v.yaw = at.yaw + slip; v.pitch = Math.atan2(r - f, 3.4); v.roll = Math.atan2(l - a2.y, 1.6); v.speed = speed; v.vx = Math.sin(at.yaw) * speed; v.vz = Math.cos(at.yaw) * speed;
  const h = ground.sample(at.x, at.z, -1, gs); void h; const i = Math.floor(s / track.ds + track.n) % track.n; v.latG = speed * speed * track.k[i] / 9.81; for (let w = 0; w < 4; w++) { v.wheelSurf[w] = gs.surf; v.wheelOmega[w] = speed / .33; v.wheelAngle[w] += speed / .33 / 60; v.wheelLoad[w] = 2000 + speed * speed * .7; }
}
const slot = (i: number) => track.grid[(i + 7) % 8];
let env: ReturnType<typeof createEnv> | null = null, world: WorldHandle | null = null; const cars: CarModel[] = [];
const ctx: FrameCtx = { dt: 0, time: 0, camera: pipe.camera, views, player: views[0], quality };
function load() {
  env = createEnv(pipe.renderer, pipe.scene, tod, track); env.setQuality(quality); world = createWorld(track, env, quality); pipe.scene.add(world.root);
  views.forEach((_, i) => { const c = Q.has('box') ? boxCar(COL[i]) : createCarModel({ colour: COL[i], number: i + 4, code: 'ABC', isPlayer: i === 0, quality }); cars.push(c); pipe.scene.add(c.root); });
}
const grid = () => views.forEach((v, i) => put(v, slot(i).s, slot(i).n, 0));
const rig = createCameraRig({ camera: pipe.camera, track, ground, onCut: () => pipe.cut() }), gov = createGovernor(pipe, { locked: true });
function frame(dt: number, cam = true) {
  ctx.dt = dt; ctx.time += dt; cars.forEach((c, i) => c.update(views[i], ctx)); if (cam) rig.update(dt, views[0]); world?.update(ctx); env?.update(ctx); fx?.update(ctx); pipe.setCars(views); pipe.render(dt);
}
let fx: ReturnType<typeof createEffects> | null = null, reveal: ReturnType<typeof createReveal> | null = null;
const api: Record<string, unknown> = { pipe, rig, track, views, ground, gov, ready: false };
(window as never as { R: unknown }).R = api;

/** Throughput: n frames, then a read-back to wait for the GPU. */
api.bench = (n = 120) => { const gl = pipe.renderer.getContext(), px = new Uint8Array(4), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const run = () => { for (let i = 0; i < 10; i++) frame(1 / 60, false); sync(); const t = performance.now(); let cpu = 0; for (let i = 0; i < n; i++) { const a = performance.now(); frame(1 / 60, false); cpu += performance.now() - a; } sync(); return [+((performance.now() - t) / n).toFixed(2), +(cpu / n).toFixed(2)]; };
  const out: Record<string, unknown> = { size: pipe.renderer.getDrawingBufferSize(new Vector2()).toArray(), all: run(), calls: pipe.renderer.info.render.calls, tris: pipe.renderer.info.render.triangles }; if (n > 60) for (const p of pipe.composer.passes.slice(1, -1)) if (p.enabled) { p.enabled = false; out['without ' + p.constructor.name + p.name] = run(); p.enabled = true; } pipe.composer.multisampling = 0; out['no msaa'] = run(); return out; };
async function reveals() {
  const sheet = makeSheet(innerWidth, innerHeight, Math.min(devicePixelRatio, 2)); api.sheet = sheet; grid();
  reveal = createReveal({ pipeline: pipe, track, ground, sheet, landing: p => rig.landing(views[0], p), env: { setFade: k => env!.setFade(k), get sunDir() { return env!.sunDir; } }, reducedMotion: Q.has('calm') });
  const rv = reveal; api.reveal = rv;
  if (Q.has('noworld')) { env = createEnv(pipe.renderer, pipe.scene, tod, track); rv.prepare(); api.ready = true; return; }
  const t0 = performance.now(); load(); const t1 = performance.now(); rv.prepare(); const t2 = performance.now(); frame(0, false); await rv.worldReady(); api.times = { load: t1 - t0, prepare: t2 - t1, ready: performance.now() - t2 };
  fx = createEffects({ pipeline: pipe, ground, env: env!, quality });
  api.still = (t: number) => { rv.seek(t); frame(1 / 60, false); };
  api.play = () => new Promise<unknown>(done => {
    const log: number[][] = []; let last = performance.now(); rv.start(); let on = true, tail = 0;
    const tick = () => { const now = performance.now(), dt = (now - last) / 1000; last = now; let cam = false; if (on) { on = rv.update(dt); if (!on) rig.startGrid(3.6); } else { cam = true; tail += dt; }
      frame(dt, cam); const c = pipe.camera; log.push([on ? rv.time : 5.2 + tail, dt * 1000, c.position.x, c.position.y, c.position.z, c.fov]); if (tail < 4) requestAnimationFrame(tick); else done(log); }; requestAnimationFrame(tick);
  });
  /** Deterministic stepping, for stills of the hand-off. */
  api.gridAt = (t: number) => { rv.finish(); rig.snap(views[0]); rig.startGrid(4.2); const n = Math.round(t * 60); for (let i = 0; i < n; i++) rig.update(1 / 60, views[0]); frame(0); };
  rv.seek(0); api.ready = true; if (Q.has('play')) (api.play as () => void)();
}
async function drive() {
  load(); fx = createEffects({ pipeline: pipe, ground, env: env!, quality }); const kind = get('kind', 'none'); let s = +get('s', '300'); const speed = +get('v', '70');
  const place = (dt: number) => {
    s = (s + speed * dt) % track.length;
    views.forEach((v, i) => put(v, s + (i === 0 ? 0 : i * 13 - 5), i === 0 ? -1 : (i % 2 ? 2.4 : -2.4), speed, i === 0 && kind === 'smoke' ? .12 : 0));
    const p = views[0]; for (let w = 0; w < 4; w++) { p.wheelUse[w] = kind === 'smoke' ? (w > 1 ? 2.6 : 1.5) : .7; if (kind === 'smoke' && w > 1) p.wheelOmega[w] = speed / .33 + 45; if (kind === 'gravel') { p.wheelSurf[w] = 3; p.wheelUse[w] = 1.4; } if (kind === 'grass') { p.wheelSurf[w] = 2; p.wheelUse[w] = 1.4; } p.wheelY[w] = kind === 'sparks' ? .046 : 0; }
  };
  place(0); rig.setMode(get('cam', 'chase') as CameraMode); cars[0]?.setCockpit(rig.mode === 'cockpit'); rig.snap(views[0]); await pipe.warm();
  api.step = (n: number, dt = 1 / 60) => { for (let i = 0; i < n; i++) { place(dt); if (i < n - 1 && n > 40 && i < n - 40) { ctx.dt = dt; ctx.time += dt; rig.update(dt, views[0]); fx!.update(ctx); pipe.setCars(views); } else frame(dt); } return pipe.renderer.info.render; };
  /** Look at the player from a car-local offset (x left, y up, z ahead), after stepping. */
  api.finish = () => rig.startFinish(views[0]);
  api.look = (n: number, x: number, y: number, z: number, tz = -4, fov = 40) => { (api.step as (n: number) => void)(n); const p = views[0], c = pipe.camera, sn = Math.sin(p.yaw), cs = Math.cos(p.yaw); c.position.set(p.pos.x + cs * x + sn * z, p.pos.y + y, p.pos.z - sn * x + cs * z); c.fov = fov; c.updateProjectionMatrix(); c.lookAt(p.pos.x + sn * tz, p.pos.y + .5, p.pos.z + cs * tz); c.updateMatrixWorld(); fx!.update({ ...ctx, dt: 0 }); pipe.cut(); pipe.render(1 / 60); };
  api.ready = true; if (Q.has('play')) { let last = performance.now(); const tick = () => { const n = performance.now(), dt = Math.min(.05, (n - last) / 1000); last = n; place(dt); frame(dt); info.textContent = `${(1 / dt).toFixed(0)} fps gpu ${pipe.gpuMs.toFixed(2)} ms`; requestAnimationFrame(tick); }; tick(); }
}
void (get('mode', 'reveal') === 'reveal' ? reveals() : drive());
