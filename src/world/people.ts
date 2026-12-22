// People. Twelve figures are modelled as distance fields and photographed once from seven directions: what each point is made of,
// which way it faces and how shut in it is. Every spectator is then one lit quad with their own clothes, skin and hair.
// The sheet stores coverage-weighted amounts, never colours, so a far-off crowd averages to the same colours as a near one.
import { Color, DoubleSide, InstancedBufferAttribute, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, MeshStandardMaterial, NoBlending, OrthographicCamera, PlaneGeometry, RawShaderMaterial, GLSL3, RGBAFormat, Scene, UnsignedByteType, WebGLRenderTarget, type Texture, type WebGLRenderer } from 'three';
import { offscreen } from './bake';
import { patch, type Shared } from './materials';
import { hash2, mod } from './util';

const FIGS = 12, YAWS = 7, STEP = .5, CW = 128, CH = 224, COLS = 12, ROWS = 7; // yaw step in radians
// seated, arms, hair, build. arms: 0 lap, 1 folded, 2 one up, 3 both up, 4 phone held up, 5 clapping, 6 hands down. hair: 0 short, 1 long, 2 cap, 3 bun, 4 wide hat, 5 hood
const FIG: [number, number, number, number][] = [[1, 0, 0, 1], [1, 1, 2, 1.08], [1, 5, 1, .92], [0, 3, 2, 1], [1, 4, 0, 1.04], [1, 2, 3, .92], [0, 1, 0, 1.1], [1, 0, 4, 1.02], [0, 5, 1, .94], [1, 0, 1, .95], [0, 4, 2, .98], [0, 6, 0, 1.03]];
export const SEATED = FIG.map((f, k) => [f[0], k]).filter(f => f[0]).map(f => f[1]), STANDING = FIG.map((f, k) => [f[0], k]).filter(f => !f[0]).map(f => f[1]);

