// Shared contracts. Read docs/ARCHITECTURE.md first. Only the integrator edits this file.
import type { Object3D, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';

// ---------------------------------------------------------------- conventions
// Metres, seconds, radians. Y up. World x = sheet x, world z = sheet y (scaled, centred).
// Car: yaw 0 faces +Z, forward = (sin yaw, cos yaw) in (x, z); positive steer / yaw rate = LEFT.
// Track: tangent (tx, tz); RIGHT normal = (-tz, tx). Offset n > 0 is right. Curvature k > 0 is a right-hander.

export type Vec2 = [number, number];
export type TimeOfDay = 'noon' | 'golden' | 'overcast';
export type Pace = 'club' | 'pro' | 'ace';
export type Quality = 'low' | 'medium' | 'high';
export type CameraMode = 'chase' | 'tcam' | 'cockpit' | 'tv';

// ---------------------------------------------------------------- track
export interface RacingLine { off: Float32Array; k: Float32Array; v: Float32Array; q: Float32Array } // offset, curvature, target speed m/s, local pace multiplier
export interface Corner { num: number; entry: number; apex: number; exit: number; dir: 1 | -1; minR: number; turn: number } // sample indices; dir 1 = right
export interface Kerb { side: 1 | -1; from: number; to: number }        // side 1 = right; indices, may wrap
export interface Bridge { over: number; under: number; angle: number }  // sample indices
export interface SheetMap { mPerUnit: number; cx: number; cy: number }   // world = (sheet - c) * mPerUnit

export interface Track {
  version: 1; seed: number; name: string; code: string;                 // code = URL payload; decodeTrack(code) rebuilds this exactly
  n: number; ds: number; length: number;                                // about 2 m spacing; index i is at s = i*ds; periodic; s = 0 is the start line
  x: Float32Array; y: Float32Array; z: Float32Array;                    // centreline, y = elevation
  tx: Float32Array; tz: Float32Array;
  k: Float32Array; grade: Float32Array; bank: Float32Array;             // bank > 0 = right edge lower
  halfW: Float32Array; runoffL: Float32Array; runoffR: Float32Array;    // run-off = metres from road edge to barrier
  lines: [RacingLine, RacingLine, RacingLine];                          // race, right, left; filled by ai/prepareLines
  corners: Corner[]; kerbs: Kerb[]; bridges: Bridge[];
  sectors: [number, number];                                            // s of S1 end and S2 end
  grid: { s: number; n: number }[];                                     // 8 slots, P1 first, s is just behind 0 (near length)
  sheet: SheetMap;
  sheetLine: Vec2[];                                                    // the final centreline in sheet units, from s = 0
}
export interface Loc { i: number; s: number; n: number; heading: number } // heading = yaw of track tangent
export type BuildNote = { kind: 'bridge' | 'untangled' | 'eased' | 'scaled'; at?: Vec2; corner?: number };
export interface BuildResult { track: Track; notes: BuildNote[] }

// ---------------------------------------------------------------- race
export type RacePhase = 'grid' | 'lights' | 'racing' | 'finished';
export interface CarRace {                                               // timing state for one car
  id: number; code: string; colour: string; isPlayer: boolean;
  pos: number; lap: number; s: number; progress: number;                // progress = metres raced, monotonic
  lapTime: number; lastLap: number; bestLap: number;                    // seconds; 0 = none
  sectorTimes: number[]; gap: number;                                   // gap = seconds to leader
  finished: boolean; finishTime: number; penalty: number; offTrack: boolean; wrongWay: boolean;
}
export type RaceEvent =
  | { t: 'lamp'; count: number } | { t: 'go' } | { t: 'jump'; car: number }
  | { t: 'sector'; car: number; index: 0 | 1 | 2; time: number; cue: 'best' | 'personal' | 'slower' }
  | { t: 'lap'; car: number; time: number; valid: boolean; cue: 'best' | 'personal' | 'slower' }
  | { t: 'lastlap' } | { t: 'pass'; car: number; other: number } | { t: 'limits'; car: number }
  | { t: 'hit'; car: number; force: number; x: number; y: number; z: number }
  | { t: 'finish'; car: number; pos: number } | { t: 'reset'; car: number };
export interface RaceOptions { laps: number; rivals: number; pace: Pace; seed: number }
export interface PathSample { t: number; s: number; x: number; y: number; z: number; yaw: number; v: number; brake: number; latG: number }

/** Interpolated state every renderer, camera and sound reads. Never read Car directly for visuals. */
export interface CarView {
  id: number; isPlayer: boolean;
  pos: Vector3;                                                          // point on the GROUND under mid-wheelbase
  yaw: number; pitch: number; roll: number;                             // world attitude including road grade and bank
  speed: number; vx: number; vz: number; steer: number;                 // m/s; steer = road wheel angle, + left
  wheelAngle: Float64Array; wheelY: Float64Array;                       // spin angle rad; suspension travel m (FL FR RL RR)
  wheelUse: Float64Array; wheelSurf: Uint8Array; wheelOmega: Float64Array; wheelLoad: Float64Array;
  rpm: number; gear: number; throttle: number; brake: number; latG: number; longG: number; tow: number; hit: number;
}

// ---------------------------------------------------------------- modules (see ARCHITECTURE for owners)
export interface FrameCtx { dt: number; time: number; camera: PerspectiveCamera; views: CarView[]; player: CarView; quality: Quality }
export interface WorldHandle {
  root: Object3D; update(f: FrameCtx): void; dispose(): void;
  setLamps(lit: number): void;                                          // 0..5 red start lamps on the gantry
  cameraTowers: { pos: Vector3; s: number; see?: Uint8Array }[];         // see: 1 where a car is in plain view, one entry per 8 m of lap
}
export interface Env { sunDir: Vector3; sunColor: number; fogColor: number; setQuality(q: Quality): void; setFade(k: number): void; update(f: FrameCtx): void; dispose(): void } // fade 0 = paper white, 1 = full sky
export interface CarModel { root: Object3D; update(view: CarView, f: FrameCtx): void; setCockpit(on: boolean): void; dispose(): void }
export interface RenderPipeline { renderer: WebGLRenderer; scene: Scene; camera: PerspectiveCamera; quality: Quality; setQuality(q: Quality): void; resize(): void; render(dt: number): void; capture(w: number, h: number, /** Metres travelled in one frame: a panned photograph, cars sharp. */ pan?: { x: number; z: number }): Promise<Blob>; dispose(): void }
