// Paper Prix car. createCarModel() returns a CarModel whose root follows CarView. Forward is +Z at yaw 0; origin is the ground under mid-wheelbase.
import { Color, DoubleSide, Group, Mesh, MeshBasicMaterial, PlaneGeometry, type BufferGeometry, type PerspectiveCamera, type Texture } from 'three';
import type { CarModel, CarView, FrameCtx, Quality } from '../contracts.ts';
import { buildBlurGeometry, buildCarGeometry, buildDisplayGeometry } from './body.ts';
import { WheelDisplay, createAtlas, createContactTexture, createNumberTexture, createTyreTexture, scheme, whenFontReady } from './livery.ts';
import { createBlurMaterial, createBodyMaterial, createDepthMaterial, createDisplayMaterial, createGhostMaterials, createUniforms } from './materials.ts';

export interface CarModelOpts {
  /** sRGB hex. Ignored for the player, who is always white with one red band. */
  colour: string;
  number: number; code: string; isPlayer: boolean; quality: Quality;
  /** Translucent tracing-paper shell: no shadows, no lighting. */
  ghost?: boolean;
}
export interface CarModelEx extends CarModel {
  /** Level of detail in use, 0 (closest) to 2. */
  readonly lod: number;
  /** Force a level of detail (dev, photo capture), or null for automatic. */
  forceLod(l: 0 | 1 | 2 | null): void;
  setQuality(q: Quality): void;
  /** Ghost only: 0-1 overall opacity. */
  setFade(k: number): void;
}
/** Driver's eye in model space. The render module's cockpit camera uses the same point. */
export const COCKPIT_EYE = { x: 0, y: 0.73, z: 0.15 } as const;

