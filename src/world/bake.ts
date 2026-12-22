// Tiling detail maps, computed once on the GPU. Layout for all of them: RG = surface slope, B = tone, A = second channel.
import { BufferAttribute, BufferGeometry, Color, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh, NoBlending, OrthographicCamera, PlaneGeometry, RGBAFormat, RepeatWrapping, Scene, ShaderMaterial, UnsignedByteType, WebGLRenderTarget, type Texture, type WebGLRenderer } from 'three';
import { rng } from './util';

const PERIODIC = /* glsl */`
vec3 h3(vec2 p, float per){ p = mod(p, per); vec3 q = fract(vec3(p.xyx) * vec3(.1031,.1030,.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
float vn(vec2 p, float per){ vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.); return mix(mix(h3(i,per).x, h3(i+vec2(1,0),per).x, f.x), mix(h3(i+vec2(0,1),per).x, h3(i+vec2(1,1),per).x, f.x), f.y); }
float fb(vec2 uv, float per, int oct){ float s=0., a=.5, t=0.; for(int i=0;i<8;i++){ if(i>=oct) break; s += a*vn(uv*per + float(i)*7.3, per); t += a; a *= .5; per *= 2.; } return s/t; }
// distance to cell border, distance to centre, cell id
vec4 cell(vec2 uv, float per, float jit){ vec2 p = uv*per, i = floor(p), f = p-i; float d1=9., d2=9.; vec2 id=vec2(0);
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y); vec2 o=.5+jit*(h3(i+g,per).xy-.5); float d=length(g+o-f); if(d<d1){ d2=d1; d1=d; id=i+g; } else if(d<d2) d2=d; }
  return vec4(d2-d1, d1, mod(id,per)); }
`;
const NOISE = /* glsl */`void main(){ gl_FragColor = vec4(fb(vUv,8.,6), fb(vUv+.37,24.,5), 1.-smoothstep(0.,.9,cell(vUv,18.,.9).y), fb(vUv+.71,96.,3)); }`;
// about 2.4 m of asphalt: packed 6-14 mm stone in dark binder
const ASPHALT = /* glsl */`
vec3 surf(vec2 uv){ vec2 w = uv + .0012*vec2(vn(uv*180.,180.), vn(uv*180.+9.,180.));
  vec4 a = cell(w, 190., .95), b = cell(w+.31, 330., .95); vec3 ra = h3(a.zw+3.,190.), rb = h3(b.zw+5.,330.);
  float sa = step(.36, ra.x) * smoothstep(.02,.34,a.x) * (.55+.45*ra.y), sb = step(.3, rb.x) * smoothstep(.03,.3,b.x) * (.35+.35*rb.y);
  float h = max(sa, sb*.8), tone = sa > sb*.8 ? mix(.55,1.35,ra.z*ra.z) : mix(.5,1.15,rb.z);
  float pit = smoothstep(.62,.8, fb(uv+.2, 40., 4)); h *= 1.-.6*pit;
  return vec3(h, mix(.42, tone, smoothstep(.05,.4,h)), h); }
void main(){ float e=1./1024.; vec3 c=surf(vUv); float hx=surf(vUv+vec2(e,0)).x-surf(vUv-vec2(e,0)).x, hy=surf(vUv+vec2(0,e)).x-surf(vUv-vec2(0,e)).x;
  gl_FragColor = vec4(clamp(vec2(hx,hy)*.55*.5+.5,0.,1.), clamp(c.y*.6,0.,1.), c.z); }`;
const GRAVEL = /* glsl */`
vec3 surf(vec2 uv){ vec4 a=cell(uv,58.,.9), b=cell(uv+.27,104.,.95), c=cell(uv+.61,190.,.95); vec3 ra=h3(a.zw+3.,58.), rb=h3(b.zw+5.,104.), rc=h3(c.zw+1.,190.);
  float ha=step(.45,ra.x)*sqrt(max(0.,1.-pow(a.y/.62,2.)))*smoothstep(0.,.12,a.x)*(.7+.3*ra.y), hb=step(.2,rb.x)*sqrt(max(0.,1.-pow(b.y/.64,2.)))*smoothstep(0.,.14,b.x)*.66, hc=sqrt(max(0.,1.-pow(c.y/.7,2.)))*.38;
  float h=max(ha,max(hb,hc)); float t = h==ha ? ra.z : h==hb ? rb.z : rc.z; return vec3(h, mix(.55,1.3,t), h); }
void main(){ float e=1./1024.; vec3 c=surf(vUv); float hx=surf(vUv+vec2(e,0)).x-surf(vUv-vec2(e,0)).x, hy=surf(vUv+vec2(0,e)).x-surf(vUv-vec2(0,e)).x;
  gl_FragColor = vec4(clamp(vec2(hx,hy)*1.1*.5+.5,0.,1.), clamp(c.y*.6*(.45+.55*smoothstep(0.,.5,c.x)),0.,1.), c.z); }`;

