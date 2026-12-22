// A real frame for the card: the shipped pipeline and world, with the prototype car standing in for the player.
import { Group } from 'three';
import * as THREE from 'three';
import type { CarView, PathSample, Track } from '../src/contracts';
import { createPipeline } from '../src/render/pipeline';
import { createEnv, createWorld } from '../src/world';
import { takeShareFrame, type CardFormat } from '../src/ui/hud';
import { FakeRace } from './hud.fixture';
export async function createShooter(track: Track, lap: PathSample[]) {
  const c = document.createElement('canvas'); c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'; document.getElementById('bg')!.append(c);
  const pipe = createPipeline(c, 'high'), env = createEnv(pipe.renderer, pipe.scene, 'golden', track), world = createWorld(track, env, 'high'); pipe.scene.add(world.root); pipe.resize();
  const holder = new Group(); pipe.scene.add(holder); const view = new FakeRace(track, lap).views[0] as CarView, ctx = { dt: 1 / 60, time: 0, camera: pipe.camera, views: [view], player: view, quality: 'high' as const };
  let model: any = null; try { const p = '../src/car/index.ts'; const m = await import(/* @vite-ignore */ new URL(p, import.meta.url).href); model = m.createCarModel({ isPlayer: true, colour: '#D7141A', number: 1, code: 'YOU', quality: 'high' }); pipe.scene.add(model.root); console.info('real car'); }
  catch (e) { console.warn('prototype car:', String(e)); const m: any = await import('../docs/prototypes/car-prototype.js' as string); const car = m.buildCar(0xd7141a, 0xffffff); const g = car.group ?? car.root ?? car; g.rotation.y = Math.PI; holder.add(g); }
  (window as any).pipe = pipe;
  return (format: CardFormat) => takeShareFrame({ camera: pipe.camera, capture: (w, h) => { pipe.renderer.setPixelRatio(1); return pipe.capture(w, h); }, path: lap, format, pose(s) {
    view.pos.set(s.x, s.y, s.z); view.yaw = s.yaw; view.speed = s.v; holder.position.copy(view.pos); holder.rotation.y = s.yaw; const v = s; pipe.camera.position.set(v.x, v.y + 2, v.z); env.update(ctx); world.update(ctx); model?.update(view, ctx);
  } });
}
