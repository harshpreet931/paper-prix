// Car review page. ?view=front3q|rear3q|side|chase|top|front|rear|wheel|cockpit|... &tod=golden|noon|overcast &car=player|0..6 &lod=0..2 &speed=m/s &brake=0..1 &steer=rad &ghost=1 &grid=1 &spin=1
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import * as PP from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import type { CarView, FrameCtx } from '../src/contracts';
import { COCKPIT_EYE, createCarModel, warmCarGeometry, type CarModelEx } from '../src/car/index';
const q = new URLSearchParams(location.search), num = (k: string, d: number) => +(q.get(k) ?? d);
const W = innerWidth, H = innerHeight, r = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false, depth: false }); r.setPixelRatio(num('dpr', 1)); r.setSize(W, H); document.body.append(r.domElement);
r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.toneMapping = THREE.NoToneMapping;
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(35, W / H, .08, 4000);
const tod = q.get('tod') ?? 'golden', M = { golden: [18, 4, 1.6, .004, 0xffd9ad, 4.5, .6, .35], noon: [48, 2.5, 1, .003, 0xfff4e6, 5, .6, .35], overcast: [40, 10, .6, .006, 0xdfe6ee, 1.2, 1, .85] }[tod]!;
const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - M[0]), THREE.MathUtils.degToRad(num('az', 60)));
const sky = new Sky(); sky.scale.setScalar(3500); const u = sky.material.uniforms as Record<string, { value: any }>; u.turbidity.value = M[1]; u.rayleigh.value = M[2]; u.mieCoefficient.value = M[3]; u.mieDirectionalG.value = .8; u.sunPosition.value.copy(sunDir); if (u.cloudCoverage) u.cloudCoverage.value = M[7];
const env = new THREE.Scene(); env.add(sky); const disc = new THREE.Mesh(new THREE.CircleGeometry(3000, 32), new THREE.MeshBasicMaterial({ color: 0x3a3833 })); disc.rotation.x = -Math.PI / 2; disc.position.y = -2; env.add(disc);
// a dark tree line in the environment gives the paint something to reflect
const ridge = new THREE.Mesh(new THREE.CylinderGeometry(300, 300, 34, 64, 1, true), new THREE.MeshBasicMaterial({ color: 0x1c2416, side: THREE.BackSide })); ridge.position.y = 12; env.add(ridge);
if (u.showSunDisc) u.showSunDisc.value = false; const pm = new THREE.PMREMGenerator(r); scene.environment = pm.fromScene(env, 0, .1, 4000).texture; if (u.showSunDisc) u.showSunDisc.value = true; scene.add(sky); scene.environmentIntensity = M[6];
const sun = new SunLight(M[4], M[5]); sun.position.copy(sunDir); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.camera.far = 120; sun.shadow.bias = -.0002; sun.shadow.normalBias = .03; scene.add(sun);
const cv = document.createElement('canvas'); cv.width = cv.height = 512; const x = cv.getContext('2d')!, im = x.createImageData(512, 512); for (let i = 0; i < im.data.length; i += 4) { const v = 58 + Math.random() * 44 + (Math.random() > .985 ? 40 : 0); im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; } x.putImageData(im, 0, 0);
const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3000, 3000); t.anisotropy = 8; const ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshStandardMaterial({ map: t, roughness: .9 })); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

