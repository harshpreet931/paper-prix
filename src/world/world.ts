import { Group, type InstancedMesh, type Material, type Mesh, type Vector3 } from 'three';
import type { Env, FrameCtx, Quality, Track, WorldHandle } from '../contracts';
import { bakeTextures } from './bake';
import { buildBarriers, buildBridges, buildTyres, planBarriers } from './barriers';
import type { EnvInternal } from './env';
import { fieldOf, type Field } from './field';
import { Chunks } from './geo';
import { buildGrass } from './grass';
import { buildKerbs, buildLand, buildRoad, lapTexture } from './ground';
import { groundMaterial, propMaterial, sharedUniforms } from './materials';
import { moodOf, type MoodName } from './moods';
import { buildPlaces, buildSea } from './places';
import { bakeShade, type Block } from './shade';
import { buildTrackside, fenceMaterial, planStands, signMaterial, signTexture } from './trackside';
import { buildForest, type Spot } from './trees';

/** Which parts of the lap a trackside camera can really see past houses, trees and hills. */
function sightOf(f: Field, eye: Vector3, blocks: readonly Block[], spots: readonly Spot[]): Uint8Array {
  const t = f.track, n = Math.ceil(t.length / 8), see = new Uint8Array(n), R = 420;
  const B = blocks.filter(b => Math.hypot(b.x - eye.x, b.z - eye.z) < R + 20).map(b => ({ b, top: f.height(b.x, b.z) + b.h, c: Math.cos(b.yaw), s: Math.sin(b.yaw) })), T = spots.filter(q => Math.hypot(q.x - eye.x, q.z - eye.z) < R).map(q => ({ q, top: f.height(q.x, q.z) + q.h * .95, r: q.r * .62 }));
  for (let k = 0; k < n; k++) {
    const i = Math.min(t.n - 1, Math.round(k * 8 / t.ds)), x = t.x[i], y = t.y[i] + .7, z = t.z[i], dx = x - eye.x, dy = y - eye.y, dz = z - eye.z, L = Math.hypot(dx, dz); if (L > R) continue; let ok = true;
    for (const { b, top, c, s } of B) {                                             // slab test in the building's own axes
      const ox = eye.x - b.x, oz = eye.z - b.z, px = c * ox - s * oz, pz = s * ox + c * oz, vx = c * dx - s * dz, vz = s * dx + c * dz; let a0 = 0, a1 = 1;
      for (const [p, v, h] of [[px, vx, b.w / 2 + .3], [pz, vz, b.d / 2 + .3]]) { if (Math.abs(v) < 1e-6) { if (Math.abs(p) > h) a1 = -1; continue; } const u = (-h - p) / v, w = (h - p) / v; a0 = Math.max(a0, Math.min(u, w)); a1 = Math.min(a1, Math.max(u, w)); }
      if (a0 < a1 && eye.y + dy * a1 < top) { ok = false; break; }
    }
    if (ok) for (const { q, top, r } of T) { const u = Math.max(0, Math.min(1, ((q.x - eye.x) * dx + (q.z - eye.z) * dz) / (L * L))); if (Math.hypot(eye.x + dx * u - q.x, eye.z + dz * u - q.z) < r && eye.y + dy * u < top) { ok = false; break; } }
    if (ok) for (let u = 12 / L; u < 1 - 12 / L; u += Math.max(.04, 8 / L)) if (eye.y + dy * u < f.height(eye.x + dx * u, eye.z + dz * u) - .3) { ok = false; break; }
    see[k] = ok ? 1 : 0;
  }
  return see;
}

export interface WorldExtras { mood: MoodName; timings: Record<string, number>; trees: number; /** Middle of each grandstand, for the crowd's sound. */ stands: { x: number; z: number }[] }

