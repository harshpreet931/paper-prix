// Survey paper: seeded grain, faint mottling and a printed blue grid. Everything is deterministic, so a repaint is identical.

export const GRAIN = 512;
let cache: { k: number; g: Float32Array } | null = null;

/** 512 x 512 tileable grain, 0..1, in device pixels. `dpr` above 1 gets a second blur so the tooth keeps its physical size. */
export function grain(dpr = 1): Float32Array {
  const k = dpr > 1.25 ? 2 : 1;
  if (cache?.k === k) return cache.g;
  const N = GRAIN, M = N - 1;
  let a = new Float32Array(N * N), s = 0x2f6e2b1;
  for (let i = 0; i < a.length; i++) { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; a[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  for (let pass = 0; pass < k; pass++) {
    const b = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let v = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) v += a[(((y + dy) & M) << 9) | ((x + dx) & M)];
      b[(y << 9) | x] = v / 9;
    }
    a = b;
  }
  let lo = 1, hi = 0; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let i = 0; i < a.length; i++) a[i] = (a[i] - lo) / (hi - lo);
  cache = { k, g: a };
  return a;
}

export interface PaperOpts {
  /** CSS pixels per sheet unit and the CSS position of sheet (0, 0): the grid is printed in sheet units. */
  scale: number; ox: number; oy: number; dpr: number; grid?: boolean; base?: [number, number, number];
}
const SHEET: [number, number, number] = [241, 242, 238];

/** Paints paper over the whole canvas. The canvas is w x h CSS pixels, already sized to w*dpr x h*dpr. */
export function paintPaper(ctx: CanvasRenderingContext2D, w: number, h: number, o: PaperOpts) {
  const g = grain(o.dpr), [r, gr, b] = o.base ?? SHEET, tile = document.createElement('canvas');
  tile.width = tile.height = GRAIN;
  const tc = tile.getContext('2d')!, im = tc.createImageData(GRAIN, GRAIN), d = im.data;
  for (let y = 0, i = 0; y < GRAIN; y++) for (let x = 0; x < GRAIN; x++, i++) {
    const u = (x / GRAIN) * Math.PI * 2, v = (y / GRAIN) * Math.PI * 2;
    const mottle = Math.sin(u + 2 * Math.sin(v)) * .5 + Math.sin(2 * v - u + 1.3) * .4 + Math.sin(3 * u + v + 4) * .3;
    const n = (g[i] - .5) * 14 + mottle * .8, j = i * 4;
    d[j] = r + n; d[j + 1] = gr + n; d[j + 2] = b + n; d[j + 3] = 255;
  }
  tc.putImageData(im, 0, 0);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = ctx.createPattern(tile, 'repeat')!;
  ctx.fillRect(0, 0, w * o.dpr, h * o.dpr);
  ctx.setTransform(o.dpr, 0, 0, o.dpr, 0, 0);
  if (o.grid !== false) {
    ctx.strokeStyle = '#7FA9C9'; ctx.lineWidth = .5;
    // Very small sheets drop the fine rule instead of turning grey.
    let step = 16; while (step * o.scale < 7) step *= 5;
    for (const [every, alpha] of [[step, .13], [80, .3]] as const) {
      const px = every * o.scale; if (px < 7) continue;
      ctx.globalAlpha = alpha; ctx.beginPath();
      for (let x = ((o.ox % px) + px) % px; x < w; x += px) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
      for (let y = ((o.oy % px) + px) % px; y < h; y += px) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
      ctx.stroke();
    }
  }
  ctx.restore();
}
