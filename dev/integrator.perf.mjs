// Frame cost with the display limit off, 1920x1080. node dev/integrator.perf.mjs [preset] [quality]
import { open } from './integrator.lib.mjs';
const [preset = 'saltmarsh', q = 'high'] = process.argv.slice(2), s = await open({ w: 1920, h: 1080, args: ['--disable-frame-rate-limit', '--disable-gpu-vsync'], path: '' }), { p } = s;
await p.waitForTimeout(800); await p.evaluate(id => __pp.preset(id), preset); await p.waitForTimeout(2000); await p.evaluate(() => __pp.ready()); await p.evaluate(q => __pp.quality(q), q); await p.evaluate(() => __pp.race()); await p.evaluate(() => __pp.land()); await p.evaluate(() => __pp.autopilot(true)); await p.evaluate(() => __pp.until('race'));
for (const cam of ['chase', 'cockpit', 'tv']) { await p.evaluate(c => { __pp.camera(c); __pp.perf(true); }, cam); await p.waitForTimeout(12000); console.log(preset, q, cam, JSON.stringify(await p.evaluate(() => __pp.perf(true))), await p.evaluate(() => [__pp.state.quality, __pp.state.scale])); }
await s.b.close();