// ---------------------------------------------------------------- shared by all cars, freed with the last one
interface Shared { lods: (BufferGeometry | null)[]; blur: BufferGeometry | null; contactGeo: PlaneGeometry; contactMat: MeshBasicMaterial; atlas: Texture; tyre: Texture; width: number }
let shared: Shared | null = null, users = 0;
const cars = new Set<() => void>();
const atlasWidth = (q: Quality) => q === 'high' ? 4096 : q === 'medium' ? 2048 : 1024;
function rebuildTextures(width: number) { const s = shared!; s.atlas.dispose(); s.tyre.dispose(); s.atlas = createAtlas(width); s.tyre = createTyreTexture(width >= 2048 ? 2048 : 1024); s.width = width; cars.forEach(f => f()); }
function acquire(q: Quality): Shared {
  if (!shared) {
    const geo = new PlaneGeometry(128 / 58, 320 / 58); geo.rotateX(-Math.PI / 2); geo.rotateY(Math.PI);
    shared = { lods: [null, null, null], blur: null, contactGeo: geo, contactMat: new MeshBasicMaterial({ color: 0x000000, map: createContactTexture(), transparent: true, opacity: 0.82, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), atlas: createAtlas(atlasWidth(q)), tyre: createTyreTexture(q === 'low' ? 1024 : 2048), width: atlasWidth(q) };
    const mine = shared; whenFontReady(() => { if (shared === mine) rebuildTextures(mine.width); });
  } else if (atlasWidth(q) > shared.width) rebuildTextures(atlasWidth(q));
  users++; return shared;
}
const body = (l: number) => shared!.lods[l] ??= buildCarGeometry(l);
function release() {
  if (--users > 0 || !shared) return;
  shared.lods.forEach(g => g?.dispose()); shared.blur?.dispose(); shared.contactGeo.dispose(); shared.contactMat.map?.dispose(); shared.contactMat.dispose(); shared.atlas.dispose(); shared.tyre.dispose(); shared = null;
}

const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;
const ramp = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

export function createCarModel(opts: CarModelOpts): CarModelEx {
  const S = acquire(opts.quality), u = createUniforms(), ghost = !!opts.ghost;
  let quality = opts.quality, forced: number | null = null, lod = -1, cockpit = false, disposed = false;
  const sc = scheme(opts.colour, opts.number, opts.isPlayer);
  u.uC0.value.copy(sc.c0); u.uC1.value.copy(sc.c1); u.uInk0.value.copy(sc.ink0); u.uInk1.value.copy(sc.ink1); u.uTcam.value.copy(sc.tcam); u.uPat.value = sc.pattern;
  u.uAtlas.value = S.atlas; u.uTyre.value = S.tyre;
  const plate = () => { u.uNum.value?.dispose(); u.uNum.value = createNumberTexture(opts.number, opts.code); };
  if (!ghost) plate();
  const onTextures = () => { u.uAtlas.value = shared!.atlas; u.uTyre.value = shared!.tyre; if (!ghost) plate(); };
  cars.add(onTextures);

  const root = new Group(), chassis = new Group(); root.name = ghost ? 'car-ghost' : `car-${opts.code}`; root.rotation.order = 'YXZ'; root.add(chassis);
  root.userData.car = { player: opts.isPlayer, ghost };
  const mats: { dispose(): void }[] = [], meshes: Mesh[] = [];
  const gm = ghost ? createGhostMaterials(u, new Color(opts.isPlayer ? '#dfe9f2' : opts.colour)) : null;
  const detailMat = ghost ? null : createBodyMaterial(u, true), plainMat = ghost ? null : createBodyMaterial(u, false);
  const first = body(1);
  let caster: Mesh | null = null, blur: Mesh | null = null, contact: Mesh | null = null, screen: Mesh | null = null, display: WheelDisplay | null = null, screenGeo: BufferGeometry | null = null;
  if (gm) {
    const a = new Mesh(first, gm.depth), b = new Mesh(first, gm.shell); a.renderOrder = 8; b.renderOrder = 9; chassis.add(a, b); meshes.push(a, b); mats.push(gm.depth, gm.shell);
  } else {
    const m = new Mesh(first, plainMat!), d = createDepthMaterial(u); m.castShadow = m.receiveShadow = true; m.customDepthMaterial = d; chassis.add(m); meshes.push(m); mats.push(detailMat!, plainMat!, d);
    // At LOD 0 the shadow is cast by the LOD 1 shape: it is drawn into the shadow map only (an empty draw range skips it in the main pass).
    const none = new MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: DoubleSide }); caster = new Mesh(first, none); caster.castShadow = true; caster.customDepthMaterial = d; caster.visible = false;
    caster.onBeforeRender = (_r, _s, _c, g) => g.setDrawRange(0, 0); caster.onAfterRender = (_r, _s, _c, g) => g.setDrawRange(0, Infinity); chassis.add(caster); mats.push(none);
    const bm = createBlurMaterial(u); blur = new Mesh(S.blur ??= buildBlurGeometry(), bm); blur.receiveShadow = true; blur.visible = false; blur.renderOrder = 2; chassis.add(blur); mats.push(bm);
    contact = new Mesh(S.contactGeo, S.contactMat); contact.position.y = 0.014; contact.renderOrder = 1; root.add(contact);
    if (opts.isPlayer) { display = new WheelDisplay(); const dm = createDisplayMaterial(u, display.texture); screenGeo = buildDisplayGeometry(); screen = new Mesh(screenGeo, dm); chassis.add(screen); mats.push(dm); }
  }
  const heat = new Float64Array(4); let lean = 0, look = 0, wheel = 0;

  const setLod = (l: number) => {
    if (l === lod) return; lod = l; const g = body(l); for (const m of meshes) m.geometry = g;
    if (!ghost) meshes[0].material = l === 0 && quality !== 'low' ? detailMat! : plainMat!;
    if (caster) { caster.visible = l === 0; meshes[0].castShadow = l !== 0; }
    if (blur) blur.visible = false; if (screen) screen.visible = l < 2;
  };
  const pickLod = (cam: PerspectiveCamera | undefined, v: CarView) => {
    if (forced !== null) return setLod(forced); if (cockpit) return setLod(quality === 'low' ? 1 : 0);
    // distance as if seen through a 50 degree lens, so the long trackside lens gets the detail it needs
    let d = 6; if (cam) { const e = cam.matrixWorld.elements; d = Math.hypot(e[12] - v.pos.x, e[13] - v.pos.y, e[14] - v.pos.z) * Math.tan(cam.fov * Math.PI / 360) / 0.4663; }
    const near = opts.isPlayer ? 20 : quality === 'high' ? 9 : 6, far = quality === 'low' ? 26 : 46, h = 1.12; let l = lod < 0 ? 1 : lod;
    if (l === 0 && d > near * h) l = 1; else if (l > 0 && d < near) l = 0; if (l < 2 && d > far * h) l = 2; else if (l === 2 && d < far) l = 1;
    if (quality === 'low' && l === 0) l = 1; if (ghost && l === 0) l = 1; setLod(l);
  };

  const model: CarModelEx = {
    root,
    get lod() { return lod; },
    update(v, f) {
      const dt = clamp(f.dt, 0, 0.1);
      root.position.copy(v.pos); root.rotation.set(v.pitch, v.yaw, v.roll);
      const mean = (v.wheelY[0] + v.wheelY[1] + v.wheelY[2] + v.wheelY[3]) / 4; chassis.position.y = -mean;       // aero load pushes the body down; the tyres stay on the road
      let any = 0; const speed = Math.abs(v.speed);
      for (let i = 0; i < 4; i++) {
        const h = u.uHub.value[i], om = Math.abs(v.wheelOmega[i]);
        heat[i] += (v.brake * ramp(8, 55, speed) * (i < 2 ? 1 : 0.72) * 0.85 - heat[i] * (0.30 + speed * 0.006)) * dt; heat[i] = clamp(heat[i], 0, 1);
        h.set(v.wheelY[i], i < 2 ? v.steer * (1 + (i === 0 ? 1 : -1) * v.steer * 0.12) : 0, v.wheelAngle[i] % TAU, heat[i]);   // a touch of Ackermann
        const b = ramp(16, 42, om); any = Math.max(any, b); u.uBlur.value.setComponent(i, b);
      }
      if (blur) blur.visible = any > 0.01 && lod < 2;
      const a = 1 - Math.exp(-dt * 7); lean += (clamp(v.latG * -0.0165, -0.075, 0.075) - lean) * a; look += (clamp(v.steer * 1.5, -0.35, 0.35) - look) * a;
      wheel = clamp(v.steer * 5.2, -1.9, 1.9); u.uPose.value.set(wheel, lean, look, cockpit ? 1 : 0);
      // rear light: steady low glow, slow strong flash while the car is harvesting off the throttle
      u.uLight.value = v.throttle < 0.15 && speed > 14 ? (Math.floor(f.time * 8) % 2 ? 1 : 0.12) : 0.22;
      pickLod(f.camera, v);
      if (display && lod < 2) { let near = cockpit; if (!near && f.camera) { const e = f.camera.matrixWorld.elements; near = Math.hypot(e[12] - v.pos.x, e[13] - v.pos.y, e[14] - v.pos.z) < 5; } if (near) display.update(v, f.time); }
    },
    setCockpit(on) { cockpit = on; u.uPose.value.w = on ? 1 : 0; if (contact) contact.visible = !on; },
    forceLod(l) { forced = l; if (l !== null) setLod(l); },
    setQuality(q) { if (q === quality) return; quality = q; if (atlasWidth(q) > shared!.width) rebuildTextures(atlasWidth(q)); const l = lod; lod = -1; setLod(q === 'low' ? Math.max(1, l) : Math.max(0, l)); },
    setFade(k) { if (gm) { gm.fade.value = k; root.visible = k > 0.005; } },
    dispose() {
      if (disposed) return; disposed = true; cars.delete(onTextures); root.removeFromParent(); for (const m of mats) m.dispose(); u.uNum.value?.dispose(); display?.dispose(); screenGeo?.dispose(); release();
    },
  };
  setLod(opts.isPlayer && quality !== 'low' && !ghost ? 0 : 1);
  return model;
}
/** Build every level of detail now (behind the reveal) so that the first pass of a rival never hitches. */
export function warmCarGeometry(): void { if (shared) for (let i = 0; i < 3; i++) body(i); }
