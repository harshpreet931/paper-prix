// The three levels against simulated people on a keyboard (dev/ai.humans.ts). Guards the promise made to a first-time visitor.
import { expect, it } from 'vitest';
import { prepareLines } from '../src/ai/index';
import type { Pace } from '../src/contracts';
import { groundOf } from '../src/sim/index';
import { circuits } from '../dev/ai.race';
import { play, type Who } from '../dev/ai.humans';

it('a first-timer races on Club, an occasional player on Pro, and Ace is for the few', async () => {
  const all = circuits(), T = ['old-harbour', 'pinewood', 'star', 'longThin'].map(n => { const t = all[n](); prepareLines(t, groundOf(t)); return { n, t }; });
  const at = async (pace: Pace, who: Who) => { let pos = 0, touch = 0; for (const { n, t } of T) { const r = play(t, n, pace, who, true, 1); pos += r.pos / T.length; touch += r.rr / T.length; await new Promise(f => setTimeout(f)); } expect(touch).toBeLessThan(1.5); return pos; };
  const club = await at('club', 'first'), pro = await at('pro', 'player'), up = await at('pro', 'skilled'), ace = await at('ace', 'player'); console.log(`places: first-timer on Club ${club}, player on Pro ${pro}, on Ace ${ace}, skilled on Pro ${up}`);
  expect(club).toBeLessThan(5.6); expect(pro).toBeGreaterThan(3.9); expect(pro).toBeLessThan(7.2); expect(up).toBeLessThan(pro); expect(ace).toBeGreaterThan(pro);
}, 90000);
