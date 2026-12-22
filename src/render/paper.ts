// The sheet, laid over the 3D world in screen space. Each pixel finds its spot on the ground (from depth), looks up the
// drawing there, and shows paper, then a pencil rendering of the world, then the world itself. Because the lookup is in world
// space, the drawn line and the road are the same thing. At drape = 0 the lookup is the flat sheet plane, exact to the pixel.
import { Pass } from 'postprocessing';
import { CanvasTexture, Color, LinearFilter, LinearMipmapLinearFilter, NoBlending, PerspectiveCamera, SRGBColorSpace, ShaderMaterial, Vector2, Vector3, Vector4, type DataTexture, type Texture, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import type { SheetMap } from '../contracts';
import { ACES_GLSL } from './film';
import { FULL_VERT } from './blur';
import { paperNoise } from './noise';
import type { TrackField } from './field';

const FRAG = /* glsl */ `
precision highp float; precision highp sampler2D;
uniform sampler2D tScene, tDepth, tSheet, tField, tNoise;
uniform vec3 uCam, uR0, uRX, uRY, uPaper, uSun; uniform vec4 uSheet, uFieldRect, uFlatRect; uniform vec2 uNearFar, uTexel, uGrid, uGridO;
uniform float uPaperY, uExposure, uReveal, uSpread, uDrape, uShade, uFlat, uScale, uLift, uEarly, uReach, uLen;
varying vec2 vUv;
${ACES_GLSL}
const mat2 TWIST = mat2(0.8, 0.6, -0.6, 0.8);   // turns each noise layer, so the tiles never line up
float viewZ(vec2 uv) { float d = texture2D(tDepth, uv).r; return d >= 1.0 ? -1.0 : uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)); }
vec3 rayAt(vec2 uv) { return uR0 + uRX * uv.x + uRY * uv.y; }
vec2 onPlane(vec3 r) { return uCam.xz + r.xz * ((uPaperY - uCam.y) / min(r.y, -1e-3)); }
vec3 posAt(vec2 uv) { float z = viewZ(uv); vec3 r = rayAt(uv); if (z < 0.0) { vec2 p = onPlane(r); return vec3(p.x, uPaperY, p.y); } return uCam + r * z; }
vec3 field(vec2 xz) {
  vec2 q = (xz - uFieldRect.xy) / uFieldRect.zw, c = clamp(q, 0.0, 1.0); vec3 f = texture2D(tField, c).xyz;
  f.y += length((q - c) * uFieldRect.zw); if (f.y < 14.0) f.y = abs(f.z); return f;
}
float gridLine(vec2 p, float stepU, vec2 w) { vec2 g = abs(fract(p / stepU + 0.5) - 0.5) * stepU; vec2 a = 1.0 - smoothstep(vec2(0.0), w, g); return max(a.x, a.y); }
// Paper colour in display-linear light.
vec3 sheet(vec2 xz, vec2 dx, vec2 dy, out float grid) {
  vec2 uv = (xz - uSheet.xy) / uSheet.zw, px = (xz - uGridO) / uGrid.x;                           // sheet units: the grid is printed every 16 and 80
  vec2 w = max((abs(dx) + abs(dy)) / uGrid.x, vec2(0.6)), wf = clamp(1.6 / w, 0.0, 1.0);
  float g1 = gridLine(px, 16.0, w) * min(wf.x, wf.y), g2 = gridLine(px, 80.0, w) * min(wf.x, wf.y);
  grid = max(g1 * 0.5, g2);
  vec3 c = textureGrad(tSheet, uv, dx / uSheet.zw, dy / uSheet.zw).rgb;
  vec2 o = max(max(-uv, uv - 1.0), 0.0); float outside = smoothstep(0.0, 0.004, max(o.x, o.y));
  if (outside > 0.0) {
    vec3 p = uPaper * (1.0 + (texture2D(tNoise, px / 256.0).g - 0.5) * 0.07);
    c = mix(c, p * (1.0 - vec3(0.42, 0.24, 0.12) * (g1 * 0.13 + g2 * 0.30) * uGrid.y), outside);
  }
  return c;
}
void main() {
  vec3 scene = texture2D(tScene, vUv).rgb, ray = rayAt(vUv);
  if (uFlat > 0.0) {                                                                      // reduced motion: plain crossfade
    vec2 q = (vUv - uFlatRect.xy) * uFlatRect.zw; vec3 c = textureGrad(tSheet, q, dFdx(q), dFdy(q)).rgb;
    if (any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0)))) c = uPaper;
    gl_FragColor = vec4(acesInv(mix(acesFwd(scene, uExposure), c, uFlat), uExposure), 1.0); return;
  }
  float z = viewZ(vUv); bool sky = z < 0.0;
  if (sky && ray.y > -0.004) { gl_FragColor = vec4(scene, 1.0); return; }
  vec2 plane = onPlane(ray), dx = onPlane(rayAt(vUv + vec2(uTexel.x, 0.0))) - plane, dy = onPlane(rayAt(vUv + vec2(0.0, uTexel.y))) - plane;
  vec3 wp = sky ? vec3(plane.x, uPaperY, plane.y) : uCam + ray * z;
  // Folding starts beside the road and reaches the hills only once the lap has closed, or the far ground would show the seam at the start line.
  float fold = 1.0 - smoothstep(uReach * 0.45, uReach, field(plane).y);
  fold = max(fold, smoothstep(3000.0, 5000.0, uReach));   // rays above the horizon never meet the sheet plane: from here on only the real ground counts
  vec2 xz = mix(plane, wp.xz, uDrape * fold);
  float grid; vec3 paper = sheet(xz, dx, dy, grid);
  if (uReveal <= 0.0) { gl_FragColor = vec4(acesInv(paper, uExposure), 1.0); return; }

  vec3 f = field(xz); float s = f.x, d = f.y, foot = max(length(dx), length(dy));
  float behind = uReveal - s;
  // Broad ragged front whose grain follows the picture scale, so it reads the same from 2 km up and from 50 m up.
  float n = texture2D(tNoise, xz / (uScale * 900.0)).r * 0.55 + texture2D(tNoise, TWIST * xz / (uScale * 310.0) + 0.37).r * 0.30 + texture2D(tNoise, TWIST * TWIST * xz / (uScale * 74.0)).r * 0.15 - 0.5;
  float tooth = texture2D(tNoise, xz / (uScale * 6.0)).g - 0.5;

  // 1. The road opens out of the pencil line behind the tip, kerbs a moment later.
  float open = smoothstep(0.0, 260.0, behind) * 7.6 + smoothstep(160.0, 420.0, behind) * 2.6;
  float road = behind <= 0.0 ? 0.0 : 1.0 - smoothstep(open - 0.6 * foot, open + 0.6 * foot, d + tooth * 1.2);
  // 2. Then the ground changes along a front spreading from the road. Grid lines hold on longest.
  float front = uSpread * (1.0 + n * 0.55) - d + n * uScale * 150.0 + tooth * uScale * 5.0;
  float band = uScale * 18.0 + uSpread * 0.075;
  // No hard edge behind the moving tip or across the start line. The limit goes everywhere at once when the lap has closed.
  float closed = smoothstep(0.0, 400.0, uReveal - uLen);
  front = min(front, min(behind, s) * 0.35 - band * 0.5 + closed * closed * 1e5);
  if (uSpread <= 0.0 || behind < 0.0) front = -band;
  float pencil = smoothstep(0.0, band * 0.8, front + tooth * band * 0.8);
  float real = smoothstep(band * 1.9, band * 3.0, front + tooth * band * 1.5 - grid * band * 1.1);
  real = max(max(real, road), sky ? 1.0 - uEarly : 0.0);                                     // past the edge of the land the sheet leaves with the paper-white sky

  vec3 seen = acesFwd(scene, uExposure); float lum = dot(seen, vec3(0.2126, 0.7152, 0.0722));
  seen = mix(seen, seen * seen * 1.5, road * uEarly);                                         // asphalt keeps the weight of graphite while the light is still paper-white
  // Relief: the sheet folds over the rising ground. Best-side differences keep edges clean.
  float shade = 1.0;
  if (uShade > 0.0 && !sky) {
    vec3 px1 = posAt(vUv + vec2(uTexel.x, 0.0)) - wp, px0 = wp - posAt(vUv - vec2(uTexel.x, 0.0));
    vec3 py1 = posAt(vUv + vec2(0.0, uTexel.y)) - wp, py0 = wp - posAt(vUv - vec2(0.0, uTexel.y));
    vec3 ax = dot(px1, px1) < dot(px0, px0) ? px1 : px0, ay = dot(py1, py1) < dot(py0, py0) ? py1 : py0;
    vec3 N = normalize(cross(ax, ay)); if (N.y < 0.0) N = -N;
    float l = dot(N, uSun) / uSun.y;
    float grown = max(smoothstep(30.0, 420.0, min(behind, s)), closed);                       // the steep front of the rising ground itself is not relief
    shade = mix(1.0, clamp(0.35 + 0.65 * l, 0.42, 1.10), uShade * fold * grown);
  }
  // Soft shadow the lifted road throws on the paper.
  vec3 fs = field(xz + uSun.xz * uLift);
  float thrown = (1.0 - smoothstep(5.0, 5.0 + max(uLift * 0.8, foot * 2.0), fs.y)) * smoothstep(20.0, 320.0, uReveal - fs.x);
  shade *= 1.0 - 0.34 * thrown * step(0.01, uLift);

  vec3 page = paper * shade;
  // Pencil rendering of the world: tone built from hatching with the paper's tooth.
  float hatch = texture2D(tNoise, vec2(xz.x + xz.y * 0.35, xz.y) / (uScale * 70.0)).b;
  float dark = clamp(1.15 - sqrt(lum) * 1.7, 0.0, 1.0);
  float ink = smoothstep(hatch - 0.16, hatch + 0.24, dark * 1.12) * (0.86 + tooth * 0.6);
  vec3 drawn = page * mix(vec3(1.0), vec3(0.26, 0.27, 0.29), clamp(ink, 0.0, 0.92));
  vec3 col = mix(page, drawn, pencil);
  col = mix(col, seen, real);
  gl_FragColor = vec4(mix(acesInv(col, uExposure), scene, smoothstep(0.92, 1.0, real) * (1.0 - uEarly)), 1.0);
}`;

/** What the 2D sheet hands over. The sheet module's `Handover` fits as it is. */
export interface SheetPlane {
  /** Paper, grid and pencil exactly as shown on screen, no text. */
  canvas: HTMLCanvasElement | OffscreenCanvas;
  /** Where that canvas sits, in CSS pixels relative to the 3D canvas's top left. */
  rect: { x: number; y: number; width: number; height: number };
  /** Inside the rect, CSS px = o + sheet units * scale. With track.sheet this places the drawing in the world. */
  scale: number; ox: number; oy: number;
  /** Set false if the sheet shows no printed grid (prefers-contrast: more). */
  grid?: boolean;
}

export class PaperPass extends Pass {
  private mat: ShaderMaterial; private noise: DataTexture; private sheetTex: CanvasTexture | null = null; private field: TrackField | null = null;
  constructor(private cam: PerspectiveCamera) {
    super('PaperPass');
    this.needsDepthTexture = true; this.needsSwap = true; this.enabled = false; this.noise = paperNoise();
    const v = (value: unknown) => ({ value });
    this.mat = new ShaderMaterial({
      vertexShader: FULL_VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false, blending: NoBlending,
      uniforms: { tScene: v(null), tDepth: v(null), tSheet: v(null), tField: v(null), tNoise: v(this.noise), uCam: v(new Vector3()), uR0: v(new Vector3()), uRX: v(new Vector3()), uRY: v(new Vector3()),
        uPaper: v(new Color('#F1F2EE')), uSun: v(new Vector3(0.5, 0.6, 0.3).normalize()), uSheet: v(new Vector4(0, 0, 1, 1)), uFieldRect: v(new Vector4(0, 0, 1, 1)), uFlatRect: v(new Vector4(0, 0, 1, 1)),
        uNearFar: v(new Vector2()), uTexel: v(new Vector2()), uGrid: v(new Vector2(1, 1)), uGridO: v(new Vector2()), uPaperY: v(0), uExposure: v(1), uReveal: v(0), uSpread: v(0), uDrape: v(0), uShade: v(0), uFlat: v(0), uScale: v(1), uLift: v(0), uEarly: v(0), uReach: v(1e5), uLen: v(1) },
    });
    this.fullscreenMaterial = this.mat;
  }
  get u() { return this.mat.uniforms; }
  setSheet(p: SheetPlane, world: { x: number; z: number; w: number; h: number }, map: SheetMap, view: { w: number; h: number }, r: WebGLRenderer) {
    this.sheetTex?.dispose();
    const t = this.sheetTex = new CanvasTexture(p.canvas as HTMLCanvasElement);
    t.flipY = false; t.colorSpace = SRGBColorSpace; t.generateMipmaps = true; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.anisotropy = r.capabilities.getMaxAnisotropy();
    r.initTexture(t);
    this.u.tSheet.value = t; this.u.uSheet.value.set(world.x, world.z, world.w, world.h);
    this.u.uGrid.value.set(map.mPerUnit, p.grid === false ? 0 : 1); this.u.uGridO.value.set(-map.cx * map.mPerUnit, -map.cy * map.mPerUnit);
    // screen uv (origin bottom left) -> canvas uv (origin top left)
    this.u.uFlatRect.value.set(p.rect.x / view.w, 1 - p.rect.y / view.h, view.w / p.rect.width, -view.h / p.rect.height);
  }
  /** Gets the shader, the noise and the field on to the GPU before the sheet itself exists. Draw one frame with the pass enabled afterwards. */
  prime(f: TrackField) {
    this.setField(f); if (this.u.tSheet.value) return;
    const c = document.createElement('canvas'); c.width = c.height = 1; this.sheetTex = new CanvasTexture(c); this.sheetTex.flipY = false; this.sheetTex.colorSpace = SRGBColorSpace; this.u.tSheet.value = this.sheetTex;
  }
  /** The caller keeps the field's data; only its GPU copy is freed here. */
  setField(f: TrackField) { if (this.field !== f) this.field?.tex.dispose(); this.field = f; this.u.tField.value = f.tex; this.u.uFieldRect.value.set(f.x0, f.z0, f.w, f.h); }
  /** Drop the big textures once the reveal is over. */
  release() { this.sheetTex?.dispose(); this.field?.tex.dispose(); this.sheetTex = null; this.field = null; this.u.tSheet.value = this.u.tField.value = null; this.enabled = false; }
  override setDepthTexture(t: Texture) { this.u.tDepth.value = t; }
  override getDepthTexture() { return this.u.tDepth.value; }
  override setSize(w: number, h: number) { this.u.uTexel.value.set(1 / w, 1 / h); }
  override render(r: WebGLRenderer, input: WebGLRenderTarget, output: WebGLRenderTarget | null) {
    const c = this.cam, u = this.u, e = c.matrixWorld.elements, ty = Math.tan(c.fov * Math.PI / 360) / c.zoom, tx = ty * c.aspect;
    u.tScene.value = input.texture; u.uExposure.value = r.toneMappingExposure; u.uNearFar.value.set(c.near, c.far);
    u.uCam.value.setFromMatrixPosition(c.matrixWorld);
    u.uRX.value.set(e[0], e[1], e[2]).multiplyScalar(2 * tx); u.uRY.value.set(e[4], e[5], e[6]).multiplyScalar(2 * ty);
    u.uR0.value.set(-e[8], -e[9], -e[10]).addScaledVector(u.uRX.value, -0.5).addScaledVector(u.uRY.value, -0.5);
    r.setRenderTarget(this.renderToScreen ? null : output); r.render(this.scene, this.camera);
  }
  override dispose() { super.dispose(); this.release(); this.noise.dispose(); this.mat.dispose(); }
}
