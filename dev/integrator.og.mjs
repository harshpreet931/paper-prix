// Lays out public/og.jpg (1200x630) from a real share card: node dev/integrator.og.mjs <card.png>
import { open } from './integrator.lib.mjs'; import { readFileSync } from 'node:fs';
const s = await open({ w: 1200, h: 630 }), { p } = s, card = 'data:image/png;base64,' + readFileSync(process.argv[2]).toString('base64'); await p.waitForTimeout(500);
await p.evaluate(async card => {
  const i = new Image(); i.src = card; await i.decode(); await document.fonts.load('700 100px "Sofia Sans Extra Condensed"'); const c = document.createElement('canvas'); c.width = 1200; c.height = 630; const g = c.getContext('2d'), k = 1200 / 1600; g.imageSmoothingQuality = 'high';
  // the drawing and the road line up at the same height, so both halves move together; the texts above and below are covered with clean paper
  const dy = -22; g.drawImage(i, 0, dy, 1200, 900 * k); const paper = (x, y, w, h, sx, sy) => g.drawImage(i, sx, sy, w / k, h / k, x, y, w, h);
  for (const [y, h] of [[0, 140], [440, 95], [535, 95]]) for (const x of [0, 170, 340]) paper(x, y, Math.min(170, 500 - x), h, 430, 640);
  g.fillStyle = '#23272B'; g.textBaseline = 'alphabetic'; g.font = '700 104px "Sofia Sans Extra Condensed"'; g.fillText('Draw a circuit.', 40, 528); g.fillText('Race it.', 40, 612); g.font = '700 34px "Sofia Sans Extra Condensed"'; g.fillText('PAPER PRIX', 42, 62);
  document.body.replaceChildren(c); document.body.style.cssText = 'margin:0;overflow:hidden'; c.style.cssText = 'position:fixed;inset:0;width:1200px;height:630px;z-index:9999';
}, card); await p.waitForTimeout(200); await p.screenshot({ path: 'public/og.jpg', type: 'jpeg', quality: 90 }); await s.b.close();