const BODY = /* glsl */`precision highp float; layout(location=0) out vec4 oMask; layout(location=1) out vec4 oNorm; in vec2 vUv; uniform vec4 uFig[${FIGS}];
vec4 F; float sd; // figure, seed
float h1(float x){ return fract(sin(x*91.7)*4375.5); }
float vn(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); float n=dot(i,vec3(1.,57.,113.)); return mix(mix(mix(h1(n),h1(n+1.),f.x),mix(h1(n+57.),h1(n+58.),f.x),f.y),mix(mix(h1(n+113.),h1(n+114.),f.x),mix(h1(n+170.),h1(n+171.),f.x),f.y),f.z); }
float smin(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }
float cone(vec3 p, vec3 a, vec3 b, float r0, float r1){ vec3 q=p-a, d=b-a; float t=clamp(dot(q,d)/dot(d,d),0.,1.); return length(q-d*t)-mix(r0,r1,t); }
float ell(vec3 p, vec3 r){ float k=length(p/r), g=length(p/(r*r)); return k*(k-1.)/g; }
// distances to top, trousers, skin, hair
vec4 body(vec3 p){
  float seat=F.x, w=F.w, hipY=mix(.93,.52,seat), hz=mix(0.,-.04,seat), lean=mix(.01,.05,seat)+.05*h1(sd+3.); float cy=hipY+.42, sy=hipY+.5, hy=hipY+.735;
  vec3 hip=vec3(0.,hipY,hz), ch=vec3(0.,cy,hz+lean), hd=vec3(.03*(h1(sd)-.5),hy,hz+lean+.035);
  // a loose shirt or jacket: a flattened barrel hanging from the shoulders to a cut hem, wider than the hips under it
  vec3 tp=(p-vec3(0.,0.,hz+lean*clamp((p.y-hipY)/.42,0.,1.)))*vec3(1.,1.,1.3); float torso=cone(tp,vec3(0.,hipY+.02,0.),vec3(0.,cy+.02,0.),mix(.182,.2,seat)*w,.178*w)*.85;
  torso=smin(torso, cone(p,vec3(-.145*w,sy-.01,ch.z),vec3(.145*w,sy-.01,ch.z),.068,.068), .1); torso=max(torso,hipY-mix(.09,.03,seat)-p.y);
  float leg=1e3, shoe=1e3, arm=1e3, hand=1e3;
  for(int k=0;k<2;k++){ float s=k==0?-1.:1., j=h1(sd+float(k)*7.)-.5; vec3 h=vec3(s*.09*w,hipY-.02,hz), kn, an;
    if(seat>.5){ kn=vec3(s*(.12+.06*j),.5,hz+.43); an=vec3(s*(.11-.05*j),.09,hz+.4+.12*j); } else { kn=vec3(s*.1,.5,.02+.05*j); an=vec3(s*(.115+.03*j),.09,-.01+.05*j); }
    leg=smin(leg,smin(cone(p,h,kn,.088*w,.06),cone(p,kn,an,.058,.043),.03),.02); shoe=min(shoe,cone(p,an+vec3(0.,-.045,-.03),an+vec3(s*.03,-.055,.14),.045,.036));
    vec3 S=vec3(s*.185*w,sy-.012,ch.z), E, H; float a=F.y;
    if(a<.5){ E=S+vec3(s*.055,-.27,.07); H=vec3(s*.09,hipY+.09,hz+.27); }
    else if(a<1.5){ E=S+vec3(s*.05,-.25,.08); H=vec3(-s*.07,cy-.05+.05*s,ch.z+.17); }
    else if(a<2.5){ if(k==1){ E=S+vec3(.1,.17,.08); H=E+vec3(-.03,.26,.02); } else { E=S+vec3(-.07,-.26,.05); H=vec3(-.11,hipY+.1,hz+.25); } }
    else if(a<3.5){ E=S+vec3(s*.12,.18,.06); H=E+vec3(s*(.02+.08*j),.26,.02); }
    else if(a<4.5){ E=S+vec3(s*.05,-.1,.2); H=vec3(s*.055,hy-.02,ch.z+.36); }
    else if(a<5.5){ E=S+vec3(s*.09,-.2,.13); H=vec3(s*.03,cy+.06,ch.z+.33); }
    else { E=S+vec3(s*.06,-.27,-.01); H=E+vec3(s*.01,-.25,.05); }
    float sl=step(.45,h1(sd+11.)); vec3 M=mix(E,H,.93); arm=min(arm,cone(p,S,E,.066*w,.056)); float fo=cone(p,E,M,.053,.04);
    if(sl>.5) arm=smin(arm,fo,.02); else hand=min(hand,cone(p,E,M,.037,.028)); hand=min(hand,ell(p-H,vec3(.036,.045,.036))); }
  torso=smin(torso,arm,.035);
  vec3 q=p-hd; float head=smin(ell(q,vec3(.076,.108,.092)), ell(q-vec3(0.,-.055,.022),vec3(.056,.06,.066)),.04); head=min(head,ell(q-vec3(0.,-.012,.098),vec3(.014,.024,.02))); head=min(head,cone(p,vec3(0.,sy,ch.z),hd-vec3(0.,.06,.02),.056,.05)); head=min(head,ell(vec3(abs(q.x)-.077,q.y+.005,q.z+.005),vec3(.012,.028,.018)));
  float t=F.z, line=min(q.z+mix(.03,.0,step(.5,t)*step(t,1.5)),.052-q.y); float hair=max(max(ell(q-vec3(0.,.012,-.01),vec3(.086,.115,.104)),line),-(q.y+.07)); // the hairline: behind the ears, or above the brow
  if(t>.5&&t<1.5) hair=smin(hair,max(ell(q-vec3(0.,-.09,-.045),vec3(.1,.17,.07)),q.z-.03),.03);
  else if(t>1.5&&t<2.5){ hair=max(ell(q-vec3(0.,.028,-.002),vec3(.09,.1,.104)),-(q.y-.022)); hair=min(hair,ell(q-vec3(0.,.034,.115),vec3(.07,.012,.075))); }
  else if(t>2.5&&t<3.5) hair=min(hair,length(q-vec3(0.,.075,-.1))-.042);
  else if(t>3.5&&t<4.5){ hair=max(ell(q-vec3(0.,.03,0.),vec3(.09,.095,.105)),-(q.y-.03)); hair=min(hair,ell(q-vec3(0.,.034,.01),vec3(.17,.014,.18))); }
  else if(t>4.5) hair=max(ell(q-vec3(0.,.0,-.015),vec3(.112,.145,.122)),min(q.z-.05,.078-q.y));
  if(F.y>3.5&&F.y<4.5){ vec3 b=abs(p-vec3(0.,hy+.005,ch.z+.375))-vec3(.075,.038,.004); shoe=min(shoe,length(max(b,0.))+min(max(b.x,max(b.y,b.z)),0.)-.004); }
  return vec4(torso, min(leg,shoe-.0), min(head,hand), hair); }
float map(vec3 p){ vec4 d=body(p); return min(min(d.x,d.y),min(d.z,d.w)); }
void main(){ vec2 g=vUv*vec2(${COLS}.,${ROWS}.), c=floor(g), f=fract(g); float yaw=(c.y-3.)*${STEP}; int k=int(c.x); F=uFig[k]; sd=float(k)*3.7+1.;
  vec2 xy=vec2((f.x-.5)*1.2,f.y*2.1-.04); float cs=cos(yaw), sn=sin(yaw); mat3 R=mat3(cs,0.,-sn, 0.,1.,0., sn,0.,cs); // columns: view axes in the figure's own space
  float px=1.2/${CW}., t=0., dm=1e3, d=0.; vec3 ro=vec3(xy,1.2), p;
  for(int i=0;i<72;i++){ p=R*vec3(xy,1.2-t); d=map(p); dm=min(dm,d); if(d<.0015||t>2.4) break; t+=d*.8; }
  float cov=clamp(.5-dm/px+.35,0.,1.); if(cov<=0.){ oMask=vec4(0.); oNorm=vec4(0.); return; }
  if(d>=.0015){ t=1.2; float best=1e3, tb=1.2, s=.4; for(int i=0;i<40;i++){ float e=map(R*vec3(xy,1.2-s)); if(e<best){ best=e; tb=s; } s+=.04; } p=R*vec3(xy,1.2-tb); } // rim pixels borrow the nearest surface
  vec2 e=vec2(.004,0.); vec3 n=normalize(vec3(map(p+e.xyy)-map(p-e.xyy),map(p+e.yxy)-map(p-e.yxy),map(p+e.yyx)-map(p-e.yyx)));
  vec4 b=body(p); float m=min(min(b.x,b.y),min(b.z,b.w)); vec4 mask=b.x<=m?vec4(1,0,0,0):b.y<=m?vec4(0,1,0,0):b.z<=m?vec4(0,0,1,0):vec4(0,0,0,1);
  float cloth=mask.x+mask.y; vec3 fq=p*vec3(11.,17.,11.)+sd; vec3 fold=vec3(vn(fq+vec3(.2,0.,0.))-vn(fq),vn(fq+vec3(0.,.2,0.))-vn(fq),vn(fq+vec3(0.,0.,.2))-vn(fq)); n=normalize(n+fold*(cloth*1.5+mask.w*.9));
  float ao=0., wt=1.; for(int i=1;i<=4;i++){ float h=.035*float(i*i)*.55; ao+=wt*max(h-map(p+n*h),0.)/h; wt*=.75; } ao=clamp(1.-ao*.42,.15,1.);
  float sh=ao*(.88+.24*vn(p*vec3(31.,23.,31.))); float hy=mix(.93,.52,F.x)+.735;
  if(mask.x>.5){ float a=h1(sd+21.); if(a<.1) sh*=.72+.5*step(.5,fract(p.y*14.)); else if(a<.3) sh*=p.y>hy-.38?1.1:.66; else if(a<.6) sh*=abs(p.x)<.012?.45:1.; else if(a<.75) sh*=length(p.xy-vec2(0.,hy-.36))<.06?.5:1.; } // stripes, a yoke, a zip, a printed front
  if(mask.y>.5&&p.y<.13) sh*=.32; if(mask.y>.5&&p.y>hy-.1) sh*=.12; if(mask.w>.5) sh*=.7+.6*vn(vec3(p.x*70.,p.y*9.,p.z*70.));
  if(mask.z>.5){ vec3 q=p-vec3(0.,hy,0.); if(q.z>.0&&abs(q.y-.012)<.011&&abs(abs(q.x)-.032)<.016) sh*=h1(sd+31.)<.35?.2:.5; if(q.z>0.&&abs(q.y+.052)<.007&&abs(q.x)<.026) sh*=.6; }
  vec3 v=transpose(R)*n; if(v.z<0.) v=normalize(vec3(v.xy,.05)); oMask=mask*cov; oNorm=vec4((v.xy*.5+.5)*cov,clamp(sh*.8,0.,1.)*cov,cov); }`;

