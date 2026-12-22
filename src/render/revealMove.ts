// The signature move: one uncut 5.2 s shot from the flat pencil drawing to the grid.
//   0.0-0.5  still. The 3D view shows the sheet, pixel for pixel.
//   0.5-1.9  the road opens out of the line from the start, tip leading, throwing a soft shadow on the paper.
//   1.4-3.2  the camera tilts. Paper folds into relief, turns to pencil rendering, then to the real world, along a front spreading from the road.
//   3.2-5.2  the camera follows the lap to the start straight, low, and settles behind the player's car with zero velocity.
import { Matrix4, Vector3, type Object3D } from 'three';
import type { Env, Track } from '../contracts';
import type { Ground } from '../sim';
import { newPose, type CameraPose } from './cameras';
import { buildField, type TrackField } from './field';
import { scanWorld, type HeightMap } from './heights';
import type { SheetPlane } from './paper';
import type { Pipeline } from './pipeline';
import { revealUniforms } from './reveal';
import { clamp, mix, ramp, wrap } from './spring';

export const REVEAL_SECONDS = 5.2;
const FOV0 = 34, SKIP_SECONDS = 0.55, FADE_SECONDS = 0.4;

export interface RevealOptions {
  pipeline: Pipeline; track: Track; ground: Ground; sheet: SheetPlane;
  /** Writes the pose to land on: pass `(p) => rig.landing(playerView, p)`. Read once, in worldReady(). */
  landing: (out: CameraPose) => CameraPose;
  env?: Pick<Env, 'setFade' | 'sunDir'>;
  reducedMotion?: boolean;
  /** Made ahead of time while the sheet was still up. Without them they are made on the spot, which costs a few frames. */
  field?: TrackField;
  /** The circuit's own node, for the height scan. */
  world?: () => Object3D;
  /** Sound cues: 'rise' as the road starts to leave the paper, 'fly' as the camera drops, 'land' at the end. */
  onBeat?: (b: 'rise' | 'fly' | 'land') => void;
}
export interface Reveal {
  /** Load the sheet and draw it once, so the 2D sheet can be hidden without a flash. Does not need the world. */
  prepare(): void;
  /** Call when world, env and cars are in the scene. Compiles, scans heights, then lets the shot run past 0.5 s. */
  worldReady(ahead?: { heights?: HeightMap | null; warm?: boolean }): Promise<void>;
  start(): void;
  /** Advance. Sets the camera, so do not update the camera rig meanwhile. Returns true while the shot is running. */
  update(dt: number): boolean;
  /** Runs the rest of the shot in about half a second. */
  skip(): void;
  readonly active: boolean; readonly time: number; readonly waiting: boolean;
  /** Draws the present moment again, after something else has used the picture. */
  redraw(): void;
  /** Jump to an exact time (tests, stills). */
  seek(t: number): void;
  /** Restores the world to normal and frees the sheet. Called automatically when the shot ends. */
  finish(): void;
  dispose(): void;
}

/** Monotone cubic through (t, v) keys, flat at both ends. */
export function track1(keys: readonly (readonly [number, number])[]) {
  const n = keys.length, m = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    const a = (keys[i][1] - keys[i - 1][1]) / (keys[i][0] - keys[i - 1][0]), b = (keys[i + 1][1] - keys[i][1]) / (keys[i + 1][0] - keys[i][0]);
    m[i] = a * b > 0 ? 2 * a * b / (a + b) : 0;
  }
  const at = (t: number) => {
    if (t <= keys[0][0]) return keys[0][1]; if (t >= keys[n - 1][0]) return keys[n - 1][1];
    let i = 0; while (t > keys[i + 1][0]) i++;
    const h = keys[i + 1][0] - keys[i][0], u = (t - keys[i][0]) / h, u2 = u * u, u3 = u2 * u;
    return keys[i][1] * (2 * u3 - 3 * u2 + 1) + m[i] * h * (u3 - 2 * u2 + u) + keys[i + 1][1] * (3 * u2 - 2 * u3) + m[i + 1] * h * (u3 - u2);
  };
  // Averaging over a short window removes the acceleration steps at the keys, so the move has no visible gear changes.
  const W = 0.14, K = [0.0625, 0.25, 0.375, 0.25, 0.0625];
  return (t: number) => { let s = 0; for (let i = 0; i < 5; i++) s += K[i] * at(t + (i - 2) * W / 2); return s; };
}

