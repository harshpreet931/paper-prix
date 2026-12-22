// Fills track.lines with the ai module's practice laps. ai and sim are looked up lazily, so this works before either has landed.
import type { Track } from '../contracts';
export type Finaliser = (track: Track) => void | Promise<void>;
let custom: Finaliser | null = null;
/** Replace the finishing step for tracks built on this thread. In the worker, edit `finaliseTrack` below. */
export function setFinaliser(f: Finaliser | null) { custom = f; }

/** Returns true when real racing lines were prepared, false when the centreline defaults were left in place. */
export async function finaliseTrack(track: Track): Promise<boolean> {
  if (custom) { await custom(track); return true; }
  const ai = Object.values(import.meta.glob('../ai/index.ts'))[0], sim = Object.values(import.meta.glob('../sim/index.ts'))[0]; if (!ai || !sim) return false;
  const [a, s] = (await Promise.all([ai(), sim()])) as [{ prepareLines?: (t: Track, g: unknown) => unknown }, { createGround?: (t: Track) => unknown }];
  if (!a.prepareLines || !s.createGround) return false;
  await a.prepareLines(track, s.createGround(track)); return true;
}
