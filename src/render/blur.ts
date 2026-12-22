// Motion blur in two steps. VelocityPass writes per-pixel screen velocity and an object id. Every car is an oriented box
// that is reprojected with its OWN motion, so the player's car (and a rival you follow) stays sharp while the world streaks.
// SpeedEffect gathers along that velocity and rejects taps that belong to a different object: no halo, no smear.
import { Effect, BlendFunction, EffectAttribute, Pass } from 'postprocessing';
import { Euler, HalfFloatType, Matrix4, NearestFilter, NoBlending, PerspectiveCamera, Quaternion, ShaderMaterial, Uniform, Vector2, Vector3, Vector4, WebGLRenderTarget, type Texture, type WebGLRenderer } from 'three';
import type { CarView } from '../contracts';

export const MAX_CARS = 8;
const VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }`;

const VEL = /* glsl */ `
precision highp float; precision highp sampler2D;
uniform sampler2D tDepth; uniform mat4 uWorld; uniform mat4 uObj[${MAX_CARS}]; uniform mat4 uBox[${MAX_CARS}];
uniform int uCount; uniform float uShutter; uniform float uAspect; uniform vec2 uTexel; varying vec2 vUv;
void main() {
  float d = texture2D(tDepth, vUv).r;
  vec4 ndc = vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  float id = 0.0; vec4 prev = uWorld * ndc;
  // Nearest depth in a small cross: the car's outline claims the half-covered pixels round it, so its colour never leaks into streaks.
  d = min(d, min(min(texture2D(tDepth, vUv + vec2(uTexel.x, 0.0)).r, texture2D(tDepth, vUv - vec2(uTexel.x, 0.0)).r), min(texture2D(tDepth, vUv + vec2(0.0, uTexel.y)).r, texture2D(tDepth, vUv - vec2(0.0, uTexel.y)).r)));
  ndc.z = d * 2.0 - 1.0;
  if (d < 1.0) for (int i = 0; i < ${MAX_CARS}; i++) {
    if (i >= uCount) break;
    vec4 p = uBox[i] * ndc; vec3 q = p.xyz / p.w;      // box space: inside when |q| < 1
    if (all(lessThan(abs(q), vec3(1.0)))) { id = float(i + 1); prev = uObj[i] * ndc; break; }
  }
  vec2 v = prev.w > 1e-4 ? (vUv - (prev.xy / prev.w * 0.5 + 0.5)) * uShutter : vec2(0.0);
  float len = length(v * vec2(uAspect, 1.0));          // in screen heights
  v *= min(1.0, 0.025 / max(len, 1e-6));
  gl_FragColor = vec4(v, id, 1.0);
}`;

const _e = new Euler(), _q = new Quaternion(), _one = new Vector3(1, 1, 1), _m = new Matrix4(), _p = new Vector3();
/** World matrix of a car from its view. Origin on the ground at mid-wheelbase, +Z forward, +X left. */
export function carMatrix(v: CarView, out: Matrix4): Matrix4 {
  return out.compose(v.pos, _q.setFromEuler(_e.set(v.pitch, v.yaw, v.roll, 'YXZ')), _one);
}
// Box around the whole car, floor 3.5 cm above the road so the asphalt under it still blurs.
const BOX = new Matrix4().makeScale(1.04, 0.60, 2.98).setPosition(0, 0.635, 0);
const BOX_INV = BOX.clone().invert();

const _t = new Matrix4();
export class VelocityPass extends Pass {
  readonly target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
  private mat: ShaderMaterial;
  private cur = Array.from({ length: MAX_CARS }, () => new Matrix4());
  private prev = Array.from({ length: MAX_CARS }, () => new Matrix4());
  private ids = new Int32Array(MAX_CARS).fill(-1);
  private vNow = new Matrix4(); private vWas = new Matrix4(); private prevVP = new Matrix4(); private invVP = new Matrix4();
  private camPos = new Vector3(); private camQ = new Quaternion(); private q = new Quaternion();
  private fresh = true; private count = 0;
  /** Render again with the history of the last frame (photo capture). */
  replay = false;
  /** A panned photograph: metres everything travelled in the last frame, camera included, so the cars stay sharp and the world streaks. */
  pan: { x: number; z: number } | null = null;
  strength = 1;
  /** Exhaust plumes for heat haze: uv x, uv y, radius in screen heights, strength. */
  readonly plumes = Array.from({ length: MAX_CARS }, () => new Vector4());
  constructor(private cam: PerspectiveCamera) {
    super('VelocityPass');
    this.needsSwap = false; this.needsDepthTexture = true;
    this.mat = new ShaderMaterial({
      vertexShader: VERT, fragmentShader: VEL, depthTest: false, depthWrite: false, blending: NoBlending,
      uniforms: { tDepth: { value: null }, uWorld: { value: new Matrix4() }, uObj: { value: Array.from({ length: MAX_CARS }, () => new Matrix4()) },
        uBox: { value: Array.from({ length: MAX_CARS }, () => new Matrix4()) }, uCount: { value: 0 }, uShutter: { value: 0.5 }, uAspect: { value: 1 }, uTexel: { value: new Vector2() } },
    });
    this.fullscreenMaterial = this.mat;
  }
  override setDepthTexture(t: Texture) { this.mat.uniforms.tDepth.value = t; }
  override getDepthTexture() { return this.mat.uniforms.tDepth.value; }
  override setSize(w: number, h: number) { this.target.setSize(w, h); this.mat.uniforms.uAspect.value = w / Math.max(1, h); this.mat.uniforms.uTexel.value.set(1 / w, 1 / h); }
  /** Forget history: the next frame is not blurred. Call on a camera cut. */
  cut() { this.fresh = true; }
  setCars(views: readonly CarView[]) {
    this.count = Math.min(views.length, MAX_CARS);
    for (let i = 0; i < this.count; i++) {
      const v = views[i];
      if (this.ids[i] === v.id) this.prev[i].copy(this.cur[i]); 
      carMatrix(v, this.cur[i]);
      if (this.ids[i] !== v.id) { this.prev[i].copy(this.cur[i]); this.ids[i] = v.id; }
      else { // a reset teleports the car: no streak
        const a = this.cur[i].elements, b = this.prev[i].elements;
        if (Math.hypot(a[12] - b[12], a[14] - b[14]) > 12) this.prev[i].copy(this.cur[i]);
      }
    }
  }
  override render(r: WebGLRenderer, _i: WebGLRenderTarget | null, _o: WebGLRenderTarget | null, dt = 1 / 60) {
    const c = this.cam, u = this.mat.uniforms;
    this.invVP.multiplyMatrices(c.matrixWorld, c.projectionMatrixInverse);
    _p.setFromMatrixPosition(c.matrixWorld); this.q.setFromRotationMatrix(c.matrixWorld);
    if (_p.distanceTo(this.camPos) > 40 || this.q.angleTo(this.camQ) > 0.35) this.fresh = true;   // unannounced cut
    this.camPos.copy(_p); this.camQ.copy(this.q);
    let still = false;
    if (!this.replay) { this.vWas.copy(this.vNow); this.vNow.copy(c.matrixWorldInverse); if (this.fresh) { this.vWas.copy(this.vNow); this.fresh = false; still = true; } }
    if (this.pan) this.prevVP.multiplyMatrices(c.projectionMatrix, _t.makeTranslation(this.pan.x, 0, this.pan.z).premultiply(c.matrixWorldInverse));
    else this.prevVP.multiplyMatrices(c.projectionMatrix, this.vWas);
    u.uWorld.value.multiplyMatrices(this.prevVP, this.invVP);
    // Constant 1/120 s shutter, so a 120 Hz display shows the same streaks as a 60 Hz one.
    u.uShutter.value = this.strength * Math.min(1, 1 / 120 / Math.max(dt, 1 / 240));
    u.uCount.value = this.count;
    for (let i = 0; i < this.count; i++) {
      _m.copy(this.cur[i]).invert().multiply(this.invVP);                         // ndc -> car
      u.uBox.value[i].multiplyMatrices(BOX_INV, _m);
      if (this.pan) _t.makeTranslation(-this.pan.x, 0, -this.pan.z).multiply(this.cur[i]);
      u.uObj.value[i].multiplyMatrices(this.prevVP, this.pan ? _t : still ? this.cur[i] : this.prev[i]).multiply(_m);
      _p.set(0, 0.42, -3.3).applyMatrix4(this.cur[i]).applyMatrix4(c.matrixWorldInverse);
      const z = -_p.z, pl = this.plumes[i];
      if (z < 2 || z > 90) pl.w = 0;
      else { _p.applyMatrix4(c.projectionMatrix); pl.set(_p.x * 0.5 + 0.5, _p.y * 0.5 + 0.5, 0.9 / (z * 2 * Math.tan(c.fov * Math.PI / 360)), Math.min(1, Math.max(0, (z - 7) / 6))); }
    }
    for (let i = this.count; i < MAX_CARS; i++) this.plumes[i].w = 0;
    r.setRenderTarget(this.target); r.render(this.scene, this.camera);
  }
  override dispose() { super.dispose(); this.target.dispose(); this.mat.dispose(); }
}

const SPEED = /* glsl */ `
uniform sampler2D tVel; uniform float uTime; uniform float uHaze; uniform vec4 uPlume[${MAX_CARS}]; uniform vec4 uHorizon;
float spdHash(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  vec2 at = uv; vec4 vel = texture2D(tVel, uv);
  if (uHaze > 0.0 && vel.z < 0.5) {
    float dist = cameraNear * cameraFar / (cameraFar - depth * (cameraFar - cameraNear));
    // shimmer band: far pixels within about one degree above and below the horizon line
    float h = dot(uv - uHorizon.xy, uHorizon.zw);
    float m = 0.8 * smoothstep(140.0, 420.0, dist) * smoothstep(-0.05, -0.012, h) * smoothstep(0.03, 0.006, h);
    for (int i = 0; i < ${MAX_CARS}; i++) {
      vec4 p = uPlume[i]; if (p.w <= 0.0) continue;
      vec2 q = (uv - p.xy) * vec2(aspect, 1.0) / p.z; q.y -= 0.45;
      m += p.w * 0.9 * smoothstep(1.0, 0.25, length(q * vec2(0.9, 0.7)));
    }
    float a = uTime * 7.0;
    vec2 w = vec2(sin(uv.y * 410.0 - a * 1.7 + sin(uv.x * 160.0 + a)), cos(uv.y * 290.0 - a * 2.3 + sin(uv.x * 210.0 - a * 0.7)));
    at += w * min(m, 1.0) * uHaze * vec2(1.5, 1.9) * texelSize;
    if (texture2D(tVel, at).z > 0.5) at = uv;
  }
  vec3 c0 = texture2D(inputBuffer, at).rgb;
  vec2 v = vel.xy;
  if (dot(v * resolution, v * resolution) < 0.36) { outputColor = vec4(c0, 1.0); return; }
  float j = spdHash(uv * resolution) - 0.5;
  vec3 sum = c0; float w = 1.0;
  for (int i = 0; i < 8; i++) {
    vec2 p = at + v * ((float(i) + 0.5 + j) / 8.0 - 0.5);
    float ok = step(abs(texture2D(tVel, p).z - vel.z), 0.5) * step(0.0, p.x) * step(p.x, 1.0) * step(0.0, p.y) * step(p.y, 1.0);
    sum += min(texture2D(inputBuffer, p).rgb, vec3(24.0)) * ok; w += ok;
  }
  outputColor = vec4(sum / w, 1.0);
}`;

export class SpeedEffect extends Effect {
  haze = 0; time = 0;
  private f = new Vector3();
  constructor(private vel: VelocityPass, private cam: PerspectiveCamera) {
    super('SpeedEffect', SPEED, {
      blendFunction: BlendFunction.SRC, attributes: EffectAttribute.CONVOLUTION | EffectAttribute.DEPTH,
      uniforms: new Map<string, Uniform>([['tVel', new Uniform(vel.target.texture)], ['uTime', new Uniform(0)], ['uHaze', new Uniform(0)],
        ['uPlume', new Uniform(vel.plumes)], ['uHorizon', new Uniform(new Vector4(0, 0, 0, 1))]]),
    });
  }
  override update(_r: WebGLRenderer, _i: WebGLRenderTarget, dt = 0) {
    this.time = (this.time + dt) % 1000;
    this.uniforms.get('uTime')!.value = this.time; this.uniforms.get('uHaze')!.value = this.haze;
    // horizon line in uv: a point on it and its screen-space normal
    const e = this.cam.matrixWorld.elements, h = this.uniforms.get('uHorizon')!.value as Vector4;
    this.f.set(-e[8], 0, -e[10]).normalize().multiplyScalar(1000).add(_p.setFromMatrixPosition(this.cam.matrixWorld)).project(this.cam);
    const l = Math.hypot(e[1], e[5]) || 1;                                         // world up seen in camera axes
    h.set(this.f.x * 0.5 + 0.5, this.f.y * 0.5 + 0.5, (e[1] / l) * this.cam.aspect, e[5] / l);
  }
}
export { VERT as FULL_VERT };
