// Watch the rivals think: three lines, every car, its chosen line, mood, target and limits. dev/ai.html?track=star&t=40&player=parked&follow=2
import { createField, prepareLines, Racer } from '../src/ai/index';
import type { Pace } from '../src/contracts';
import { createRace } from '../src/race/index';
import { groundOf } from '../src/sim/index';
import { circuits } from './ai.race';
import { keysBot, troublemaker, type Trouble } from './ai.player';
import { NONE } from '../tests/sim.fixture';

const q = new URLSearchParams(location.search), name = q.get('track') ?? 'saltmarsh', pace = (q.get('pace') ?? 'pro') as Pace, seed = +(q.get('seed') ?? 1), kind = q.get('player'), follow = +(q.get('follow') ?? 1);
const t = circuits()[name](), a0 = performance.now(), rep = prepareLines(t, groundOf(t)), took = performance.now() - a0, D: Racer[] = [], mk = createField(t, { pace, seed });
const race = createRace(t, { laps: 5, rivals: 7, pace, seed, ...(kind ? { grid: [0, 1, 2, 3, 4, 5, 6, 7] } : {}) }, i => D[i] = mk(i) as Racer), player = kind ? kind === 'keys' ? keysBot(t) : troublemaker(t, kind as Trouble) : null; race.autopilot = !player; race.start();
const INK = ['#232427', '#d8432f', '#2f62d8', '#2d9c5a', '#e0a01b', '#8a46c9', '#0e9aa7', '#c2577f'], cv = document.querySelector('canvas')!, g = cv.getContext('2d')!, el = (id: string) => document.getElementById(id)!;
let px = 1; const size = () => { px = devicePixelRatio; cv.width = cv.clientWidth * px; cv.height = cv.clientHeight * px; }; addEventListener('resize', size); size();
const tick = (n: number) => { for (let k = 0; k < n; k++) { race.step(1 / 120, player ? player(race, 1 / 120) : NONE); race.events.length = 0; } };
tick(Math.round(+(q.get('t') ?? 12) * 120));
let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < t.n; i++) { x0 = Math.min(x0, t.x[i]); x1 = Math.max(x1, t.x[i]); z0 = Math.min(z0, t.z[i]); z1 = Math.max(z1, t.z[i]); }
function path(off: (i: number) => number, from: number, to: number, step = 1) { g.beginPath(); for (let i = from; i <= to; i += step) { const j = ((i % t.n) + t.n) % t.n, o = off(j), x = t.x[j] - t.tz[j] * o, z = t.z[j] + t.tx[j] * o; if (i === from) g.moveTo(x, z); else g.lineTo(x, z); } }
function world(from: number, to: number, w: number) {
  path(() => 0, from, to); g.lineWidth = 14; g.lineCap = 'butt'; g.strokeStyle = '#dcd7ca'; g.stroke(); g.lineWidth = w;
  if (w < 1) for (const l of [1, 2]) { path(i => t.lines[l].off[i], from, to); g.strokeStyle = l === 1 ? '#d8432f66' : '#2f62d866'; g.stroke(); }
  const v = t.lines[0].v; for (let i = from; i < to; i += 3) { const u = v[((i % t.n) + t.n) % t.n] / 95; path(j => t.lines[0].off[j], i, i + 3); g.strokeStyle = `hsl(${Math.max(0, (u - 0.2) * 160)} 70% 42%)`; g.lineWidth = w * 1.6; g.stroke(); }
}
function cars(k: number) { race.cars.forEach((c, i) => { g.save(); g.translate(c.x, c.z); g.rotate(-c.yaw); g.fillStyle = INK[i]; if (k > 1) g.fillRect(-0.95 * k, -2.7 * k, 1.9 * k, 5.4 * k); else { g.fillRect(-0.95, -2.7, 1.9, 5.4); g.fillStyle = '#fff'; g.fillRect(-0.5, 1.2, 1, 0.8); } g.restore(); }); }
function draw() {
  const W = cv.width, H = cv.height; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H);
  const h1 = H * 0.42, k = Math.min(W / (x1 - x0 + 60), h1 / (z1 - z0 + 60)); g.save(); g.setTransform(-k, 0, 0, -k, W / 2 + k * (x0 + x1) / 2, h1 / 2 + k * (z0 + z1) / 2); world(0, t.n, 4); cars(5); g.restore();
  g.save(); g.beginPath(); g.rect(0, h1, W, H - h1); g.clip(); const c = race.cars[follow], l = race.locs[follow], z = Math.min(W / 130, 9 * px); g.setTransform(1, 0, 0, 1, W * 0.42, h1 + (H - h1) / 2); g.scale(z, z); g.rotate(l.heading - Math.PI / 2); g.translate(-c.x, -c.z);
  world(l.i - 60, l.i + 80, 0.22);
  for (const [i, d] of D.entries()) { const p = d.pilot, o = race.locs[i]; path(j => { const s = ((j - o.i) % t.n + t.n) % t.n * t.ds, m = Math.min(1, s / Math.max(12, p.V * 1.1)); return t.lines[p.lane].off[j] + p.d + (p.dTo - p.d) * m; }, o.i, o.i + Math.round(Math.max(10, p.V * 0.9) / t.ds)); g.strokeStyle = INK[i]; g.lineWidth = 0.35; g.setLineDash([1.2, 0.8]); g.stroke(); g.setLineDash([]); }
  cars(1); g.restore(); g.strokeStyle = '#cfcabd'; g.beginPath(); g.moveTo(0, h1); g.lineTo(W, h1); g.stroke();
  el('t').textContent = `${name} ${(t.length / 1000).toFixed(2)} km, ${pace}, ${race.time.toFixed(1)} s`;
  el('b').innerHTML = '<tr><th>P<th>car<th>mood<th>line<th>km/h<th>target<th>shift<th>gap</tr>' + race.order().map((i, p, o) => { const d = D[i], m = d.mind, w = d.pilot, own = i === 0 && player; return `<tr${i === follow ? ' style="background:#e7e2d4"' : ''}><td>${p + 1}<td><i style="background:${INK[i]}"></i>${own ? kind : d.opts.personality}<td>${own ? '' : m.mood}<td>${own ? '' : ['race', 'right', 'left'][m.lane]}<td>${(race.cars[i].speed() * 3.6).toFixed(0)}<td>${own ? '' : (Math.min(m.target, m.vSafe) * 3.6).toFixed(0)}<td>${own ? '' : w.d.toFixed(1)}<td>${p ? (race.state[i].gap - race.state[o[0]].gap).toFixed(1) : ''}</tr>`; }).join('');
  el('n').textContent = `Practice ${took.toFixed(0)} ms. ` + rep.map((r, i) => `${['Race', 'Right', 'Left'][i]} ${r.lap.toFixed(1)} s, worst ${r.worst.toFixed(2)} m, ${r.fixed} fixes`).join('. ') + '.';
}
let was = 0; const loop = (now: number) => { if (q.get('run') !== '0') tick(Math.min(6, Math.round((now - was) * 0.12))); was = now; draw(); requestAnimationFrame(loop); }; requestAnimationFrame(loop);
