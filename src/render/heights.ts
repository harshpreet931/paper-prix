// The finished world seen from straight above, as heights. The reveal uses it to fly clear of hills, trees and stands.
import { DepthTexture, Mesh, NearestFilter, NoBlending, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, UnsignedByteType, UnsignedIntType, WebGLRenderTarget, type Object3D } from 'three';
import type { Track } from '../contracts';
import { FULL_VERT } from './blur';
import type { Pipeline } from './pipeline';
import { revealUniforms } from './reveal';

export interface HeightMap { /** Highest thing within r metres of a point, or -Infinity off the map. */ heightAt(x: number, z: number, r: number): number }

const N = 640, TOP = 3000, MARGIN = 120;
/** Depth goes out as three bytes: every phone can draw and read those, which is not true of float targets. */
function draw(pipeline: Pipeline, track: Track, world: Object3D) {
  const { renderer } = pipeline; let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < track.n; i++) { x0 = Math.min(x0, track.x[i]); x1 = Math.max(x1, track.x[i]); z0 = Math.min(z0, track.z[i]); z1 = Math.max(z1, track.z[i]); }
  x0 -= MARGIN; x1 += MARGIN; z0 -= MARGIN; z1 += MARGIN; const w = x1 - x0, h = z1 - z0;
  const cam = new OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 1, 6000); cam.position.set((x0 + x1) / 2, TOP, (z0 + z1) / 2); cam.up.set(0, 0, -1); cam.lookAt((x0 + x1) / 2, 0, (z0 + z1) / 2); cam.updateMatrixWorld();
  const dt = new DepthTexture(N, N, UnsignedIntType), rt = new WebGLRenderTarget(N, N, { type: UnsignedByteType, depthTexture: dt }), out = new WebGLRenderTarget(N, N, { type: UnsignedByteType, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter });
  const mat = new ShaderMaterial({ vertexShader: FULL_VERT, fragmentShader: 'precision highp float; precision highp sampler2D; uniform sampler2D t; varying vec2 vUv; void main(){ vec3 e = fract(texture2D(t, vUv).r * 0.999999 * vec3(1.0, 255.0, 65025.0)); gl_FragColor = vec4(e.xy - e.yz / 255.0, e.z, 1.0); }', uniforms: { t: { value: dt } }, blending: NoBlending, depthTest: false, depthWrite: false }), geo = new PlaneGeometry(2, 2), q = new Mesh(geo, mat), sc = new Scene(); q.frustumCulled = false; sc.add(q);
  const keep = revealUniforms.uReveal.value, auto = renderer.shadowMap.autoUpdate, was = renderer.getRenderTarget(); revealUniforms.uReveal.value = 1e6; renderer.shadowMap.autoUpdate = false;
  const hidden = world.children.filter(o => !o.visible); for (const o of hidden) o.visible = o.name !== 'grass';           // far props and tyres are put away by distance from the camera
  try { renderer.setRenderTarget(rt); renderer.clear(); renderer.render(pipeline.scene, cam); renderer.setRenderTarget(out); renderer.render(sc, cam); }
  finally { for (const o of hidden) o.visible = false; renderer.setRenderTarget(was); revealUniforms.uReveal.value = keep; renderer.shadowMap.autoUpdate = auto; rt.dispose(); dt.dispose(); mat.dispose(); geo.dispose(); }
  const read = (px: Uint8Array): HeightMap => {
    const top = new Float32Array(N * N); for (let k = 0; k < top.length; k++) { const d = px[k * 4] / 255 + px[k * 4 + 1] / 65025 + px[k * 4 + 2] / 16581375; top[k] = d < .9999 ? TOP - (1 + d * 5999) : -Infinity; }
    return { heightAt(x, z, r) {
      const cx = (x - x0) / w * N, cz = (1 - (z - z0) / h) * N, rx = Math.max(1, Math.ceil(r / w * N)), rz = Math.max(1, Math.ceil(r / h * N)); let m = -Infinity;
      for (let j = Math.max(0, Math.floor(cz - rz)); j <= Math.min(N - 1, cz + rz); j++) for (let i = Math.max(0, Math.floor(cx - rx)); i <= Math.min(N - 1, cx + rx); i++) m = Math.max(m, top[j * N + i]);
      return m;
    } };
  };
  return { out, read, px: new Uint8Array(N * N * 4) };
}
/** Draws the world from above and waits for the answer. It draws the whole circuit, so it also puts every mesh on the GPU. */
export function scanWorld(pipeline: Pipeline, track: Track, world: Object3D): HeightMap {
  const { out, read, px } = draw(pipeline, track, world); try { pipeline.renderer.readRenderTargetPixels(out, 0, 0, N, N, px); } finally { out.dispose(); } return read(px);
}
/** The same without stopping the page while the GPU works. */
export async function scanWorldAhead(pipeline: Pipeline, track: Track, world: Object3D): Promise<HeightMap> {
  const { out, read, px } = draw(pipeline, track, world); try { await pipeline.renderer.readRenderTargetPixelsAsync(out, 0, 0, N, N, px); } finally { out.dispose(); } return read(px);
}
