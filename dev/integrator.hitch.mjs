// Every frame over 25 ms during a normal race, with what was happening. node dev/integrator.hitch.mjs [preset]
import { open } from './integrator.lib.mjs';
const [preset = 'saltmarsh'] = process.argv.slice(2), s = await open({ w: 1920, h: 1080 }), { p } = s, mark = t => p.evaluate(t => { window.__m = t; window.__mt = performance.now(); }, t);
await p.waitForTimeout(800); await p.evaluate(id => __pp.preset(id), preset); await p.waitForTimeout(2500); await p.evaluate(() => __pp.ready());
await p.evaluate(() => { window.__m = 'start'; window.__mt = 0; window.__h = []; let l = performance.now(); const f = t => { if (t - l > 25) __h.push(`${__m} +${Math.round(l - __mt)}ms: ${Math.round(t - l)}ms`); l = t; requestAnimationFrame(f); }; requestAnimationFrame(f); });
await mark('reveal'); await p.evaluate(() => __pp.race()); await p.evaluate(() => __pp.until('grid', 30000)); await mark('grid'); await p.evaluate(() => __pp.autopilot(true)); await p.evaluate(() => __pp.until('race')); await mark('race'); await p.waitForTimeout(8000);
for (const c of ['tcam', 'cockpit', 'tv', 'chase', 'tv']) { await mark(c); await p.evaluate(c => __pp.camera(c), c); await p.waitForTimeout(8000); }
console.log(preset, JSON.stringify(await p.evaluate(() => __h), null, 1), await p.evaluate(() => [__pp.state.quality, __pp.state.scale])); await s.b.close();
