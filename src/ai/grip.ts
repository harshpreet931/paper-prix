// What the real car can do, in m/s2, measured by driving src/sim/car.ts on flat asphalt with pad input, player assists and 90 °C tyres.
// tests/ai.grip.test.ts drives the car again and fails if the physics moves away from these numbers.
import { P } from '../sim/car';

const STEP = 5;                                             // m/s between table entries, from 0
const LAT = [17, 17.2, 17.4, 17.9, 19, 20.5, 22.1, 24.1, 26.3, 28.5, 30.9, 33.3, 35.8, 38.4, 40.9, 43.5, 46.2, 49.3, 52.3, 56.6, 60];
const BRK = [18, 18.6, 19.2, 20.1, 21.4, 23.1, 24.9, 27.2, 29.7, 32.4, 35.3, 38.5, 41.7, 45.1, 48.5, 52, 55.3, 58.6, 61.7, 64.6, 67];
const ACC = [8, 9.2, 11.8, 12.4, 10.9, 10.4, 13.2, 14.2, 14.3, 14.6, 12.2, 11.2, 9.3, 8, 6.4, 5.3, 3.9, 2.6, 1.1, -0.1, -1.4]; // net of drag, from a standing start, shifts included
const AERO = 0.5 * P.rho * P.ClA / P.m, DRAG = 0.5 * P.rho * P.CdA / P.m;
export const G = P.g, VMAX = 97;

const tab = (t: number[], v: number) => { const x = v <= 0 ? 0 : v >= 99.9 ? 19.98 : v / STEP, i = x | 0; return t[i] + (t[i + 1] - t[i]) * (x - i); };
export const drag = (v: number) => DRAG * v * v + 0.12;
/** Steady cornering limit. `heavier` = extra vertical acceleration (compression +, crest -), `dirty` = share of downforce lost in a wake. */
export const latCap = (v: number, heavier = 0, dirty = 0) => { const d = AERO * v * v; return Math.max(3, tab(LAT, v) + 1.02 * heavier - 1.3 * dirty * d); };
/** Deceleration available in a straight line, drag included. */
export const brakeCap = (v: number, heavier = 0, dirty = 0) => Math.max(3, tab(BRK, v) + (heavier > 0 ? 0.6 : 1.1) * heavier - 1.2 * dirty * AERO * v * v);
/** Forward acceleration at full throttle on the flat; `grip` scales the traction limit only, never the engine. */
export const driveCap = (v: number, grip: number, heavier = 0) => Math.min(tab(ACC, v), grip * (11.2 + 0.0038 * v * v + 0.9 * heavier) - drag(v));

// Braking distance to rest and its inverse, for following distances that stay safe when the car ahead stamps on the brakes.
const NV = 201, DV = 0.5, DIST = new Float64Array(NV);
for (let i = 1; i < NV; i++) { const v = (i - 0.5) * DV; DIST[i] = DIST[i - 1] + v * DV / (0.92 * tab(BRK, v)); }
export const stopDist = (v: number) => { const x = v <= 0 ? 0 : v >= 99.9 ? 199.8 : v / DV, i = x | 0; return DIST[i] + (DIST[i + 1] - DIST[i]) * (x - i); };
export const speedToStopIn = (d: number) => {
  if (d <= 0) return 0; let a = 0, b = NV - 1; if (d >= DIST[b]) return b * DV;
  while (b - a > 1) { const m = (a + b) >> 1; if (DIST[m] <= d) a = m; else b = m; }
  return (a + (d - DIST[a]) / (DIST[b] - DIST[a])) * DV;
};
