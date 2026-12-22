// Promise wrapper round the track worker. Falls back to the calling thread where workers are missing.
import type { BuildResult, Track, Vec2 } from '../contracts';
import type { BuildOptions } from './build';
import { TrackError, type TrackErrorCode } from './errors';
import { finaliseTrack } from './finalise';
import { type FromWorker, runJob, type ToWorker, type TrackJob } from './jobs';
import type { Preset } from './presets';

/** `ready` settles once track.lines holds the practised racing lines (in place). false = superseded, or defaults kept. Never rejects. */
export interface ClientResult extends BuildResult { ready: Promise<boolean> }
export interface TrackClient {
  build(points: readonly Vec2[], opts?: BuildOptions): Promise<ClientResult>;
  decode(code: string, name?: string): Promise<ClientResult>;
  preset(id: Preset['id']): Promise<ClientResult>;
  flip(track: Track): Promise<ClientResult>;
  moveStart(track: Track, s: number): Promise<ClientResult>;
  dispose(): void;
}
interface Pending { msg: ToWorker; resolve(v: never): void; reject(e: Error): void; track?: Track; ready?: (ok: boolean) => void }

export function createTrackClient(): TrackClient {
  let w: Worker | null = null, broken = typeof Worker === 'undefined', next = 1; const open = new Map<number, Pending>();
  const inline = async (p: Pending) => {
    await Promise.resolve();
    try {
      const r = runJob(p.msg.job); let done!: (ok: boolean) => void; const ready = new Promise<boolean>(f => { done = f; }); p.resolve({ ...r, ready } as never);
      setTimeout(() => finaliseTrack(r.track).then(done, () => done(false)), 0);
    } catch (e) { p.reject(e as Error); }
  };
  const spawn = () => {
    const x = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'track' }); w = x;
    x.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      const p = open.get(data.id); if (!p) return;
      if (data.kind === 'error') { open.delete(data.id); p.reject(data.code ? new TrackError(data.code as TrackErrorCode, data.message) : new Error(data.message)); }
      else if (data.kind === 'track') { p.track = data.result.track; const ready = new Promise<boolean>(f => { p.ready = f; }); p.resolve({ ...data.result, ready } as never); }
      else { open.delete(data.id); if (data.lines) data.lines.forEach((l, i) => { const t = p.track!.lines[i]; t.off.set(l.off); t.k.set(l.k); t.v.set(l.v); t.q.set(l.q); }); p.ready?.(!!data.lines); }
    };
    x.onerror = e => { e.preventDefault(); broken = true; w?.terminate(); w = null; const all = [...open.values()]; open.clear(); for (const p of all) p.ready ? p.ready(false) : void inline(p); };
  };
  const send = <T>(msg: ToWorker): Promise<T> => new Promise<T>((resolve, reject) => {
    const p: Pending = { msg, resolve: resolve as (v: never) => void, reject };
    if (broken) return void inline(p);
    // a new circuit makes the old one's practice laps pointless: stop them instead of queueing behind them
    if ([...open.values()].some(q => q.ready)) { w?.terminate(); w = null; const again: Pending[] = []; for (const [id, q] of open) { if (q.ready) { q.ready(false); open.delete(id); } else again.push(q); } if (again.length) { spawn(); for (const q of again) w!.postMessage(q.msg); } }
    try { if (!w) spawn(); open.set(msg.id, p); w!.postMessage(msg); } catch { broken = true; open.delete(msg.id); void inline(p); }
  });
  const job = (j: TrackJob) => send<ClientResult>({ id: next++, job: j });
  return {
    build: (points, opts = {}) => job({ op: 'build', points: points.map(p => [p[0], p[1]] as Vec2), opts }),
    decode: (code, name) => job({ op: 'decode', code, name }),
    preset: which => job({ op: 'preset', which }),
    flip: t => job({ op: 'flip', code: t.code, name: t.name }),
    moveStart: (t, s) => job({ op: 'start', code: t.code, name: t.name, s }),
    dispose() { w?.terminate(); w = null; for (const p of open.values()) p.ready ? p.ready(false) : p.reject(new Error('Track client closed.')); open.clear(); },
  };
}
/** Shared client. The worker starts on first use. */
export const trackClient: TrackClient = createTrackClient();
