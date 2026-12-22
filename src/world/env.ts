import { BackSide, CircleGeometry, Color, DataUtils, FogExp2, HalfFloatType, MathUtils, Mesh, MeshBasicMaterial, NearestFilter, PerspectiveCamera, PMREMGenerator, Scene, Vector3, WebGLRenderTarget, type Texture, type WebGLRenderer } from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import type { Env, FrameCtx, Quality, TimeOfDay, Track } from '../contracts';
import { offscreen } from './bake';
import { fieldOf } from './field';
import { fogShape, fogSun, fogTint } from './fog';
import { moodOf } from './moods';

interface Preset { el: number; turb: number; ray: number; mie: number; g: number; cover: number; density: number; sun: number; power: number; ambient: number; fog: number; thin: number; exposure: number; sat: number; tint: number; gain: number }
const PRESETS: Record<TimeOfDay, Preset> = {
  golden: { el: 17, turb: 4.2, ray: 1.9, mie: .005, g: .8, cover: .46, density: .55, sun: 0xffcfa0, power: 7.4, ambient: .5, gain: .62, fog: .00042, thin: .007, exposure: .92, sat: 1, tint: .62 },
  noon: { el: 49, turb: 2.2, ray: 1.15, mie: .003, g: .78, cover: .5, density: .6, sun: 0xfff2e2, power: 5.6, ambient: .5, gain: .6, fog: .00026, thin: .006, exposure: .8, sat: 1, tint: .25 },
  overcast: { el: 42, turb: 9, ray: .7, mie: .006, g: .7, cover: .93, density: .9, sun: 0xe2e8ee, power: .8, ambient: .62, gain: .5, fog: .00062, thin: .004, exposure: .92, sat: .35, tint: .08 },
};
/** What createWorld needs beyond the contract. */
export interface EnvInternal extends Env { renderer: WebGLRenderer; scene: Scene; tod: TimeOfDay; paper: Float32Array; sunTint: Color; sunPower: number; readonly fade: number }

const patchSky = () => {
  const s = Sky.SkyShader as { fragmentShader: string };
  const frag = s.fragmentShader
    .replace('uniform float time;', 'uniform float time; uniform float uFade; uniform float uVeil; uniform float uSat; uniform float uGain; uniform vec3 uPaper; uniform vec3 uHaze;')
    .replace('i < 4', 'i < 6').replace('( 760.0 * sundisc )', '( 42.0 * sundisc )')
    .replace('gl_FragColor = vec4( texColor, 1.0 );', /* glsl */`
      float lum = dot( texColor, vec3( .2126, .7152, .0722 ) ); texColor = mix( vec3( lum ), texColor, uSat ) * uGain;
      texColor = mix( texColor, uHaze * ( .96 + .1 * direction.y ), uVeil * smoothstep( .04, .3, 1. - texColor.r / max( texColor.b, 1e-4 ) ) ); texColor = mix( texColor, max( texColor, uHaze * ( .9 + .08 * direction.y ) ), uVeil ); // under a closed sky a gap shows higher cloud, not deep blue
      texColor = mix( uHaze * ( .82 + .3 * max( cosTheta, 0. ) ), texColor, smoothstep( -.01, .11, direction.y ) * .75 + .25 );
      gl_FragColor = vec4( mix( uPaper, texColor, uFade ), 1.0 );`);
  return frag;
};

