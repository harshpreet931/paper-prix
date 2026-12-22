// Final look: ACES filmic, grade, vignette, grain. One effect, so its exact inverse is known:
// the paper pass uses that inverse to show the sheet with the very same sRGB values as the 2D canvas.
import { Effect, BlendFunction } from 'postprocessing';
import { Uniform, type WebGLRenderer } from 'three';

/** three.js's ACES filmic fit and its exact inverse (valid for display values below 1). */
export const ACES_GLSL = /* glsl */ `
const mat3 ACES_IN = mat3(0.59719,0.07600,0.02840, 0.35458,0.90834,0.13383, 0.04823,0.01566,0.83777);
const mat3 ACES_OUT = mat3(1.60475,-0.10208,-0.00327, -0.53108,1.10813,-0.07276, -0.07367,-0.00605,1.07602);
vec3 acesFwd(vec3 c, float exposure) {
  vec3 v = ACES_IN * (c * exposure / 0.6);
  v = (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
  return clamp(ACES_OUT * v, 0.0, 1.0);
}
vec3 acesInv(vec3 c, float exposure) {
  vec3 y = clamp(inverse(ACES_OUT) * c, 0.0, 0.985);
  vec3 A = 1.0 - 0.983729 * y, B = 0.0245786 - 0.4329510 * y, C = -0.000090537 - 0.238081 * y;
  vec3 v = (-B + sqrt(max(B * B - 4.0 * A * C, 0.0))) / (2.0 * A);
  return max(inverse(ACES_IN) * v, 0.0) * 0.6 / exposure;
}`;

const frag = /* glsl */ `
uniform float uExposure; uniform float uLook; uniform float uSeed;
${ACES_GLSL.replace(/acesInv[\s\S]*$/, 'unusedInv(vec3 c, float e) { return c; }')}
float filmHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = acesFwd(max(inputColor.rgb, 0.0), uExposure);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 g = mix(vec3(l), c, 1.05);
  g *= mix(vec3(0.985, 1.0, 1.022), vec3(1.014, 1.0, 0.972), smoothstep(0.02, 0.65, l));
  g += vec3(0.0010, 0.0014, 0.0026) * pow(1.0 - l, 6.0);
  g *= mix(1.0, smoothstep(0.8, 0.2, distance(uv, vec2(0.5)) * 0.70), 0.72);
  vec2 px = floor(uv * resolution);
  float n = filmHash(px + uSeed) + filmHash(px * 1.37 + uSeed * 1.7 + 19.0) - 1.0;
  vec3 s = sqrt(max(g, 0.0));
  s += n * (0.007 + 0.022 * s * (1.0 - s) * 2.0);
  g = s * s;
  outputColor = vec4(mix(c, clamp(g, 0.0, 1.0), uLook), 1.0);
}`;

export class FilmEffect extends Effect {
  private r: WebGLRenderer | null = null;
  private tick = 0;
  /** 0 = tone curve only (needed for a pixel-exact sheet), 1 = the full look. */
  look = 1;
  constructor() {
    super('FilmEffect', frag, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map<string, Uniform>([['uExposure', new Uniform(1)], ['uLook', new Uniform(1)], ['uSeed', new Uniform(0)]]),
    });
  }
  override initialize(r: WebGLRenderer) { this.r = r; }
  override update() {
    this.uniforms.get('uExposure')!.value = this.r?.toneMappingExposure ?? 1;
    this.uniforms.get('uLook')!.value = this.look;
    this.tick = (this.tick + 1) % 61;
    this.uniforms.get('uSeed')!.value = this.tick * 7.31;
  }
}
