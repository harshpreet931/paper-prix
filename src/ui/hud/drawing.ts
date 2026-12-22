// The circuit as a drawing: fitting, graphite line, official marks, and the driven line in red.
import type { PathSample, SheetMap, Track, Vec2 } from '../../contracts';
import { INK, Pencil } from './pencil';

/** sheet units -> canvas device px */
export interface Fit { k: number; ox: number; oy: number }
export interface Box { x: number; y: number; w: number; h: number }

export function fitLine(line: readonly Vec2[], b: Box): Fit {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of line) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0), k = Math.min(b.w / w, b.h / h);
  return { k, ox: b.x + (b.w - w * k) / 2 - x0 * k, oy: b.y + (b.h - h * k) / 2 - y0 * k };
}
/** World metres to canvas px, composed from the sheet map and the fit. */
export const worldFit = (m: SheetMap, f: Fit): Fit => ({ k: f.k / m.mPerUnit, ox: m.cx * f.k + f.ox, oy: m.cy * f.k + f.oy });

/** Half-width in device px of a line that is as wide as the 14 m road, kept inside what looks like a pencil. */
export const roadHalf = (m: SheetMap, f: Fit, dpr: number) => Math.max(1.5 * dpr, Math.min(3 * dpr, 7 / m.mPerUnit * f.k));

export function drawGraphite(g: CanvasRenderingContext2D, line: readonly Vec2[], f: Fit, w: number, d = .72, seed = 11): void {
  const p = new Pencil(g, INK.graphite, seed);
  const n = line.length;
  for (let i = 0; i <= n; i++) { const [x, y] = line[i % n]; p.to(x * f.k + f.ox, y * f.k + f.oy, w, d); }
}

/** Red width when nobody is braking, as a share of the graphite line. */
export const RED = .52;
/** Red width factor under braking: 1 when free, 2.5 at full pedal. */
export const brakeWidth = (brake: number) => 1 + 1.5 * Math.min(1, Math.max(0, brake));

/** Draws a driven path in red, all of it or a piece at a time by sample index. */
export class RedLine {
  private p: Pencil; private i = 0; private b = 0; private wf: Fit;
  private lx = 0; private ly = 0;
  constructor(g: CanvasRenderingContext2D, private path: readonly PathSample[], m: SheetMap, f: Fit, private w: number, private d = .9, seed = 5) {
    this.p = new Pencil(g, INK.red, seed, .62); this.wf = worldFit(m, f);
  }
  get done() { return this.i >= this.path.length; }
  /** Draw every sample with t <= the given time (same clock as the path). */
  until(t: number): void {
    const { path, wf } = this;
    while (this.i < path.length && path[this.i].t <= t) {
      const s = path[this.i], x = s.x * wf.k + wf.ox, y = s.z * wf.k + wf.oy;
      if (this.i && Math.hypot(x - this.lx, y - this.ly) > 60 * wf.k) this.p.lift();          // a reset teleports the car
      this.b += (s.brake - this.b) * .25;
      this.p.to(x, y, this.w * brakeWidth(this.b), this.d); this.lx = x; this.ly = y; this.i++;
    }
  }
  all(): void { this.until(Infinity); }
}

/** Interpolated canvas position at a time on a path. Returns false when there is no path. */
export function pointAt(path: readonly PathSample[], t: number, wf: Fit, out: { x: number; y: number }): boolean {
  const n = path.length; if (!n) return false;
  let a = 0, b = n - 1; while (a < b) { const m = a + b >> 1; if (path[m].t < t) a = m + 1; else b = m; }
  const q = path[a], p = path[Math.max(0, a - 1)], u = q.t > p.t ? Math.min(1, Math.max(0, (t - p.t) / (q.t - p.t))) : 1;
  out.x = (p.x + (q.x - p.x) * u) * wf.k + wf.ox; out.y = (p.z + (q.z - p.z) * u) * wf.k + wf.oy; return true;
}

