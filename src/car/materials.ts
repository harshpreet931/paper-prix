// One physical material draws the whole car. Per-vertex `aInfo` picks the surface kind and the moving group; livery zones are
// analytic in car space (sharp at any distance), panel gaps and decals come from a shared atlas, numbers from a small per-car texture.
import { Color, DoubleSide, MeshDepthMaterial, MeshPhysicalMaterial, MeshStandardMaterial, RGBADepthPacking, ShaderMaterial, Vector4, type Texture } from 'three';
import { HEAD, STEER, WHEELS } from './body.ts';
import { ATLAS } from './livery.ts';
import { K } from './kit.ts';

export interface CarUniforms {
  uHub: { value: Vector4[] };      // per wheel: travel (m), steer (rad), spin (rad), brake heat 0..1
  uBlur: { value: Vector4 };       // spoke blur 0..1 per wheel
  uPose: { value: Vector4 };       // steering wheel angle, head lean, head yaw, head hidden
  uLight: { value: number };       // rain light 0..1
  uC0: { value: Color }; uC1: { value: Color }; uInk0: { value: Color }; uInk1: { value: Color }; uTcam: { value: Color };
  uPat: { value: number }; uAtlas: { value: Texture | null }; uNum: { value: Texture | null }; uTyre: { value: Texture | null };
}
export const createUniforms = (): CarUniforms => ({
  uHub: { value: [0, 1, 2, 3].map(() => new Vector4()) }, uBlur: { value: new Vector4() }, uPose: { value: new Vector4() }, uLight: { value: 0 },
  uC0: { value: new Color() }, uC1: { value: new Color() }, uInk0: { value: new Color() }, uInk1: { value: new Color() }, uTcam: { value: new Color() },
  uPat: { value: 0 }, uAtlas: { value: null }, uNum: { value: null }, uTyre: { value: null },
});

const f = (x: number) => { const s = String(+x.toFixed(6)); return /[.e]/.test(s) ? s : s + '.0'; };
const v3 = (p: number[]) => `vec3(${f(p[1])},${f(p[2])},${f(1.7 - p[0])})`;
const F = WHEELS.f, Rr = WHEELS.r;
const DEFORM = /* glsl */ `
attribute vec4 aInfo;
uniform vec4 uHub[4]; uniform vec4 uPose;
const vec3 HUBC[4] = vec3[4](${v3([F.x, F.y, F.r])}, ${v3([F.x, -F.y, F.r])}, ${v3([Rr.x, Rr.y, Rr.r])}, ${v3([Rr.x, -Rr.y, Rr.r])});
const vec2 HUBK[4] = vec2[4](vec2(${f(F.camber)},${f(F.r)}), vec2(${f(-F.camber)},${f(F.r)}), vec2(${f(Rr.camber)},${f(Rr.r)}), vec2(${f(-Rr.camber)},${f(Rr.r)}));
vec2 cRot(vec2 p, float a) { float s = sin(a), c = cos(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
void carDeform(inout vec3 p, inout vec3 n) {
  int h = int(aInfo.z + 0.5); if (h == 0) return;
  vec3 p0 = p, n0 = n;
  if (h < 9) {
    int w = h < 5 ? h - 1 : h - 5; vec4 u = uHub[w]; vec3 c = HUBC[w]; p -= c;
    if (h < 5) { p.yz = cRot(p.yz, u.z); n.yz = cRot(n.yz, u.z); }
    p.xy = cRot(p.xy, HUBK[w].x); n.xy = cRot(n.xy, HUBK[w].x);
    p.zx = cRot(p.zx, u.y); n.zx = cRot(n.zx, u.y);
    if (h < 5 && int(aInfo.x + 0.5) == ${K.TYRE}) { float fl = 0.010 - HUBK[w].y, sq = max(0.0, fl - p.y); p.y += sq; p.x += sign(p.x) * sq * 0.5; } // contact patch and sidewall bulge
    p += c; p.y += u.x;
  } else if (h == 9) {
    vec3 c = ${v3(STEER.c)}, a = vec3(0.0, ${f(Math.sin(STEER.tilt))}, ${f(-Math.cos(STEER.tilt))}); float s = sin(uPose.x), k = cos(uPose.x); p -= c;
    p = p * k + cross(a, p) * s + a * dot(a, p) * (1.0 - k) + c; n = n * k + cross(a, n) * s + a * dot(a, n) * (1.0 - k);
  } else {
    vec3 c = ${v3([HEAD.c[0] + 0.02, 0, HEAD.c[2] - 0.13])}; p -= c; p.zx = cRot(p.zx, uPose.z); n.zx = cRot(n.zx, uPose.z); p.xy = cRot(p.xy, uPose.y); n.xy = cRot(n.xy, uPose.y); p = p * (1.0 - uPose.w) + c;
  }
  p = mix(p0, p, aInfo.w); n = normalize(mix(n0, n, aInfo.w));
}
`;

