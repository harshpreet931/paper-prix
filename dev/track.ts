// Workbench for the track module: draw, load presets, flip, move the start. Runs through the real worker.
import type { Track, Vec2 } from '../src/contracts';
import { type ClientResult, createLiveAnalyser, type LiveStats, PRESETS, trackClient } from '../src/track';

const cv = document.querySelector('canvas')!, g = cv.getContext('2d')!, out = document.querySelector('#o')!, bar = document.querySelector('#b')!, live = createLiveAnalyser();
let pts: Vec2[] = [], stats: LiveStats | null = null, track: Track | null = null, down = false, k = 1, ox = 0, oy = 0;
const say = (s: string) => { out.textContent = s; };
function draw() {
  const d = devicePixelRatio; cv.width = cv.clientWidth * d; cv.height = cv.clientHeight * d; k = Math.min(cv.width / 1600, cv.height / 1000); ox = (cv.width - 1600 * k) / 2; oy = (cv.height - 1000 * k) / 2; g.setTransform(k, 0, 0, k, ox, oy);
  const path = (p: readonly (readonly number[])[], c: string, w: number, close = false) => { g.beginPath(); p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); if (close) g.closePath(); g.strokeStyle = c; g.lineWidth = w; g.lineJoin = 'round'; g.stroke(); };
  if (track) {
    const t = track, m = t.sheet.mPerUnit, at = (i: number, n: number): Vec2 => { i = ((i % t.n) + t.n) % t.n; return [(t.x[i] - t.tz[i] * n) / m + t.sheet.cx, (t.z[i] + t.tx[i] * n) / m + t.sheet.cy]; }, all = (f: (i: number) => number) => Array.from({ length: t.n }, (_, i) => at(i, f(i)));
    path(all(i => t.halfW[i] + t.runoffR[i]), '#8a9b7a', 1, true); path(all(i => -t.halfW[i] - t.runoffL[i]), '#8a9b7a', 1, true); path(t.sheetLine, '#4a4a4c', 14 / m, true);
    for (const b of t.bridges) { const s = Array.from({ length: 25 }, (_, q) => at(b.over + q - 12, 0)); path(s, '#fff', 20 / m); path(s, '#222', 14 / m); }
    for (const q of t.kerbs) { const s: Vec2[] = []; for (let i = q.from; ; i = (i + 1) % t.n) { s.push(at(i, q.side * (t.halfW[i] + 0.6))); if (i === q.to) break; } path(s, '#d7141a', 2.4 / m + 1); }
    path(Array.from({ length: t.n }, (_, i) => at(i, t.lines[0].off[i])), '#ffd23c', 0.8, true); path([at(0, -14), at(0, 14)], '#d7141a', 3); path([at(0, 0), at(30, 0)], '#fff', 1.5);
    g.fillStyle = '#222'; g.font = '15px Helvetica'; g.textAlign = 'center'; for (const c of t.corners) { const [x, y] = at(c.apex, -c.dir * 45); g.fillText(String(c.num), x, y + 5); }
  }
  if (pts.length) path(pts, '#2a7de1', 1.4);
  if (stats && !track) { g.font = '13px Helvetica'; g.textAlign = 'center'; for (const c of stats.corners) { const x = c.at[0] + c.out[0] * 24, y = c.at[1] + c.out[1] * 24; g.beginPath(); g.arc(x, y, 13, 0, 7); g.fillStyle = '#444'; g.fill(); g.fillStyle = '#fff'; g.fillText(String(c.num), x, y + 4); } for (const c of stats.crossings) { g.beginPath(); g.arc(c.at[0], c.at[1], 10, 0, 7); g.strokeStyle = c.bridge ? '#286' : '#d7141a'; g.stroke(); } }
}
async function show(p: Promise<ClientResult>, label: string) {
  const t0 = performance.now(); try {
    const r = await p, ms = performance.now() - t0, t = (track = r.track); draw();
    const text = () => `${label}: ${t.name}\n${(t.length / 1000).toFixed(2)} km, ${t.corners.length} corners, ${t.sheet.mPerUnit.toFixed(2)} m per unit\nheight ${Math.min(...t.y).toFixed(0)} to ${Math.max(...t.y).toFixed(0)} m, bridges ${t.bridges.length}\ntrack in ${ms.toFixed(0)} ms\nnotes: ${r.notes.map(n => n.kind + (n.corner ?? '')).join(', ') || 'none'}\n${t.code.length} characters\n`;
    say(text() + 'racing lines: working'); const ok = await r.ready; if (track === t) { say(text() + `racing lines: ${ok ? `ready after ${(performance.now() - t0).toFixed(0)} ms` : 'defaults'}`); draw(); } return ok;
  } catch (e) { say(String(e)); }
}
const btn = (s: string, f: () => void) => { const b = document.createElement('button'); b.textContent = s; b.onclick = f; bar.append(b); };
for (const p of PRESETS) btn(p.name, () => { pts = []; void show(trackClient.preset(p.id), 'preset'); });
btn('Flip', () => track && show(trackClient.flip(track), 'flip')); btn('Start +10%', () => track && show(trackClient.moveStart(track, track.length * 0.1), 'start')); btn('Share round trip', () => track && show(trackClient.decode(track.code, track.name), 'decoded'));
const pos = (e: PointerEvent): Vec2 => { const r = cv.getBoundingClientRect(), d = devicePixelRatio; return [((e.clientX - r.left) * d - ox) / k, ((e.clientY - r.top) * d - oy) / k]; };
cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); down = true; pts = [pos(e)]; track = null; live.reset(); };
cv.onpointermove = e => { if (!down) return; const all = e.getCoalescedEvents?.() ?? []; for (const q of all.length ? all : [e]) pts.push(pos(q)); stats = live.update(pts); draw(); say(`${(stats.length / 1000).toFixed(3)} km\n${stats.corners.length} corners\nlongest straight ${stats.straight?.length.toFixed(0) ?? '-'} m\n${stats.canClose ? 'Let go to close the loop.' : ''}`); };
cv.onpointerup = () => { down = false; void show(trackClient.build(pts), 'drawn'); };
addEventListener('resize', draw); draw(); Object.assign(window, { T: { show, trackClient, PRESETS, live, build: (p: Vec2[]) => { pts = p; return show(trackClient.build(p), 'drawn'); }, get track() { return track; } } });
