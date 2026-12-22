// Quality governor. On the grid it measures and may change tier once; while racing it only nudges the render scale.
import type { Quality } from '../contracts';
import type { Pipeline } from './pipeline';

const ORDER: Quality[] = ['low', 'medium', 'high'];
export interface GovernorOptions { onChange?: (q: Quality) => void; /** Never change tier, only the render scale. */ locked?: boolean }
export interface Governor {
  /** Call once per frame. `phase` 'grid' while the grid is on screen and nothing is at stake, 'race' while driving, 'still' while next to nothing is drawn, 'idle' otherwise. */
  frame(dt: number, phase: 'grid' | 'race' | 'still' | 'idle'): void;
  /** A tier picked by the player: no more automatic tier changes. */
  lock(on: boolean): void;
  readonly slow: boolean;                                                        // true when even the lowest setting misses 40 fps: show "Running slowly"
}
/** First guess before anything is measured. */
export function guessQuality(): Quality {
  return typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches ? 'low' : 'medium';
}
/** Tier decision from medians in ms. gpu = 0 when unknown. Pure, for tests. */
export function decideTier(q: Quality, frame: number, gpu: number): Quality {
  const i = ORDER.indexOf(q), cost = gpu > 0 ? gpu : frame;
  // Only late frames count: a GPU at low clock reports long times while it still meets every refresh.
  if (frame > 17.4 && (cost > 17 || (frame > 24 && gpu > 12))) return ORDER[Math.max(0, i - 1)];
  // At 60 Hz the frame time never drops below 16.7, so without a GPU timer only fast displays can prove headroom.
  if (cost < 9 && i < 2) return ORDER[i + 1];
  return q;
}
export function decideScale(scale: number, frame: number, gpu: number): number {
  const step = (s: number) => Math.round(Math.min(1, Math.max(0.7, s)) * 10) / 10;
  if (gpu > 0 ? gpu > 14 && frame > 17.4 : frame > 19.5) return step(scale - 0.1);
  if (gpu > 0 ? gpu < 9 && frame < 17.4 : frame < 11) return step(scale + 0.1);
  return scale;
}
/** Same 30 a second at full and at smallest size: the display is held there, the GPU is not the reason. */
export const isCap = (full: number, now: number) => Math.abs(now - 33.3) < 1.3 && Math.abs(full - now) < 1.3;
/** Phones in low power mode give 30 frames a second however little is drawn. True when nearly every frame of a nearly empty picture took that long. */
export function heldAt30(ms: ArrayLike<number>, n: number): boolean { if (n < 8) return false; let k = 0; for (let i = 0; i < n; i++) if (Math.abs(ms[i] - 33.3) < 2.5) k++; return k >= n * 0.8; }
export function createGovernor(p: Pipeline, o: GovernorOptions = {}): Governor {
  const N = 90, f = new Float32Array(N), g = new Float32Array(N), sorted = new Float32Array(N);
  let full = 0, capped = false;                                                 // frame time before the picture was first made smaller; a display that never goes above 30
  let n = 0, since = 0, locked = !!o.locked, phaseWas = '', decided = false, slow = false, skip = 0; 
  const median = (a: Float32Array, m: number) => { sorted.fill(1e9); for (let i = 0; i < m; i++) sorted[i] = a[i]; sorted.sort(); return sorted[m >> 1]; };
  const restart = (wait: number) => { n = 0; skip = wait; };
  return {
    get slow() { return slow; },
    lock(on) { locked = on; },
    frame(dt, phase) {
      if (phase !== phaseWas) { if (phase === 'grid') decided = false; phaseWas = phase; restart(10); }
      since += dt;
      if (phase === 'still') { if (skip > 0) skip = Math.min(skip - 1, 2); else if (n < N) { f[n++] = dt * 1000; capped = heldAt30(f, n); } return; }
      if (phase === 'idle' || p.contextLost || dt > 0.25) return;                   // a tab switch is not a slow frame
      if (skip > 0) { skip--; return; }
      f[n] = dt * 1000; g[n] = p.gpuMs; n++;
      if (n < (phase === 'grid' ? N : 60)) return;
      const ms = median(f, n), gpu = p.gpuTimer ? median(g, n) : 0;
      if (capped) {                                                                // the display allows 30: being on time for that is all there is to win
        if (since > 2 && ms > 38 && p.renderScale > 0.7) { p.renderScale = Math.max(0.7, Math.round(p.renderScale * 10 - 1) / 10); since = 0; restart(20); return; }
        slow = ms > 45 && p.quality === 'low' && p.renderScale <= 0.7; if (ms < 25) capped = false; n = 0; return;
      }
      if (phase === 'grid') {
        if (!locked && !decided) {
          const q = decideTier(p.quality, ms, gpu); 
          decided = true; if (q !== p.quality) { p.setQuality(q); o.onChange?.(q); decided = q === 'high' || q === 'low'; }   // medium may still step again
        }
        if (p.quality === 'low') { const s = decideScale(p.renderScale, ms, gpu); if (s < p.renderScale) { full ||= ms; p.renderScale = s; } }   // weak chips start the race already settled
        restart(15); return;
      }
      // Phones in low power mode draw 30 frames a second whatever is asked of them. If less picture buys no time at all, give the picture back.
      if (!gpu && p.renderScale <= 0.7 && isCap(full, ms)) { capped = true; slow = false; p.renderScale = 1; restart(20); return; }
      if (since > 2) { const s = decideScale(p.renderScale, ms, gpu); if (s !== p.renderScale) { if (p.renderScale === 1) full = ms; p.renderScale = s; since = 0; restart(20); return; } }
      slow = ms > 25 && p.quality === 'low' && p.renderScale <= 0.7; n = 0;
    },
  };
}