/** kind -> roughness, metalness, clearcoat, clearcoat roughness */
const T: Record<number, [number, number, number, number, string]> = {
  [K.PAINT]: [.38, 0, 1, .035, '#ffffff'], [K.CARBON]: [.50, 0, .60, .13, '#0f1013'], [K.FLOOR]: [.62, 0, .22, .34, '#0d0e10'], [K.BLACK]: [.92, 0, 0, .5, '#050506'],
  [K.METAL]: [.34, 1, 0, .4, '#8d9095'], [K.SUIT]: [.93, 0, 0, .5, '#1a1c21'], [K.TCAM]: [.45, 0, .6, .1, '#ffffff'], [K.VISOR]: [.10, .75, 1, .03, '#12141c'],
  [K.MIRROR]: [.045, .82, 0, .1, '#aeb6bd'], [K.LIGHT]: [.25, 0, 1, .05, '#3a0505'], [K.HELMET]: [.35, 0, 1, .03, '#ffffff'], [K.TYRE]: [.82, 0, 0, .5, '#17171a'],
  [K.RIM]: [.38, .9, .25, .2, '#1b1c1f'], [K.SPOKE]: [.36, .9, .3, .2, '#26272b'], [K.DISC]: [.55, .25, 0, .5, '#26262a'], [K.WING]: [.38, 0, 1, .035, '#ffffff'],
  [K.GLOVE]: [.9, 0, 0, .5, '#22252b'], [K.NUT]: [.30, 1, 0, .4, '#b9bcc2'], [K.TRIM]: [.72, 0, 0, .5, '#0a0a0c'], [K.HOT]: [.36, 1, 0, .4, '#8a7a70'],
  [K.FWING]: [.38, 0, 1, .035, '#ffffff'], [K.BUTTON]: [.45, 0, .3, .2, '#ffffff'], [K.PAD]: [.88, 0, 0, .5, '#1c1e23'], [K.CALIPER]: [.36, .85, .4, .2, '#4a4d53'], [K.WHEELBODY]: [.5, .5, .2, .3, '#1a1b1e'],
};
const NK = Object.keys(K).length;
const kArr = Array.from({ length: NK }, (_, i) => T[i]);
const TABLE = `const vec4 KM[${NK}] = vec4[${NK}](${kArr.map(k => `vec4(${k.slice(0, 4).map(x => f(x as number)).join(',')})`).join(',')});
const vec3 KC[${NK}] = vec3[${NK}](${kArr.map(k => { const c = new Color(k[4]); return `vec3(${f(c.r)},${f(c.g)},${f(c.b)})`; }).join(',')});`;

