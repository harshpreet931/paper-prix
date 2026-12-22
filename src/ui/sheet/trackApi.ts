// The only door from the sheet to the track module. Loaded on demand, so the paper takes ink before any of it has arrived.
import type { BuildNote, Track, Vec2 } from '../../contracts';

export interface Made { track: Track; notes: BuildNote[]; ready: Promise<boolean> }
export interface PresetInfo { id: string; name: string; note: string; km: number; points: Vec2[] }
export interface TrackApi {
  warm(): void;
  build(points: Vec2[], pxPerUnit: number): Promise<Made>;
  decode(code: string, name?: string): Promise<Made>;
  /** Decodes on this thread, only to look at the shape. Never interrupts the worker. */
  peek(code: string, name?: string): Promise<Track>;
  reverse(t: Track): Promise<Made>;
  startAt(t: Track, s: number): Promise<Made>;
  presets(): Promise<PresetInfo[]>;
  preset(id: string): Promise<Made>;
}
type Mod = typeof import('../../track/index');
let mod: Promise<Mod> | null = null;
const load = () => (mod ??= import('../../track/index').catch(e => { mod = null; throw e; }));

export const trackApi: TrackApi = {
  warm() { void load().catch(() => {}); },
  async build(points, pxPerUnit) { return (await load()).trackClient.build(points, { pxPerUnit }); },
  async decode(code, name) { return (await load()).trackClient.decode(code, name); },
  async peek(code, name) { return (await load()).decodeTrack(code, name); },
  async reverse(t) { return (await load()).trackClient.flip(t); },
  async startAt(t, s) { return (await load()).trackClient.moveStart(t, s); },
  async presets() { return (await load()).PRESETS.map(p => ({ id: p.id, name: p.name, note: p.note, km: p.km, points: p.points })); },
  async preset(id) { return (await load()).trackClient.preset(id as Parameters<Mod['buildPreset']>[0]); },
};
