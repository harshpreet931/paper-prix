// The empty sheet: a dotted loop that a red pencil traces. It teaches the whole game without a word.
import { animate, calm, easeInOut } from './dom';
import { gauss, resample } from './geometry';
import { analyseStroke } from '../../track/live';
import { Marks, type View } from './marks';
import { InkStroke, Pencil, RED, drawPencilLine } from './pencil';

// Straights meeting at corners; the smoothing below turns every vertex into a bend. Each loop crosses itself once, like the X of the mark.
// One big lobe, one small, and no notch in an end: two notched ends make a bone.
const WIDE: [number, number][] = [[300, 200], [620, 300], [900, 440], [1120, 600], [1330, 690], [1450, 560], [1400, 330], [1330, 150], [1160, 110], [1060, 250], [960, 480], [880, 640], [700, 700], [600, 600], [480, 480], [340, 560], [200, 640], [130, 520], [190, 380], [150, 275]];
const TALL: [number, number][] = [[190, 249], [363, 473], [549, 669], [762, 823], [881, 970], [708, 1054], [403, 1019], [163, 970], [110, 851], [296, 781], [602, 711], [815, 655], [895, 529], [762, 459], [602, 375], [708, 277], [815, 179], [655, 130], [469, 172], [283, 144]];

export interface Demo { layout(v: View): void; start(): void; stop(): void }
export function createDemo(canvas: HTMLCanvasElement, marks: Marks): Demo {
  const ctx = canvas.getContext('2d')!; let v: View, pts: number[][] = [], cancel = () => {}, timer = 0, on = false, trace = 0;
  let corners: { i: number; at: number[]; nx: number; ny: number }[] = [];
  const px = (p: number[]) => ({ x: v.ox + p[0] * v.scale, y: v.oy + p[1] * v.scale, d: .74 });
  const half = () => Math.max(2, 3 * Math.min(1.25, v.scale / .9));
  const clear = () => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); };
  const pen = () => new InkStroke(new Pencil(ctx, { dpr: v.dpr, half: half(), colour: RED }));
  function dots() {
    clear(); ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0); ctx.fillStyle = '#26282C'; ctx.globalAlpha = .42;
    const L = pts.reduce((a, p, i) => a + Math.hypot(p[0] - pts[(i + 1) % pts.length][0], p[1] - pts[(i + 1) % pts.length][1]), 0) * v.scale;
    for (const p of resample(pts, Math.round(L / 11), true)) { const q = px(p); ctx.beginPath(); ctx.arc(q.x, q.y, 1.25, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1;
  }
  function discs(upto: number) { while (corners.length && marksShown < corners.length && corners[marksShown].i <= upto) { const c = corners[marksShown++]; marks.disc(c.at, c.nx, c.ny, marksShown); } }
  let marksShown = 0;
  function full() { clear(); drawPencilLine(ctx, pts.map(px), { dpr: v.dpr, half: half(), colour: RED, closed: true }); discs(1e9); }
  function run() {
    if (!on) return;
    dots(); canvas.style.opacity = '1'; marks.clear(); marksShown = 0;
    const ink = pen(); let i = 0;
    cancel = animate(2600, t => {
      const want = Math.floor(easeInOut(t) * pts.length);
      while (i < want) ink.add(px(pts[i++]));
      discs(want - 14);
    }, () => {
      ink.add(px(pts[0])); ink.end(); discs(1e9); trace++;
      if (trace >= 3) return;                                            // then it stays drawn
      timer = window.setTimeout(() => { cancel = animate(300, t => { canvas.style.opacity = String(1 - t); marks.svg.style.opacity = String(1 - t); }, () => { marks.clear(); marks.svg.style.opacity = ''; run(); }); }, 1200);
    });
  }
  const demo: Demo = {
    layout(view) {
      v = view; const tall = view.h > view.w, c = tall ? TALL : WIDE;
      pts = gauss(resample(c, 700, true), 9, true);
      corners = analyseStroke([...pts, ...pts.slice(0, 50)] as [number, number][]).corners.map(k => ({ i: Math.round((k.s / (1.75 * lengthPts())) * pts.length), at: k.at, nx: k.out[0], ny: k.out[1] })).filter(k => k.i < pts.length).sort((a, b) => a.i - b.i);
      marks.setLine(pts);
      if (on) { const was = trace; demo.stop(); on = true; trace = was; marks.clear(); marksShown = 0; if (calm() || trace >= 3) { canvas.style.opacity = '1'; full(); } else run(); }
    },
    start() { if (on) return; on = true; trace = 0; marks.svg.style.opacity = ''; canvas.style.opacity = '1'; marks.clear(); marksShown = 0; if (calm()) { full(); return; } dots(); timer = window.setTimeout(run, 300); },
    stop() { on = false; cancel(); clearTimeout(timer); },
  };
  const lengthPts = () => { let l = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; l += Math.hypot(a[0] - b[0], a[1] - b[1]); } return l; };
  return demo;
}
