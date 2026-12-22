// Stamped graphite. Thousands of small flecks, each accepted or rejected by the tooth of the paper.
// Flecks are chosen by arc length from a fixed random table, so redrawing the same line gives the same line.
import { GRAIN, grain } from './paper';

export interface InkPoint { x: number; y: number; d: number }           // d = pressure, .35 to .9
export interface PencilOpts {
  dpr: number;
  half?: number;                                                         // half width, CSS px
  colour?: string;
  stamps?: number;                                                       // flecks per half pixel; 15 is full quality
  alpha?: number;
}
export const GRAPHITE = '#26282C', RED = '#D7141A';

const TN = 1 << 16, table = new Float32Array(TN);
{ let s = 91237; for (let i = 0; i < TN; i++) { s = (Math.imul(s, 1664525) + 1013904223) | 0; table[i] = (s >>> 0) / 4294967296; } }

export class Pencil {
  private L = 0; private acc = 0; private step: number; private tooth: Float32Array;
  private size: number; private n: number; private alpha: number; private half: number;
  constructor(private ctx: CanvasRenderingContext2D, private o: PencilOpts) {
    const k = o.dpr;
    this.tooth = grain(k);
    this.half = (o.half ?? 3) * k;
    this.size = k > 1.25 ? 1.35 : .9;
    this.step = k > 1.25 ? .75 : .5;                                      // device px
    const full = k > 1.25 ? 21 : 15;
    this.n = Math.max(3, Math.round(full * ((o.stamps ?? 15) / 15) * Math.min(1.5, Math.max(.6, (o.half ?? 3) / 3))));
    this.alpha = (o.alpha ?? 1) * Math.min(.85, .34 * (15 / (o.stamps ?? 15)));
  }
  reset(L = 0) { this.L = L * this.o.dpr; this.acc = 0; }
  get length() { return this.L / this.o.dpr; }

  /** Straight run between two points in CSS px. Curves are flattened by the caller. */
  segment(x0: number, y0: number, d0: number, x1: number, y1: number, d1: number) {
    const k = this.o.dpr, ctx = this.ctx;
    x0 *= k; y0 *= k; x1 *= k; y1 *= k;
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
    if (len < 1e-6) return;
    const nx = -dy / len, ny = dx / len, M = GRAIN - 1, T = this.tooth, R = table, RM = TN - 1, n = this.n, sz = this.size, h = sz / 2;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = this.o.colour ?? GRAPHITE;
    let t = this.step - this.acc;
    for (; t <= len; t += this.step) {
      const f = t / len, L = this.L + t, l = L / k;
      const w = this.half * (1 + .12 * Math.sin(l / 70)), pr = (d0 + (d1 - d0) * f) * (1 + .1 * Math.sin(l / 43));
      const cx = x0 + dx * f, cy = y0 + dy * f;
      let r = (Math.round(L / this.step) * 61) & RM;
      for (let i = 0; i < n; i++) {
        const u = R[r] + R[(r + 1) & RM] - 1, jx = (R[(r + 2) & RM] - .5) * .7, jy = (R[(r + 3) & RM] - .5) * .7;
        r = (r + 4) & RM;
        const px = cx + nx * u * w + jx, py = cy + ny * u * w + jy;
        const cov = (pr * (1 - .45 * u * u) - T[(((py | 0) & M) << 9) | ((px | 0) & M)] * .75 + .12) / .3;
        if (cov <= .02) continue;
        ctx.globalAlpha = this.alpha * (cov > 1 ? 1 : cov);
        ctx.fillRect(px - h, py - h, sz, sz);
      }
    }
    this.acc = len - (t - this.step);
    this.L += len;
    ctx.restore();
  }
}

/** Feeds control points into a pencil as quadratics through midpoints, so fast strokes stay round. */
export class InkStroke {
  private a: InkPoint | null = null; private m: InkPoint | null = null;
  constructor(readonly pencil: Pencil) {}
  add(p: InkPoint) {
    const { a, m, pencil } = this;
    if (!a) { this.a = p; this.m = p; return; }
    const q = { x: (a.x + p.x) / 2, y: (a.y + p.y) / 2, d: (a.d + p.d) / 2 }, s = m!;
    const n = Math.max(1, Math.min(24, Math.ceil(Math.hypot(q.x - s.x, q.y - s.y) / 3)));
    let x = s.x, y = s.y, d = s.d;
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t;
      const nx = u * u * s.x + 2 * u * t * a.x + t * t * q.x, ny = u * u * s.y + 2 * u * t * a.y + t * t * q.y, nd = s.d + (q.d - s.d) * t;
      pencil.segment(x, y, d, nx, ny, nd); x = nx; y = ny; d = nd;
    }
    this.a = p; this.m = q;
  }
  /** Draws the last half segment. The stroke can still be continued afterwards. */
  end() { if (this.a && this.m) { this.pencil.segment(this.m.x, this.m.y, this.m.d, this.a.x, this.a.y, this.a.d); this.m = this.a; } }
  /** First contact: a small twist of the point, so a press leaves a mark at once. */
  dot(p: InkPoint) { this.pencil.segment(p.x - 1.2, p.y - .6, p.d, p.x + 1.2, p.y + .6, p.d); }
  get tip() { return this.m; }
}

export interface LineOpts extends PencilOpts { closed?: boolean }
/** One call for a whole line in CSS px: minimap, share card, results. Returns the inked length in CSS px. */
export function drawPencilLine(ctx: CanvasRenderingContext2D, pts: ArrayLike<number>[] | InkPoint[], o: LineOpts): number {
  const s = new InkStroke(new Pencil(ctx, o)), n = pts.length;
  const at = (i: number): InkPoint => { const p = pts[i % n] as any; return 'x' in p ? p : { x: p[0], y: p[1], d: p[2] ?? .72 }; };
  if (n < 2) return 0;
  const a = at(0), z = at(n - 1), seam = { x: (a.x + z.x) / 2, y: (a.y + z.y) / 2, d: (a.d + z.d) / 2 };
  if (o.closed) s.add(seam);
  for (let i = 0; i < n; i++) s.add(at(i));
  if (o.closed) s.add(seam);
  s.end();
  return s.pencil.length;
}
