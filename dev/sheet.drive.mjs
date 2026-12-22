// node dev/sheet.drive.mjs <scenario> [--w --h --touch --dpr]   Drives the sheet with real pointer events and takes screenshots.
import { chromium } from 'playwright-core';
const [name = 'draw', ...r] = process.argv.slice(2), o = (k, d) => { const i = r.indexOf('--' + k); return i < 0 ? d : +r[i + 1]; };
const w = o('w', 1440), H = o('h', 900), touch = r.includes('--touch'), tag = `${name}-${w}x${H}`;
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await b.newContext({ viewport: { width: w, height: H }, deviceScaleFactor: o('dpr', touch ? 2 : 1), hasTouch: touch, isMobile: touch, reducedMotion: r.includes('--calm') ? 'reduce' : 'no-preference', contrast: r.includes('--contrast') ? 'more' : 'no-preference' });
const p = await ctx.newPage();
p.on('console', e => ['error', 'warning'].includes(e.type()) && !/404/.test(e.text()) && console.log(`[${e.type()}]`, e.text().slice(0, 500)));
p.on('pageerror', e => console.log('[pageerror]', String(e.stack || e).slice(0, 900)));
await p.goto(process.env.URL ?? 'http://localhost:5207/dev/sheet.html'); await p.waitForTimeout(700);
const shot = n => p.screenshot({ path: `shots/sheet-${tag}${n ? '-' + n : ''}.png` });
const cdp = await ctx.newCDPSession(p);
const mouse = { down: async (x, y) => { await p.mouse.move(x, y); await p.mouse.down(); }, move: (x, y) => p.mouse.move(x, y), up: () => p.mouse.up() };
const finger = { down: (x, y) => cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }), move: (x, y) => cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] }), up: () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) };
const pen = touch ? finger : mouse;
const smooth = (c, per = 16) => { const n = c.length, q = []; for (let i = 0; i < n; i++) { const [A, B, C, D] = [-1, 0, 1, 2].map(k => c[(i + k + n) % n]); for (let j = 0; j < per; j++) { const t = j / per; q.push([0, 1].map(k => .5 * (2 * B[k] + (C[k] - A[k]) * t + (2 * A[k] - 5 * B[k] + 4 * C[k] - D[k]) * t * t + (3 * B[k] - A[k] - 3 * C[k] + D[k]) * t ** 3))); } } return q; };
// Fractions of a centred box, so one loop works at every size.
const LOOP = [[.30, .80], [.55, .82], [.80, .78], [.95, .66], [.90, .50], [.74, .50], [.66, .40], [.76, .28], [.92, .24], [.90, .08], [.68, .06], [.52, .16], [.50, .36], [.40, .48], [.30, .38], [.32, .20], [.20, .08], [.06, .18], [.06, .40], [.16, .56], [.10, .72]];
const EIGHT = [[.2, .75], [.4, .6], [.6, .35], [.8, .2], [.95, .35], [.9, .65], [.75, .75], [.55, .6], [.35, .35], [.15, .2], [.05, .4], [.07, .65]];
const box = w > H ? [w * .14, H * .1, w * .72, H * .74] : [w * .08, H * .16, w * .84, H * .56];
const at = c => smooth(c).map(([x, y], i) => [box[0] + x * box[2] + Math.sin(i * .9) * 1.2, box[1] + y * box[3] + Math.cos(i * 1.3) * 1.2]);
const draw = async (pts, { from = 0, to = pts.length, release = true, pace = 6 } = {}) => { await pen.down(...pts[from]); for (let i = from + 1; i < to; i++) { await pen.move(...pts[i]); if (i % 2) await p.waitForTimeout(pace); } if (release) await pen.up(); };
const S = {
  async draw() { const q = at(LOOP); await draw(q, { to: Math.floor(q.length * .62), release: false }); await p.waitForTimeout(150); await shot('mid'); for (let i = Math.floor(q.length * .62); i < q.length - 2; i++) { await pen.move(...q[i]); if (i % 2) await p.waitForTimeout(5); } await p.waitForTimeout(120); await shot('near'); await pen.up(); await p.waitForTimeout(1500); await shot('closed'); await p.click('text=Settings'); await p.waitForTimeout(400); await shot('settings'); console.log(JSON.stringify(await p.evaluate(() => ({ log, state: sheet.state, km: sheet.track?.length, h: (({ canvas, track, ...r }) => r)(sheet.getHandover()) })))); },
  async eight() { await draw(at(EIGHT)); await p.waitForTimeout(1500); await shot(); },
  async open() { const q = at(LOOP); await draw(q, { to: 200 }); await p.waitForTimeout(400); await shot(); await draw(q, { from: 200, to: q.length }); await p.waitForTimeout(1400); console.log('resumed ->', await p.evaluate(() => sheet.state)); },
  async rail() { await p.click('text=Circuits'); await p.waitForTimeout(1500); await shot(); const c = p.locator('.sh-print').nth(1); await c.focus(); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(500); await shot('focus'); await p.locator('.sh-print').nth(1).click(); await p.waitForTimeout(1500); await shot('picked'); },
  async challenge() { await p.evaluate(async () => { const m = await import('/src/track/index.ts'); sheet.showChallenge({ track: m.buildPreset('col-de-verre'), lapMs: 83214 }); }); await p.waitForTimeout(2300); await shot(); },
  async edit() {
    const st = () => p.evaluate(() => [sheet.state, sheet.track?.code.slice(0, 12), Math.round(sheet.track?.length ?? 0), sheet.track?.name]);
    await draw(at(LOOP)); await p.waitForTimeout(1300); console.log('closed', await st());
    await p.click('text=Flip direction'); await p.waitForTimeout(400); console.log('flip', await st()); await shot('flip');
    const g = await p.locator('.sh-grip').boundingBox(), x = g.x + g.width / 2, y = g.y + g.height / 2; await p.mouse.move(x, y); await p.mouse.down(); for (let i = 0; i < 20; i++) await p.mouse.move(x - i * 14, y - i * 1); await shot('grip'); await p.mouse.up(); await p.waitForTimeout(400); console.log('start', await st()); await shot('moved');
    await p.mouse.click(w * .5, H * .45); console.log('stray tap keeps it', await st());
    await p.fill('.sh-name', 'My very own <b>circuit</b> with a long name'); await p.keyboard.press('Enter'); console.log('name', await st()); await shot('name');
    for (let i = 0; i < 4; i++) { await p.keyboard.press('Meta+z'); await p.waitForTimeout(120); console.log('undo', await st()); }
  },
  async keys() { for (let i = 0; i < 1; i++) await p.keyboard.press('Tab'); const k = async (key, n = 1) => { for (let i = 0; i < n; i++) await p.keyboard.press(key); }; await p.locator('.sh-hit').focus(); await k('Shift+ArrowLeft', 4); await k('Space'); await k('Shift+ArrowUp', 3); await k('Space'); await k('Shift+ArrowRight', 7); await k('Space'); await k('Shift+ArrowDown', 5); await k('Space'); await k('Shift+ArrowLeft', 3); await k('Space'); await k('Shift+ArrowUp', 1); await p.waitForTimeout(100); await shot('placing'); await k('Enter'); await p.waitForTimeout(1300); await shot('closed'); console.log(await p.evaluate(() => sheet.state)); await k('Enter'); console.log(await p.evaluate(() => JSON.stringify(log.at(-1))), await p.evaluate(() => document.querySelector('[role=status]').textContent)); },
  async empty() { await p.waitForTimeout(3000); await shot(); },
  async hand() {
    await draw(at(LOOP)); await p.waitForTimeout(1500); await p.click('text=Settings'); await p.waitForTimeout(300);
    const url = await p.evaluate(async () => { const h = await sheet.leave(); return h.canvas.toDataURL(); }); const a = await p.screenshot();
    const d = await p.evaluate(async ([u, v]) => { const get = async s => { const i = new Image(); i.src = s; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; }; const A = await get(u), B = await get(v); let max = 0, off = 0; for (let i = 0; i < A.length; i++) { const e = Math.abs(A[i] - B[i]); max = Math.max(max, e); if (e > 3) off++; } return { bytes: A.length === B.length, max, off }; }, [url, 'data:image/png;base64,' + a.toString('base64')]); console.log('handover vs screen', d);
    await p.evaluate(() => { sheet.hide(); return sheet.enter({ state: 'keep' }); }); await p.waitForTimeout(300); await shot('back'); await p.evaluate(() => sheet.enter({ state: 'empty' })); await p.waitForTimeout(500); console.log(await p.evaluate(() => sheet.state));
  },
  async perf() {
    console.log(await p.evaluate(async () => {
      const { drawPencilLine, paintPaper, Pencil } = await import('/src/ui/sheet/index.ts'), out = {};
      for (const dpr of [1, 2]) { const c = document.createElement('canvas'); c.width = 1440 * dpr; c.height = 900 * dpr; const x = c.getContext('2d'); const pts = Array.from({ length: 600 }, (_, i) => [720 + 560 * Math.cos(i / 95.5), 450 + 380 * Math.sin(i / 95.5)]);
        let t = performance.now(); paintPaper(x, 1440, 900, { scale: .9, ox: 0, oy: 0, dpr }); x.getImageData(0, 0, 1, 1); out['paper@' + dpr] = +(performance.now() - t).toFixed(1);
        t = performance.now(); const len = drawPencilLine(x, pts, { dpr, closed: true }); x.getImageData(0, 0, 1, 1); out['line@' + dpr] = [Math.round(len), +(performance.now() - t).toFixed(1)];
        t = performance.now(); for (let i = 0; i < 10; i++) drawPencilLine(x, pts, { dpr, closed: true, stamps: 6 }); x.getImageData(0, 0, 1, 1); out['morph frame@' + dpr] = +((performance.now() - t) / 10).toFixed(1); }
      return out; }));
    const long = p.evaluate(() => new Promise(r => { const d = []; let l = performance.now(); const f = n => { d.push(n - l); l = n; d.length < 260 ? requestAnimationFrame(f) : r({ frames: d.length, over20ms: d.filter(v => v > 20).length, worst: Math.round(Math.max(...d)) }); }; requestAnimationFrame(f); })); await draw(at(LOOP), { pace: 12 }); console.log('drawing', await long);
  },
  async tiny() { await draw([[500, 400], [505, 402], [512, 408], [520, 420]]); await p.waitForTimeout(200); await shot(); console.log(await p.evaluate(() => sheet.state)); },
};
await S[name](); await b.close();