if (q.get('fog') === '1') { const w = '/src/world/fog.ts'; await import(/* @vite-ignore */ w); scene.fog = new THREE.FogExp2(0xc8d2d8, .004); }
const COL = ['#1D3B6F', '#0E6B5C', '#E0A100', '#5B6770', '#7B2D52', '#C9CDD0', '#2F2F33'], CODE = ['VEL', 'ORS', 'KAT', 'MIR', 'DUN', 'SOL', 'BEX'], NUM = [14, 27, 8, 31, 52, 5, 63];
const speed = num('speed', 0), brake = num('brake', 0), steer = num('steer', 0), travel = num('travel', .0);
const mk = (i: number, X: number, Z: number): { m: CarModelEx; v: CarView } => {
  const p = i < 0, m = createCarModel({ colour: p ? '#ffffff' : COL[i], number: p ? 7 : NUM[i], code: p ? 'YOU' : CODE[i], isPlayer: p, quality: (q.get('q') as any) ?? 'high', ghost: q.get('ghost') === '1' });
  if (q.has('lod')) m.forceLod(num('lod', 0) as 0); scene.add(m.root);
  const v: CarView = { id: i + 1, isPlayer: p, pos: new THREE.Vector3(X, 0, Z), yaw: num('yaw', 0), pitch: num('pitch', 0), roll: num('roll', 0), speed, vx: 0, vz: speed, steer, wheelAngle: new Float64Array(4).fill(num('ang', .3)), wheelY: new Float64Array([travel, -travel, travel, -travel]), wheelUse: new Float64Array(4), wheelSurf: new Uint8Array(4), wheelOmega: new Float64Array(4).fill(speed / .33), wheelLoad: new Float64Array(4).fill(2500), rpm: num('rpm', 10900), gear: num('gear', 5), throttle: num('thr', brake ? 0 : .8), brake, latG: num('lat', 0), longG: 0, tow: num('tow', 0), hit: 0 };
  return { m, v };
};
const sel = q.get('car') ?? 'player', list = q.get('grid') === '1' ? Array.from({ length: 8 }, (_, k) => mk(k - 1, (k % 2 ? -3.4 : 0), -k * 5.2)) : [mk(sel === 'player' ? -1 : +sel, 0, 0)];
const c = new PP.EffectComposer(r, { frameBufferType: THREE.HalfFloatType, multisampling: 4 }); c.setSize(W, H); c.addPass(new PP.RenderPass(scene, cam)); const ao = new N8AOPostPass(scene, cam, W, H); Object.assign(ao.configuration, { aoRadius: .8, halfRes: true, intensity: 2.5, gammaCorrection: false, transparencyAware: false }); (ao as any).autoDetectTransparency = false; ao.setQualityMode('Low'); if (q.get('ao') !== '0') c.addPass(ao as any);
c.addPass(new PP.EffectPass(cam, new PP.BloomEffect({ mipmapBlur: true, intensity: .12, luminanceThreshold: 4, luminanceSmoothing: .3 }), new PP.ToneMappingEffect({ mode: PP.ToneMappingMode.ACES_FILMIC }), new PP.VignetteEffect({ offset: .25, darkness: .45 }))); r.toneMappingExposure = num('ex', 1);
type P = [[number, number, number], [number, number, number], number];
const VIEWS: Record<string, P> = { front3q: [[3.6, 1.35, 5.0], [0, .38, .15], 33], rear3q: [[-3.7, 1.5, -4.9], [0, .42, -.15], 33], side: [[7.6, .75, 0], [0, .45, 0], 38], sideR: [[-7.6, .75, 0], [0, .45, 0], 38], chase: [[0, 1.75, -5.4], [0, .85, 3], 58], top: [[0, 7.2, .01], [0, 0, 0], 48], front: [[0, .9, 6.4], [0, .45, 0], 26], rear: [[0, .95, -6.0], [0, .5, 0], 26],
  low: [[2.4, .28, 4.2], [0, .42, .5], 36], wheel: [[2.2, .55, 2.35], [.8, .36, 1.7], 28], rwheel: [[2.5, .6, -1.5], [.76, .36, -1.7], 26], nose: [[1.1, .95, 3.9], [0, .22, 2.4], 32], halo: [[1.5, 1.35, 1.75], [0, .72, .05], 30], pod: [[2.5, 1.0, 1.0], [.2, .45, -.2], 34], tail: [[1.5, 1.0, -3.9], [0, .5, -1.9], 32], cover: [[-2.2, 1.6, -1.6], [0, .65, -.8], 32], driver: [[.55, 1.15, 1.15], [0, .68, .15], 34], under: [[1.9, .22, -3.6], [0, .35, -1.6], 36],
  nosetop: [[0, 1.7, 2.9], [0, .5, 1.3], 24], mirror: [[.5, .85, -.4], [.6, .7, .7], 40], hands: [[0, .80, .02], [0, .56, .42], 60],
  joint: [[1.5, 1.35, -1.3], [.12, .62, -.45], 22], podtop: [[1.6, 2.0, .2], [.45, .55, .1], 22], lip: [[1.7, .85, 1.7], [.45, .47, .55], 26],
  tcam: [[0, 1.08, -.34], [0, .38, 9.6], 72], cockpit: [[COCKPIT_EYE.x, COCKPIT_EYE.y, COCKPIT_EYE.z], [0, COCKPIT_EYE.y - .06 * num('look', 1), 1.2], 74], grid: [[4.4, 1.5, 6.5], [-1.2, .5, -6], 38], tv: [[14, 4, 38], [0, .4, 0], 9] };