const FRAG_HEAD = /* glsl */ `
varying vec3 vRest; varying vec3 vRestN; varying vec2 vCarUv; varying vec4 vInfo;
uniform vec4 uHub[4]; uniform vec4 uBlur; uniform float uLight; uniform vec3 uC0, uC1, uInk0, uInk1, uTcam; uniform int uPat; uniform sampler2D uAtlas, uNum, uTyre;
uniform highp mat3 normalMatrix;
${TABLE}
float carCoat, carCoatR, carAO; vec3 carDN, carCN, carEm;
float aa(float d) { return clamp(d / max(fwidth(d), 1e-5) + 0.5, 0.0, 1.0); }
float h31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 p) { vec3 i = floor(p), u = fract(p); u = u * u * (3.0 - 2.0 * u);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), u.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), u.x), u.y), mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), u.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), u.x), u.y), u.z); }
// 2x2 twill: returns (tilt across, tilt along, brightness)
vec3 twill(vec2 p) {
  p /= 0.0034; vec2 fw = fwidth(p); float fade = 1.0 - smoothstep(0.35, 1.1, max(fw.x, fw.y)); if (fade <= 0.0) return vec3(0.0);
  vec2 c = floor(p), u = fract(p) - 0.5; bool warp = mod(c.x + c.y, 4.0) < 2.0;
  return vec3(warp ? u.x * 0.9 : 0.10, warp ? 0.10 : u.y * 0.9, warp ? 0.55 : -0.35) * fade;
}
vec3 atlasAt(vec2 m, vec2 dx, vec2 dy) { const vec2 S = vec2(${f(ATLAS.w)}, ${f(ATLAS.h)}); return textureGrad(uAtlas, vec2(m.x / S.x, 1.0 - m.y / S.y), dx / S, -dy / S).rgb; }
// analytic livery. x = metres behind the front axle, y left, z up. Returns colour; w = carbon amount. band = ink switch
vec4 livery(vec3 r, out float band) {
  float c = r.x + 0.62 * r.z, a = 0.0; vec3 col = uC0;
  float yy = abs(r.y);
  if (uPat == 0) { a = aa(c - 2.36) * aa(2.80 - c); band = a; col = mix(col, uC1, a); a = aa(c - 2.86) * aa(2.885 - c); col = mix(col, uC1, a); }
  else if (uPat == 1) { band = aa(0.055 - yy) * aa(r.z - 0.3); col = mix(col, uC1, band); a = aa(c - 2.98) * aa(3.05 - c); col = mix(col, uC1, a); band = max(band, a); }
  else if (uPat == 2) { band = aa(c - 2.74); col = mix(col, uC1, band); a = aa(c - 2.68) * aa(2.70 - c); col = mix(col, uC1, a); }
  else { band = aa(-0.52 - r.x + 0.8 * yy); col = mix(col, uC1, band); a = aa(0.020 - abs(r.z - 0.560 + 0.16 * (r.x - 1.5))) * aa(r.x - 1.40); col = mix(col, uC1, a); band = max(band, a); }
  float line = mix(0.0, 0.215, smoothstep(-0.35, 0.75, r.x)); line = mix(line, 0.262, smoothstep(0.9, 1.35, r.x)); line = mix(line, 0.205, smoothstep(1.4, 2.2, r.x)); line = mix(line, 0.30, smoothstep(2.35, 3.05, r.x)); line = mix(line, 0.62, smoothstep(3.05, 3.55, r.x));
  float carb = aa(line - r.z); if (uPat != 0) { float e = aa(line + 0.012 - r.z) - carb; col = mix(col, uC1, e); }
  return vec4(col, carb);
}
`;
const FRAG_BODY = /* glsl */ `
int kd = int(vInfo.x + 0.5), hubI = int(vInfo.z + 0.5); vec4 km = KM[kd]; vec3 kc = KC[kd];
vec3 rp = vec3(1.7 - vRest.z, vRest.x, vRest.y); vec3 rn = normalize(vRestN);
carCoat = km.z; carCoatR = km.w; carAO = vInfo.y; carDN = vec3(0.0); carCN = vec3(0.0); carEm = vec3(0.0);
float carRough = km.x, carMetal = km.y, twillK = 0.0;
if (kd == ${K.CARBON} || kd == ${K.FLOOR}) twillK = kd == ${K.CARBON} ? 1.0 : 0.6;
else if (kd == ${K.PAINT}) {
  float band; vec4 L = livery(rp, band); kc = L.rgb; twillK = L.w;
  vec2 dsx = dFdx(rp.xz), dsy = dFdy(rp.xz), dtx = dFdx(rp.xy), dty = dFdy(rp.xy); float sg = rp.y > 0.0 ? 1.0 : -1.0;
  vec2 sm = vec2(sg > 0.0 ? rp.x + 1.25 : 4.15 - rp.x, (sg > 0.0 ? 1.0 : 2.0) - rp.z), tm = vec2(rp.x + 1.25, 2.75 + rp.y);
  float wt = rn.y > 0.0 ? smoothstep(0.60, 0.74, rn.y) : 0.0; vec2 fs = vec2(sg, -1.0);
  vec3 A = mix(atlasAt(sm, dsx * fs, dsy * fs), atlasAt(tm, dtx, dty), wt);
#ifdef CAR_DETAIL
  { const float e = 0.0011; float s0 = atlasAt(sm, dsx * fs, dsy * fs).r, t0 = atlasAt(tm, dtx, dty).r;
    float sx = (atlasAt(sm + vec2(e * sg, 0.0), dsx * fs, dsy * fs).r - s0), sz = (atlasAt(sm - vec2(0.0, e), dsx * fs, dsy * fs).r - s0), tx = (atlasAt(tm + vec2(e, 0.0), dtx, dty).r - t0), ty = (atlasAt(tm + vec2(0.0, e), dtx, dty).r - t0);
    vec3 g = mix(vec3(0.0, sz, -sx), vec3(ty, 0.0, -tx), wt) * 0.9; carDN += g; carCN += g; }
#endif
  float ink = A.g, num = 0.0;
  { vec2 q = vec2((rp.x - 2.155 + 0.62 * (rp.z - 0.765)) * sg, rp.z - 0.765) / vec2(0.23, 0.23) + 0.5; vec2 gx = vec2(dsx.x * sg, dsx.y) / 0.23, gy = vec2(dsy.x * sg, dsy.y) / 0.23;
    if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0 && abs(rp.y) < 0.25) num = textureGrad(uNum, vec2(q.x * 0.5, q.y), gx * vec2(0.5, 1.0), gy * vec2(0.5, 1.0)).r * (1.0 - wt * step(0.0, rn.y)); }
  { vec2 q = vec2(rp.y, rp.x - 0.30) / vec2(0.23, 0.30) + 0.5; vec2 gx = vec2(dtx.y, dtx.x) / vec2(0.23, 0.30), gy = vec2(dty.y, dty.x) / vec2(0.23, 0.30);
    if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) num = max(num, textureGrad(uNum, vec2(q.x * 0.5, q.y), gx * vec2(0.5, 1.0), gy * vec2(0.5, 1.0)).r * wt); }
  { vec2 q = vec2((rp.x - 3.175) * sg, rp.z - 0.765) / vec2(0.30, 0.130) + 0.5; vec2 gx = vec2(dsx.x * sg, dsx.y) / vec2(0.30, 0.130), gy = vec2(dsy.x * sg, dsy.y) / vec2(0.30, 0.130);
    if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) ink = max(ink, textureGrad(uNum, vec2(0.5 + q.x * 0.5, 0.5 + q.y * 0.5), gx * 0.5, gy * 0.5).r * (1.0 - wt)); }
  ink = max(ink, num);
  vec3 inkC = mix(mix(uInk0, uInk1, band), vec3(0.62), L.w);
  kc = mix(kc, KC[${K.CARBON}], L.w); carRough = mix(carRough, 0.50, L.w); carCoat = mix(1.0, 0.60, L.w); carCoatR = mix(carCoatR, 0.13, L.w);
  kc = mix(kc, inkC, ink); twillK *= 1.0 - ink;
  kc *= 1.0 - 0.86 * A.r; carCoat *= 1.0 - A.r; carAO *= 1.0 - 0.6 * A.r;
  kc = mix(kc, vec3(0.006), A.b); carCoat *= 1.0 - A.b; carRough = mix(carRough, 0.85, max(A.b, A.r * 0.6)); carAO *= 1.0 - 0.75 * A.b;
} else if (kd == ${K.WING}) {
  float sg = rp.y > 0.0 ? 1.0 : -1.0; vec2 m; float on = 1.0, id = floor(vCarUv.y + 0.001); kc = uC0;
  if (vCarUv.y > 4.5) { m = sg > 0.0 ? vec2(1.20 + (rp.x - 3.50), 0.0) : vec2(1.85 + (4.08 - rp.x), 0.0); m.y = 3.5 + (0.92 - rp.z) * 0.8; on = step(0.0, rn.x * sg); if (rp.z < 0.608) { kc = KC[${K.CARBON}]; twillK = 1.0; carCoat = 0.6; carCoatR = 0.13; on = 0.0; } }
  else if (id > 1.5) { float t = (vCarUv.y - 2.0) * 2.0 - 1.0; m = vec2(0.02 + (0.553 - rp.y), 3.5 + 0.14 * (1.0 - t)); on = step(0.0, t); }
  else { float t = vCarUv.y * 2.0; m = vec2(0.02 + (0.553 - rp.y), 3.66 + 0.28 * t); on = step(t, 1.0); if (on < 0.5) { kc = KC[${K.CARBON}]; twillK = 1.0; } }
  vec3 A = texture2D(uAtlas, vec2(m.x / ${f(ATLAS.w)}, 1.0 - m.y / ${f(ATLAS.h)})).rgb * on; kc = mix(kc, uInk0, A.g); kc = mix(kc, uC1, A.b); kc *= 1.0 - 0.8 * A.r;
} else if (kd == ${K.FWING}) {
  kc = uC0; float sg = rp.y > 0.0 ? 1.0 : -1.0;
  if (abs(rp.y) > 0.848 && abs(rn.x) > 0.6) { vec2 m = sg > 0.0 ? vec2(2.50 + (rp.x + 0.96), 0.0) : vec2(3.10 + (-0.42 - rp.x), 0.0); m.y = 3.5 + (0.30 - rp.z); float o = step(0.0, rn.x * sg); vec3 A = texture2D(uAtlas, vec2(m.x / ${f(ATLAS.w)}, 1.0 - m.y / ${f(ATLAS.h)})).rgb * o; kc = mix(kc, uInk0, A.g); kc = mix(kc, uC1, A.b); }
} else if (kd == ${K.TCAM}) kc = uTcam;
else if (kd == ${K.MIRROR}) { carAO = 1.0; carDN = vec3(0.0, 0.13, 0.0); }
else if (kd == ${K.HELMET}) {
  vec3 h = rp - ${`vec3(${f(HEAD.c[0])}, 0.0, ${f(HEAD.c[2])})`}; kc = uC0;
  float ay = abs(h.y), st = aa(0.026 - ay) * step(0.02, h.z); kc = mix(kc, uC1, st); kc = mix(kc, uInk0, aa(0.0045 - abs(ay - 0.036)) * step(0.03, h.z));
  float sw = h.z + 0.055 - 0.42 * h.x; kc = mix(kc, uC1, aa(0.020 - abs(sw)) * step(0.0, h.x + 0.045)); kc = mix(kc, uInk0, aa(-0.052 - sw)); 
} else if (kd == ${K.TYRE}) {
  float bl = hubI > 0 && hubI < 5 ? uBlur[hubI - 1] : 0.0;
  vec2 tuv = vec2(vCarUv.x, vCarUv.y); float side = 1.0 - smoothstep(0.80, 0.86, vCarUv.y);
  vec2 gx = vec2(0.0, dFdx(tuv.y)), gy = vec2(0.0, dFdy(tuv.y)); float du = fwidth(fract(tuv.x + 0.25)); du = min(du, fwidth(tuv.x)); gx.x = du;
  float sharp = textureGrad(uTyre, vec2(tuv.x, 0.5 + 0.5 * tuv.y), gx * vec2(1.0, 0.5), gy * vec2(1.0, 0.5)).r, soft = texture2D(uTyre, vec2(0.5, 0.5 * tuv.y)).r;
  float mk = mix(sharp, soft * 0.55, bl) * side * step(0.0, (hubI == 2 || hubI == 4 ? -1.0 : 1.0) * rn.x);
  float gr = vnoise(vec3(vRest.x * 95.0, 0.0, 3.0)), fine = mix(vnoise(vRest * vec3(300.0, 260.0, 260.0)), 0.5, max(bl, 0.35)), scr = 1.0 - side;
  kc = KC[kd] * (0.85 + 0.3 * fine); kc = mix(kc, vec3(0.042, 0.040, 0.039) * (0.72 + 0.5 * gr), scr * 0.85);
  carRough = mix(0.62, 0.90 - 0.12 * gr, scr); kc = mix(kc, vec3(0.62, 0.62, 0.60), mk); carRough = mix(carRough, 0.7, mk);
} else if (kd == ${K.SPOKE}) {
  float bl = uBlur[clamp(hubI - 1, 0, 3)]; if (bl > 0.0 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < bl) discard;
} else if (kd == ${K.DISC}) {
  float ht = uHub[clamp(hubI - 1, 0, 3)].w, bl = uBlur[clamp(hubI - 1, 0, 3)]; float a = vCarUv.x * 6.2831853, holes = smoothstep(0.55, 0.8, sin(a * 60.0)) * (1.0 - bl);
  kc *= 1.0 - 0.5 * holes * step(0.5, fract(vCarUv.y * 0.5)); float e = ht * ht; carEm = mix(vec3(0.42, 0.010, 0.001), vec3(1.0, 0.115, 0.008), clamp(ht * 1.25 - 0.25, 0.0, 1.0)) * e * 4.6 * (0.75 + 0.5 * smoothstep(0.10, 0.16, length(rp.xz - vec2(rp.x < 1.7 ? 0.0 : 3.4, 0.354))));
} else if (kd == ${K.LIGHT}) { vec2 c = fract(vec2(rp.y, rp.z) / 0.0125) - 0.5; float dotm = smoothstep(0.5, 0.2, length(c)); carEm = vec3(1.0, 0.03, 0.015) * uLight * (1.6 + 5.0 * dotm); }
else if (kd == ${K.BUTTON}) { float b = floor(vCarUv.x * 13.0); kc = b < 1.0 ? vec3(0.02, 0.33, 0.12) : b < 2.0 ? vec3(0.02, 0.10, 0.45) : b < 3.0 ? vec3(0.75, 0.42, 0.0) : b < 4.0 ? vec3(0.6) : b < 5.0 ? vec3(0.55, 0.02, 0.02) : b < 6.0 ? vec3(0.30, 0.05, 0.45) : b < 9.0 ? vec3(0.03) : vec3(0.35); }
else if (kd == ${K.GLOVE}) { kc = mix(kc, uC0 * 0.8, 0.55); }
else if (kd == ${K.SUIT}) { kc = mix(kc, uC0 * 0.75, 0.55); kc *= 0.85 + 0.3 * vnoise(vRest * 40.0); }
else if (kd == ${K.HOT}) { kc = mix(kc, vec3(0.30, 0.20, 0.38), smoothstep(3.50, 3.72, rp.x) * 0.6); }
if (twillK > 0.0) {
  vec3 an = abs(rn); vec2 p; vec3 U, V2; if (an.y > an.x && an.y > an.z) { p = vRest.xz; U = vec3(1,0,0); V2 = vec3(0,0,1); } else if (an.x > an.z) { p = vRest.zy; U = vec3(0,0,1); V2 = vec3(0,1,0); } else { p = vRest.xy; U = vec3(1,0,0); V2 = vec3(0,1,0); }
  p = vec2(p.x + p.y, p.x - p.y) * 0.7071; vec3 t = twill(p) * twillK; vec3 A1 = (U + V2) * 0.7071, A2 = (U - V2) * 0.7071; if (hubI == 0 || hubI > 4) carDN += (A1 * t.x + A2 * t.y) * 0.55; kc *= 1.0 + 0.75 * t.z;
}
#ifdef CAR_DETAIL
if (kd == ${K.PAINT} || kd == ${K.WING} || kd == ${K.FWING} || kd == ${K.CARBON} || kd == ${K.FLOOR}) { // road film: thickest low down and behind the wheels
  float d = smoothstep(0.42, 0.04, rp.z) * 0.30 + 0.16 * smoothstep(2.6, 4.0, rp.x) + 0.08; d *= 0.45 + 1.1 * vnoise(vec3(vRest.xy * 16.0, vRest.z * 5.0)); d = clamp(d, 0.0, 0.6);
  kc = mix(kc, vec3(0.085, 0.078, 0.070), d * 0.26); carRough = mix(carRough, 0.8, d * 0.5); carCoatR += d * 0.16; carCoat *= 1.0 - 0.35 * d;
}
#endif
diffuseColor.rgb = kc;
`;

