// The reveal as a strip of stills, stepped frame by frame. node dev/integrator.reveal.mjs [loop|preset:<id>] [name] [tod] [dpr]
import { draw, open } from './integrator.lib.mjs';
import { execSync } from 'node:child_process';
const [what = 'dog', name = 'strip', tod = 'golden', dpr = '1'] = process.argv.slice(2), s = await open({ dpr: +dpr }), { p } = s;
await p.waitForTimeout(600); if (what.startsWith('preset:')) await p.evaluate(([i, tod]) => __pp.preset(i, { tod }), [what.slice(7), tod]); else await draw(p, what);
await p.waitForTimeout(600); if (tod !== 'golden') await p.evaluate(t => { document.querySelector(`input[name=sh-tod][value=${t}]`).click(); }, tod);
await p.evaluate(() => __pp.race()); await p.evaluate(async () => { while (!(__pp.game.phase === 'reveal' && __pp.inside.reveal.time > .02)) await new Promise(r => setTimeout(r, 4)); __pp.freeze(); while (!__pp.inside.run) await new Promise(r => setTimeout(r, 30)); await new Promise(r => setTimeout(r, 1500)); });
let k = 0; const N = 24; for (let i = 0; i < N; i++) { await p.screenshot({ path: `shots/integrator-strip-${String(k++).padStart(2, '0')}.jpg`, type: 'jpeg', quality: 88 }); const t = await p.evaluate(() => { __pp.draw(15); return [__pp.game.phase, __pp.inside.reveal?.time]; }); if (i % 6 === 0) console.log(t); }
execSync(`ffmpeg -y -loglevel error -i shots/integrator-strip-%02d.jpg -vf "scale=480:-1,tile=4x6" -frames:v 1 shots/integrator-${name}.jpg`); await s.b.close();
