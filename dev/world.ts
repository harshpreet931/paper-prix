// World test page. ?track=saltmarsh&tod=golden&q=high&s=0&n=0&h=1.75&back=6&yaw=0&pitch=-4&fov=62&fly=1  (yaw/pitch in degrees off the lap direction)
import { Quaternion, Vector3 } from 'three';
import type { CarView, Quality, TimeOfDay, Track } from '../src/contracts';
import { revealUniforms } from '../src/render/reveal';
import { createPipeline } from '../src/render/pipeline';
import { groundOf } from '../src/sim';
import { buildPreset } from '../src/track/presets';
import { createEnv, createWorld } from '../src/world';
import { fixture, FIXTURES } from './world.fixture';
const q = new URLSearchParams(location.search), num = (k: string, d: number) => q.has(k) ? +q.get(k)! : d;
const name = q.get('track') ?? 'saltmarsh', track: Track = FIXTURES.includes(name) ? fixture(name, num('seed', 7)) : buildPreset(name as never);
const ql = (q.get('q') ?? 'high') as Quality, canvas = document.getElementById('c') as HTMLCanvasElement;
const pipe = createPipeline(canvas, ql), { scene, camera, renderer } = pipe; pipe.blur = 0;
const t0 = performance.now(), env = createEnv(renderer, scene, (q.get('tod') ?? 'golden') as TimeOfDay, track); env.setQuality(ql); const t1 = performance.now();
const world = createWorld(track, env, ql); scene.add(world.root); const t2 = performance.now();
if (q.has('reveal')) revealUniforms.uReveal.value = num('reveal', 0); if (q.has('fade')) env.setFade(num('fade', 1));
const G = groundOf(track), P = { x: 0, y: 0, z: 0, yaw: 0 }; let s = num('s', -30);
const view: CarView = { id: 0, isPlayer: true, pos: new Vector3(), yaw: 0, pitch: 0, roll: 0, speed: 0, vx: 0, vz: 0, steer: 0 } as unknown as CarView;
const rad = Math.PI / 180;
function place() {
  G.place(s, num('n', 0), P); const y = P.yaw + num('yaw', 0) * rad, b = num('back', 0), h = num('h', 1.75), gy = P.y; view.pos.set(P.x, P.y, P.z); view.yaw = P.yaw;
  camera.position.set(P.x - Math.sin(y) * b, gy + h, P.z - Math.cos(y) * b); camera.fov = num('fov', 62); const p = num('pitch', -4) * rad;
  camera.lookAt(camera.position.x + Math.sin(y) * Math.cos(p), camera.position.y + Math.sin(p), camera.position.z + Math.cos(y) * Math.cos(p)); camera.updateProjectionMatrix();
}
if (q.has('lamps')) world.setLamps(num('lamps', 5));
if (q.has('top')) { place = () => { camera.position.set(num('x', 0), num('top', 1500), num('z', 0)); camera.up.set(0, 0, -1); camera.fov = 50; camera.lookAt(num('x', 0), 0, num('z', 0)); camera.updateProjectionMatrix(); }; }
let last = performance.now(), frames = 0; const speed = num('v', 0);
const ctx = { dt: 0, time: 0, camera, views: [view], player: view, quality: ql };
function frame(t: number) { const dt = Math.min(.05, (t - last) / 1000); last = t; s += speed * dt; place(); camera.updateMatrixWorld(); ctx.dt = dt; ctx.time += dt; env.update(ctx); world.update(ctx); pipe.render(dt); frames++;
  (window as any).info = { calls: renderer.info.render.calls, tris: renderer.info.render.triangles, gpu: pipe.gpuMs, tex: renderer.info.memory.textures, geo: renderer.info.memory.geometries, progs: renderer.info.programs?.length, frames, env: Math.round(t1 - t0), world: Math.round(t2 - t1), timings: world.timings, mood: world.mood, len: track.length, corners: track.corners.map(c => Math.round(c.apex * track.ds)), towers: world.cameraTowers.length };
  requestAnimationFrame(frame); }
requestAnimationFrame(frame); (window as any).W = { world, track, env, pipe, G, Quaternion, scene, renderer, ctx, createWorld, createEnv, go: (v: number) => { s = v; } };