/** Start line with direction arrow, sector ticks and corner numbers, all printed in graphite. */
export function drawMarks(g: CanvasRenderingContext2D, t: Track, f: Fit, u: number, fonts: { print: string; draft: string }, opt: { corners?: boolean; sectors?: boolean; ink?: string } = {}): { arrowAbove: boolean } {
  const wf = worldFit(t.sheet, f), at = (i: number) => { i = ((Math.round(i) % t.n) + t.n) % t.n; return { x: t.x[i] * wf.k + wf.ox, y: t.z[i] * wf.k + wf.oy, tx: t.tx[i], ty: t.tz[i] }; };
  const ink = opt.ink ?? INK.graphite;
  g.save(); g.lineCap = 'butt'; g.strokeStyle = g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
  const taken: { x: number; y: number; r: number }[] = [];
  const clear = (x: number, y: number, r: number, own: number) => {
    for (const o of taken) if (Math.hypot(o.x - x, o.y - y) < o.r + r) return false;
    for (let i = 0; i < t.n; i += 3) if (Math.hypot(t.x[i] * wf.k + wf.ox - x, t.z[i] * wf.k + wf.oy - y) < own) return false;
    return true;
  };
  let arrowAbove = false;
  // start line: a tick right across the road, and an arrow beside it showing which way round
  {
    const p = at(0), nx = -p.ty, ny = p.tx, L = 13 * u;
    g.lineWidth = 3 * u; g.beginPath(); g.moveTo(p.x - nx * L, p.y - ny * L); g.lineTo(p.x + nx * L, p.y + ny * L); g.stroke();
    const side = clear(p.x + nx * 20 * u + p.tx * 14 * u, p.y + ny * 20 * u + p.ty * 14 * u, 4 * u, 13 * u) ? 1 : -1;
    const bx = p.x + nx * 20 * u * side, by = p.y + ny * 20 * u * side; arrowAbove = by < p.y;
    g.lineWidth = 1.5 * u; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + p.tx * 32 * u, by + p.ty * 32 * u); g.stroke();
    g.beginPath(); for (const s of [1, -1]) { g.moveTo(bx + p.tx * 24 * u + nx * 5 * u * s, by + p.ty * 24 * u + ny * 5 * u * s); g.lineTo(bx + p.tx * 32 * u, by + p.ty * 32 * u); } g.stroke(); taken.push({ x: bx + p.tx * 14 * u, y: by + p.ty * 14 * u, r: 18 * u }, { x: p.x, y: p.y, r: 14 * u });
  }
  if (opt.sectors !== false) t.sectors.forEach((s, j) => {
    const p = at(s / t.ds), nx = -p.ty, ny = p.tx; g.lineWidth = 1.5 * u;
    g.beginPath(); g.moveTo(p.x - nx * 10 * u, p.y - ny * 10 * u); g.lineTo(p.x + nx * 10 * u, p.y + ny * 10 * u); g.stroke();
    for (const side of [1, -1]) {
      const x = p.x + nx * 23 * u * side, y = p.y + ny * 23 * u * side; if (!clear(x, y, 11 * u, 13 * u)) continue;
      g.font = `650 ${16 * u}px ${fonts.print}`; g.fillText('S' + (j + 1), x, y); taken.push({ x, y, r: 11 * u }); break;
    }
  });
  if (opt.corners !== false) for (const c of t.corners) {
    const p = at(c.apex), nx = -p.ty, ny = p.tx, out = -c.dir, R = 12 * u;                         // outside of the turn first, then inside
    for (const side of [out, -out]) {
      const x = p.x + nx * 24 * u * side, y = p.y + ny * 24 * u * side; if (!clear(x, y, R + 2 * u, R + 5 * u)) continue;
      g.fillStyle = ink; g.beginPath(); g.arc(x, y, R, 0, 7); g.fill(); g.fillStyle = INK.sheet;
      g.font = `650 ${15 * u}px ${fonts.print}`; g.fillText(String(c.num), x, y + u); taken.push({ x, y, r: R + 2 * u }); break;
    }
  }
  g.restore(); return { arrowAbove };
}
