// Pencil and paper, as specified in design.md section 5. Shared by the map, pause, results and share card.

export const INK = {
  sheet: '#F1F2EE', graphite: '#26282C', graphite2: '#5D6167', rule: '#7FA9C9', red: '#D7141A',
} as const;

const N = 512, MASK = N - 1;
let grainData: Float32Array | null = null;
/** 512x512 tileable paper tooth, 0..1. Built once from a fixed seed. */
export function grain(): Float32Array {
  if (grainData) return grainData;
  const r = rng(77), a = new Float32Array(N * N), b = new Float32Array(N * N);
  for (let i = 0; i < a.length; i++) a[i] = r();
  let lo = 9, hi = -9;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let s = 0;
    for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) s += a[((y + j) & MASK) * N + ((x + i) & MASK)];
    b[y * N + x] = s; if (s < lo) lo = s; if (s > hi) hi = s;
  }
  for (let i = 0; i < b.length; i++) b[i] = (b[i] - lo) / (hi - lo);
  return grainData = b;
}
export function rng(seed: number): () => number {
  let s = seed | 0;
  return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

let tile: HTMLCanvasElement | null = null;
export function paperTile(): HTMLCanvasElement {
  if (tile) return tile;
  const c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d')!, im = g.createImageData(N, N), gr = grain();
  for (let i = 0; i < gr.length; i++) {
    const d = (gr[i] - .5) * 14;
    im.data[i * 4] = 0xF1 + d; im.data[i * 4 + 1] = 0xF2 + d; im.data[i * 4 + 2] = 0xEE + d; im.data[i * 4 + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return tile = c;
}

/** Fill a canvas region (device px) with paper and its printed grid. `u` = device px per grid pixel. */
export function paintPaper(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, u = 1, grid = true): void {
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.fillStyle = g.createPattern(paperTile(), 'repeat')!; g.fillRect(x, y, w, h);
  if (grid) {
    g.strokeStyle = INK.rule; g.lineWidth = .5 * u;
    for (const [step, a, skip] of [[16, .13, 5], [80, .3, 0]] as const) {
      g.globalAlpha = a; g.beginPath();
      for (let i = 1; i * step * u < w; i++) if (!skip || i % skip) { g.moveTo(x + i * step * u, y); g.lineTo(x + i * step * u, y + h); }
      for (let i = 1; i * step * u < h; i++) if (!skip || i % skip) { g.moveTo(x, y + i * step * u); g.lineTo(x + w, y + i * step * u); }
      g.stroke();
    }
  }
  g.restore();
}

/** A pencil that remembers where its tip is, so a line can be drawn a little at a time. All units are device px. */
export class Pencil {
  private r: () => number; private x = 0; private y = 0; private L = 0; private carry = 0; private down = false;
  private gr = grain();
  constructor(private g: CanvasRenderingContext2D, private colour: string, seed = 1, private alpha = .34) { this.r = rng(seed); }
  lift(): void { this.down = false; }
  /** Move the tip to x, y. w = half-width, d = pressure 0..1. */
  to(x: number, y: number, w: number, d: number): void {
    if (!this.down) { this.x = x; this.y = y; this.down = true; return; }
    const dx = x - this.x, dy = y - this.y, len = Math.hypot(dx, dy); if (len < 1e-6) return;
    const nx = -dy / len, ny = dx / len, g = this.g, r = this.r, gr = this.gr;
    const step = w < 1.4 ? .7 : .5, n = Math.max(4, Math.min(48, Math.round(w * 5)));
    g.fillStyle = this.colour;
    let s = step - this.carry;
    for (; s <= len; s += step) {
      const L = this.L + s, ww = w * (1 + .12 * Math.sin(L / 70)), pr = d * (1 + .1 * Math.sin(L / 43));
      const cx = this.x + dx / len * s, cy = this.y + dy / len * s;
      for (let i = 0; i < n; i++) {
        const u = r() + r() - 1, px = cx + nx * u * ww + (r() - .5) * .7, py = cy + ny * u * ww + (r() - .5) * .7;
        const cov = (pr * (1 - .45 * u * u) - gr[(py & MASK) * N + (px & MASK)] * .75 + .12) / .3;
        if (cov <= 0) continue;
        g.globalAlpha = this.alpha * (cov > 1 ? 1 : cov); g.fillRect(px - .45, py - .45, .9, .9);
      }
    }
    this.carry = len - (s - step); this.L += len; this.x = x; this.y = y; g.globalAlpha = 1;
  }
}
