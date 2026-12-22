// Every surface of the world. Ground is one shader for road, verge, gravel and open land, so nothing has a visible edge.
import { Color, DoubleSide, MeshStandardMaterial, Vector2, Vector4, type IUniform, type Material, type Mesh, type Texture } from 'three';
import { applyReveal, revealDepth } from '../render/reveal';
import type { Baked } from './bake';
import type { EnvInternal } from './env';
import type { Mood } from './moods';

// reveal.ts ends its GLSL block with "#endif }" on one line, which is not valid GLSL. Split it here; harmless once that file is fixed.
const fixed = new WeakSet<Material>();
export function mend<T extends Material>(m: T): T {
  if (fixed.has(m)) return m; fixed.add(m); const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => { prev.call(m, sh, r); sh.vertexShader = sh.vertexShader.replace(/#endif[ \t]+\}/g, '#endif\n }'); };
  return m;
}
export function castReveal(mesh: Mesh, src?: { map?: any; alphaTest?: number; side?: any }) { revealDepth(mesh, src); mend(mesh.customDepthMaterial!); }
export type Shared = Record<string, IUniform>;
export function sharedUniforms(b: Baked, env: EnvInternal, mood: Mood): Shared {
  const v3 = (c: [number, number, number]) => ({ value: new Color(...c) });
  return {
    tNoise: { value: b.noise }, tAsph: { value: b.asphalt }, tGrass: { value: b.grass }, tGravel: { value: b.gravel }, tShade: { value: null }, uShadeXf: { value: new Vector4(0, 0, 1, 1) }, uShadeFar: { value: new Vector2(82, 112) }, uTime: { value: 0 }, uWind: { value: new Vector2(.8, .6) },
    uCloud: { value: env.tod === 'overcast' ? .0 : .34 }, uPaper: { value: env.paper }, uSunW: { value: env.sunDir }, uSunC: { value: env.sunTint },
    cGrassA: v3(mood.grassA), cGrassB: v3(mood.grassB), cDry: v3(mood.dry), cSoil: v3(mood.soil), cWild: v3(mood.wild), cRock: v3(mood.rockCol), cForest: v3(mood.forestCol),
  };
}
/** Sun visibility from the baked tree and building shadows (beyond the live shadow range) and from drifting cloud. */
export const SHADE = /* glsl */`
uniform sampler2D tNoise, tShade; uniform vec4 uShadeXf; uniform vec2 uShadeFar, uWind; uniform float uTime, uCloud; uniform vec3 uPaper;
float cloudVis(vec2 p){ float c = texture2D(tNoise, p*.00042 + uWind*uTime*.0011).r*.65 + texture2D(tNoise, p*.0011 + uWind*uTime*.0019).r*.35; return 1. - uCloud*smoothstep(.5,.62,c); }
float farShade(vec2 p, float dist){ vec2 q=(p-uShadeXf.xy)*uShadeXf.zw; if(q.x<0.||q.y<0.||q.x>1.||q.y>1.) return 1.; return mix(1., 1.-texture2D(tShade,q).r, smoothstep(uShadeFar.x,uShadeFar.y,dist)); }
`;
interface Hooks { vPars?: string; vMain?: string; vEnd?: string; fPars?: string; surface: string; ao?: string; after?: string }
/** Installs the hooks, then the shared reveal term. `surface` runs before lighting and may set: diffuseColor, wsRough, wsMetal, wsNormal (world space), wsAO, wsBack,
 *  wsFar (0 = ignore the baked shadow map: it holds ground shadows, so a building would sit in its own) and farSun (0..1, replaces it). */
export function patch<T extends MeshStandardMaterial>(m: T, key: string, uni: Shared, h: Hooks): T {
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uni);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vWP; varying vec3 vWN;\n${h.vPars ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${h.vMain ?? ''}`)
      .replace('#include <project_vertex>', `
        vec4 wsPos = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          wsPos = instanceMatrix * wsPos;
          vWN = mat3( instanceMatrix ) * objectNormal;
        #else
          vWN = objectNormal;
        #endif
        wsPos = modelMatrix * wsPos; vWP = wsPos.xyz;
        ${h.vEnd ?? ''}
        #include <project_vertex>`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vWP; varying vec3 vWN; varying float vReveal;\n${SHADE}\n${h.fPars ?? ''}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\nfloat wsRough = roughness, wsMetal = metalness, wsAO = 1., wsBack = 0., wsFar = 1., farSun = -1., wsDist = length( vViewPosition ); vec3 wsNormal = normalize( vWN );\n#ifdef DOUBLE_SIDED\n if( !gl_FrontFacing ) wsNormal = -wsNormal;\n#endif\n`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${h.surface}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp( wsRough, .04, 1. );')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = wsMetal;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize( ( viewMatrix * vec4( wsNormal, 0. ) ).xyz ); nonPerturbedNormal = normal;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        { float sv = cloudVis( vWP.xz ) * mix( 1., farSun < 0. ? farShade( vWP.xz, wsDist ) : mix( 1., farSun, smoothstep( uShadeFar.x, uShadeFar.y, wsDist ) ), wsFar ); reflectedLight.directDiffuse *= sv; reflectedLight.directSpecular *= sv;
          reflectedLight.indirectDiffuse *= wsAO; reflectedLight.indirectSpecular *= wsAO; ${h.ao ?? ''} }`)
      .replace('#include <fog_fragment>', `#include <fog_fragment>\n${h.after ?? ''}\ngl_FragColor.rgb = mix( uPaper, gl_FragColor.rgb, smoothstep( .02, .6, vReveal ) );`);
  };
  m.customProgramCacheKey = () => 'ws|' + key;
  return mend(applyReveal(m));
}

