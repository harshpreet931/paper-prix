// Skid marks, tyre smoke, dust, thrown stones and turf, sparks. Fixed pools, no allocation per frame.
import { AddEquation, BufferAttribute, BufferGeometry, Color, CustomBlending, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, NormalBlending, AdditiveBlending, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, SrcColorFactor, Vector3, ZeroFactor, type Light } from 'three';
import type { CarView, Env, FrameCtx, Quality, RaceEvent } from '../contracts';
import type { Ground } from '../sim';
import { carMatrix } from './blur';
import { puffAtlas, rng } from './noise';
import type { Pipeline } from './pipeline';
import { clamp, ramp } from './spring';
import { TIERS } from './tiers';

export interface EffectsOptions { pipeline: Pipeline; ground: Ground; env?: Pick<Env, 'sunDir' | 'sunColor' | 'fogColor'>; quality?: Quality }
export interface Effects {
  update(f: FrameCtx): void;
  /** Feed race events: contact throws sparks. */
  race(e: RaceEvent): void;
  setQuality(q: Quality): void;
  /** Wipe marks and particles (restart, new race). */
  clear(): void;
  dispose(): void;
}

const WX = [0.80, -0.80, 0.77, -0.77], WZ = [1.70, 1.70, -1.70, -1.70], WHEEL_W = [0.14, 0.14, 0.19, 0.19];   // FL FR RL RR, x = left
const MAXQ = 4096, STEP = 0.25;
const FOG = /* glsl */ `uniform vec3 uFogCol; uniform float uFogDen; float fogK(float d) { return 1.0 - exp(-d * d * uFogDen * uFogDen); }`;

