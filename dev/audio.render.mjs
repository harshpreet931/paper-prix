// node dev/audio.render.mjs <page url> <out dir> [scene ...]: renders the real audio graph offline in Chrome to WAV files.
import { chromium } from 'playwright-core'; import { mkdirSync, writeFileSync } from 'node:fs';
const [url, dir, ...only] = process.argv.slice(2); mkdirSync(dir, { recursive: true });
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] }), p = await b.newPage();
p.on('console', e => ['error', 'warning'].includes(e.type()) && console.log(`[${e.type()}]`, e.text().slice(0, 600))); p.on('pageerror', e => console.log('[pageerror]', String(e.stack || e).slice(0, 900)));
await p.goto(url); await p.waitForFunction('window.sceneNames');
for (const s of only.length ? only : await p.evaluate('sceneNames')) { const r = await p.evaluate(n => window.renderScene(n), s); writeFileSync(`${dir}/${s}.wav`, Buffer.from(r.b64, 'base64')); console.log(s, `${r.sec} s rendered in ${r.ms.toFixed(0)} ms`); }
await b.close();
