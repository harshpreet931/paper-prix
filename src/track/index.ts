// Public surface of the track module. Nothing here imports three.js.
export { decodeTrack, flipTrack, moveStart, snapStartLine } from './assemble';
export { buildFromStroke, type BuildOptions, M_PER_UNIT } from './build';
export { type ClientResult, createTrackClient, trackClient, type TrackClient } from './client';
export type { TrackStyle } from './codec';
export { TrackError, type TrackErrorCode } from './errors';
export { type Finaliser, finaliseTrack, setFinaliser } from './finalise';
export { decodeGhost, encodeGhost, type Ghost } from './ghost';
export { analyseStroke, createLiveAnalyser, type LiveAnalyser, type LiveCorner, type LiveCrossing, type LiveOptions, type LiveStats } from './live';
export { locate, makeLoc, nearest } from './locate';
export { buildPreset, type Preset, PRESETS } from './presets';