export function createEffects(o: EffectsOptions): Effects {
  const { pipeline, ground } = o, rnd = rng(20261222), atlas = puffAtlas();
  let tier = TIERS[o.quality ?? pipeline.quality];
  const sunDir = { value: new Vector3(0.6, 0.4, 0.5) }, sunCol = { value: new Color(4, 3.6, 3) }, sky = { value: new Color(0.5, 0.6, 0.75) }, fogCol = { value: new Color(0.6, 0.65, 0.7) }, fogDen = { value: 0.0004 };
  const lightU = { uSunDir: sunDir, uSunCol: sunCol, uSky: sky, uFogCol: fogCol, uFogDen: fogDen };
  const D = pipeline.depth;

  // =============================================================== skid marks: one ring buffer of quads for all cars
  const sp = new Float32Array(MAXQ * 12), sd = new Float32Array(MAXQ * 16), si = new Uint16Array(MAXQ * 6);     // data: u, v (m), alpha, kind
  for (let i = 0; i < MAXQ; i++) si.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
  const sg = new BufferGeometry(), aP = new BufferAttribute(sp, 3).setUsage(DynamicDrawUsage), aD = new BufferAttribute(sd, 4).setUsage(DynamicDrawUsage);
  sg.setAttribute('position', aP); sg.setAttribute('aD', aD); sg.setIndex(new BufferAttribute(si, 1));
  const skidMat = new ShaderMaterial({
    uniforms: { ...lightU, tNoise: { value: atlas } }, transparent: true, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    blending: CustomBlending, blendEquation: AddEquation, blendSrc: ZeroFactor, blendDst: SrcColorFactor,       // multiplies what is on the road
    vertexShader: /* glsl */ `attribute vec4 aD; varying vec4 vD; varying float vZ; void main() { vD = aD; vec4 p = modelViewMatrix * vec4(position, 1.0); vZ = -p.z; gl_Position = projectionMatrix * p; }`,
    fragmentShader: /* glsl */ `${FOG} uniform sampler2D tNoise; varying vec4 vD; varying float vZ;
      void main() {
        float a = vD.z; if (a <= 0.002) discard;
        float e = abs(vD.x);                                                            // 0 centre, 1 tread edge
        float ribs = texture2D(tNoise, vec2(vD.x * 0.19, vD.y * 0.011)).a, grit = texture2D(tNoise, vec2(vD.x * 0.31, vD.y * 0.37)).a;
        float cover = (0.72 + 0.38 * smoothstep(0.35, 0.85, e)) * (1.0 - smoothstep(0.88, 1.0, e));   // shoulders load up and print darker
        a *= cover * (0.55 + 0.75 * ribs) * (0.72 + 0.5 * grit);
        a = clamp(a, 0.0, 0.93) * (1.0 - fogK(vZ));
        vec3 tint = vD.w < 0.5 ? vec3(0.30, 0.295, 0.30) : (vD.w < 1.5 ? vec3(0.50, 0.40, 0.26) : vec3(0.62, 0.58, 0.52));  // rubber, torn turf, gravel furrow
        gl_FragColor = vec4(mix(vec3(1.0), tint, a), 1.0);
      }`,
  });
  const skids = new Mesh(sg, skidMat); skids.frustumCulled = false; skids.renderOrder = 5; skids.name = 'skids'; pipeline.scene.add(skids);
  let head = 0, dirtyFrom = -1, dirtyN = 0, wrapped = false;
  interface Trail { on: boolean; x: number; y: number; z: number; lx: number; ly: number; lz: number; rx: number; ry: number; rz: number; a: number; len: number; kind: number }
  const trails: Trail[] = Array.from({ length: 32 }, () => ({ on: false, x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0, rx: 0, ry: 0, rz: 0, a: 0, len: 0, kind: 0 }));
  const gs = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0, grip: 1 }, hints = new Int32Array(32).fill(-1);
  function mark(t: Trail, h: number, x: number, z: number, w: number, a: number, kind: number) {
    hints[h] = ground.sample(x, z, hints[h], gs); const y = gs.h + 0.008;
    if (!t.on || t.kind !== kind) { t.on = true; t.kind = kind; t.x = x; t.y = y; t.z = z; t.a = -1; return; }
    const dx = x - t.x, dz = z - t.z, d = Math.hypot(dx, dz); if (d < STEP) return;
    if (d > 6) { t.on = false; return; }
    const px = dz / d * w, pz = -dx / d * w;                                                                      // left of travel
    const py = -(gs.nx * px + gs.nz * pz) / Math.max(0.2, gs.ny), lx = x + px, lz = z + pz, rx = x - px, rz = z - pz, ly = y + py, ry = y - py;
    if (t.a < 0) { t.lx = t.x + px; t.lz = t.z + pz; t.ly = t.y + py; t.rx = t.x - px; t.rz = t.z - pz; t.ry = t.y - py; t.a = 0; }  // fades in
    const q = head, i = q * 12, j = q * 16, v1 = t.len + d;
    sp[i] = t.lx; sp[i + 1] = t.ly; sp[i + 2] = t.lz; sp[i + 3] = t.rx; sp[i + 4] = t.ry; sp[i + 5] = t.rz; sp[i + 6] = lx; sp[i + 7] = ly; sp[i + 8] = lz; sp[i + 9] = rx; sp[i + 10] = ry; sp[i + 11] = rz;
    for (let k = 0; k < 4; k++) { sd[j + k * 4] = k & 1 ? 1 : -1; sd[j + k * 4 + 1] = k < 2 ? t.len : v1; sd[j + k * 4 + 2] = k < 2 ? t.a : a; sd[j + k * 4 + 3] = kind; }
    if (dirtyFrom < 0) dirtyFrom = q; dirtyN++; head = (head + 1) % MAXQ; if (head === 0) wrapped = true;
    t.x = x; t.y = y; t.z = z; t.lx = lx; t.ly = ly; t.lz = lz; t.rx = rx; t.ry = ry; t.rz = rz; t.a = a; t.len = v1 % 4096;
    if (a <= 0.002) t.on = false;
  }
  function flushSkids() {
    if (!dirtyN) return; aP.clearUpdateRanges(); aD.clearUpdateRanges();
    const a = Math.min(dirtyN, MAXQ - dirtyFrom), b = Math.min(dirtyN - a, MAXQ);
    aP.addUpdateRange(dirtyFrom * 12, a * 12); aD.addUpdateRange(dirtyFrom * 16, a * 16);
    if (b > 0) { aP.addUpdateRange(0, b * 12); aD.addUpdateRange(0, b * 16); }
    aP.needsUpdate = aD.needsUpdate = true; dirtyFrom = -1; dirtyN = 0; sg.setDrawRange(0, (wrapped ? MAXQ : head) * 6);
  }
  sg.setDrawRange(0, 0);

  // =============================================================== soft lit smoke and dust
  const NS = 600, px = new Float32Array(NS), py = new Float32Array(NS), pz = new Float32Array(NS), vx = new Float32Array(NS), vy = new Float32Array(NS), vz = new Float32Array(NS);
  const age = new Float32Array(NS).fill(9), life = new Float32Array(NS).fill(1), s0 = new Float32Array(NS), s1 = new Float32Array(NS), rot = new Float32Array(NS), spin = new Float32Array(NS), alpha = new Float32Array(NS), kindS = new Uint8Array(NS), frameS = new Uint8Array(NS), dist = new Float32Array(NS), order = new Uint16Array(NS), groundY = new Float32Array(NS);
  let nextS = 0, liveS = 0; for (let i = 0; i < NS; i++) order[i] = i;
  const bA = new InstancedBufferAttribute(new Float32Array(NS * 4), 4).setUsage(DynamicDrawUsage), bB = new InstancedBufferAttribute(new Float32Array(NS * 4), 4).setUsage(DynamicDrawUsage), bC = new InstancedBufferAttribute(new Float32Array(NS * 2), 2).setUsage(DynamicDrawUsage);
  const quad = () => { const g = new InstancedBufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)); g.setIndex([0, 1, 2, 2, 1, 3]); return g; };
  const smokeG = quad(); smokeG.setAttribute('iA', bA); smokeG.setAttribute('iB', bB); smokeG.setAttribute('iC', bC); smokeG.instanceCount = 0;
  const soft = /* glsl */ `uniform sampler2D tDepth; uniform vec2 uNearFar, uRes;
    float sceneZ() { float d = texture2D(tDepth, gl_FragCoord.xy / uRes).r; return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)); }`;
  const smokeMat = new ShaderMaterial({
    uniforms: { ...lightU, ...D, tPuff: { value: atlas } }, transparent: true, depthTest: false, depthWrite: false,
    blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,   // premultiplied
    vertexShader: /* glsl */ `attribute vec4 iA, iB; attribute vec2 iC; varying vec2 vQ, vUv; varying float vZ, vA, vT, vK, vY; varying vec2 vR; uniform vec3 uSunDir; varying vec3 vSun;
      void main() { // iA: xyz size  iB: rot alpha age01 frame  iC: kind groundY
        float c = cos(iB.x), s = sin(iB.x); vec4 p = viewMatrix * vec4(iA.xyz, 1.0); vec2 q = position.xy;
        p.xy += vec2(q.x * c - q.y * s, q.x * s + q.y * c) * iA.w; vQ = q; vR = vec2(c, s); vZ = -p.z; vA = iB.y; vT = iB.z; vK = iC.x;
        vec2 f = vec2(mod(iB.w, 2.0), floor(iB.w * 0.5)); vUv = (q * 0.485 + 0.5 + f) * 0.5;
        vec4 w = inverse(viewMatrix) * p; vY = w.y - iC.y;
        vSun = mat3(viewMatrix) * uSunDir; gl_Position = projectionMatrix * p; }`,
    fragmentShader: /* glsl */ `${FOG}${soft} uniform sampler2D tPuff; uniform vec3 uSunCol, uSky; varying vec2 vQ, vUv, vR; varying float vZ, vA, vT, vK, vY; varying vec3 vSun;
      void main() {
        vec4 t = texture2D(tPuff, vUv); float r2 = dot(vQ, vQ); if (r2 > 1.0) discard;
        float den = t.b * smoothstep(vT * 0.75 - 0.25, vT * 0.75 + 0.45, t.a + 0.25);                       // thins out from within as it ages
        float fade = clamp((sceneZ() - vZ) / 0.55, 0.0, 1.0) * smoothstep(-0.05, 0.35, vY) * smoothstep(1.2, 3.2, vZ);
        float a = den * vA * fade; if (a < 0.003) discard;
        vec2 n2 = (t.rg - 0.5) * 1.6 + vQ * 0.75; n2 = vec2(n2.x * vR.x - n2.y * vR.y, n2.x * vR.y + n2.y * vR.x);
        vec3 n = normalize(vec3(n2, sqrt(max(0.05, 1.0 - dot(n2, n2)))));
        float wrapL = clamp(dot(n, vSun) * 0.62 + 0.38, 0.0, 1.0), fwd = pow(clamp(-vSun.z * 0.5 + 0.5, 0.0, 1.0), 5.0) * (1.0 - den) * 0.9;
        vec3 alb = vK < 0.5 ? vec3(0.80, 0.81, 0.84) : (vK < 1.5 ? vec3(0.50, 0.43, 0.34) : vec3(0.30, 0.25, 0.17));
        vec3 up = mat3(viewMatrix) * vec3(0.0, 1.0, 0.0);
        vec3 sunC = mix(vec3(dot(uSunCol, vec3(0.3, 0.59, 0.11))), uSunCol, vK < 0.5 ? 0.5 : 0.7);            // dense white smoke scatters many times: less tint
        vec3 lit = alb * (sunC * (wrapL * (1.0 - 0.45 * den) + fwd) * 0.32 + uSky * (0.66 + 0.34 * dot(n, up)));
        lit = mix(lit, uFogCol, fogK(vZ)); gl_FragColor = vec4(lit * a, a);
      }`,
  });
  const smoke = new Mesh(smokeG, smokeMat); smoke.frustumCulled = false; smoke.renderOrder = 2; pipeline.fxScene.add(smoke);
  function puff(kind: number, x: number, y: number, z: number, ux: number, uy: number, uz: number, a: number, size0: number, size1: number, t: number) {
    const i = nextS; nextS = (nextS + 1) % Math.min(NS, tier.smoke);
    px[i] = x; py[i] = y; pz[i] = z; vx[i] = ux; vy[i] = uy; vz[i] = uz; age[i] = 0; life[i] = t; s0[i] = size0; s1[i] = size1; alpha[i] = a; kindS[i] = kind; frameS[i] = rnd() * 4; rot[i] = rnd() * 6.28; spin[i] = (rnd() - 0.5) * 1.4; groundY[i] = y - 0.1;
  }
  function stepSmoke(dt: number, cam: Vector3) {
    liveS = 0; const drag = Math.exp(-dt * 2.4);
    for (let i = 0; i < NS; i++) {
      if (age[i] >= life[i]) { dist[i] = -1; continue; }
      age[i] += dt; const k = age[i] / life[i]; if (k >= 1) { dist[i] = -1; continue; }
      vx[i] = (vx[i] - 0.7) * drag + 0.7; vz[i] = (vz[i] + 0.4) * drag - 0.4; vy[i] = vy[i] * drag + (kindS[i] === 0 ? 0.55 : -0.12) * dt;   // light breeze; tyre smoke is warm and lifts
      px[i] += vx[i] * dt; py[i] = Math.max(groundY[i] + 0.05, py[i] + vy[i] * dt); pz[i] += vz[i] * dt; rot[i] += spin[i] * dt * (1 - k);
      const d = Math.hypot(px[i] - cam.x, py[i] - cam.y, pz[i] - cam.z); dist[i] = d < 1.5 ? -1 : d; if (dist[i] > 0) liveS++;
    }
    for (let a = 1; a < NS; a++) { const v = order[a], d = dist[v]; let b = a - 1; while (b >= 0 && dist[order[b]] < d) { order[b + 1] = order[b]; b--; } order[b + 1] = v; }   // far first; nearly sorted already
    const A = bA.array, B = bB.array, C = bC.array;
    for (let n = 0; n < liveS; n++) {
      const i = order[n], k = age[i] / life[i], g = 1 - (1 - k) * (1 - k), j = n * 4;
      A[j] = px[i]; A[j + 1] = py[i]; A[j + 2] = pz[i]; A[j + 3] = s0[i] + (s1[i] - s0[i]) * g;
      B[j] = rot[i]; B[j + 1] = alpha[i] * Math.min(1, k * 14) * (1 - k) * (1 - k * 0.5); B[j + 2] = k; B[j + 3] = frameS[i]; C[n * 2] = kindS[i]; C[n * 2 + 1] = groundY[i];
    }
    smokeG.instanceCount = liveS; smoke.visible = liveS > 0;
    if (liveS) for (const b of [bA, bB, bC]) { b.clearUpdateRanges(); b.addUpdateRange(0, liveS * b.itemSize); b.needsUpdate = true; }
  }

  // =============================================================== stones, turf (lit chips) and sparks (hot streaks): one ballistic pool each
  function streaks(max: number, hot: boolean) {
    const P = new Float32Array(max * 3), V = new Float32Array(max * 3), L = new Float32Array(max), T = new Float32Array(max).fill(1), G = new Float32Array(max), S = new Float32Array(max), K = new Float32Array(max);
    const g = quad(), iP = new InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(DynamicDrawUsage), iV = new InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(DynamicDrawUsage);
    g.setAttribute('iP', iP); g.setAttribute('iV', iV); g.instanceCount = 0;
    const m = new ShaderMaterial({
      uniforms: { ...lightU, ...D }, transparent: true, depthTest: false, depthWrite: false, blending: hot ? AdditiveBlending : NormalBlending,
      vertexShader: /* glsl */ `attribute vec4 iP, iV; varying vec2 vQ; varying float vZ, vK, vW; void main() { // iP xyz size, iV velocity * shutter + kind or heat
        vec4 a = viewMatrix * vec4(iP.xyz, 1.0), b = viewMatrix * vec4(iP.xyz - iV.xyz, 1.0); vec2 d = a.xy / max(0.1, -a.z) - b.xy / max(0.1, -b.z); float l = length(d); d = l > 1e-5 ? d / l : vec2(0.0, 1.0);
        float w = max(iP.w, -a.z * ${hot ? '0.0019' : '0.0011'}); vW = iP.w / w${hot ? '' : ' * mix(1.0, iP.w / (iP.w + 0.5 * length(iV.xyz)), 0.65)'}; vQ = position.xy; vec4 p = position.y > 0.0 ? a : b; p.xy += (d * position.y + vec2(d.y, -d.x) * position.x) * w; vZ = -p.z; vK = iV.w; gl_Position = projectionMatrix * p; }`,
      fragmentShader: hot
        ? /* glsl */ `${soft} varying vec2 vQ; varying float vZ, vK, vW; void main() { if (sceneZ() < vZ) discard; float c0 = 1.0 - vQ.x * vQ.x, a = c0 * c0 * (0.25 + 0.75 * smoothstep(-1.0, 0.8, vQ.y)); vec3 c = mix(vec3(1.0, 0.16, 0.02), vec3(1.0, 0.50, 0.16), smoothstep(0.1, 0.8, vK)); gl_FragColor = vec4(c * a * vK * vW * 13.0, 1.0); }`
        : /* glsl */ `${soft}${FOG} uniform vec3 uSunCol, uSky; varying vec2 vQ; varying float vZ, vK, vW; void main() { if (sceneZ() < vZ || dot(vQ, vQ) > 1.0) discard; vec3 alb = vK < 1.5 ? vec3(0.32, 0.28, 0.23) : (vK < 2.5 ? vec3(0.07, 0.10, 0.03) : vec3(0.09, 0.06, 0.035)); vec3 c = alb * (uSunCol * (0.065 + 0.06 * vQ.y) + uSky * 0.6); gl_FragColor = vec4(mix(c, uFogCol, fogK(vZ)), vW); }`,
    });
    const mesh = new Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = hot ? 3 : 1; mesh.visible = false; pipeline.fxScene.add(mesh);
    let next = 0, cap = max;
    return {
      setCap(c: number) { cap = Math.min(max, c); },
      add(x: number, y: number, z: number, ux: number, uy: number, uz: number, size: number, t: number, kind: number, floor: number) {
        const i = next; next = (next + 1) % cap; P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z; V[i * 3] = ux; V[i * 3 + 1] = uy; V[i * 3 + 2] = uz; L[i] = t; T[i] = t; S[i] = size; K[i] = kind; G[i] = floor;
      },
      step(dt: number) {
        let n = 0; const A = iP.array, B = iV.array, sh = hot ? 0.012 : 0.0016;
        for (let i = 0; i < max; i++) {
          if (L[i] <= 0) continue; L[i] -= dt; if (L[i] <= 0) continue; const j = i * 3;
          V[j + 1] -= 9.81 * dt; const dr = Math.exp(-dt * (hot ? 1.1 : 0.5)); V[j] *= dr; V[j + 2] *= dr;
          P[j] += V[j] * dt; P[j + 1] += V[j + 1] * dt; P[j + 2] += V[j + 2] * dt;
          if (P[j + 1] < G[i] && V[j + 1] < 0) { P[j + 1] = G[i]; V[j + 1] *= hot ? -0.45 : -0.25; V[j] *= hot ? 0.8 : 0.5; V[j + 2] *= hot ? 0.8 : 0.5; }
          const k = n * 4; A[k] = P[j]; A[k + 1] = P[j + 1]; A[k + 2] = P[j + 2]; A[k + 3] = S[i]; B[k] = V[j] * sh; B[k + 1] = V[j + 1] * sh; B[k + 2] = V[j + 2] * sh; B[k + 3] = hot ? K[i] * Math.min(1, L[i] / T[i] * 1.6) : K[i]; n++;
        }
        g.instanceCount = n; mesh.visible = n > 0;
        if (n) for (const b of [iP, iV]) { b.clearUpdateRanges(); b.addUpdateRange(0, n * 4); b.needsUpdate = true; }
      },
      clear() { L.fill(0); g.instanceCount = 0; }, dispose() { mesh.removeFromParent(); g.dispose(); m.dispose(); },
    };
  }
  const chips = streaks(400, false), sparks = streaks(200, true);
  const applyTier = () => { chips.setCap(tier.debris); sparks.setCap(tier.sparks); nextS = 0; }; applyTier();

  // =============================================================== emission
  const M = new Matrix4(), wp = new Vector3(), carry = new Float32Array(32 * 3), hitWas = new Float32Array(8), cam = new Vector3();
  let sun: Light | null = null, looked = 0;
  function light() {
    if (o.env) sunDir.value.copy(o.env.sunDir).normalize();
    if (!sun || looked-- <= 0) { looked = 240; sun = null; pipeline.scene.traverse(n => { const l = n as Light & { isSunLight?: boolean; isDirectionalLight?: boolean }; if (l.isSunLight || l.isDirectionalLight) sun = sun && sun.intensity > l.intensity ? sun : l; }); }
    const s = sun as Light | null; if (s) sunCol.value.copy(s.color).multiplyScalar(s.intensity); else if (o.env) sunCol.value.set(o.env.sunColor).multiplyScalar(4);
    const fog = pipeline.scene.fog as { color?: Color; density?: number } | null;
    if (o.env) fogCol.value.set(o.env.fogColor); else if (fog?.color) fogCol.value.copy(fog.color);
    fogDen.value = fog?.density ?? 0.0004;
    // sky fill: hemisphere of roughly fog-coloured light, stronger when the sun is weak (overcast)
    const e = pipeline.scene.environmentIntensity; sky.value.copy(fogCol.value).multiplyScalar(0.62 * e + 0.12); sky.value.b *= 1.08;
  }
  /** Turn a rate (per second) into whole particles, carrying the remainder. */
  const count = (slot: number, rate: number, dt: number) => { const c = carry[slot] + rate * dt, n = Math.min(6, Math.floor(c)); carry[slot] = Math.min(1, c - n); return n; };

  function emit(v: CarView, vi: number, dt: number, density: number) {
    carMatrix(v, M); const d2 = Math.hypot(v.pos.x - cam.x, v.pos.z - cam.z), near = d2 < 160, sinY = Math.sin(v.yaw), cosY = Math.cos(v.yaw), fwd = v.vx * sinY + v.vz * cosY;
    for (let w = 0; w < 4; w++) {
      const h = vi * 4 + w, tr = trails[h]; wp.set(WX[w], 0, WZ[w]).applyMatrix4(M);
      const use = v.wheelUse[w], surf = v.wheelSurf[w], loadK = clamp(v.wheelLoad[w] / 5000, 0, 1.6), spinV = Math.abs(v.wheelOmega[w] * 0.33 - fwd), rolling = v.speed > 1.5 || spinV > 2;
      const loose = surf === 2 || surf === 3;
      if (!loose) {
        const over = clamp((use - 1.08) / 0.9, 0, 1), e = rolling && loadK > 0.05 ? over * (0.45 + 0.55 * loadK) : 0;                         // slip energy, 0..1
        if (e > 0.015 || tr.on) mark(tr, h, wp.x, wp.z, WHEEL_W[w], e > 0.015 ? clamp(0.18 + e * 0.8, 0, 0.92) : 0, 0);
        const heat = clamp((use - 1.35) / 1.2, 0, 1) * loadK * clamp((spinV + Math.abs(use) * v.speed * 0.12) / 14, 0, 1);
        if (near && heat > 0.02) for (let n = count(h * 3, heat * (38 + v.speed * 0.9) * density, dt); n > 0; n--) {
          const back = rnd() * Math.min(1, v.speed * dt);                                                                                  // spread along the path of this frame
          puff(0, wp.x - sinY * back + (rnd() - 0.5) * 0.25, wp.y + 0.16, wp.z - cosY * back + (rnd() - 0.5) * 0.25, v.vx * 0.25 + (rnd() - 0.5) * 1.8, 0.35 + rnd() * 0.8, v.vz * 0.25 + (rnd() - 0.5) * 1.8, 0.30 + 0.55 * heat, 0.42, 2.3 + 1.8 * rnd(), 1.1 + rnd() * 0.8);
        }
      } else {
        const go = clamp(v.speed / 30, 0, 1), dig = clamp((use - 0.5) * 0.8, 0, 1) * 0.7 + 0.3;
        if (v.speed > 2) mark(tr, h, wp.x, wp.z, WHEEL_W[w] * 1.1, clamp(0.25 + 0.6 * dig * go, 0, 0.85), surf === 2 ? 1 : 2); else tr.on = false;
        if (!near || v.speed < 4) continue;
        const rate = go * dig * (surf === 3 ? 34 : 13) * density;
        for (let n = count(h * 3 + 1, rate, dt); n > 0; n--) puff(surf === 3 ? 1 : 2, wp.x, wp.y + 0.12, wp.z, v.vx * 0.32 + (rnd() - 0.5) * 2, 0.7 + rnd() * 1.5, v.vz * 0.32 + (rnd() - 0.5) * 2, (surf === 3 ? 0.42 : 0.26) * (0.6 + 0.4 * go), 0.3, 1.7 + rnd() * 1.6, 0.9 + rnd() * 0.9);
        if (d2 < 70) for (let n = count(h * 3 + 2, rate * 2.6, dt); n > 0; n--) {
          const up = 1.4 + rnd() * (1.5 + 3.2 * go), th = 0.1 + rnd() * 0.45;                                                             // thrown up and back relative to the car
          chips.add(wp.x + (rnd() - 0.5) * 0.3, wp.y + 0.05, wp.z + (rnd() - 0.5) * 0.3, v.vx * (1 - th) + (rnd() - 0.5) * 3, up, v.vz * (1 - th) + (rnd() - 0.5) * 3, surf === 3 ? 0.007 + rnd() * 0.012 : 0.008 + rnd() * 0.022, 0.7 + rnd() * 0.6, surf === 3 ? 1 : rnd() < 0.55 ? 2 : 3, wp.y);
        }
      }
    }
    // Plank strikes: floor bottoms at speed when the suspension is fully compressed.
    const squash = Math.max(v.wheelY[0], v.wheelY[1], v.wheelY[2], v.wheelY[3]);
    if (v.speed > 48 && squash > 0.034 && d2 < 260) for (let n = count(vi * 12 + 2, 240 * clamp((squash - 0.034) / 0.012, 0, 1) * density, dt); n > 0; n--) {
      wp.set((rnd() - 0.5) * 0.5, 0.02, -0.4 - rnd() * 1.4).applyMatrix4(M);
      sparks.add(wp.x, wp.y, wp.z, v.vx * (0.55 + rnd() * 0.3) + (rnd() - 0.5) * 5, 0.5 + rnd() * 3, v.vz * (0.55 + rnd() * 0.3) + (rnd() - 0.5) * 5, 0.006, 0.25 + rnd() * 0.5, 0.6 + rnd() * 0.4, wp.y - 0.02);
    }
    if (v.hit > hitWas[vi] + 0.15) { wp.set(0, 0.3, 1.6).applyMatrix4(M); burst(wp.x, wp.y, wp.z, v.vx, v.vz, v.hit); } hitWas[vi] = v.hit;
  }
  function burst(x: number, y: number, z: number, ux: number, uz: number, force: number) {
    const n = Math.min(40, 6 + force * 24) * tier.sparks / 200;
    for (let i = 0; i < n; i++) { const a = rnd() * 6.28, r = rnd() * 6; sparks.add(x, y, z, ux * 0.5 + Math.cos(a) * r, 0.5 + rnd() * 4.5, uz * 0.5 + Math.sin(a) * r, 0.006, 0.3 + rnd() * 0.6, 0.5 + rnd() * 0.5, y - 0.3); }
  }

  return {
    update(f) {
      const dt = Math.min(f.dt, 0.05); light(); cam.setFromMatrixPosition(f.camera.matrixWorld);
      if (dt > 0) for (let i = 0; i < f.views.length && i < 8; i++) emit(f.views[i], i, dt, tier.smoke / 600);
      stepSmoke(dt, cam); chips.step(dt); sparks.step(dt); flushSkids();
    },
    race(e) { if (e.t === 'hit') burst(e.x, e.y, e.z, 0, 0, clamp(e.force, 0, 1.5)); },
    setQuality(q) { tier = TIERS[q]; applyTier(); },
    clear() {
      age.fill(9); chips.clear(); sparks.clear(); for (const t of trails) t.on = false; hints.fill(-1); head = 0; wrapped = false; dirtyFrom = -1; dirtyN = 0; sg.setDrawRange(0, 0); smokeG.instanceCount = 0;
    },
    dispose() { skids.removeFromParent(); sg.dispose(); skidMat.dispose(); smoke.removeFromParent(); smokeG.dispose(); smokeMat.dispose(); chips.dispose(); sparks.dispose(); atlas.dispose(); },
  };
}
