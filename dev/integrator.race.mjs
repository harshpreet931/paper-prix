// A whole race on autopilot, with stills. node dev/integrator.race.mjs <preset> <tod> <prefix>
import { open } from './integrator.lib.mjs';
const [id = 'saltmarsh', tod = 'golden', name = id] = process.argv.slice(2), s = await open(), { p } = s, ev = (f, a) => p.evaluate(f, a);
await p.waitForTimeout(500); await ev(([i, t]) => { document.querySelector(`input[name=sh-tod][value=${t}]`).click(); return __pp.preset(i); }, [id, tod]); await p.waitForTimeout(500); await ev(() => __pp.race()); await ev(() => __pp.land());
await p.waitForTimeout(5200); await s.shot(`${name}-01-lamps`); await ev(() => __pp.until('race')); await ev(() => __pp.autopilot()); await ev(() => __pp.perf());
await p.waitForTimeout(4000); await s.shot(`${name}-02-chase`); const cams = ['chase', 'tcam', 'cockpit', 'tv'];
for (let i = 0; i < 8; i++) { await ev(() => __pp.ahead(9)); await ev(c => __pp.camera(c), cams[i % 4]); await p.waitForTimeout(700); await s.shot(`${name}-${String(3 + i).padStart(2, '0')}-${cams[i % 4]}`); }
await ev(() => __pp.camera('chase')); await ev(() => __pp.perf()); await p.waitForTimeout(12000); console.log('perf', JSON.stringify(await ev(() => __pp.perf())));
console.log(JSON.stringify(await ev(() => __pp.state)));
for (let i = 0; i < 60; i++) { if (await ev(() => __pp.game.phase) !== 'race') break; await ev(() => { for (let k = 0; k < 10 && __pp.game.phase === 'race'; k++) __pp.ahead(.5); }); }
await p.waitForTimeout(1200); await s.shot(`${name}-20-flag`); await p.waitForTimeout(3500); await s.shot(`${name}-21-flagtv`); await ev(() => __pp.until('results')); await p.waitForTimeout(3600); await s.shot(`${name}-22-results`);
console.log(JSON.stringify(await ev(() => __pp.state)), p.url().length); await p.click('text="Share"'); await p.waitForTimeout(2500); await s.shot(`${name}-23-share`); await p.click('text=Back to results'); await p.waitForTimeout(400);
const lv = await ev(() => __pp.inside.log.reduce((a, e) => (a[e.t] = (a[e.t] ?? 0) + 1, a), {})); console.log(JSON.stringify(lv));
await p.click('text=Race again'); await p.waitForTimeout(1200); await s.shot(`${name}-24-again`); await s.b.close();