/** Builds the whole circuit. `env` must come from createEnv (it carries the renderer). Add `root` to the scene. */
export function createWorld(track: Track, envIn: Env, quality: Quality): WorldHandle & WorldExtras {
  const env = envIn as EnvInternal, timings: Record<string, number> = {}; let t0 = performance.now(); const lap = (k: string) => { const t = performance.now(); timings[k] = Math.round((t - t0) * 10) / 10; t0 = t; };
  const mood = moodOf(track), low = quality === 'low', root = new Group(); root.name = 'world'; root.matrixAutoUpdate = false;
  const baked = bakeTextures(env.renderer), f = fieldOf(track, mood); lap('field');
  const u = sharedUniforms(baked, env, mood), lt = lapTexture(f);
  const roadM = groundMaterial(u, { road: true, low }, { tex: lt, n: track.n, len: track.length }), landM = groundMaterial(u, { road: false, low }), propM = propMaterial(u), title = signTexture(track.name), signM = signMaterial(u, title), fence = fenceMaterial(u);
  root.add(...buildRoad(f, roadM)); lap('road');
  root.add(...buildLand(f, landM, low)); lap('land');

  const props = new Chunks(track.length, 256), mesh = new Chunks(track.length, 384), posts = new Chunks(track.length, 384), stands = planStands(f, quality), plan = planBarriers(f, stands);
  buildKerbs(f, props); buildBarriers(f, plan, props, mesh, posts, low); const bridgeSigns = buildBridges(f, props); lap('barriers');
  const side = buildTrackside(f, env.renderer, u, props, stands, bridgeSigns, quality), blocks = [...side.blocks, ...buildPlaces(f, props, side.keepOut, low)]; lap('trackside');
  for (const g of props.list) if (g.count) { const m = g.mesh(propM, !low); m.name = 'props'; root.add(m); }
  for (const g of posts.list) if (g.count) { const m = g.mesh(propM, !low); m.name = 'fence'; root.add(m); } // hidden together with the wire when a camera looks from behind it
  for (const g of side.signs.list) if (g.count) { g.map = true; const m = g.mesh(signM, !low); m.name = 'signs'; root.add(m); }
  for (const g of mesh.list) if (g.count) { g.map = true; const m = g.mesh(fence.m, false); m.name = 'fence'; m.renderOrder = 5; root.add(m); }
  const tyres = buildTyres(f, plan, propM, low), tyreD = quality === 'high' ? 420 : quality === 'medium' ? 300 : 200; root.add(...tyres, side.lamps.mesh); if (side.crowd) root.add(side.crowd); if (side.flags) root.add(side.flags);
  const sea = buildSea(f, u); if (sea) root.add(sea); lap('meshes');

  const forest = buildForest(f, env.renderer, u, env.sunPower, quality, side.keepOut); root.add(...forest.meshes); lap('trees');
  const shade = bakeShade(f, env.sunDir, forest.spots, blocks, quality === 'high' ? 2048 : 1024); u.tShade.value = shade.tex; u.uShadeXf.value = shade.xf; u.uShadeFar.value.set(low ? 0 : forest.nearDist - 24, low ? .1 : forest.nearDist - 4); lap('shade');
  const grass = buildGrass(f, u, quality); if (grass) root.add(grass.mesh); lap('grass');
  const towers = side.towers.map(t => ({ ...t, see: sightOf(f, t.pos, blocks, forest.spots) })); lap('sight');
  // Small structures go in the haze, sooner on Medium and Low; from the air the limit opens up
  const sightD = quality === 'high' ? 1200 : quality === 'medium' ? 560 : 420, distant = root.children.filter(o => /^(props|signs|fence)$/.test(o.name)) as Mesh[]; for (const m of distant) if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
  let dead = false;
  return {
    root, mood: mood.name, timings, trees: forest.count, stands: stands.map(s => { const n = (s.off + s.rows * .41) * (s.sd ? 1 : -1); return { x: f.px(s.i, n), z: f.pz(s.i, n) }; }), cameraTowers: towers,
    setLamps(n) { side.lamps.set(n); },
    update(fc: FrameCtx) { u.uTime.value += fc.dt; forest.update(fc, true); if (grass) grass.update(fc); const e = fc.camera.position; for (const m of tyres) { const b = (m as InstancedMesh).boundingSphere!; m.visible = b.center.distanceTo(e) < tyreD + b.radius; }
      if (sightD) { const D = sightD + Math.max(0, e.y - f.py(0, 0) - 12) * 6; for (const m of distant) { const b = m.geometry.boundingSphere!; m.visible = b.center.distanceTo(e) < D + b.radius; } } },
    dispose() {
      if (dead) return; dead = true; root.removeFromParent();
      const seen = new Set<unknown>(); forest.dispose(); side.dispose(); grass?.dispose(); shade.dispose(); lt.dispose(); title.dispose(); fence.t.dispose();
      root.traverse(o => { const g = (o as Mesh).geometry; if (g && !seen.has(g)) { seen.add(g); g.dispose(); } }); if (sea) (sea.material as Material).dispose();
      for (const m of [roadM, landM, propM, signM, fence.m] as Material[]) m.dispose(); root.clear();
    },
  };
}
