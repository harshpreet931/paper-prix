import { draw, open } from './integrator.lib.mjs';
const s = await open(), { p } = s; await p.waitForTimeout(1200); await s.shot('01-empty');
await draw(p, 'dog', { during: () => s.shot('02-drawing') }); await p.waitForTimeout(900); await s.shot('03-closed');
await p.evaluate(() => __pp.ready()); await p.waitForTimeout(3500); console.log(JSON.stringify(await p.evaluate(() => __pp.state)));
const t0 = Date.now(); await p.click('text=Race this circuit'); const strip = [];
for (let i = 0; i < 16; i++) { const f = `shots/integrator-r${String(i).padStart(2, '0')}.jpg`; strip.push([Date.now() - t0, await p.evaluate(() => [__pp.game.phase, __pp.inside.reveal?.time])]); await p.screenshot({ path: f, type: 'jpeg', quality: 80 }); }
console.log(JSON.stringify(strip)); await p.evaluate(() => __pp.until('grid')); await p.waitForTimeout(1500); await s.shot('05-grid');
await p.evaluate(() => { __pp.until('race').then(() => __pp.autopilot(true)); }); await p.evaluate(() => __pp.until('race')); await p.waitForTimeout(2500); await s.shot('06-launch'); await p.waitForTimeout(6000); await s.shot('07-race');
console.log(JSON.stringify(await p.evaluate(() => [__pp.state, __pp.perf()]))); await s.b.close();
