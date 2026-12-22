// Handover test: the 2D sheet as the browser shows it, against the first 3D frame. Reports colour error and sub-pixel shift.
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
let bad = 0;
for (const [w, h, dpr, q, tod, extra] of [[1440, 900, 1, 'high', 'golden', ''], [1440, 900, 2, 'high', 'golden', ''], [1920, 1080, 1, 'medium', 'noon', '&track=col-de-verre'], [844, 390, 3, 'low', 'overcast', ''], [800, 1100, 2, 'medium', 'golden', '&noworld'], [1440, 900, 1, 'high', 'golden', '&calm']]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr }); await p.routeWebSocket(/.*/, () => {}); p.on('pageerror', e => console.log('[pageerror]', String(e)));
  await p.goto(`http://localhost:5205/dev/render.html?mode=reveal&q=${q}&tod=${tod}${extra}`); await p.waitForFunction('window.R && window.R.ready', null, { timeout: 60000 });
  await p.evaluate('R.still ? R.still(0) : R.reveal.start(); document.getElementById("i").remove()'); await p.waitForTimeout(150);
  const three = (await p.screenshot()).toString('base64');
  await p.evaluate(() => { const s = window.R.sheet, c = s.canvas; c.id = 'flat'; Object.assign(c.style, { position: 'absolute', left: s.rect.x + 'px', top: s.rect.y + 'px', width: s.rect.width + 'px', height: s.rect.height + 'px', zIndex: 9 }); document.body.append(c); }); await p.waitForTimeout(150);
  const flat = (await p.screenshot()).toString('base64');
  const r = await p.evaluate(async ([a, b]) => {
    const px = async s => { const i = new Image(); i.src = 'data:image/png;base64,' + s; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return { d: x.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height }; };
    const A = await px(a), B = await px(b), n = A.w * A.h; let sum = 0, max = 0, over = 0; const bias = [0, 0, 0];
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const e = A.d[i * 4 + c] - B.d[i * 4 + c], m = Math.abs(e); bias[c] += e / n; sum += m / n / 3; if (m > max) max = m; if (m > 12 && c === 0) over++; }
    // Sub-pixel shift by least squares on image gradients (Lucas-Kanade over the dark line), overall and per quadrant.
    const g = (P, x, y) => P.d[(y * P.w + x) * 4]; const lk = (x0, y0, x1, y1) => { let xx = 0, yy = 0, xy = 0, xt = 0, yt = 0; for (let y = Math.max(2, y0 | 0); y < Math.min(A.h - 2, y1); y++) for (let x = Math.max(2, x0 | 0); x < Math.min(A.w - 2, x1); x++) { const gx = (g(B, x + 1, y) - g(B, x - 1, y)) / 2, gy = (g(B, x, y + 1) - g(B, x, y - 1)) / 2; if (gx * gx + gy * gy < 200) continue; const t = g(A, x, y) - g(B, x, y); xx += gx * gx; yy += gy * gy; xy += gx * gy; xt += gx * t; yt += gy * t; } const d = xx * yy - xy * xy || 1; return [-(yy * xt - xy * yt) / d, -(xx * yt - xy * xt) / d].map(v => +v.toFixed(3)); };
    const W = A.w / 2, H = A.h / 2; return { size: [A.w, A.h], mean: +sum.toFixed(3), max, over12: +(over / n * 100).toFixed(3), bias: bias.map(v => +v.toFixed(2)), shift: lk(0, 0, A.w, A.h), quads: [lk(0, 0, W, H), lk(W, 0, A.w, H), lk(0, H, W, A.h), lk(W, H, A.w, A.h)] };
  }, [three, flat]);
  const worst = Math.max(...[r.shift, ...r.quads].flat().map(Math.abs)) / dpr; if (worst > 0.5) bad++;
  console.log(`${w}x${h}@${dpr} ${q} ${tod}${extra}`, JSON.stringify(r), `worst ${worst.toFixed(3)} css px`); await p.close();
}
await b.close(); process.exit(bad ? 1 : 0);
