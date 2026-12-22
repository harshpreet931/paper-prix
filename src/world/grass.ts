// Grass blades around the camera. A small wrapping height map follows the view, so a fixed set of tufts always covers it.
import { BufferAttribute, DataTexture, DataUtils, DoubleSide, Group, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, Mesh, MeshStandardMaterial, RepeatWrapping, RGBAFormat, Vector2, type Vector3 } from 'three';
import type { FrameCtx, Quality } from '../contracts';
import type { Field } from './field';
import { patch, type Shared } from './materials';
import { clamp, fbm, mod, rng, ss } from './util';
const SIZE = 64, RES = 128; // metres covered, texels
export interface Grass { mesh: Group; update(f: FrameCtx): void; dispose(): void }
export function buildGrass(f: Field, u: Shared, quality: Quality): Grass | null {
  if (quality === 'low') return null;
  // most tufts live in an 18 m square around the focus, the rest in 48 m. Close ones have bent blades of three triangles, far ones a single sliver
  const n = quality === 'high' ? 32000 : 10000, R = rng(5), near = Math.round(n * .62), tuftOf = (seg: number, from: number, count: number) => {
    const g = new InstancedBufferGeometry(), pos: number[] = [], nor: number[] = [], idx: number[] = [], bl: number[] = [], BL = 4;
    for (let b = 0; b < BL; b++) { const a = b / BL * 6.283 + R(), c = Math.cos(a), s = Math.sin(a), ox = (R() - .5) * .2, oz = (R() - .5) * .2, h = .55 + .45 * R(), lean = .12 + .38 * R(), w = (.010 + .005 * R()) * (seg > 1 ? 1 : 1.25), base = pos.length / 3;
      for (let q = 0; q <= seg; q++) { const t = q / seg, W = w * (1 - t * .92), x = ox + c * lean * t * t * h, z = oz + s * lean * t * t * h, y = t * h; for (const e of q === seg ? [0] : [-1, 1]) { pos.push(x - s * W * e, y, z + c * W * e); nor.push(c * .35 - s * e * .3, .85, s * .35 + c * e * .3); bl.push(t, h); } if (q) { const k = base + q * 2; if (q < seg) idx.push(k - 2, k - 1, k, k - 1, k + 1, k); else idx.push(k - 2, k - 1, k); } } }
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3)); g.setAttribute('aBl', new BufferAttribute(new Float32Array(bl), 2)); g.setIndex(idx);
    const a = new Float32Array(count * 4); for (let q = 0; q < count; q++) a.set([R() * SIZE, R() * SIZE, R(), from], q * 4); g.setAttribute('aG', new InstancedBufferAttribute(a, 4)); g.setAttribute('aS', new InstancedBufferAttribute(new Float32Array(count), 1)); g.instanceCount = count; return g;
  }, gN = tuftOf(2, 0, near), gF = tuftOf(1, 1, n - near);
  const data = new Uint16Array(RES * RES * 4), tex = new DataTexture(data, RES, RES, RGBAFormat, HalfFloatType); tex.wrapS = tex.wrapT = RepeatWrapping; tex.magFilter = tex.minFilter = LinearFilter;
  const focus = new Vector2(), keep = { value: 1 }, uni: Shared = { ...u, tG: { value: tex }, uFocus: { value: focus }, uKeep: keep }, tuft = f.mood.tuft, wet = f.mood;
  const m = patch(new MeshStandardMaterial({ side: DoubleSide, roughness: .85, depthWrite: false }), 'grass', uni, {
    vPars: 'attribute vec4 aG; attribute vec2 aBl; uniform sampler2D tG; uniform vec2 uFocus, uWind; uniform float uKeep; uniform float uTime; varying vec3 vG; varying float vRe;',
    vMain: '', vEnd: /* glsl */`{ float box = aG.w < .5 ? 18. : 48.; vec2 c = mod( aG.xy, box ); vec2 w = uFocus + mod( c - uFocus + box*.5, box ) - box*.5; vec4 h = texture2D( tG, w/${SIZE.toFixed(1)} );
      vec2 off = abs( w - uFocus )/( box*.5 ); float edge = 1. - smoothstep( .72, 1., max( off.x, off.y ) ); float hh = ( 1. - smoothstep( 5., 11., cameraPosition.y - h.x ) )*h.y*( .55 + .8*aG.z )*edge*step( aG.z*.93, h.z )*( aG.w < .5 ? uKeep : 1. ); 
      float re = 1. - pow( 1. - clamp( ( uReveal - h.w*16. )/120., 0., 1. ), 3. ); vReveal = re; float t = aBl.x; float wide = 1. + 1.5*aG.w + smoothstep( 5., 24., length( w - cameraPosition.xz ) )*2.;
      float gust = sin( dot( w, uWind )*.35 - uTime*2.1 )*.5 + sin( dot( w, uWind.yx )*.9 - uTime*3.7 )*.3; float yaw = aG.z*60.; vec3 p = position; p.xz = mat2( cos(yaw), -sin(yaw), sin(yaw), cos(yaw) )*( p.xz*vec2( wide ) ); p.xz *= min( hh, .3 )*2.6 + .3; p.xz += uWind*( .13 + .11*gust )*t*t*hh; p.y *= hh;
      wsPos = vec4( w.x + p.x, h.x - .02 + p.y*re, w.y + p.z, 1. ); if( hh < .02 ) wsPos.y -= 50.; vWP = wsPos.xyz; vWN = normalize( vec3( ( mat2( cos(yaw), -sin(yaw), sin(yaw), cos(yaw) )*normal.xz )*.5, .9 ).xzy ); vG = vec3( t, aG.z, h.y ); vRe = re; }`,
    fPars: `varying vec3 vG; varying float vRe; uniform vec3 uSunW, uSunC, cGrassA, cWild; vec4 nz(vec2 p){ return texture2D(tNoise,p); }`,
    surface: /* glsl */`vec3 lawn = cGrassA*1.25, tall = vec3(${tuft.map(v => v.toFixed(3)).join()}); float wild = smoothstep( .12, .3, vG.z ); vec3 c = mix( lawn, mix( cWild*1.2, tall, smoothstep( .25, .8, fract( vG.y*9.7 ) ) ), wild ); c *= .75 + .5*fract( vG.y*31. ); diffuseColor.rgb = c*mix( .62, 1.3, vG.x ); wsNormal = normalize( vWN ); wsAO = mix( .6, 1., vG.x ); wsBack = vG.x; wsRough = .8;`,
    ao: 'vec3 gv = normalize( cameraPosition - vWP ); reflectedLight.directDiffuse *= 1. + 1.5*wsBack*pow( clamp( dot( -gv, uSunW )*.5+.5, 0., 1. ), 3. ); reflectedLight.indirectSpecular *= .3; reflectedLight.directSpecular *= .4;',
  });
  { const prev = m.onBeforeCompile; m.onBeforeCompile = (sh, r) => { prev.call(m, sh, r); sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * wsPos; gl_Position = projectionMatrix * mvPosition;').replace(/#include <worldpos_vertex>/, 'vec4 worldPosition = wsPos;'); }; }
  const mesh = new Group(), close = new Mesh(gN, m); mesh.name = 'grass'; for (const q of [close, new Mesh(gF, m)]) { q.frustumCulled = false; q.receiveShadow = true; q.matrixAutoUpdate = false; q.name = 'grass'; q.renderOrder = 4; mesh.add(q); } // after the solid world, without depth: ambient occlusion would otherwise speckle every blade
  // ---- the travelling height map: x height, y blade height, z density, w lap/16
  const S = f.ground.surface, step = SIZE / RES; let ox = 1e9, oz = 1e9;
  const sample = (cx: number, cz: number) => {
    const x = cx * step, z = cz * step, r = f.nearest(x, z), i = r.i, s = r.s, sd = r.n >= 0 ? 1 : 0, sg = sd ? 1 : -1, d = r.d, w = f.wall[sd][i], e = d - f.track.halfW[i]; let h = 0, den = 0;
    const gravel = (sd ? S.runR : S.runL)[i] === 3, paved = Math.max((sd ? S.apronR : S.apronL)[i], S.kerb(s, sg as 1) > .02 ? 1.3 : 0) + .12;
    if (e > paved && !f.deck[i] && !S.parapet[i]) { const past = d - w; if (past < -.05) { if (!gravel) { h = .055 + .04 * ss(-1.3, -.1, past); den = .85 * ss(paved, paved + .5, e); if (past > -.55) { h += .13; } } else if (past > -.35) { h = .12; den = .4; } }
      else { const pit = f.pit && sd === (f.pit.side > 0 ? 1 : 0) && mod(i - f.pit.from + 2, f.N) < f.pit.to - f.pit.from + 4 && past < f.pit.apron + f.pit.depth; if (!pit) { const v = fbm(x / 7, z / 7, 2, 8), v2 = fbm(x / 41, z / 41, 2, 18); h = wet.tuftH * (.35 + .9 * v) * lerpy(.45, 1.15, v2); den = clamp(.35 + 1.1 * (v2 - .2), .25, 1); } } }
    const y = f.height(x, z); if (y < f.sea + .5) den = 0; const k = (mod(cz, RES) * RES + mod(cx, RES)) * 4, H = DataUtils.toHalfFloat; data[k] = H(y); data[k + 1] = H(h); data[k + 2] = H(den); data[k + 3] = H(s / 16);
  };
  return {
    mesh,
    update(fc) {
      const c = fc.camera.position as Vector3, e = fc.camera.matrixWorld.elements, L = Math.hypot(e[8], e[10]) || 1, fx = c.x - e[8] / L * 8, fz = c.z - e[10] / L * 8; focus.set(fx, fz); mesh.visible = Math.abs(c.y - f.track.y[f.nearest(c.x, c.z).i]) < 26; if (!mesh.visible) return;
      const at = f.nearest(fx, fz); keep.value = 1 - ss(4.9, 6.3, f.track.halfW[at.i] - at.d); close.visible = keep.value > 0; // in the middle of the road the inner square is nearly all asphalt
      const nx = Math.round(fx / step) - RES / 2, nz = Math.round(fz / step) - RES / 2; if (nx === ox && nz === oz) return;
      if (Math.abs(nx - ox) >= RES || Math.abs(nz - oz) >= RES) { for (let r = 0; r < RES; r++) for (let q = 0; q < RES; q++) sample(nx + q, nz + r); }
      else { const dx = nx - ox, dz = nz - oz; for (let q = dx > 0 ? ox + RES : nx; q < (dx > 0 ? nx + RES : ox); q++) for (let r = 0; r < RES; r++) sample(q, nz + r); for (let r = dz > 0 ? oz + RES : nz; r < (dz > 0 ? nz + RES : oz); r++) for (let q = 0; q < RES; q++) sample(nx + q, r); }
      ox = nx; oz = nz; tex.needsUpdate = true;
    },
    dispose() { gN.dispose(); gF.dispose(); m.dispose(); tex.dispose(); },
  };
}
const lerpy = (a: number, b: number, t: number) => a + (b - a) * t;
