// Challenge link, ghost, damaged link, second circuit, no WebGL, lost context. node dev/integrator.links.mjs
import { draw, open } from './integrator.lib.mjs';
const url = async p => p.evaluate(() => location.hash);
let s = await open(), { p } = s;
await p.waitForTimeout(600); await draw(p, 'eight'); await p.waitForTimeout(2500); await s.shot('l1-eight'); await p.keyboard.press('Enter'); await p.evaluate(() => __pp.ready()); await p.evaluate(() => __pp.land()); await p.evaluate(() => __pp.autopilot(true)); await p.evaluate(() => __pp.until('race'));
for (let i = 0; i < 40; i++) { const q = await p.evaluate(() => (__pp.ahead(10), __pp.game.phase)); if (q !== 'race') break; }
await p.evaluate(() => __pp.until('results')); await p.waitForTimeout(1500); await s.shot('l2-results'); const h = await url(p); console.log('link', h.length, 'track', await p.evaluate(() => __pp.state.track));
await p.click('text=Draw a new circuit'); await p.waitForTimeout(1200); await s.shot('l3-new'); console.log('after new:', await p.evaluate(() => [__pp.state.sheet, __pp.state.phase, location.hash.length]));
await draw(p, 'dog'); await p.waitForTimeout(2500); console.log('second circuit', await p.evaluate(() => [__pp.state.sheet, __pp.state.phase])); await p.keyboard.press('Enter'); await p.evaluate(() => __pp.land()); await p.waitForTimeout(400); await s.shot('l4-second'); console.log('errors', s.errors.length); await s.b.close();
// a friend opens it
s = await open({ path: h }); p = s.p; await p.waitForTimeout(2500); await s.shot('l5-challenge'); await p.evaluate(() => __pp.ready()); await p.evaluate(() => __pp.race()); await p.evaluate(() => __pp.land()); await p.evaluate(() => __pp.autopilot(true)); await p.evaluate(() => __pp.until('race'));
await p.waitForTimeout(9000); await s.shot('l6-ghost'); console.log('ghost', await p.evaluate(() => { const r = __pp.inside.run; return { has: !!r.ghost, dare: r.dare }; }).catch(e => String(e)));
for (let i = 0; i < 40; i++) { const q = await p.evaluate(() => (__pp.ahead(10), __pp.game.phase)); if (q !== 'race') break; } await p.evaluate(() => __pp.until('results')); await p.waitForTimeout(1500); await s.shot('l7-versus');
await p.evaluate(() => { location.hash = '#c=broken!!'; }); await p.waitForTimeout(1200); await s.shot('l8-hashchange'); console.log('errors', s.errors.length); await s.b.close();
s = await open({ path: h.slice(0, 30) + 'zzz' }); await s.p.waitForTimeout(2000); await s.shot('l9-damaged'); await s.b.close();
// no 3D at all
s = await open({ init: () => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, ...a) { return /webgl/.test(k) ? null : g.call(this, k, ...a); }; } }); p = s.p;
await p.waitForTimeout(600); await draw(p, 'bean'); await p.waitForTimeout(2500); await p.keyboard.press('Enter'); await p.waitForTimeout(1500); await s.shot('l10-nogl'); await s.b.close();
// the browser takes the graphics away mid-race
s = await open(); p = s.p; await p.waitForTimeout(800); await p.evaluate(() => __pp.preset('saltmarsh')); await p.waitForTimeout(1500); await p.evaluate(() => __pp.ready()); await p.evaluate(() => __pp.race()); await p.evaluate(() => __pp.land());
await p.evaluate(() => { window.__lose = __pp.inside.pipe.renderer.getContext().getExtension('WEBGL_lose_context'); __lose.loseContext(); }); await p.waitForTimeout(1200); await s.shot('l11-lost'); console.log('after loss', await p.evaluate(() => __pp.game?.phase)); await s.b.close();