export function createEnv(renderer: WebGLRenderer, scene: Scene, tod: TimeOfDay, track: Track): Env {
  const p = PRESETS[tod], mood = moodOf(track), pit = fieldOf(track, mood).pit;
  // side light on the start straight, over the low pit buildings and never from behind the main stand
  const head = Math.atan2(track.tx[0], track.tz[0]), off = MathUtils.degToRad(tod === 'noon' ? 118 : 126) * (pit ? -pit.side : track.seed & 1 ? 1 : -1);
  const el = MathUtils.degToRad(p.el), sunDir = new Vector3(Math.sin(head + off) * Math.cos(el), Math.sin(el), Math.cos(head + off) * Math.cos(el));
  renderer.toneMappingExposure = p.exposure;
  // linear value that the ACES curve returns as sheet white (#F1F2EE)
  const paper = new Float32Array([1.86 / p.exposure, 1.9 / p.exposure, 1.76 / p.exposure]);

  const sky = new Sky(); sky.scale.setScalar(3500); sky.name = 'sky';
  const m = sky.material; m.fragmentShader = patchSky(); m.side = BackSide; m.toneMapped = false;
  const haze = new Float32Array([.5, .55, .6]);
  Object.assign(m.uniforms, { uFade: { value: 1 }, uVeil: { value: tod === 'overcast' ? .92 : 0 }, uSat: { value: p.sat }, uGain: { value: p.gain }, uPaper: { value: paper }, uHaze: { value: haze } });
  const u = m.uniforms; u.turbidity.value = p.turb; u.rayleigh.value = p.ray; u.mieCoefficient.value = p.mie; u.mieDirectionalG.value = p.g; u.sunPosition.value.copy(sunDir);
  u.cloudCoverage.value = p.cover; u.cloudDensity.value = p.density; u.cloudScale.value = tod === 'overcast' ? .00016 : .00021; u.cloudElevation.value = .42; u.cloudSpeed.value = .000012; u.time.value = 40 + (track.seed % 97) * 11;
  sky.frustumCulled = false; sky.renderOrder = -10; sky.matrixAutoUpdate = true;

  // ---- image-based light: this sky over this circuit's ground, without the sun disc
  let envTex: Texture, envRT: WebGLRenderTarget, horizon = new Color(), towards = new Color();
  offscreen(renderer, () => {
    const s = new Scene(); s.add(sky); u.showSunDisc.value = 0;
    // read the sky just above the horizon: the haze must be made of the same light
    const rt = new WebGLRenderTarget(4, 4, { type: HalfFloatType, magFilter: NearestFilter, minFilter: NearestFilter, depthBuffer: false }), cam = new PerspectiveCamera(6, 1, .1, 5000), px = new Uint16Array(64);
    const look = (a: number, e: number, out: Color) => { cam.position.set(0, 0, 0); cam.lookAt(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)); cam.updateMatrixWorld(); renderer.setRenderTarget(rt); renderer.render(s, cam); renderer.readRenderTargetPixels(rt, 0, 0, 4, 4, px); let r = 0, g = 0, b = 0; for (let i = 0; i < 16; i++) { r += DataUtils.fromHalfFloat(px[i * 4]); g += DataUtils.fromHalfFloat(px[i * 4 + 1]); b += DataUtils.fromHalfFloat(px[i * 4 + 2]); } out.r += r / 16; out.g += g / 16; out.b += b / 16; };
    // haze off for the measurement
    const keep = m.fragmentShader; m.fragmentShader = keep.replace('* .75 + .25', '* 0. + 1.'); m.needsUpdate = true;
    const az = head + off; for (const a of [1.9, 2.5, 3.14, -2.5, -1.9]) look(az + a, .1, horizon); horizon.multiplyScalar(1 / 5); look(az + .25, .09, towards); look(az - .25, .09, towards); towards.multiplyScalar(.5);
    haze.set([horizon.r, horizon.g, horizon.b]); m.fragmentShader = keep; m.needsUpdate = true; renderer.setRenderTarget(null); rt.dispose();   // unbind first: the light bake below restores whatever is bound, which would bring it back

    u.uSat.value = p.sat * .62; u.uGain.value = 1;   // the model's blue is stronger than a real sky's light
    const g = new Color().setRGB(...mood.grassA).multiplyScalar(1.6).lerp(new Color(.09, .088, .085), .45), sunG = Math.sin(el) * p.power * .32;
    const disc = new Mesh(new CircleGeometry(3000, 32), new MeshBasicMaterial({ color: g.multiplyScalar(.35 + sunG) })); disc.rotation.x = -Math.PI / 2; disc.position.y = -3; s.add(disc);
    const pm = new PMREMGenerator(renderer); envRT = pm.fromScene(s, 0, .1, 4000); envTex = envRT.texture; pm.dispose(); disc.geometry.dispose(); (disc.material as MeshBasicMaterial).dispose(); s.remove(sky); u.showSunDisc.value = 1; u.uSat.value = p.sat; u.uGain.value = p.gain;
  });
  scene.add(sky); scene.environment = envTex!; scene.environmentIntensity = p.ambient; scene.background = null;

  // ---- haze
  const fogCol = horizon.clone(), tint = new Float32Array([Math.max(0, towards.r - horizon.r) * p.tint, Math.max(0, towards.g - horizon.g) * p.tint, Math.max(0, towards.b - horizon.b) * p.tint]);
  const fog = new FogExp2(0, p.fog); fog.color.copy(fogCol); scene.fog = fog;
  let y0 = 0; for (let i = 0; i < track.n; i += 8) y0 += track.y[i] / Math.ceil(track.n / 8);
  fogSun.value.set(sunDir.toArray()); fogTint.value.set(tint); fogShape.value.set([p.thin, y0, 1]);

  // ---- sun
  const sun = new SunLight(p.sun, p.power); sun.position.copy(sunDir).multiplyScalar(100); sun.updateMatrixWorld(); sun.name = 'sun'; scene.add(sun);
  sun.shadow.bias = -.00018; sun.shadow.normalBias = .03;
  const sunTint = new Color(p.sun);
  let fade = 1;
  const api: EnvInternal = {
    sunDir, sunColor: p.sun, fogColor: fogCol.clone().multiplyScalar(p.exposure).getHex(), renderer, scene, tod, paper, sunTint, sunPower: p.power,
    get fade() { return fade; },
    setQuality(q: Quality) {
      const size = q === 'high' ? 4096 : q === 'medium' ? 2048 : 1024; sun.castShadow = true;
      sun.shadow.camera.far = q === 'low' ? 60 : 120; sun.shadow.intensity = tod === 'overcast' ? .8 : 1;
      if (sun.shadow.mapSize.x !== size) { sun.shadow.mapSize.set(size, size); sun.shadow.map?.dispose(); (sun.shadow as any).map = null; }
    },
    setFade(k: number) {
      fade = MathUtils.clamp(k, 0, 1); u.uFade.value = fade;
      fog.color.setRGB(paper[0], paper[1], paper[2]).lerp(fogCol, fade); fog.density = p.fog * (.35 + .65 * fade); for (let i = 0; i < 3; i++) fogTint.value[i] = tint[i] * fade;
      sun.intensity = p.power * (.25 + .75 * fade); scene.environmentIntensity = p.ambient * (1 + .8 * (1 - fade)); sun.shadow.intensity = (tod === 'overcast' ? .8 : 1) * MathUtils.smoothstep(fade, .1, .9);
    },
    update(f: FrameCtx) { u.time.value += f.dt; sky.position.copy(f.camera.position); },
    dispose() { scene.remove(sky, sun); sky.geometry.dispose(); m.dispose(); envRT.dispose(); sun.dispose(); if (scene.environment === envTex) scene.environment = null; if (scene.fog === fog) scene.fog = null; },
  };
  api.setQuality('high');
  return api;
}