interface Cast { mask: Texture; norm: Texture }
const cache = new WeakMap<WebGLRenderer, Cast>();
function photographPeople(r: WebGLRenderer): Cast {
  const hit = cache.get(r); if (hit) return hit;
  return offscreen(r, () => {
    const t = new WebGLRenderTarget(COLS * CW, ROWS * CH, { count: 2, format: RGBAFormat, type: UnsignedByteType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, depthBuffer: false, anisotropy: 4 });
    const m = new RawShaderMaterial({ glslVersion: GLSL3, depthTest: false, depthWrite: false, blending: NoBlending, uniforms: { uFig: { value: FIG.flat() } }, vertexShader: 'in vec3 position; in vec2 uv; out vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: BODY });
    const g = new PlaneGeometry(2, 2), q = new Mesh(g, m), sc = new Scene(); q.frustumCulled = false; sc.add(q); r.setRenderTarget(t); r.render(sc, new OrthographicCamera(-1, 1, 1, -1, 0, 1)); g.dispose(); m.dispose();
    const out = { mask: t.textures[0], norm: t.textures[1] }; cache.set(r, out); return out;
  });
}

export interface Person { p: [number, number, number]; yaw: number; s: number; fig?: number; top?: string | Color; still?: boolean; /** 0..1 share of sun, for the distance where live shadows end */ sun?: number }
const TOPS = ['#1f242c', '#2b3442', '#dcdad5', '#c4c6c6', '#8b8f93', '#3d4a5c', '#5a6b80', '#22262a', '#7d2a28', '#30343a', '#4b5a48', '#6f7d6a', '#31415c', '#a9b0b4', '#6b2f3a', '#b8923c', '#4f7396', '#a94f34', '#17191d', '#e3e1db', '#556073', '#3a4f45'].map(c => new Color(c));
export function buildPeople(r: WebGLRenderer, list: readonly Person[], u: Shared, lap: number, low: boolean): InstancedMesh {
  const cast = photographPeople(r), n = list.length, g = new PlaneGeometry(1.2, 2.1); g.translate(0, 1.01, 0);
  const aS = new Float32Array(n), aA = new Float32Array(n * 4), aP = new Float32Array(n * 4), M = new Matrix4(), c = new Color();
  const m = patch(new MeshStandardMaterial({ side: DoubleSide, roughness: .88, alphaToCoverage: !low }), 'people' + (low ? 'l' : ''), { ...u, tMask: { value: cast.mask }, tNorm: { value: cast.norm } }, {
    vPars: 'attribute vec4 aA, aP; varying vec2 vU; varying vec3 vR, vF, vTop, vBot, vSkin, vHair; varying float vSun; uniform float uTime; float hh( float x ){ return fract( sin( x*127.1 )*43758.5 ); }',
    // aA: figure, facing, seed, scale. The quad turns to the camera and shows the photograph taken from the nearest direction
    vEnd: /* glsl */`{ vec3 root = instanceMatrix[3].xyz; float grow = 1. - pow( 1. - clamp( ( uReveal - aS )/120., 0., 1. ), 3. ), sd = aA.z; vec2 tc = cameraPosition.xz - root.xz; tc /= max( length( tc ), .01 ); float az = atan( tc.x, tc.y ) - aA.y; az = mod( az + 3.14159, 6.28318 ) - 3.14159;
      float col = clamp( floor( az/${STEP} + 3.5 ), 0., 6. ); vR = vec3( tc.y, 0., -tc.x ); vF = vec3( tc.x, 0., tc.y ); vec2 q = position.xy*aA.w*grow; float live = step( 0., aP.w ), hop = step( .86, hh( sd*3.1 ) )*live*max( 0., sin( uTime*( 5. + 2.*hh( sd ) ) + sd*40. ) )*.07, sway = sin( uTime*( .6 + .7*hh( sd*1.7 ) ) + sd*30. )*.018*q.y*live;
      wsPos = vec4( root + vR*( q.x + sway ) + vec3( 0., q.y + hop, 0. ), 1. ); vWP = wsPos.xyz; vU = ( vec2( aA.x, col ) + clamp( uv, .006, .994 ) )/vec2( ${COLS}., ${ROWS}. ); vSun = abs( aP.w ) - 1.;
      vTop = aP.rgb; float a = hh( sd*5.3 ), b = hh( sd*7.9 ), e = hh( sd*2.3 ); vBot = a < .4 ? vec3( .03, .045, .085 )*( .6 + 1.2*b ) : a < .62 ? vec3( .016, .017, .02 ) : a < .8 ? vec3( .2, .155, .1 )*( .6 + .5*b ) : vec3( .07, .072, .07 ); if( live < .5 ) vBot = vTop;
      vSkin = mix( vec3( .56, .32, .22 ), vec3( .075, .034, .02 ), pow( e, 2.2 ) )*( .85 + .3*b ); bool cap = aA.x == 1. || aA.x == 3. || aA.x == 7. || aA.x == 10.;
      vHair = mix( mix( vec3( .012, .009, .007 ), vec3( .16, .095, .045 ), pow( hh( sd*9.1 ), 2.5 ) ), vec3( .32, .3, .28 ), step( .92, hh( sd*4.7 ) ) ); if( cap ) vHair = b < .3 ? vTop : b < .5 ? vec3( .5, .02, .02 ) : b < .72 ? vec3( .02, .024, .035 ) : b < .88 ? vec3( .58, .56, .52 ) : vec3( .03, .07, .16 ); }`,
    fPars: 'uniform sampler2D tMask, tNorm; varying vec2 vU; varying vec3 vR, vF, vTop, vBot, vSkin, vHair; varying float vSun;',
    surface: /* glsl */`vec4 nt = texture2D( tNorm, vU ); float cov = nt.a, ae = max( fwidth( cov ), .001 ), lod = max( fwidth( vU.x )*${COLS * CW}., fwidth( vU.y )*${ROWS * CH}. );
      float af = mix( clamp( ( cov - .5 )/ae + .5, 0., 1. ), clamp( cov*1.12, 0., 1. ), smoothstep( 3., 9., lod ) ); if( af < ${low ? '.4' : '.03'} ) discard; diffuseColor.a = af; // far away a person is part of a pixel: keep exactly that part
      vec4 mk = texture2D( tMask, vU )/max( cov, .02 ); vec3 nn = vec3( nt.xy/max( cov, .02 )*2. - 1., 0. ); nn.z = sqrt( max( 0., 1. - dot( nn.xy, nn.xy ) ) ); float shd = nt.z/max( cov, .02 )*1.25;
      wsNormal = normalize( vR*nn.x + vec3( 0., nn.y, 0. ) + vF*nn.z ); diffuseColor.rgb = ( vTop*mk.r + vBot*mk.g + vSkin*mk.b + vHair*mk.a )*mix( 1., shd, .8 ); wsAO = clamp( shd, .2, 1. )*.85; wsRough = .88; wsFar = 1.; farSun = vSun;`,
  });
  { const prev = m.onBeforeCompile; m.onBeforeCompile = (sh, rr) => { prev.call(m, sh, rr); sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * wsPos; gl_Position = projectionMatrix * mvPosition;').replace('#include <worldpos_vertex>', 'vec4 worldPosition = wsPos;'); }; }
  const mesh = new InstancedMesh(g, m, n);
  list.forEach((e, q) => { const h = (n0: number) => hash2(q, n0, 77), fig = e.fig ?? (h(1) < .82 ? SEATED : STANDING)[Math.floor(h(2) * (h(1) < .82 ? SEATED : STANDING).length)]; if (e.top) c.set(e.top as Color); else c.copy(TOPS[Math.floor(h(3) * TOPS.length)]); const k = .8 + .3 * h(4);
    M.makeTranslation(...e.p); mesh.setMatrixAt(q, M); aS[q] = mod(e.s, lap); aA.set([fig, e.yaw, h(5) * 50 + .1, (h(6) < .1 ? .8 : .94) + .12 * h(7)], q * 4); aP.set([c.r * k, c.g * k, c.b * k, (1 + (e.sun ?? 1)) * (e.still ? -1 : 1)], q * 4); });
  g.setAttribute('aS', new InstancedBufferAttribute(aS, 1)); g.setAttribute('aA', new InstancedBufferAttribute(aA, 4)); g.setAttribute('aP', new InstancedBufferAttribute(aP, 4)); mesh.computeBoundingSphere(); mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.name = 'crowd'; return mesh;
}
