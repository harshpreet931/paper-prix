// node scripts/shot.mjs <url> <out.png> [--w 1440 --h 900 --wait 2000 --eval "js" --mobile]
// Prints console errors and page errors. Uses installed Chrome with the real GPU, headless.
import { chromium } from 'playwright-core';
const [url, out, ...r] = process.argv.slice(2); const o = (k, d) => { const i = r.indexOf('--' + k); return i < 0 ? d : r[i + 1]; };
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const m = r.includes('--mobile');
const p = await b.newPage({ viewport: { width: +o('w', m ? 844 : 1440), height: +o('h', m ? 390 : 900) }, deviceScaleFactor: m ? 2 : 1, hasTouch: m, isMobile: m });
p.on('console', e => ['error', 'warning'].includes(e.type()) && console.log(`[${e.type()}]`, e.text().slice(0, 600)));
p.on('pageerror', e => console.log('[pageerror]', String(e.stack || e).slice(0, 1200)));
await p.goto(url); await p.waitForTimeout(+o('wait', 2000));
const ev = o('eval'); if (ev) { const v = await p.evaluate(ev); if (v !== undefined) console.log('eval:', JSON.stringify(v)?.slice(0, 4000)); await p.waitForTimeout(+o('after', 300)); }
await p.screenshot({ path: out }); await b.close();
