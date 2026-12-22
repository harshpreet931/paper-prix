import { TrackError } from './errors';
import { finaliseTrack } from './finalise';
import { type FromWorker, runJob, type ToWorker } from './jobs';

const scope = self as unknown as { postMessage(m: FromWorker, t?: Transferable[]): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };
scope.onmessage = async ({ data }) => {
  const { id } = data;
  try {
    const result = runJob(data.job); scope.postMessage({ id, kind: 'track', result }); // the reveal can start now; the lines follow
    let ok = false; try { ok = await finaliseTrack(result.track); } catch (e) { console.warn('Racing lines were not prepared; using the centreline.', e); }
    scope.postMessage({ id, kind: 'lines', lines: ok ? result.track.lines : null });
  } catch (e) { scope.postMessage({ id, kind: 'error', code: e instanceof TrackError ? e.code : undefined, message: e instanceof Error ? e.message : String(e) }); }
};