/** World rectangle covered by the sheet canvas. */
export function sheetWorldRect(track: Pick<Track, 'sheet'>, p: Pick<SheetPlane, 'rect' | 'scale' | 'ox' | 'oy'>) {
  const s = track.sheet, k = s.mPerUnit; return { x: (-p.ox / p.scale - s.cx) * k, z: (-p.oy / p.scale - s.cy) * k, w: p.rect.width / p.scale * k, h: p.rect.height / p.scale * k };
}
/** Camera straight above the sheet plane. A plane square to the view maps by one uniform scale, so perspective is exact here. */
export function handoverView(track: Pick<Track, 'sheet'>, p: SheetPlane, viewW: number, viewH: number, fov = FOV0) {
  const w = sheetWorldRect(track, p), k = w.w / p.rect.width;                    // metres per CSS pixel
  return { x: w.x + (viewW / 2 - p.rect.x) * k, z: w.z + (viewH / 2 - p.rect.y) * k, height: viewH * k / 2 / Math.tan(fov * Math.PI / 360), metresPerPx: k };
}

const _m = new Matrix4(), _f = new Vector3(), _u = new Vector3(), _r = new Vector3(), _a = new Vector3();
/** Orbit pose about a focus: tilt 0 looks straight down with `yaw` up the screen, 90 degrees looks level along `yaw`. */
export function orbit(fx: number, fy: number, fz: number, dist: number, tilt: number, yaw: number, out: CameraPose) {
  const st = Math.sin(tilt), ct = Math.cos(tilt), sx = Math.sin(yaw), sz = Math.cos(yaw);
  _f.set(sx * st, -ct, sz * st); _u.set(sx * ct, st, sz * ct); _r.crossVectors(_f, _u);
  out.quat.setFromRotationMatrix(_m.makeBasis(_r, _u, _a.copy(_f).negate())); out.pos.set(fx, fy, fz).addScaledVector(_f, -dist); return out;
}