const V = VIEWS[q.get('view') ?? 'front3q']; cam.position.set(...V[0]); cam.lookAt(...V[1]); cam.fov = num('fov', V[2]); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
if (['cockpit', 'hands'].includes(q.get('view') ?? '')) list[0].m.setCockpit(true);
const t0 = performance.now(); warmCarGeometry(); const built = performance.now() - t0;
const f: FrameCtx = { dt: 1 / 60, time: 0, camera: cam, views: list.map(l => l.v), player: list[0].v, quality: 'high' };
let live = q.get('spin') === '1';
const frame = (now: number) => { f.time = now / 1000; for (const l of list) { if (live) for (let i = 0; i < 4; i++) l.v.wheelAngle[i] += speed / .33 / 60; l.m.update(l.v, f); } r.info.autoReset = false; r.info.reset(); c.render(); requestAnimationFrame(frame); };
if (brake) for (let i = 0; i < 90; i++) for (const l of list) l.m.update(l.v, f);
await document.fonts.ready; requestAnimationFrame(frame);
(window as any).stats = () => ({ built: Math.round(built), calls: r.info.render.calls, tris: r.info.render.triangles, lods: [0, 1, 2].map(k => { const s = list[0].m; s.forceLod(k as 0); let n = 0; s.root.traverse(o => { const g = (o as THREE.Mesh).geometry; if (g && (o as THREE.Mesh).receiveShadow && g.getIndex()!.count > n * 3) n = g.getIndex()!.count / 3; }); s.forceLod(q.has('lod') ? num('lod', 0) as 0 : null); return n; }) });

// GPU cost of the cars alone: frames drawn back to back, with and without them. Usage: await bench()
(window as any).bench = async () => {
  const gl = r.getContext(), px = new Uint8Array(4), run = () => { for (let i = 0; i < 10; i++) c.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const a = performance.now(); for (let i = 0; i < 90; i++) c.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return +((performance.now() - a) / 90).toFixed(2); };
  const on = run(); for (const l of list) l.m.root.visible = false; const off = run(); for (const l of list) l.m.root.visible = true;
  const a = performance.now(); for (let k = 0; k < 2000; k++) for (const l of list) l.m.update(l.v, f); return { withCars: on, without: off, updateMsPerFrame: +((performance.now() - a) / 2000).toFixed(4) };
};

// GPU objects after creating and disposing cars repeatedly must not grow. Usage: leak()
(window as any).leak = () => {
  const out: string[] = []; for (const l of list) l.m.dispose();
  for (let k = 0; k < 4; k++) { const g = [0, 1, 2].map(i => createCarModel({ colour: COL[i], number: NUM[i], code: CODE[i], isPlayer: i === 0, quality: k % 2 ? 'low' : 'high', ghost: i === 2 })); for (const m of g) { scene.add(m.root); m.update({ ...list[0].v }, f); m.setQuality('medium'); m.setCockpit(true); m.setCockpit(false); } c.render(); for (const m of g) { m.dispose(); m.dispose(); } c.render(); out.push(`${r.info.memory.geometries}g ${r.info.memory.textures}t ${r.info.programs!.length}p`); }
  return out;
};