export interface Baked { noise: Texture; asphalt: Texture; grass: Texture; gravel: Texture; dispose(): void }
const cache = new WeakMap<WebGLRenderer, Baked>();
const target = (size: number, depth = false) => { const t = new WebGLRenderTarget(size, size, { format: RGBAFormat, type: UnsignedByteType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, wrapS: RepeatWrapping, wrapT: RepeatWrapping, depthBuffer: depth, anisotropy: 12 }); return t; };

/** Runs `fn` with the renderer's state saved, so baking never disturbs the caller's frame. */
export function offscreen<T>(r: WebGLRenderer, fn: () => T): T {
  const t = r.getRenderTarget(), ac = r.autoClear, c = new Color(), a = r.getClearAlpha(), sh = r.shadowMap.autoUpdate, xr = r.xr.enabled; r.getClearColor(c); r.autoClear = false; r.shadowMap.autoUpdate = false; r.xr.enabled = false;
  try { return fn(); } finally { r.setRenderTarget(t); r.autoClear = ac; r.setClearColor(c, a); r.shadowMap.autoUpdate = sh; r.xr.enabled = xr; }
}

/** Shared by every world on this renderer; built once and kept. */
export function bakeTextures(r: WebGLRenderer): Baked {
  const hit = cache.get(r); if (hit) return hit;
  return offscreen(r, () => {
    const cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new Mesh(new PlaneGeometry(2, 2)), sc = new Scene(); sc.add(quad); quad.frustumCulled = false;
    const full = (frag: string, size: number) => {
      const t = target(size), m = new ShaderMaterial({ vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: 'precision highp float; varying vec2 vUv;\n' + PERIODIC + frag, depthTest: false, depthWrite: false, blending: NoBlending });
      quad.material = m; r.setRenderTarget(t); r.render(sc, cam); m.dispose(); return t;
    };
    const ts = [full(NOISE, 512), full(ASPHALT, 1024), full(GRAVEL, 1024)];
    // grass: 26,000 real blades seen from above on a 1.6 m tile, wrapped by drawing the neighbours too
    const R = rng(91), cnt = 26000, g = new InstancedBufferGeometry(), seg = 4, pos: number[] = [], idx: number[] = [];
    for (let i = 0; i <= seg; i++) { const t = i / seg; pos.push(-1, t, 0, 1, t, 0); if (i) { const b = i * 2; idx.push(b - 2, b - 1, b, b - 1, b + 1, b); } }
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setIndex(idx);
    const a = new Float32Array(cnt * 4), b = new Float32Array(cnt * 4);
    for (let i = 0; i < cnt; i++) { const ang = R() * 6.2832, dead = R() < .13 ? .6 + .4 * R() : R() * .35; a.set([R(), R(), ang, .022 + .04 * R()], i * 4); b.set([.0011 + .0013 * R(), (i / cnt) * .8 + R() * .2, dead, .3 + .7 * R()], i * 4); }
    g.setAttribute('a', new InstancedBufferAttribute(a, 4)); g.setAttribute('b', new InstancedBufferAttribute(b, 4)); g.instanceCount = cnt;
    const gm = new ShaderMaterial({ uniforms: { off: { value: [0, 0] } }, side: 2, blending: NoBlending,
      vertexShader: `attribute vec4 a, b; uniform vec2 off; varying vec4 v; varying vec3 n; void main(){ float t=position.y; vec2 d=vec2(cos(a.z),sin(a.z)), q=vec2(-d.y,d.x); float bend=(b.w-.5)*.5*t*t; vec2 c=a.xy+d*t*a.w+q*bend*a.w; float w=b.x*(1.-.85*t*t); vec2 p=c+q*position.x*w;
        v=vec4(t,b.y,b.z,position.x); n=vec3(d*(.55-.9*t)+q*position.x*.55,1.); gl_Position=vec4((p+off)*2.-1., .9-1.7*(b.y*.55+t*.45), 1.); }`,
      fragmentShader: `varying vec4 v; varying vec3 n; void main(){ vec3 m=normalize(n); float tone=mix(.28,1.,smoothstep(0.,.8,v.x))*mix(.45,1.,v.y)*(.86+.14*abs(v.w)); gl_FragColor=vec4(-m.xy*.5+.5, tone*.8, v.z); }` });
    const gt = target(1024, true), gs = new Scene(), gmesh = new Mesh(g as BufferGeometry, gm); gmesh.frustumCulled = false; gs.add(gmesh);
    r.setRenderTarget(gt); r.setClearColor(new Color(.5, .5, .1), .5); r.clear(true, true, false);
    gt.texture.generateMipmaps = false;
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { if (x === 1 && y === 1) gt.texture.generateMipmaps = true; gm.uniforms.off.value = [x, y]; r.setRenderTarget(gt); r.render(gs, cam); }
    g.dispose(); gm.dispose(); quad.geometry.dispose();
    const out: Baked = { noise: ts[0].texture, asphalt: ts[1].texture, gravel: ts[2].texture, grass: gt.texture, dispose() { for (const t of [...ts, gt]) t.dispose(); cache.delete(r); } };
    cache.set(r, out); return out;
  });
}