// ------------------------------------------------------------------------------------------------ ground
const GROUND = /* glsl */`
uniform sampler2D tAsph, tGrass, tGravel; uniform vec3 cGrassA, cGrassB, cDry, cSoil, cWild, cRock, cForest, uSunW;
vec4 nz(vec2 p){ return texture2D(tNoise, p); }
// the same map laid at two shifting offsets: keeps the detail, loses the repeat
vec4 untile(sampler2D t, vec2 uv){ float k = texture2D(tNoise, uv*.019).r*9., l = floor(k), f = k-l; vec2 oa = sin(vec2(3.,7.)*l), ob = sin(vec2(3.,7.)*(l+1.)), dx = dFdx(uv), dy = dFdy(uv);
  vec4 a = textureGrad(t, uv+oa, dx, dy), b = textureGrad(t, uv+ob, dx, dy); return mix(a, b, smoothstep(.25,.75, f - .25*(a.b-b.b))); }
struct Sf { vec3 col; float rough; vec2 slope; float ao; float back; };
Sf sfMix(Sf a, Sf b, float t){ a.col = mix(a.col,b.col,t); a.rough = mix(a.rough,b.rough,t); a.slope = mix(a.slope,b.slope,t); a.ao = mix(a.ao,b.ao,t); a.back = mix(a.back,b.back,t); return a; }
// wild: 0 mown lawn, 1 rough ground
Sf grass(vec2 p, float dist, float wild, float stripe){
  vec4 t = untile(tGrass, p*.62), tuft = untile(tGrass, p*.115+.3), big = nz(p*.0041), mid = nz(p*.027), sm = nz(p*.19);
  float near = 1.-smoothstep(12.,60.,dist), mids = 1.-smoothstep(60.,240.,dist);
  vec3 c = mix(cGrassA, cGrassB, smoothstep(.3,.7, big.r*.55+mid.r*.45));
  c = mix(c, cWild, wild*(.45+.55*smoothstep(.35,.6,mid.g)));
  float dry = smoothstep(.47,.7, mid.r*.6+big.g*.5+(sm.r-.5)*.5) * (.5+.5*wild);
  c = mix(c, cDry, dry*.62);
  c = mix(c, cDry*1.05, smoothstep(.45,.9,t.a)*mix(.35,.62,near));                                  // dead blades
  c = mix(c, c*vec3(.72,.9,.7), smoothstep(.52,.68,sm.g)*(.45+.4*wild));                            // clover and moss
  float bare = smoothstep(.6,.72, sm.g*.5+mid.b*.18+mid.r*.35)*(.4+.25*wild); c = mix(c, cSoil*1.1, bare*(1.-.5*t.b));
  c *= mix(1., t.b*1.95, mix(.3,.86,near)) * mix(1., .5+1.12*tuft.b, mids*mix(.45,1.,wild)) * (.8+.4*sm.g);
  c *= 1.+stripe;
  Sf s; s.col = c; s.rough = .96; s.slope = (t.rg*2.-1.)*mix(.1,.62,near) + (tuft.rg*2.-1.)*.55*mids*mix(.45,1.,wild) + (vec2(sm.r,sm.g)-.5)*.5*wild; s.ao = mix(1., .5+.62*t.b, near); s.back = .5; return s; }
Sf gravelS(vec2 p, vec2 ns, float dist){
  vec4 t = untile(tGravel, p*.55); float near = 1.-smoothstep(16.,60.,dist); vec4 mid = nz(p*.03), big = nz(p*.006);
  float ph = ns.x*6.2832/.42 + (mid.r-.5)*7. + sin(ns.y*.05)*1.5, rf = 1.-smoothstep(.6,2.4,fwidth(ph)), rake = sin(ph)*rf;
  Sf s; s.col = mix(vec3(.31,.265,.205), vec3(.4,.36,.3), big.r)*mix(1., t.b*1.72, mix(.45,1.,near))*(.84+.34*mid.g)*(1.+rake*.1);
  s.rough = 1.; s.slope = (t.rg*2.-1.)*.95*near; s.slope += vec2(cos(ph)*.26*rf,0.); s.ao = mix(1.,.45+.65*t.a,near); s.back = 0.; return s; }
Sf rockS(vec3 wp, vec3 n, float dist){
  vec2 p = abs(n.x)>abs(n.z) ? wp.zy : wp.xy; float a = nz(p*vec2(.011,.034)).r, b = nz(p*vec2(.05,.12)+a*.3).g, d = nz(p*.31).g;
  Sf s; s.col = cRock*(.5+.75*a)*(.62+.72*b)*(.8+.4*d); s.rough=.94; s.slope = vec2(b-.5,d-.5)*1.1; s.ao=.55+.6*b; s.back=0.; return s; }
`;
const ROAD = /* glsl */`
uniform sampler2D tLap; uniform float uN, uLen; varying vec2 vNS;
float hash1(float x){ return fract(sin(x*127.1)*43758.5453); }
float line(float d, float w){ float a = max(fwidth(d), 1e-4); return clamp((w-abs(d))/a+.5, 0., 1.)*min(1., w*2./a+.0); }
Sf asphalt(vec2 p, vec2 ns, vec4 l0, float dist, float e){
  float near = 1.-smoothstep(9.,48.,dist), n = ns.x, s = ns.y;
  vec4 t = untile(tAsph, p*.42), big = nz(p*.0052), mid = nz(p*.041), sm = nz(p*.33);
  vec4 along = nz(vec2(n*.21, s*.0045)), fine = nz(vec2(n*1.9, s*.0062));       // laid and worn along the lap
  float g = .086*(.86+.2*big.r+.12*(mid.r-.5));
  // resurfaced lengths and the paver's three lanes
  float seg = s/61.+.35*sin(s*.0131), id = floor(seg), lane = floor((n+7.2)/4.8);
  float tone = (hash1(id)-.5)*.17 + (hash1(id*3.7+lane*11.)-.5)*.09; g *= 1.+tone;
  float joint = abs(fract(seg)-.5)*61.; joint = 30.5-joint;
  float wob = (nz(vec2(s*.021,.3)).r-.5)*.16, seamD = min(abs(n-2.4+wob), abs(n+2.4+wob));
  float seam = line(seamD, .012+.012*sm.g)*smoothstep(.36,.5,nz(vec2(s*.004,.7)).r+.12) + line(joint, .018)*.8;
  // repair patches, square-cut
  vec2 pc = vec2((n+7.)/3.5, s/11.), pi = floor(pc), pf = fract(pc); float ph = hash1(pi.x*7.3+pi.y*1.91);
  vec2 pin = vec2(.12+.2*hash1(ph*91.), .1+.3*hash1(ph*53.)); vec2 pe = min(pf-pin, 1.-pin.yx-pf); float patchIn = step(.93,ph)*step(0.,min(pe.x,pe.y));
  g *= 1.-.2*patchIn; seam += step(.93,ph)*line(min(pe.x*3.5,pe.y*11.), .02)*step(-.01,min(pe.x,pe.y))*.8;
  // sealed cracks follow contours of slow noise
  float cn = nz(p*.018+.4).r; float crack = line((cn-.5)/max(length(vec2(dFdx(cn),dFdy(cn))),1e-5)*max(length(dFdx(p))+length(dFdy(p)),1e-4)*.7, .02)*smoothstep(.56,.66,nz(p*.0083).g)*near;
  float agg = mix(1., t.b*1.95, .25+.5*near); float speck = smoothstep(.78,.98,t.b)*near;
  // rubber: a broad polished band with two darker tyre tracks and fine streaks
  float d = n-l0.y, load = l0.z; float band = exp(-pow(d/2.1,2.)), tr = exp(-pow((abs(d)-.78)/.42,2.));
  float rub = (band*.62+tr*.5)*mix(.34,1.,load)*(.62+.75*fine.r)*(.75+.5*along.r); rub = clamp(rub,0.,1.);
  float marbles = smoothstep(2.2,4.2,abs(d))*load*smoothstep(.5,.7,sm.g)*.35;
  float skid = smoothstep(.66,.74, nz(vec2(n*.9+s*.006, s*.0013)).g)*smoothstep(.5,.62,nz(vec2(n*.13+.3,s*.0071)).r)*load*.34;   // old lock-up marks
  vec3 c = vec3(.965,1.,.955)*g*agg; c += speck*.03; c = mix(c, c*vec3(.44,.44,.46), rub*.86); c *= 1.-skid; c *= 1.+marbles*.35;
  c = mix(c, vec3(.018), clamp(seam*.55+crack*.7,0.,.85));
  // dust and clippings gather at the edge
  float dust = smoothstep(.9,-.35,-e)*.0; dust = smoothstep(-1.1,.9,e+(mid.g-.5)*1.4)*(.35+.5*sm.r); c = mix(c, cSoil*1.05, dust*.42);
  Sf o; o.col = c; o.rough = .9-.09*speck-.14*rub+.05*(sm.g-.5)-.02*clamp(crack+seam*.5,0.,1.)*near; o.slope = (t.rg*2.-1.)*.62*near*(1.-.55*rub)*(1.-smoothstep(6.,34.,dist)*.6); o.ao = mix(1.,.72+.36*t.a,near); o.back = 0.;
  return o; }
`;
export interface GroundOpts { road: boolean; map?: Texture; low: boolean }
export function groundMaterial(u: Shared, o: GroundOpts, lap?: { tex: Texture; n: number; len: number }): MeshStandardMaterial {
  const uni = lap ? { ...u, tLap: { value: lap.tex }, uN: { value: lap.n }, uLen: { value: lap.len } } : u;
  const m = new MeshStandardMaterial({ roughness: 1, metalness: 0 });
  return patch(m, o.road ? 'road' : 'land', uni, {
    vPars: o.road ? 'attribute vec2 aNS; varying vec2 vNS;' : 'attribute vec4 aLand; varying vec4 vLand;', vMain: o.road ? 'vNS = aNS;' : 'vLand = aLand;',
    fPars: GROUND + (o.road ? ROAD : 'varying vec4 vLand;'),
    surface: o.road ? /* glsl */`
      float sv = vNS.y/uLen; vec4 l0 = texture2D(tLap, vec2(sv,.125)), lx = texture2D(tLap, vec2(sv, vNS.x<0.?.375:.625)), l3 = texture2D(tLap, vec2(sv,.875));
      float an = abs(vNS.x), e = an-l0.x, sg = sign(vNS.x); vec2 p = vWP.xz; vec4 en = nz(p*.43), em = nz(p*.09);
      float jag = (en.g-.5)*.22+(em.r-.5)*.2, pit = vNS.x<0. ? l3.x : l3.y;
      float kerb = lx.x, apron = max(lx.y, kerb*1.35), past = an-lx.w;                      // past the barrier
      Sf S; float paved = 1.-smoothstep(-.02,.05, e-apron-max(jag,0.)*.7*(1.-step(.05,kerb)));
      float yard = pit > .5 ? smoothstep(-.3,.0,past+jag*.2)*(1.-smoothstep(-.05,.1,past-pit)) : 0.; paved = max(paved, yard); paved = max(paved, l3.z);
      if(paved < .999){
        float wild = smoothstep(.6,2.4,past+(em.g-.5)*2.);
        float stripe = (step(.5,fract((an-l0.x)/7.))-.5)*.2*(1.-wild)*dot(normalize(vec2(cameraPosition.xz-p)), normalize(vec2(dFdx(vNS.y)*0.+uSunW.x,uSunW.z)));
        S = grass(p, wsDist, wild, stripe + (step(.5,fract((an-l0.x)/7.))-.5)*.07*(1.-wild));
        S = sfMix(S, gravelS(p, vNS, wsDist), lx.z*smoothstep(-.1,.12, e-apron-.7+jag*2.6)*(1.-smoothstep(-.7,-.3, past+jag*2.)));
        // worn earth where tyres run wide, and under the barrier
        float worn = smoothstep(1.5,.0,e-apron+(em.g-.5)*2.4)*(.35+.6*smoothstep(.42,.6,em.r+.15*l0.z))*(1.-lx.z*.8); worn = max(worn, exp(-pow(past/.5,2.))*.65);
        vec4 gt = untile(tGravel,p*.5); Sf D; D.col = cSoil*(.6+.75*gt.b)*(.8+.4*en.r); D.rough=1.; D.slope=(gt.rg*2.-1.)*.4*(1.-smoothstep(10.,40.,wsDist)); D.ao=1.; D.back=0.; S = sfMix(S, D, clamp(worn,0.,.86));
      }
      if(paved > .001){ Sf A = asphalt(p, vNS, l0, wsDist, e);
        if(yard > .0 || l3.z > .0){ float q = max(yard, l3.z*step(.0,e)); A.col = mix(A.col, vec3(.125,.123,.118)*(.8+.4*em.r)*(.85+.3*en.g), q*.8); }
        // painted run-off: worn grey-white field with sparse accent bars on the outside of fast corners
        if(apron > 1.6 && e > .0){ float w = smoothstep(.0,.03,e-1.25*step(.05,kerb))*(1.-smoothstep(-.12,-.08,e-apron)); float bars = step(.5, fract((vNS.y+e*1.4)/9.)); vec3 pc = mix(vec3(.36,.362,.35), vec3(.13,.145,.155), bars*.9); float wear = smoothstep(.28,.62, en.g*.6+em.r*.5+.02); A.col = mix(A.col, pc*(.72+.45*en.r), w*wear*.82); A.rough = mix(A.rough,.68,w*wear); }
        // edge lines: 0.2 m, scuffed where cars run over them
        float ln = line(e+.1, .1)*(1.-l3.w); float scuff = smoothstep(.2,.42, en.g*.62+nz(p*1.3).g*.4 - .12*l0.z*smoothstep(3.2,1.2,abs(vNS.x-l0.y)) ); 
        A.col = mix(A.col, vec3(.66,.655,.63)*(.82+.25*en.r), ln*(.25+.75*scuff)*.93); A.rough = mix(A.rough, .55, ln*.8); A.slope *= 1.-.6*ln;
        if(paved > .999) S = A; else S = sfMix(S, A, paved); }
      diffuseColor.rgb = S.col; wsRough = S.rough; wsAO = S.ao*(1.-.82*l0.w); wsBack = S.back;
      wsNormal = normalize(wsNormal + vec3(S.slope.x,0.,S.slope.y));
    ` : /* glsl */`
      vec2 p = vWP.xz; vec4 en = nz(p*.09), eb = nz(p*.011);
      Sf S = grass(p, wsDist, 1., 0.);
      float wood = smoothstep(.35,.65, vLand.y+(en.r-.5)*.5); if(wood>0.){ vec2 pr = vec2(p.x*.79-p.y*.61, p.x*.61+p.y*.79); vec4 cr = nz(pr*.0127), c2 = mix(nz(p*.061), nz(pr*.0373), .5); c2 = mix(c2, nz(pr*.0231), smoothstep(150.,600.,wsDist)*.75); S.col = mix(S.col, cForest*(.45+1.1*c2.r)*(.6+.8*cr.g), wood); S.slope = mix(S.slope, (c2.rg-.5)*2.2, wood); S.ao = mix(S.ao,.55+.6*c2.r,wood); }
      // ribs and gullies on high ground: the mesh there is coarse, so the light and the snow line follow a finer relief drawn here
      float high = clamp(max(vLand.x*1.3-.15, vLand.z*1.3-.1),0.,1.), rib = .5; vec2 fall = vec2(0.);
      #define RDG(q) ( abs(nz((q)*.0029).r-.5)*2.6 + abs(nz((q)*.0083+.3).g-.5)*1.25 + nz((q)*.027).r*.3 )
      if(high > .01){ rib = RDG(p); fall = vec2(rib-RDG(p+vec2(12.,0.)), rib-RDG(p+vec2(0.,12.)))*3.4*high; }
      float rk = smoothstep(.4,.6, vLand.x+(eb.r-.5)*.4+(en.g-.5)*.35+(rib-.5)*.3*high); if(rk>0.) S = sfMix(S, rockS(vWP, wsNormal, wsDist), rk); S.col *= mix(1., .62+.5*rib, high); S.slope += fall;
      float sand = smoothstep(.35,.65, vLand.w+(en.r-.5)*.35); if(sand>0.){ S.col = mix(S.col, vec3(.36,.3,.21)*(.75+.5*en.g), sand); S.slope *= 1.-.6*sand; }
      float sn = smoothstep(.42,.6, vLand.z+(eb.g-.5)*.3+(en.r-.5)*.2-(rib-.55)*.85*high-clamp(length(fall)-.45,0.,1.)*.35); S.col = mix(S.col, vec3(.8,.83,.87), sn); S.slope *= 1.-.35*sn; S.ao = mix(S.ao,1.,sn);
      diffuseColor.rgb = S.col; wsRough = S.rough; wsAO = S.ao; wsBack = S.back*(1.-rk)*(1.-sn);
      wsNormal = normalize(wsNormal + vec3(S.slope.x,0.,S.slope.y));
    `,
    // light through and between blades when looking towards the sun
    ao: o.low ? '' : `if(wsBack>0.){ vec3 V = normalize(cameraPosition-vWP); float gl = pow(clamp(dot(-V,uSunW)*.5+.5,0.,1.),4.); reflectedLight.directDiffuse *= 1.+wsBack*gl*1.1; }`,
  });
}

