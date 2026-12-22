// Shared by the play-test scripts: a headless Chrome on the real GPU, a hand that draws, and error collection.
import { chromium } from 'playwright-core';
export const URL0 = process.env.PP_URL ?? 'http://localhost:5210/';
export async function open({ w = 1440, h = 900, dpr = 1, touch = false, path = '', args = [], init } = {}) {
  const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', ...args] });
  const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch }), p = await c.newPage(), errors = [];
  p.on('console', e => { if (['error', 'warning'].includes(e.type())) { const t = `[${e.type()}] ${e.text().slice(0, 500)}`; errors.push(t); console.log(t); } });
  p.on('pageerror', e => { const t = '[pageerror] ' + String(e.stack || e).slice(0, 900); errors.push(t); console.log(t); });
  if (init) await p.addInitScript(init); await p.goto(URL0 + path);
  return { b, c, p, errors, shot: n => p.screenshot({ path: `shots/integrator-${n}.png` }), pp: f => p.evaluate(f) };
}
// Loops as fractions of the window, drawn the way a hand does: uneven speed, slight tremor, not quite closing.
export const LOOPS = {
  dog: [[.30, .62], [.44, .60], [.60, .61], [.72, .55], [.70, .44], [.60, .42], [.62, .30], [.74, .24], [.70, .14], [.58, .16], [.50, .28], [.42, .20], [.34, .14], [.26, .22], [.32, .34], [.28, .44], [.20, .52]],
  bean: [[.28, .60], [.50, .66], [.70, .60], [.76, .42], [.66, .30], [.52, .38], [.40, .30], [.28, .22], [.20, .38]],
  eight: [[.30, .60], [.45, .55], [.60, .35], [.72, .22], [.80, .36], [.72, .52], [.58, .45], [.44, .28], [.30, .20], [.20, .34], [.22, .52]],
};
export function hand(name, w, h, per = 14) {
  const k = typeof name === 'string' ? LOOPS[name] : name, n = k.length, out = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < per; j++) { const u = j / per, a = k[(i + n - 1) % n], b = k[i], c = k[(i + 1) % n], d = k[(i + 2) % n], f = q => .5 * (2 * b[q] + (c[q] - a[q]) * u + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * u * u + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * u ** 3); out.push([f(0) * w + Math.sin(i * 9 + j) * .8, f(1) * h + Math.cos(i * 7 + j * 1.3) * .8]); }
  return out.slice(0, -2);
}
export async function draw(p, name, { during } = {}) {
  const { width, height } = p.viewportSize(), pts = hand(name, width, height); await p.mouse.move(...pts[0]); await p.mouse.down();
  for (let i = 1; i < pts.length; i++) { await p.mouse.move(...pts[i], { steps: 2 }); await p.waitForTimeout(6); if (during && i === (pts.length * .6 | 0)) await during(); }
  await p.mouse.up();
}
