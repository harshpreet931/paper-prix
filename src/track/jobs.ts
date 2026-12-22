// The work itself, shared by the worker and the same-thread fallback.
import type { BuildResult, RacingLine, Vec2 } from '../contracts';
import { decodeTrack, flipTrack, moveStart } from './assemble';
import { type BuildOptions, buildFromStroke } from './build';
import { buildPreset, type Preset } from './presets';

export type TrackJob =
  | { op: 'build'; points: Vec2[]; opts: BuildOptions } | { op: 'decode'; code: string; name?: string } | { op: 'preset'; which: Preset['id'] }
  | { op: 'flip'; code: string; name: string } | { op: 'start'; code: string; name: string; s: number };
export type ToWorker = { id: number; job: TrackJob };
export type FromWorker =
  | { id: number; kind: 'track'; result: BuildResult } | { id: number; kind: 'lines'; lines: RacingLine[] | null }
  | { id: number; kind: 'error'; code?: string; message: string };

export function runJob(j: TrackJob): BuildResult {
  switch (j.op) {
    case 'build': return buildFromStroke(j.points, j.opts);
    case 'decode': return { track: decodeTrack(j.code, j.name), notes: [] };
    case 'preset': { const t = buildPreset(j.which); return { track: decodeTrack(t.code, t.name), notes: [] }; }
    case 'flip': return { track: flipTrack(decodeTrack(j.code, j.name)), notes: [] };
    case 'start': return { track: moveStart(decodeTrack(j.code, j.name), j.s), notes: [] };
  }
}
