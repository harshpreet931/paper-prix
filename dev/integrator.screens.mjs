// Phones, a tall window, reduced motion, resize, and the friend's ghost on track. node dev/integrator.screens.mjs
import { draw, open } from './integrator.lib.mjs';
const go = async p => { await p.evaluate(() => __pp.ready()); await p.evaluate(() => __pp.race()); await p.evaluate(() => __pp.land()); await p.evaluate(() => __pp.autopilot(true)); await p.evaluate(() => __pp.until('race')); };
const finish = async p => { for (let i = 0; i < 60; i++) if (await p.evaluate(() => (__pp.ahead(8), __pp.game.phase)) !== 'race') break; await p.evaluate(() => __pp.until('results')); await p.waitForTimeout(1500); };
let hash = '';
for (const [n, w, h] of [['land', 844, 390], ['tab', 1180, 820]]) {
  const s = await open({ w, h, dpr: 2, touch: true }), { p } = s; await p.waitForTimeout(700); await s.shot(`m-${n}-1`); await draw(p, 'bean'); await p.waitForTimeout(2500); await s.shot(`m-${n}-2`); await go(p); await p.waitForTimeout(4000); await s.shot(`m-${n}-3`); console.log(n, await p.evaluate(() => [__pp.state.quality, __pp.state.scale, document.documentElement.scrollWidth - innerWidth]));
  await p.evaluate(() => window.dispatchEvent(new Event('blur'))); await p.waitForTimeout(400); await s.shot(`m-${n}-4`); await p.click('text="Resume"'); await finish(p); await s.shot(`m-${n}-5`); hash = await p.evaluate(() => location.hash); console.log('errors', s.errors.length); await s.b.close();
}
{ const s = await open({ path: hash }), { p } = s; await p.waitForTimeout(2000); await go(p);
  // slower than the ghost: brake a moment at the start of lap two, then look at it from the chase camera
  await p.evaluate(() => { while (__pp.inside.run.race.state[0].lap < 2) __pp.ahead(1); }); await p.waitForTimeout(3000); await s.shot('g1'); await p.waitForTimeout(3000); await s.shot('g2'); await p.setViewportSize({ width: 1000, height: 1000 }); await p.waitForTimeout(800); await s.shot('g3-resized'); await s.b.close(); }
{ const s = await open(), { p } = s; await p.emulateMedia({ reducedMotion: 'reduce' }); await p.waitForTimeout(700); await draw(p, 'bean'); await p.waitForTimeout(2500); await p.evaluate(() => __pp.ready()); await p.keyboard.press('Enter'); await p.waitForTimeout(900); await s.shot('rm1'); await p.waitForTimeout(1200); await s.shot('rm2'); console.log('reduced', await p.evaluate(() => __pp.state.phase)); await s.b.close(); }