function patch(m: MeshPhysicalMaterial | MeshStandardMaterial, u: CarUniforms, key: string): void {
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = DEFORM + 'varying vec3 vRest; varying vec3 vRestN; varying vec2 vCarUv; varying vec4 vInfo;\n' + sh.vertexShader
      .replace('#include <beginnormal_vertex>', 'vec3 carP = position; vec3 objectNormal = vec3(normal); carDeform(carP, objectNormal); vRest = position; vRestN = normal; vCarUv = uv; vInfo = aInfo;')
      .replace('#include <begin_vertex>', 'vec3 transformed = carP;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_HEAD)
      .replace('#include <color_fragment>', FRAG_BODY)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = carRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = carMetal;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + normalMatrix * carDN * faceDirection);')
      .replace('#include <clearcoat_normal_fragment_begin>', 'vec3 clearcoatNormal = normalize(nonPerturbedNormal + normalMatrix * carCN * faceDirection);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = carEm;')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat = saturate(carCoat); material.clearcoatRoughness = min(max(carCoatR, 0.03) + geometryRoughness, 1.0);')
      .replace('#include <aomap_fragment>', `{ reflectedLight.indirectDiffuse *= carAO; float nv = saturate(dot(geometryNormal, geometryViewDir));
        clearcoatSpecularIndirect *= smoothstep(0.0, 0.75, carAO); reflectedLight.indirectSpecular *= saturate(pow(nv + carAO, exp2(-16.0 * material.roughness - 1.0)) - 1.0 + carAO); }`);
  };
  m.customProgramCacheKey = () => key;
}
export function createBodyMaterial(u: CarUniforms, detail: boolean): MeshPhysicalMaterial {
  const m = new MeshPhysicalMaterial({ side: DoubleSide, clearcoat: 1, roughness: .4, metalness: 0 });
  if (detail) m.defines = { ...m.defines, CAR_DETAIL: '' };
  patch(m, u, 'paper-prix-car' + (detail ? '-d' : '')); return m;
}
export function createDepthMaterial(u: CarUniforms): MeshDepthMaterial {
  const m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = DEFORM + sh.vertexShader.replace('#include <begin_vertex>', 'vec3 carP = position, carN = normal; carDeform(carP, carN); vec3 transformed = carP;');
  };
  m.customProgramCacheKey = () => 'paper-prix-car-depth'; return m;
}
/** Radially averaged spokes, faded in as the wheel speeds up. */
export function createBlurMaterial(u: CarUniforms): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0x3a3c41, roughness: .5, metalness: .55, transparent: true, depthWrite: false, side: DoubleSide });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = DEFORM + 'varying vec2 vCarUv; varying float vBl; uniform vec4 uBlur;\n' + sh.vertexShader
      .replace('#include <beginnormal_vertex>', 'vec3 carP = position; vec3 objectNormal = vec3(normal); carDeform(carP, objectNormal); vCarUv = uv; vBl = uBlur[int(aInfo.z + 0.5) - 5];')
      .replace('#include <begin_vertex>', 'vec3 transformed = carP;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vCarUv; varying float vBl;')
      .replace('#include <color_fragment>', 'float rr = mix(0.04, 0.2215, vCarUv.x); float cov = clamp(20.0 * mix(0.0135, 0.0068, vCarUv.x) * 2.0 / (6.2831853 * rr), 0.0, 1.0); cov = min(cov, 0.94) * (0.93 + 0.07 * sin(vCarUv.x * 46.0)); diffuseColor.a = min(1.0, cov * 1.25) * vBl; diffuseColor.rgb *= 0.55 + 0.75 * smoothstep(0.86, 1.0, vCarUv.x) + 0.5 * smoothstep(0.25, 0.0, vCarUv.x);');
  };
  m.customProgramCacheKey = () => 'paper-prix-car-blur'; return m;
}
/** Display on the steering wheel: unlit, rotates with the wheel. */
export function createDisplayMaterial(u: CarUniforms, map: Texture): ShaderMaterial {
  return new ShaderMaterial({ uniforms: { ...u, map: { value: map } } as never, side: DoubleSide,
    vertexShader: DEFORM + 'varying vec2 vU; void main() { vec3 p = position, n = normal; carDeform(p, n); vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }',
    fragmentShader: 'varying vec2 vU; uniform sampler2D map; void main() { vec3 c = texture2D(map, vU).rgb; gl_FragColor = vec4(c * 1.7 + 0.004, 1.0); }' });
}
/** Ghost car: a pale tracing-paper shell. Depth is laid down first so that only the outer skin shows. */
export function createGhostMaterials(u: CarUniforms, colour: Color): { depth: ShaderMaterial; shell: ShaderMaterial; fade: { value: number } } {
  const fade = { value: 1 }, un = { ...u, uGhost: { value: colour }, uFade: fade } as never;
  const vertexShader = DEFORM + 'varying vec3 vN; varying vec3 vV; varying vec3 vR; void main() { vec3 p = position, n = normal; carDeform(p, n); vR = position; vec4 mv = modelViewMatrix * vec4(p, 1.0); vN = normalMatrix * n; vV = -mv.xyz; gl_Position = projectionMatrix * mv; }';
  return { fade,
    depth: new ShaderMaterial({ uniforms: un, vertexShader, fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }', colorWrite: false, side: DoubleSide }),
    shell: new ShaderMaterial({ uniforms: un, vertexShader, transparent: true, depthWrite: false, side: DoubleSide,
      fragmentShader: `varying vec3 vN; varying vec3 vV; varying vec3 vR; uniform vec3 uGhost; uniform float uFade;
      void main() { float nv = abs(dot(normalize(vN), normalize(vV))), rim = pow(1.0 - nv, 2.2); float h = vR.z * 1.0 + vR.y * 1.4, d = abs(fract(h / 0.05) - 0.5) * 0.05, w = fwidth(h); float hatch = smoothstep(0.0035 + w, 0.0035, d) * (1.0 - smoothstep(0.008, 0.03, w));
        gl_FragColor = vec4(uGhost * (0.9 + 0.8 * rim), clamp(0.13 + 0.60 * rim + 0.07 * hatch, 0.0, 0.8) * uFade); }` }) };
}
