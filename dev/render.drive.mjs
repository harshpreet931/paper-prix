// node dev/render.drive.mjs "<query>" <prefix> <js expression per still> <list of args,comma separated> [--w --h --dpr]
import { chromium } from 'playwright-core';
const [q, out, expr, list, ...r] = process.argv.slice(2), o = (k, d) => { const i = r.indexOf('--' + k); return i < 0 ? d : r[i + 1]; };
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: +o('w', 1440), height: +o('h', 900) }, deviceScaleFactor: +o('dpr', 1) });
await p.routeWebSocket(/.*/, () => {});   // other builders are saving files: no hot reload in the middle of a run
p.on('console', e => ['error', 'warning'].includes(e.type()) && console.log(`[${e.type()}]`, e.text().slice(0, 900))); p.on('pageerror', e => console.log('[pageerror]', String(e.stack || e).slice(0, 1500)));
await p.goto(`http://localhost:5205/dev/render.html?${q}`);
try { await p.waitForFunction('window.R && window.R.ready', null, { timeout: 60000 }); } catch { console.log('not ready'); }
for (const a of (list || '').split(',').filter(Boolean)) { const v = await p.evaluate(expr.replaceAll('$', a)); if (v != null) console.log(a, JSON.stringify(v).slice(0, 1500)); await p.screenshot({ path: `${out}-${a}.png` }); }
if (!list) { const v = await p.evaluate(expr); console.log(typeof v === 'string' ? v : JSON.stringify(v)?.slice(0, 6000)); if (out !== '-') await p.screenshot({ path: `${out}.png` }); }
const cols = +o('sheet', 0);
if (cols && list) { // contact sheet
  const { readFileSync } = await import('node:fs'); const w = +o('sw', 800), n = list.split(','), g = await b.newPage({ viewport: { width: cols * w, height: 100 } });
  await g.setContent(`<style>body{margin:0;display:grid;grid-template-columns:repeat(${cols},${w}px);font:16px monospace}div{position:relative}img{width:100%;display:block}b{position:absolute;left:4px;top:4px;background:#fff;padding:0 4px}</style>` + n.map(a => `<div><img src="data:image/png;base64,${readFileSync(`${out}-${a}.png`).toString('base64')}"><b>${a}</b></div>`).join(''));
  await g.waitForTimeout(200); await g.screenshot({ path: `${out}-sheet.png`, fullPage: true });
}
await b.close();
