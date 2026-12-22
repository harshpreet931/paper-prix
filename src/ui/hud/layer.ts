import type { Track } from '../../contracts';
import { FONTS, h, loadFonts } from './dom';
import { drawGraphite, drawMarks, fitLine, roadHalf, type Fit } from './drawing';
import { paintPaper } from './pencil';

/** The sheet of paper that pause and results are printed on. Slides from the bottom; leaves the same way. */
export class SheetLayer {
  readonly el: HTMLElement; readonly canvas = h('canvas', 'pps-canvas'); readonly area = h('div', 'pps-area');
  readonly g: CanvasRenderingContext2D; dpr = 1; fit: Fit = { k: 1, ox: 0, oy: 0 }; half = 3; arrowAbove = false; open = false;
  private back: HTMLElement | null = null; private ro: ResizeObserver; private tid = 0; private w = 0; private hh = 0;
  constructor(parent: HTMLElement, cls: string, label: string, private track: () => Track | null, private redraw: () => void) {
    this.el = h('section', 'pps ' + cls, this.canvas, this.area); this.el.setAttribute('role', 'dialog'); this.el.setAttribute('aria-modal', 'true'); this.el.setAttribute('aria-label', label);
    this.el.tabIndex = -1; this.el.hidden = true; this.g = this.canvas.getContext('2d')!; parent.append(this.el);
    this.el.addEventListener('keydown', e => this.trap(e));
    this.ro = new ResizeObserver(() => { if (this.open && (this.el.clientWidth !== this.w || this.el.clientHeight !== this.hh)) { this.paint(); this.redraw(); } });
    this.ro.observe(this.el); void loadFonts();                                // canvas text needs the files before the first open
  }
  /** Paper, graphite and marks for the current size. */
  paint(): void {
    const t = this.track(); if (!t) return; const d = this.dpr = Math.min(devicePixelRatio || 1, 2), w = this.w = this.el.clientWidth, hh = this.hh = this.el.clientHeight;
    if (!w || !hh) return;
    this.canvas.width = w * d; this.canvas.height = hh * d; const g = this.g; paintPaper(g, 0, 0, w * d, hh * d, d);
    // offsets, not getBoundingClientRect: the sheet may be mid-slide
    const small = Math.min(this.area.clientWidth, this.area.clientHeight) < 260, pad = small ? 14 : 44, box = { x: (this.area.offsetLeft + pad) * d, y: (this.area.offsetTop + pad) * d, w: Math.max(40, this.area.clientWidth - 2 * pad) * d, h: Math.max(40, this.area.clientHeight - 2 * pad) * d };
    this.fit = fitLine(t.sheetLine, box); this.half = roadHalf(t.sheet, this.fit, d);
    drawGraphite(g, t.sheetLine, this.fit, this.half, .72);
    this.arrowAbove = drawMarks(g, t, this.fit, d, FONTS, { corners: !small, sectors: !small }).arrowAbove;
  }
  show(instant: boolean, focus: HTMLElement): void {
    clearTimeout(this.tid); if (!this.open) this.back = document.activeElement as HTMLElement | null; this.open = true; const e = this.el;
    e.classList.toggle('is-instant', instant); if (e.hidden) { e.hidden = false; this.paint(); void e.offsetHeight; }
    e.classList.add('is-in'); (matchMedia('(pointer: coarse)').matches ? e : focus).focus({ preventScroll: true });   // no ring around a button nobody tabbed to
  }
  hide(instant: boolean): void {
    if (!this.open) return; this.open = false; const e = this.el; e.classList.toggle('is-instant', instant); e.classList.remove('is-in');
    this.back?.isConnected && this.back.focus({ preventScroll: true }); if (e.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    const done = () => { if (!this.open) { e.hidden = true; this.canvas.width = this.canvas.height = 1; } };   // give the bitmap back
    clearTimeout(this.tid); if (instant) done(); else this.tid = window.setTimeout(done, 220);
  }
  private trap(e: KeyboardEvent) {
    if (e.key !== 'Tab') return; const scope = (e.target as HTMLElement).closest<HTMLElement>('[role=dialog]') ?? this.el;
    const all = [...scope.querySelectorAll<HTMLElement>('button:not([disabled])')].filter(b => b.offsetParent !== null && (scope !== this.el || b.closest('[role=dialog]') === this.el)); if (!all.length) return;
    const i = all.indexOf(document.activeElement as HTMLElement); e.preventDefault(); all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
  }
  dispose(): void { this.ro.disconnect(); clearTimeout(this.tid); this.el.remove(); }
}
