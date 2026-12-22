// Ten different circuits in a row in one page: memory must settle. node dev/integrator.leak.mjs
import { hand, open } from './integrator.lib.mjs';
const s = await open({ args: ['--js-flags=--expose-gc', '--enable-precise-memory-info'] }), { p } = s; await p.waitForTimeout(800);
const rnd = i => q => { const x = Math.sin(i * 127.1 + q * 311.7) * 43758.5; return x - Math.floor(x); };
for (let i = 0; i < 10; i++) {
  const r = rnd(i + 1), n = 8 + i % 4, L = Array.from({ length: n }, (_, k) => { const a = -k / n * 6.283 + 1.6, d = .6 + .4 * r(k); return [.5 + Math.cos(a) * .3 * d, .4 + Math.sin(a) * .3 * d]; });
  if (i) { await p.evaluate(() => __pp.sheet.reset?.()); if (await p.evaluate(() => __pp.state.sheet) !== 'empty') { await p.click('text="Clear"'); } await p.waitForTimeout(700); }
  const pts = hand(L, 1440, 900); await p.mouse.move(...pts[0]); await p.mouse.down(); for (const q of pts) { await p.mouse.move(...q); await p.waitForTimeout(4); } await p.mouse.up(); await p.waitForTimeout(2500);
  await p.evaluate(() => __pp.ready()); await p.evaluate(() => __pp.race()); await p.evaluate(() => __pp.land()); await p.evaluate(() => __pp.autopilot(true)); await p.evaluate(() => __pp.until('race')); await p.waitForTimeout(700);
  const m = await p.evaluate(() => { gc(); gc(); const i = __pp.inside.pipe.renderer.info; return { track: __pp.state.track, geo: i.memory.geometries, tex: i.memory.textures, prog: i.programs.length, heapMB: Math.round(performance.memory.usedJSHeapSize / 1e6), dom: document.querySelectorAll('*').length, canvases: document.querySelectorAll('canvas').length }; }); console.log(i + 1, JSON.stringify(m));
  await p.keyboard.press('Escape'); await p.waitForTimeout(300); await p.click('text=Leave race'); await p.waitForTimeout(150); await p.click('text="Leave"'); await p.waitForTimeout(900);
}
console.log('errors', s.errors.length); await s.b.close();