export function createReveal(o: RevealOptions): Reveal {
  const { pipeline, track, ground, sheet } = o, { camera, paper, film, renderer } = pipeline, u = paper.u;
  const reduced = !!o.reducedMotion, L = track.length;
  let t = 0, running = false, ready = false, loading = false, warp = 1, done = false, dead = false, beat = 0, prevBlur = pipeline.blur;
  const land = newPose(), p = newPose();
  let paperY = Infinity; for (let i = 0; i < track.n; i++) paperY = Math.min(paperY, track.y[i]); paperY -= 1;
  let landTilt = 1.4, landYaw = 0, landDist = 7; const landFocus = new Vector3();
  let runUp = 320, startS = 0; const lift = new Float32Array(66);
  const view = () => handoverView(track, sheet, renderer.domElement.clientWidth || innerWidth, renderer.domElement.clientHeight || innerHeight);
  let v0 = view();

  // ---- timing curves (seconds)
  const kDist = track1([[0.66, 0], [1.5, 0.012], [2.1, 0.085], [2.7, 0.27], [3.3, 0.53], [4.15, 0.83], [5.06, 1]]);     // of ln(distance)
  const kTilt = track1([[1.35, 0], [2.3, 0.33], [3.2, 0.735], [4.1, 0.93], [5.06, 1]]);
  const kYaw = track1([[1.35, 0], [2.4, 0.42], [3.3, 0.92], [4.1, 1], [5.06, 1]]);
  const kFocus = track1([[1.3, 0], [2.3, 0.45], [3.2, 1], [5.06, 1]]);
  const kRun = track1([[1.6, 0], [3.0, 0.22], [4.2, 0.80], [5.06, 1]]);
  const kFov = track1([[1.0, 0], [3.2, 1], [5.06, 1]]);
  const kLand = track1([[3.2, 0], [5.06, 1]]);
  const tip = (x: number) => { const k = clamp((x - 0.5) / 1.45, 0, 1); return (0.30 * k + 0.70 * k * k * (3 - 2 * k)) * (L + 440); };
  const spread = track1([[1.25, 0], [1.9, 70], [2.5, 330], [3.05, 1100], [3.45, 3600], [4.1, 20000]]);
  const drape = track1([[0.66, 0], [1.5, 1]]), relief = track1([[0.9, 0], [1.9, 1]]), look = track1([[1.5, 0], [2.9, 1]]), sky = track1([[1.7, 0], [3.05, 1]]), reach = track1([[1.45, Math.log(70)], [2.35, Math.log(5000)]]), shadow = track1([[0.66, 0], [1.1, 1], [2.1, 1], [3.0, 0]]);

  const at = { x: 0, y: 0, z: 0, yaw: 0 }, at2 = { x: 0, y: 0, z: 0, yaw: 0 };
  /** Lap position, smoothed so the camera does not copy every kink of the road. */
  function along(s: number, w: number, out: typeof at) {
    let x = 0, y = 0, z = 0; for (let i = -2; i <= 2; i++) { ground.place(s + i * w, 0, at2); x += at2.x; y += at2.y; z += at2.z; }
    out.x = x / 5; out.y = y / 5; out.z = z / 5; return out;
  }
  function solve(time: number, out: CameraPose) {
    const f = kFocus(time), r = kRun(time), e = kLand(time), s = startS - runUp * (1 - r);
    along(s, mix(28, 0, e), at);
    const D = Math.exp(mix(Math.log(v0.height), Math.log(landDist), kDist(time)));
    const fx = mix(mix(v0.x, at.x, f), landFocus.x, e), fy = mix(mix(paperY, at.y, f), landFocus.y, e), fz = mix(mix(v0.z, at.z, f), landFocus.z, e);
    orbit(fx, fy, fz, D, landTilt * kTilt(time), Math.PI + wrap(landYaw - Math.PI) * kYaw(time), out);
    const j = clamp(time / REVEAL_SECONDS, 0, 1) * 64, a = Math.floor(j); out.pos.y += mix(lift[a], lift[a + 1], j - a);
    out.fov = mix(mix(FOV0, 40, kFov(time)), land.fov, e);
    if (time >= REVEAL_SECONDS - 1e-6) { out.pos.copy(land.pos); out.quat.copy(land.quat); out.fov = land.fov; }
    const h = Math.max(0, out.pos.y - at.y);
    out.near = clamp(h * 0.02, land.near, 600); return out;
  }
  function planLanding() {
    o.landing(land); _f.set(0, 0, -1).applyQuaternion(land.quat);
    landTilt = Math.acos(clamp(-_f.y, -1, 1)); landYaw = Math.atan2(_f.x, _f.z); landDist = 7;
    landFocus.copy(land.pos).addScaledVector(_f, landDist);
    const loc = { i: 0, s: 0, n: 0, heading: 0 }; ground.locate(landFocus.x, landFocus.z, -1, loc); startS = loc.s;
    // Longest clean run-up: stop where the road has turned more than 50 degrees, or at a bridge that would block the way.
    const max = Math.min(420, L * 0.16); runUp = 60;
    for (let d = 10; d <= max; d += 10) {
      ground.place(startS - d, 0, at); if (Math.abs(wrap(at.yaw - landYaw)) > 0.87) break;
      const i = Math.round((((startS - d) % L) + L) % L / track.ds); if (track.bridges.some(b => { const q = Math.abs(b.under - i); return Math.min(q, track.n - q) * track.ds < 30; })) break;
      runUp = d;
    }
  }
  /** Lifts the flight clear of hills, trees and stands. */
  function planLift(map: HeightMap) {
    lift.fill(0); const { heightAt } = map;
    const need = new Float32Array(66);
    for (let i = 0; i <= 64; i++) {
      const time = i / 64 * REVEAL_SECONDS; solve(time, p); const settle = ramp(time, 4.1, 4.75); if (settle >= 1) continue;    // the last stretch is over our own piece of road
      const g = heightAt(p.pos.x, p.pos.z, mix(21, 4, settle)); if (g > -Infinity) need[i] = Math.max(0, g + mix(10, 1.5, settle) - p.pos.y) * (1 - settle);
    }
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i <= 64; i++) { let m = 0; for (let k = -6; k <= 6; k++) m = Math.max(m, (need[clamp(i + k, 0, 64)] ?? 0) * (0.5 + 0.5 * Math.cos(k / 7 * Math.PI))); lift[i] = m; }
    for (let pass = 0; pass < 3; pass++) for (let i = 1; i < 64; i++) lift[i] = (lift[i - 1] + 2 * lift[i] + lift[i + 1]) / 4;
    lift[0] = 0; for (let i = 0; i <= 12; i++) lift[i] *= ramp(i, 6, 12); for (let i = 48; i <= 65; i++) lift[i] *= 1 - ramp(i, 48, 61);
  }

  function pose(c: CameraPose) {
    camera.position.copy(c.pos); camera.quaternion.copy(c.quat); camera.fov = c.fov; camera.near = c.near; camera.far = Math.max(mix(4000, 9000, ramp(c.near, 0.3, 4)), c.near * 80); camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  }
  function apply() {
    if (reduced) {
      const k = clamp(t / FADE_SECONDS, 0, 1); u.uFlat.value = 1 - k * k * (3 - 2 * k); film.look = pipeline.aoAmount = 1 - u.uFlat.value; revealUniforms.uReveal.value = 1e6; o.env?.setFade(1);
      if (ready) pose(land); else u.uFlat.value = 1; return;
    }
    revealUniforms.uReveal.value = u.uReveal.value = t < 0.5 ? 0 : tip(t); pipeline.sheetOnly = u.uReveal.value <= 0;
    u.uSpread.value = spread(t); u.uDrape.value = drape(t); u.uShade.value = relief(t); u.uReach.value = Math.exp(reach(t)); film.look = look(t); u.uEarly.value = 1 - sky(t); o.env?.setFade(sky(t));
    solve(t, p); pose(p);
    const h = Math.max(4, p.pos.y - at.y); u.uScale.value = clamp(h / 620, 0.12, 2.4); u.uLift.value = shadow(t) * 13;
    if (o.env) { const s = u.uSun.value.copy(o.env.sunDir) as Vector3; s.y = Math.max(s.y, 0.55); s.normalize(); }
  }
  function begin() {
    v0 = view(); revealUniforms.uPaperY.value = paperY; u.uPaperY.value = paperY; u.uLen.value = L; paper.enabled = true; u.uFlat.value = 0;
  }
  const api: Reveal = {
    prepare() {
      if (dead) return;
      const w = renderer.domElement; paper.setSheet(sheet, sheetWorldRect(track, sheet), track.sheet, { w: w.clientWidth || innerWidth, h: w.clientHeight || innerHeight }, renderer);
      paper.setField(o.field ?? buildField(track)); prevBlur = pipeline.blur; begin(); t = 0; done = false; apply(); pipeline.cut(); pipeline.render(1 / 60);
    },
    async worldReady(ahead = {}) {
      if (ready || loading || dead) return; loading = true; planLanding(); 
      if (!reduced) planLift(ahead.heights ?? scanWorld(pipeline, track, o.world?.() ?? pipeline.scene));
      if (!ahead.warm) {
        await pipeline.warm(() => { o.env?.setFade(1); revealUniforms.uReveal.value = 1e6; pose(land); }); if (dead) return;
        if (!done) { apply(); pipeline.cut(); pipeline.render(1 / 60); }              // the hidden frame must not reach the screen
      }
      ready = true; loading = false;
    },
    start() { t = 0; running = true; done = false; beat = 0; warp = 1; begin(); apply(); pipeline.cut(); },
    update(dt) {
      if (!running) return false;
      const end = reduced ? FADE_SECONDS : REVEAL_SECONDS; dt = clamp(dt, 0, 1 / 20);                 // a hitch slows the shot instead of jumping it
      if (reduced) { if (ready) t += dt; } else { t += dt * warp; if (!ready) t = Math.min(t, 0.5); }
      if (!reduced) { if (beat < 1 && t > 0.5) { beat = 1; o.onBeat?.('rise'); } if (beat < 2 && t > 3.0) { beat = 2; o.onBeat?.('fly'); } }
      if (t >= end) { t = end; apply(); api.finish(); o.onBeat?.('land'); return false; }
      apply(); return true;
    },
    skip() { if (running && !reduced && warp === 1) { warp = Math.max(1, (REVEAL_SECONDS - t) / SKIP_SECONDS); pipeline.blur = 0; } },
    get active() { return running; }, get time() { return t; }, get waiting() { return running && !ready; },
    redraw() { if (running) { apply(); pipeline.cut(); pipeline.render(1 / 60); } },
    seek(x) { t = clamp(x, 0, REVEAL_SECONDS); if (!paper.enabled) begin(); apply(); pipeline.cut(); },
    finish() {
      if (done) return; done = true; running = false; pipeline.sheetOnly = false; revealUniforms.uReveal.value = 1e6; film.look = pipeline.aoAmount = 1; o.env?.setFade(1); paper.release(); pipeline.blur = prevBlur;
      if (ready) { solve(REVEAL_SECONDS, p); pose(p); }
    },
    dispose() { dead = true; if (!done) api.finish(); },
  };
  return api;
}
