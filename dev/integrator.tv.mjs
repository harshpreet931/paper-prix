// Checks that the trackside camera really holds the player's car. node dev/integrator.tv.mjs [preset] [tod]
import { open } from './integrator.lib.mjs';
const [preset = 'old-harbour', tod = 'noon'] = process.argv.slice(2), s = await open(), { p } = s;
await p.waitForTimeout(800); await p.evaluate(id => __pp.preset(id), preset); await p.waitForTimeout(1500);
await p.evaluate(() => __pp.ready()); await p.evaluate(() => __pp.race()); await p.evaluate(() => __pp.land()); await p.evaluate(() => __pp.autopilot(true)); await p.evaluate(() => __pp.until('race'));
await p.evaluate(() => __pp.camera('tv'));
for (let i = 0; i < 12; i++) { await p.waitForTimeout(3300); await s.shot(`tv-${preset}-${String(i).padStart(2, '0')}`); }
console.log(tod, 'errors', s.errors.length, s.errors.slice(0, 3)); await s.b.close();
