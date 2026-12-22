// The paper-to-circuit reveal. One vertex term shared by every world material, including shadow depth.
import { MeshDepthMaterial, RGBADepthPacking, type Material, type Mesh } from 'three';

/** uReveal: metres of lap revealed. Set to a large number when the reveal is over. uPaperY: height of the sheet. */
export const revealUniforms = { uReveal: { value: 1e6 }, uPaperY: { value: 0 } };
const HEAD = /* glsl */ `attribute float aS;\nuniform float uReveal;\nuniform float uPaperY;\nvarying float vReveal;\n`;
const BODY = /* glsl */ `
  { float rk = clamp((uReveal - aS) / 120.0, 0.0, 1.0);
    float re = 1.0 - pow(1.0 - rk, 3.0); vReveal = re;
    #ifdef USE_INSTANCING
      transformed *= re;
    #else
      transformed.y = mix(uPaperY, transformed.y, re);
    #endif
  }`;

/**
 * Geometry MUST carry a float attribute `aS` = nearest lap distance in metres:
 * per vertex for world-space meshes (they rise from the sheet), or an InstancedBufferAttribute (instances grow from their origin).
 * Chains any existing onBeforeCompile, so call it after installing your own. The fragment shader may read `varying float vReveal`.
 */
export function applyReveal<T extends Material>(m: T): T {
  const prev = m.onBeforeCompile, key = m.customProgramCacheKey.bind(m)();
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    Object.assign(sh.uniforms, revealUniforms);
    sh.vertexShader = HEAD + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + BODY);
  };
  m.customProgramCacheKey = () => key + '|reveal';
  return m;
}
const depth = new Map<string, MeshDepthMaterial>();
/** Give shadow casters a matching depth material, otherwise shadows appear before their objects. */
export function revealDepth(mesh: Mesh, src?: { map?: any; alphaTest?: number; side?: any }) {
  const k = `${src?.map?.uuid ?? ''}|${src?.alphaTest ?? 0}|${src?.side ?? ''}`;
  let d = depth.get(k);
  if (!d) { d = applyReveal(new MeshDepthMaterial({ depthPacking: RGBADepthPacking, map: src?.map ?? null, alphaTest: src?.alphaTest ?? 0 })); if (src?.side !== undefined) d.side = src.side; depth.set(k, d); }
  mesh.customDepthMaterial = d;
}
