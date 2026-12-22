// Printed marks over the pencil line: corner discs, rings, start line, sector ticks. SVG in CSS pixels, anchored in sheet units.
import type { Vec2 } from '../../contracts';
import { s } from './dom';

export interface View { w: number; h: number; dpr: number; scale: number; ox: number; oy: number }
interface Item { el: SVGElement; x: number; y: number; dx: number; dy: number; r: number }

export class Marks {
  readonly svg = s('svg', { class: 'sh-marks', 'aria-hidden': 'true' }) as SVGSVGElement;
  private items: Item[] = []; private line: Vec2[] = [];
  view!: View;

  /** The line the marks must keep clear of, in sheet units. */
  setLine(p: ArrayLike<number>[]) { const st = Math.max(1, Math.floor(p.length / 500)); this.line = []; for (let i = 0; i < p.length; i += st) this.line.push([p[i][0], p[i][1]]); }
  layout(v: View) { this.view = v; for (const i of this.items) this.put(i); }
  private put(i: Item) { const v = this.view; i.el.setAttribute('transform', `translate(${(v.ox + i.x * v.scale + i.dx).toFixed(1)} ${(v.oy + i.y * v.scale + i.dy).toFixed(1)})`); }
  private add(el: SVGElement, at: ArrayLike<number>, dx: number, dy: number, r: number, delay: number) {
    const i: Item = { el, x: at[0], y: at[1], dx, dy, r }; (el.firstChild as SVGElement).style.setProperty('--d', `${delay}ms`);
    this.items.push(i); this.put(i); this.svg.append(el); void (el as any).getBoundingClientRect(); requestAnimationFrame(() => el.classList.add('on')); return el;
  }
  /** First free spot along the outside normal, then the inside, then further out. */
  private spot(at: ArrayLike<number>, nx: number, ny: number, r: number, gap: number): [number, number] {
    const v = this.view, X = v.ox + at[0] * v.scale, Y = v.oy + at[1] * v.scale, base = gap; let best: [number, number] = [nx * base, ny * base], worst = -1e9;
    for (const k of [1, -1, 1.5, -1.5, 2.1, -2.1]) for (const a of [0, .5, -.5, 1, -1]) {
      const c = Math.cos(a), q = Math.sin(a), dx = (nx * c - ny * q) * base * k, dy = (nx * q + ny * c) * base * k, x = X + dx, y = Y + dy;
      if (x < r + 8 || y < r + 8 || x > v.w - r - 8 || y > v.h - r - 8) continue;
      let free = 1e9;
      for (const p of this.line) free = Math.min(free, Math.hypot(v.ox + p[0] * v.scale - x, v.oy + p[1] * v.scale - y) - r - 5);
      for (const i of this.items) if (i.r) free = Math.min(free, Math.hypot(v.ox + i.x * v.scale + i.dx - x, v.oy + i.y * v.scale + i.dy - y) - r - i.r - 5);
      if (free >= 0) return [dx, dy];
      if (free > worst) { worst = free; best = [dx, dy]; }
    }
    return best;
  }
  disc(at: ArrayLike<number>, nx: number, ny: number, num: number, delay = 0) {
    const v = this.view, small = Math.min(v.w, v.h) < 480, big = Math.min(v.w / 1600, v.h / 950) > 1, r = small ? 10 : big ? 16 : 13, [dx, dy] = this.spot(at, nx, ny, r, r + 11);
    const g = s('g', { class: 'mk disc' }, s('g', {}, s('circle', { r }), s('text', { y: small ? 4.8 : big ? 6.8 : 5.6, 'font-size': small ? 14 : big ? 21 : 17 }, String(num))));
    return this.add(g, at, dx, dy, r, delay);
  }
  /** Short text beside the line, with a paper halo so it interrupts anything under it. */
  tag(at: ArrayLike<number>, nx: number, ny: number, text: string, delay = 0) {
    const r = 8 + text.length * 2.6, [dx, dy] = this.spot(at, nx, ny, r, r + 9);
    return this.add(s('g', { class: 'mk tag' }, s('g', {}, s('text', { y: 5 }, text))), at, dx, dy, r, delay);
  }
  tick(at: ArrayLike<number>, tx: number, ty: number, delay = 0) {
    return this.add(s('g', { class: 'mk tick' }, s('g', {}, s('path', { d: 'M0-10V10', transform: `rotate(${deg(tx, ty)})` }))), at, 0, 0, 0, delay);
  }
  ring(at: ArrayLike<number>, r: number, cls: string) { return this.add(s('g', { class: `mk ring ${cls}` }, s('g', {}, s('circle', { r }))), at, 0, 0, 0, 0); }
  /** Start line, with the arrow sitting beside the road and pointing the way the cars go. */
  start(at: ArrayLike<number>, tx: number, ty: number, side: 1 | -1, delay = 0) {
    const g = s('g', { class: 'mk start' }, s('g', {}, s('g', { transform: `rotate(${deg(tx, ty)})` },
      s('path', { class: 'bar', d: 'M0-13V13' }), s('path', { class: 'arrow', d: `M-1 ${side * 24}H40M32 ${side * 24 - 6}L40 ${side * 24}L32 ${side * 24 + 6}` }))));
    this.add(g, at, 0, 0, 0, delay);
    // Keep numbers off the arrow.
    const nx = -ty * side, ny = tx * side; this.items.push({ el: s('g'), x: at[0], y: at[1], dx: nx * 24 + tx * 20, dy: ny * 24 + ty * 20, r: 18 });
    return g;
  }
  remove(el: SVGElement | null) { if (!el) return; el.remove(); this.items = this.items.filter(i => i.el !== el); }
  clear() { this.svg.replaceChildren(); this.items = []; }
}
const deg = (x: number, y: number) => ((Math.atan2(y, x) * 180) / Math.PI).toFixed(2);
