// Renderer and post stack: scene (MSAA) -> sheet (reveal only) -> N8AO -> smoke and sparks -> velocity -> one merged effect pass.
import { BloomEffect, BlendFunction, EffectComposer, EffectPass, Pass, RenderPass, type Effect } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { HalfFloatType, NoToneMapping, PCFShadowMap, PerspectiveCamera, RGBAFormat, RGBFormat, Scene, UnsignedInt101111Type, Vector2, WebGLRenderer, type Object3D, type Texture, type WebGLRenderTarget } from 'three';
import type { CarView, Quality, RenderPipeline } from '../contracts';
import { SpeedEffect, VelocityPass } from './blur';
import { FilmEffect } from './film';
import { PaperPass } from './paper';
import { pixelRatioFor, tierOf, type Phone } from './tiers';

/** Uniforms any depth-aware material in `fxScene` can share. */
export interface DepthUniforms { tDepth: { value: Texture | null }; uNearFar: { value: Vector2 }; uRes: { value: Vector2 } }

class FxPass extends Pass {
  constructor(private fx: Scene, private cam: PerspectiveCamera, private d: DepthUniforms) { super('FxPass'); this.needsSwap = false; this.needsDepthTexture = true; }
  override setDepthTexture(t: Texture) { this.d.tDepth.value = t; }
  override getDepthTexture() { return this.d.tDepth.value as Texture; }
  override setSize(w: number, h: number) { this.d.uRes.value.set(w, h); }
  override render(r: WebGLRenderer, input: WebGLRenderTarget) {
    if (!this.fx.children.some(o => o.visible)) return;                          // an empty draw still costs a load and a resolve of the whole picture
    this.d.uNearFar.value.set(this.cam.near, this.cam.far);
    const shadows = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false;
    r.setRenderTarget(input); r.render(this.fx, this.cam); r.shadowMap.autoUpdate = shadows;
  }
}

/** The scene, then straight away the news that its many-sample copy is not needed again: tiled GPUs (Apple, phones) skip writing it out. */
class MainPass extends RenderPass {
  /** False when a later pass draws on top of this very buffer. */
  drop = true;
  override render(r: WebGLRenderer, input: WebGLRenderTarget, output: WebGLRenderTarget, dt?: number, stencil?: boolean) {
    super.render(r, input, output, dt, stencil); if (!this.drop || !input.samples) return;
    const fbo = (r.properties.get(input) as { __webglMultisampledFramebuffer?: WebGLFramebuffer }).__webglMultisampledFramebuffer, gl = r.getContext() as WebGL2RenderingContext; if (!fbo) return;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo); gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  }
}

export interface Pipeline extends RenderPipeline {
  /** Smoke, dust and sparks live here. Drawn after AO, with the scene depth readable (no lights: materials are self-lit). */
  readonly composer: EffectComposer; readonly fxScene: Scene; readonly depth: DepthUniforms; readonly paper: PaperPass; readonly film: FilmEffect;
  /** Feed the interpolated cars every frame, before render(). Needed for car-sharp motion blur and exhaust haze. */
  setCars(views: readonly CarView[]): void;
  /** Tell the blur that the camera cut, so the first new frame is not smeared. */
  cut(): void;
  /** 0 = no motion blur (reduced motion), 1 = 1/120 s shutter. High tier only. */
  blur: number;
  /** Heat haze strength, 0-1. High tier only. Use about 1 at noon, 0.7 golden, 0 overcast. */
  haze: number;
  /** Ambient occlusion strength, 0-1. */
  aoAmount: number;
  /** While only the flat sheet is on screen the world behind it is not drawn at all. */
  sheetOnly: boolean;
  /** 0.7-1, multiplied into the tier's pixel ratio. */
  renderScale: number;
  /** On while a long trackside lens is live: ground fills the frame and costs most there, and the lens hides a softer picture. */
  tele: boolean;
  /** Last measured GPU time of a frame in ms, or 0 when the browser has no timer query. */
  readonly gpuMs: number; readonly gpuTimer: boolean;
  readonly contextLost: boolean;
  /** A restored context has lost everything drawn into render targets (sky light, baked textures): offer a page reload. */
  onContext(cb: (state: 'lost' | 'restored') => void): () => void;
  /** Compile every shader used by scene + fxScene, then draw one hidden frame so textures and shadows are on the GPU. `before` runs right before that frame, in the same task. */
  warm(before?: () => void): Promise<void>;
  /** Only the first half of warm(): for something added to a scene that is already warm. */
  compile(): Promise<void>;
}