// ------------------------------------------------------------------------------------------------ props
/** Buildings, barriers, kerbs, posts: one material, driven per vertex. aMat = roughness, metalness, pattern, 0. */
export const enum Pat { Plain, Concrete, Steel, Kerb, Sheet, Facade, Render, Rubber, Wood, Roof, Stone, Glass }
export function propMaterial(u: Shared): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ vertexColors: true, side: DoubleSide });
  return patch(m, 'prop', u, {
    vPars: 'attribute vec3 aMat; attribute vec2 aUV; varying vec3 vMat; varying vec2 vU;', vMain: 'vMat = aMat; vU = aUV;', fPars: 'varying vec3 vMat; varying vec2 vU; vec4 nz(vec2 p){ return texture2D(tNoise,p); }',
    surface: /* glsl */`
      wsRough = vMat.x; wsMetal = vMat.y; float pt = floor(vMat.z+.5); if(pt==4.||pt==5.||pt==6.||pt==9.||pt==11.) wsFar = 0.; vec3 q = vWP; vec2 w2 = abs(wsNormal.y)>.7 ? q.xz : vec2(dot(q.xz, normalize(vec2(-wsNormal.z, wsNormal.x)+1e-4)), q.y); float fd = 1.-smoothstep(20.,90.,wsDist);
      vec4 a = nz(w2*.21), b = nz(w2*vec2(.9,.12)), c = nz(w2*1.7);
      if(pt==1.){ diffuseColor.rgb *= (.74+.36*a.r)*(.86+.28*c.g*fd); float st = smoothstep(.5,.8,nz(w2*vec2(.5,.045)).g)*(1.-abs(wsNormal.y)); diffuseColor.rgb *= 1.-.16*st; wsRough += .05*(c.r-.5); }
      else if(pt==2.){ float sp = c.b; diffuseColor.rgb *= .84+.26*a.r; diffuseColor.rgb *= 1.-.14*smoothstep(.5,.8,b.r); wsRough += .22*(a.g-.5)+.1*(sp-.5)*fd; }
      else if(pt==3.){ // kerb: vU.x = 0 at the road, 1 outside; vU.y = metres along
        float blk = step(.5,fract(vU.y/4.)); float ew = fwidth(vU.y/4.)+.003; float f = fract(vU.y/4.); blk = mix(blk, .5, smoothstep(.2,.8,ew*3.)); vec3 red = vec3(.50,.012,.016), wh = vec3(.70,.69,.65);
        vec3 k = mix(wh, red, blk); vec4 g = nz(q.xz*.8), g2 = nz(q.xz*.13); float chip = smoothstep(.66,.72,g.g*.7+g2.r*.4); k *= .82+.28*g.r; k = mix(k, vec3(.2,.195,.185), chip*.8);
        float ty = smoothstep(.75,.0,vU.x)*(.35+.65*nz(vec2(vU.x*2.1,vU.y*.03)).r); k = mix(k, vec3(.035), clamp(ty*.95,0.,.72)); diffuseColor.rgb = k*diffuseColor.r; wsRough = .56+.25*chip; }
      else if(pt==4.){ float r = sin(vU.x*6.2832/.22); wsNormal = normalize(wsNormal + .0*r); diffuseColor.rgb *= (1.+.1*r*fd)*(.85+.3*a.r)*(1.-.2*smoothstep(.55,.8,b.g)); }
      else if(pt==5.){ // windows: vU in bays and floors. Tall casements with surrounds and shutters; doors and shopfronts at street level
        vec2 f = fract(vU), id = floor(vU), aw = fwidth(vU)+1e-4; float h = fract(sin(dot(id,vec2(12.9,78.2)))*43758.5), h2 = fract(h*57.3), street = 1.-step(.5,id.y), door = street*step(.62,h2);
        #define BOX(l,r) ( smoothstep((l)-aw,(l)+aw,f)*(1.-smoothstep((r)-aw,(r)+aw,f)) )
        vec2 lo = mix(vec2(.36,.27), vec2(.33,.0), door), hi = mix(vec2(.64,.8), vec2(.67,.74), door);
        vec2 i2 = BOX(lo,hi), o2 = BOX(lo-vec2(.035,.03),hi+vec2(.035,.045)), s2 = BOX(vec2(.21,.26),vec2(.79,.81)); float win = i2.x*i2.y, surround = o2.x*o2.y-win, sill = BOX(lo-vec2(.06,.05),vec2(hi.x+.06,lo.y-.015)).x*BOX(lo-vec2(.06,.05),vec2(hi.x+.06,lo.y-.015)).y*(1.-door);
        float key = fract(sin(floor(vU.x/16.)*37.7)*917.3); float open = step(key > .8 ? 1.1 : .3,h)*(1.-street), sh = open*max(s2.x*s2.y-o2.x*o2.y,0.), closed = step(.88,h)*(1.-street); vec2 mp = abs(f-vec2(.5,.6)); float mull = win*(1.-smoothstep(.008,.008+aw.x,mp.x)+.7*(1.-smoothstep(.006,.006+aw.y,mp.y)));
        vec3 wall = diffuseColor.rgb*(.78+.2*a.r+.16*nz(w2*.05).g)*(.94+.12*c.g*fd); wall *= 1.-.2*smoothstep(.16,.0,abs(f.x-.5)-.1)*smoothstep(.27,.0,f.y)*(1.-street)*b.g; // rain marks under sills
        wall *= mix(1., .72, street*(1.-smoothstep(.2-aw.y,.2+aw.y,f.y))); float course = (1.-smoothstep(.03,.03+aw.y,f.y))*step(.5,id.y); wall = mix(wall, wall*1.18, course); wall *= 1.-.25*smoothstep(.0,.03,f.y-.965);
        vec3 trim = mix(vec3(.42,.4,.35), diffuseColor.rgb*1.1, .4), slat = key < .3 ? vec3(.05,.085,.07) : key < .5 ? vec3(.1,.075,.05) : key < .65 ? vec3(.06,.08,.1) : vec3(.27,.26,.23)*(.8+.35*step(.5,fract(f.y*22.))*fd+.1);
        vec3 glass = mix(vec3(.012,.016,.02), vec3(.2,.19,.165), step(.66,h2)*(.5+.3*c.r)*(1.-door)); glass = mix(glass, vec3(.075,.05,.035), door*.85);
        diffuseColor.rgb = mix(wall, trim, clamp(surround*.75+sill,0.,1.)); diffuseColor.rgb = mix(diffuseColor.rgb, slat, max(sh,closed*win)); win *= 1.-closed; diffuseColor.rgb = mix(diffuseColor.rgb, glass, win); diffuseColor.rgb = mix(diffuseColor.rgb, trim*.9, mull*.8*(1.-closed));
        wsRough = mix(.93,.1,win*(1.-door*.8)); wsAO = mix(1.,.55+.45*smoothstep(.0,.14,hi.y-f.y),win); }
      else if(pt==6.){ diffuseColor.rgb *= (.82+.24*a.r)*(1.-.08*smoothstep(.52,.8,b.g)); }
      else if(pt==7.){ diffuseColor.rgb *= .75+.5*a.r; }
      else if(pt==8.){ float gr = nz(vec2(vU.x*3.,vU.y*.25)).g; diffuseColor.rgb *= .62+.7*gr; }
      else if(pt==9.){ float r = sin(vU.x*6.2832/.3), l = fract(vU.y/.34); diffuseColor.rgb *= (.82+.16*r*fd)*(.8+.2*smoothstep(0.,.25,l))*(.7+.6*nz(vU*.37).g); }
      else if(pt==10.){ vec2 br = vU/vec2(.62,.3); br.x += .5*step(.5,fract(br.y*.5)); vec2 id = floor(br), f = fract(br), aw = fwidth(br); vec2 j = smoothstep(vec2(0.),vec2(.05,.09)+aw,f)*(1.-smoothstep(1.-vec2(.05,.09)-aw,vec2(1.),f)); float hh = fract(sin(dot(id,vec2(127.1,311.7)))*43758.5); diffuseColor.rgb *= mix(.55,.78+.4*hh,j.x*j.y)*(.75+.45*a.r); wsRough=.93; }
      else if(pt==11.){ wsRough = .08; diffuseColor.rgb *= .6+.8*fract(sin(floor(vU.x)*91.7+floor(vU.y)*17.)*437.); vec2 f = fract(vU); vec2 aw=fwidth(vU); float mul = 1.-smoothstep(.02,.02+aw.x,f.x)*smoothstep(.03,.03+aw.y,f.y); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.12), mul); wsRough = mix(.08,.5,mul); }
    ` });
}
