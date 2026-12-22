// Who is driving. Skill decides how much of the grip a driver uses and how often they get a corner wrong. Nobody gets a different car.
import type { Pace } from '../contracts';

export interface Personality {
  attack: number;      // 0..1 how readily they try a pass and how close they follow
  defend: number;      // 0..1 how readily they cover the inside
  error: number;       // multiplies the mistake size of the pace level
  pace: number;        // multiplies grip used
  launch: number;      // 0..1 how clean the getaway is
  late: number;        // extra pace over the last third of the race
  note: string;
}
export const PERSONALITIES: Record<string, Personality> = {
  hunter: { attack: 0.9, defend: 0.4, error: 1.2, pace: 1.001, launch: 0.7, late: 0, note: 'Follows close and looks for a gap at every corner.' },
  wall: { attack: 0.4, defend: 1, error: 0.8, pace: 0.998, launch: 0.6, late: 0, note: 'Hard to pass. Covers the inside once, then leaves room.' },
  metronome: { attack: 0.4, defend: 0.4, error: 0.4, pace: 1, launch: 0.6, late: 0, note: 'The same lap every lap.' },
  wildcard: { attack: 0.85, defend: 0.6, error: 2, pace: 1.004, launch: 0.5, late: 0, note: 'Fast, and sometimes too fast.' },
  closer: { attack: 0.6, defend: 0.5, error: 0.7, pace: 0.998, launch: 0.5, late: 0.006, note: 'Quicker when the end is in sight.' },
  rocket: { attack: 0.65, defend: 0.7, error: 1, pace: 0.999, launch: 1, late: -0.003, note: 'Best starts on the grid.' },
  gentleman: { attack: 0.45, defend: 0.15, error: 0.6, pace: 1.002, launch: 0.4, late: 0, note: 'Races clean and gives you room.' },
};
/** What a driver gets out of the car: grip used in corners, share of full braking (less = brakes earlier), share of traction on the way out (less = later throttle), trust in downforce (less = slower through fast corners). */
export interface Hands { grip: number; brake: number; drive: number; nerve: number }
/** The quickest and the slowest driver of a level; the others are spread evenly between them. sigma: size of an ordinary mistake. miss: chance of getting a corner wrong. attack: how much of the personality's aggression comes out. */
export interface Level { top: Hands; tail: Hands; sigma: number; miss: number; attack: number }
export const PACES: Record<Pace, Level> = {
  club: { top: { grip: 0.87, brake: 0.75, drive: 0.85, nerve: 0.9 }, tail: { grip: 0.72, brake: 0.57, drive: 0.65, nerve: 0.7 }, sigma: 0.025, miss: 0.05, attack: 0.75 },
  pro: { top: { grip: 0.94, brake: 0.92, drive: 0.95, nerve: 0.98 }, tail: { grip: 0.86, brake: 0.78, drive: 0.82, nerve: 0.88 }, sigma: 0.012, miss: 0.02, attack: 1 },
  ace: { top: { grip: 0.965, brake: 0.96, drive: 0.98, nerve: 0.99 }, tail: { grip: 0.915, brake: 0.88, drive: 0.91, nerve: 0.95 }, sigma: 0.005, miss: 0.008, attack: 1.15 },
};
/** Who is quick today: place of a car id on the ladder, 0 = quickest, 1 = slowest. A different order for every seed; three or five rivals still span the whole ladder. */
export function rung(id: number, seed: number): number {
  if (id < 1 || id > 7) return 0.5; const q = Math.imul(seed ^ 0x5bd1e995, 2654435761) >>> 8, turn = (a: number[], i: number, by: number) => a[(i + by) % a.length];
  return (id < 4 ? turn(q & 1 ? [0, 3, 6] : [6, 3, 0], id - 1, (q >> 1) % 3) : id < 6 ? turn([1, 5], id, q >> 5 & 1) : turn([2, 4], id, q >> 7 & 1)) / 6;
}
/** Usual driver for each car id, in the order of RIVALS in src/race. Index 0 drives the player's car after the flag. */
export const CAST = ['metronome', 'hunter', 'wall', 'wildcard', 'metronome', 'closer', 'rocket', 'gentleman'];