/** `phone`: a touch device; Low then means what that device was measured to manage. */
export function createPipeline(canvas: HTMLCanvasElement, quality: Quality = 'medium', phone?: Phone): Pipeline {
  const renderer = new WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, alpha: false, powerPreference: 'high-performance' });
  renderer.toneMapping = NoToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = PCFShadowMap;
  renderer.info.autoReset = false; renderer.debug.checkShaderErrors = import.meta.env.DEV;                 // asking for errors waits for the compiler, every time
  const scene = new Scene(), fxScene = new Scene(), camera = new PerspectiveCamera(58, 1, 0.3, 4000);
  scene.name = 'world'; fxScene.name = 'fx'; scene.add(camera);
  const composer = new EffectComposer(renderer, { frameBufferType: HalfFloatType, multisampling: 0 });
  const depth: DepthUniforms = { tDepth: { value: null }, uNearFar: { value: new Vector2(0.3, 4000) }, uRes: { value: new Vector2(1, 1) } };
  const main = new MainPass(scene, camera), paper = new PaperPass(camera), fx = new FxPass(fxScene, camera, depth);
  const film = new FilmEffect();
  composer.addPass(main); composer.addPass(paper); composer.addPass(fx);
  let ao: N8AOPostPass | null = null, vel: VelocityPass | null = null, speed: SpeedEffect | null = null, bloom: BloomEffect | null = null, last: EffectPass | null = null;
  let q = quality, scale = 1, blur = 1, haze = 0.7, aoK = 1, lost = false, near = 0, far = 0, cssW = 0, cssH = 0, dead = false, lastDt = 1 / 60;
  const listeners = new Set<(s: 'lost' | 'restored') => void>();

  // ---- GPU timer: one query in flight at a time
  const gl = renderer.getContext() as WebGL2RenderingContext;
  let ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  let query: WebGLQuery | null = null, waiting = false, gpuMs = 0;
  const poll = () => {
    if (!ext || !query || !waiting) return;
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) { waiting = false; return; }
    if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) { gpuMs = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6; waiting = false; }
  };

  // The many-sample scene buffer in 32 bits a pixel instead of 64, where the GPU can draw to it. Film grain covers the coarser steps.
  const packs = (() => { try { return !!gl.getExtension('EXT_color_buffer_float') && Math.max(0, ...(gl.getInternalformatParameter(gl.RENDERBUFFER, gl.R11F_G11F_B10F, gl.SAMPLES) as Int32Array)) >= 4; } catch { return false; } })();
  const pack = (on: boolean) => { const t = composer.inputBuffer.texture, type = on ? UnsignedInt101111Type : HalfFloatType; if (t.type !== type) { t.type = type; t.format = on ? RGBFormat : RGBAFormat; composer.inputBuffer.dispose(); } };
  const samples = (n: number) => { if (composer.inputBuffer.samples !== n) { composer.inputBuffer.samples = n; composer.inputBuffer.dispose(); } };
  /** On a dense screen two samples look like four: the steps are too small to see. */
  const sampleCount = () => Math.min(tierOf(q, phone).msaa, q !== 'low' && (devicePixelRatio || 1) >= 1.5 ? 2 : 8);

  const drop = (p: Pass | null) => { if (p) { composer.removePass(p); p.dispose(); } };
  function build() {
    const t = tierOf(q, phone);
    if (last) { composer.removePass(last); (last as unknown as { setEffects(e: Effect[]): void }).setEffects([]); (last as unknown as Pass).dispose(); last = null; }   // keep film alive: it is shared
    if (ao) { const a = ao as unknown as { depthMipAtlas?: { releaseTarget?(): void; dispose?(): void }; depthDownsampleTarget?: { dispose(): void }; bluenoise?: Texture }; (a.depthMipAtlas?.dispose ?? a.depthMipAtlas?.releaseTarget)?.call(a.depthMipAtlas); a.depthDownsampleTarget?.dispose(); a.bluenoise?.dispose(); }
    drop(ao); drop(vel); ao = vel = null; speed?.dispose(); bloom?.dispose(); speed = null; bloom = null;
    pack(false); composer.multisampling = sampleCount();                          // passes copy the buffer's type as they are added
    // Only the scene is drawn with many samples. Full-screen passes write to the other buffer, where they would cost four times the memory for nothing.
    if (composer.outputBuffer.samples) { composer.outputBuffer.samples = 0; composer.outputBuffer.dispose(); }
    main.drop = !!t.ao;
    const s = renderer.getDrawingBufferSize(new Vector2());
    if (t.ao) {
      ao = new N8AOPostPass(scene, camera, s.x, s.y); ao.autoDetectTransparency = false;
      Object.assign(ao.configuration, { transparencyAware: false, aoRadius: 0.8, distanceFalloff: 1, intensity: 2.5, halfRes: true, gammaCorrection: false });
      ao.setQualityMode(t.ao); composer.addPass(ao, 2);
    }
    const fxs: Effect[] = [];
    if (t.blur) { vel = new VelocityPass(camera); composer.addPass(vel); speed = new SpeedEffect(vel, camera); fxs.push(speed); }
    if (t.bloom) { bloom = new BloomEffect({ blendFunction: BlendFunction.ADD, mipmapBlur: true, intensity: 0.12, luminanceThreshold: 4, luminanceSmoothing: 0.3 }); fxs.push(bloom); }
    fxs.push(film);
    last = new EffectPass(camera, ...fxs); composer.addPass(last);
    if (packs) pack(true); near = 0; if (!main.enabled) { if (ao) ao.enabled = false; if (vel) vel.enabled = false; }
  }
  let tele = false;
  /** The composer leaves its depth textures at the old size until each is next drawn into. During the reveal one is read first, and stays too small. */
  function setBuffers(w: number, h: number, style: boolean) {
    composer.setSize(w, h, style); const stable = (composer as unknown as { depthRenderTarget: WebGLRenderTarget | null }).depthRenderTarget;
    for (const t of [composer.inputBuffer, composer.outputBuffer, stable]) { const d = t?.depthTexture; if (!t || !d || (d.image.width === t.width && d.image.height === t.height)) continue; d.image.width = t.width; d.image.height = t.height; d.dispose(); d.needsUpdate = true; t.dispose(); }
  }
  function resize(force = false) {
    const w = Math.max(1, canvas.clientWidth || innerWidth), h = Math.max(1, canvas.clientHeight || innerHeight);
    const pr = pixelRatioFor(q, devicePixelRatio || 1, w, h, phone) * (tele ? Math.min(scale, 0.75) : scale);
    if (!force && w === cssW && h === cssH && pr === renderer.getPixelRatio()) return;
    cssW = w; cssH = h; renderer.setPixelRatio(pr); renderer.setSize(w, h, false); setBuffers(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix(); vel?.cut();
  }
  function draw(dt: number) {
    if (camera.near !== near || camera.far !== far) { near = camera.near; far = camera.far; last!.mainCamera = camera; }
    camera.updateMatrixWorld();
    if (ao && ao.configuration.intensity !== 2.5 * aoK) ao.configuration.intensity = 2.5 * aoK;
    if (vel) vel.strength = blur;
    if (speed) speed.haze = haze * film.look;
    if (bloom) bloom.blendMode.opacity.value = film.look;
    renderer.info.reset(); composer.render(dt);
  }
  const onLost = (e: Event) => { e.preventDefault(); lost = true; waiting = false; query = null; for (const f of listeners) f('lost'); };
  const onBack = () => { lost = false; ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); vel?.cut(); for (const f of listeners) f('restored'); };
  canvas.addEventListener('webglcontextlost', onLost); canvas.addEventListener('webglcontextrestored', onBack);

  build(); resize(true);

  const api: Pipeline = {
    renderer, scene, camera, composer, fxScene, depth, paper, film,
    get quality() { return q; }, set quality(v) { api.setQuality(v); },
    get blur() { return blur; }, set blur(v) { blur = v; },
    get haze() { return haze; }, set haze(v) { haze = v; },
    get aoAmount() { return aoK; }, set aoAmount(v) { aoK = v; },
    get sheetOnly() { return !main.enabled; }, set sheetOnly(v) { if (v === main.enabled) { main.enabled = fx.enabled = !v; if (ao) ao.enabled = !v; if (vel) vel.enabled = !v; } },
    get renderScale() { return scale; }, set renderScale(v) { v = Math.min(1, Math.max(0.5, v)); if (v !== scale) { scale = v; resize(true); } },
    get tele() { return tele; }, set tele(v) { if (v !== tele) { tele = v; resize(true); } },
    get gpuMs() { return gpuMs; }, gpuTimer: !!ext, get contextLost() { return lost; },
    setQuality(v) { if (v === q) return; q = v; build(); resize(true); },
    resize: () => resize(false),
    setCars(v) { vel?.setCars(v); },
    cut() { vel?.cut(); },
    render(dt) {
      if (lost || dead) return;
      poll();
      const time = ext && !waiting; if (time) { query ??= gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, query!); }
      if (dt > 0) lastDt = dt; draw(dt);
      if (time) { gl.endQuery(ext.TIME_ELAPSED_EXT); waiting = true; }
    },
    async compile() {
      if (lost) return;
      const rt = renderer.getRenderTarget(); renderer.setRenderTarget(composer.inputBuffer);        // programs depend on the target
      renderer.compile(scene, camera); renderer.compile(fxScene, camera); renderer.setRenderTarget(rt);
      // Not three's compileAsync: it keeps asking about its programs after the context is lost or the page has moved on. This list holds live ones only.
      if (gl.getExtension('KHR_parallel_shader_compile')) while (!lost && !dead && !renderer.info.programs!.every(p => (p as unknown as { isReady(): boolean }).isReady())) await new Promise(f => setTimeout(f, 10));
    },
    async warm(before) {
      await api.compile();
      if (!lost && !dead) { before?.(); draw(1 / 60); vel?.cut(); }
    },
    capture(w, h, pan) {
      if (lost) return Promise.reject(new Error('graphics context lost'));
      const pr = renderer.getPixelRatio(), asp = camera.aspect, look = film.look, n = composer.inputBuffer.samples; film.look = 1; if (tierOf(q, phone).msaa >= 4) samples(4);
      renderer.setPixelRatio(1); renderer.setSize(w, h, false); setBuffers(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix(); if (vel) { vel.replay = true; vel.pan = pan ?? null; } draw(pan ? 1 / 60 : lastDt); if (vel) vel.pan = null;   // without a pan: same streaks as the frame on screen
      // toBlob snapshots the drawing buffer synchronously, so the screen can be restored in the same task: no flicker.
      const blob = new Promise<Blob>((ok, no) => canvas.toBlob(b => b ? ok(b) : no(new Error('capture failed')), 'image/png'));
      film.look = look; samples(n); renderer.setPixelRatio(pr); renderer.setSize(cssW, cssH, false); setBuffers(cssW, cssH, false);
      camera.aspect = asp; camera.updateProjectionMatrix(); draw(lastDt); if (vel) vel.replay = false;
      return blob;
    },
    onContext(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    dispose() {
      if (dead) return; dead = true; listeners.clear();
      canvas.removeEventListener('webglcontextlost', onLost); canvas.removeEventListener('webglcontextrestored', onBack);
      if (query) gl.deleteQuery(query);
      composer.dispose(); renderer.dispose();
    },
  };
  return api;
}
/** Free every geometry, material and texture under a node. */
export function disposeTree(root: Object3D) {
  root.traverse(o => {
    const m = o as unknown as { geometry?: { dispose(): void }; material?: unknown; dispose?: () => void };
    m.geometry?.dispose();
    for (const mat of [m.material].flat() as ({ dispose(): void } & Record<string, { isTexture?: boolean; dispose(): void }>)[]) {
      if (!mat) continue; for (const k in mat) if (mat[k]?.isTexture) mat[k].dispose(); mat.dispose();
    }
  });
  root.removeFromParent();
}
