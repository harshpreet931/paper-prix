// Small stand-in circuits for the world test page and tests, so the world can be worked on without the track module.
import type { Bridge, Corner, Kerb, RacingLine, Track, Vec2 } from '../src/contracts';
const mod = (i: number, n: number) => ((i % n) + n) % n;
const smooth = (a: Float64Array, sig: number) => { const n = a.length, r = Math.ceil(3 * sig), w: number[] = []; let S = 0; for (let k = -r; k <= r; k++) S += w[k + r] = Math.exp(-k * k / (2 * sig * sig)); return Float64Array.from(a, (_, i) => { let x = 0; for (let k = -r; k <= r; k++) x += a[mod(i + k, n)] * w[k + r]; return x / S; }); };
const SHAPES: Record<string, Vec2[]> = {
  Saltmarsh: [[300, 620], [520, 640], [760, 640], [1000, 632], [1230, 610], [1330, 520], [1270, 420], [1130, 420], [1040, 350], [1090, 240], [980, 170], [800, 200], [700, 300], [560, 330], [440, 250], [300, 270], [230, 400], [220, 540]],
  'Col de Verre': [[300, 720], [600, 740], [900, 720], [1060, 640], [1000, 540], [820, 560], [720, 500], [800, 420], [1010, 430], [1140, 360], [1080, 260], [900, 280], [700, 250], [520, 300], [560, 420], [480, 520], [330, 480], [240, 580]],
  'Old Harbour': [[420, 640], [640, 650], [860, 640], [960, 560], [940, 450], [1020, 380], [960, 290], [820, 300], [740, 380], [620, 360], [540, 280], [420, 320], [400, 430], [330, 540]],
  Pinewood: [[240, 700], [520, 720], [820, 720], [1120, 700], [1330, 620], [1350, 480], [1200, 400], [980, 420], [900, 330], [980, 230], [860, 150], [640, 170], [520, 280], [560, 400], [450, 480], [260, 460], [170, 560]],
  'Little Oval': [[520, 640], [720, 650], [920, 640], [1040, 560], [1040, 440], [920, 360], [720, 350], [520, 360], [400, 440], [400, 560]],
  Eight: [[420, 640], [600, 660], [800, 560], [940, 430], [1100, 330], [1260, 380], [1290, 540], [1180, 660], [1000, 640], [840, 500], [700, 380], [540, 300], [380, 340], [310, 480], [330, 590]],
};
export const FIXTURES = Object.keys(SHAPES);
export function fixture(name = 'Saltmarsh', seed = 7): Track {
  const cp = SHAPES[name] ?? SHAPES.Saltmarsh, m = 1.75, fine: Vec2[] = [];
  const cx = 800, cy = 480, N0 = cp.length;
  for (let i = 0; i < N0; i++) { const [a, b, c, d] = [cp[mod(i - 1, N0)], cp[i], cp[(i + 1) % N0], cp[(i + 2) % N0]]; for (let k = 0; k < 60; k++) { const t = k / 60, u = 1 - t, w = [u * u * u / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6, t * t * t / 6]; fine.push([(w[0] * a[0] + w[1] * b[0] + w[2] * c[0] + w[3] * d[0] - cx) * m, (w[0] * a[1] + w[1] * b[1] + w[2] * c[1] + w[3] * d[1] - cy) * m]); } }
  const F = fine.length, cum = [0]; for (let i = 0; i < F; i++) cum.push(cum[i] + Math.hypot(fine[(i + 1) % F][0] - fine[i][0], fine[(i + 1) % F][1] - fine[i][1]));
  const L = cum[F], n = Math.round(L / 2), ds = L / n, start = 0.05 * L;
  const f32 = () => new Float32Array(n), x = f32(), y = f32(), z = f32(), tx = f32(), tz = f32(), k = f32(), grade = f32(), bank = f32(), halfW = f32(), runoffL = f32(), runoffR = f32();
  let j = 0; for (let i = 0; i < n; i++) { const s = (start + i * ds) % L; if (s < cum[j]) j = 0; while (cum[j + 1] <= s) j++; const t = (s - cum[j]) / (cum[j + 1] - cum[j]), a = fine[j], b = fine[(j + 1) % F]; x[i] = a[0] + (b[0] - a[0]) * t; z[i] = a[1] + (b[1] - a[1]) * t; }
  for (let i = 0; i < n; i++) { const a = mod(i - 1, n), b = (i + 1) % n, dx = x[b] - x[a], dz = z[b] - z[a], l = Math.hypot(dx, dz); tx[i] = dx / l; tz[i] = dz / l; }
  let K = new Float64Array(n); for (let i = 0; i < n; i++) { const a = mod(i - 1, n), b = (i + 1) % n; K[i] = (tx[a] * tz[b] - tz[a] * tx[b]) / (2 * ds); } K = smooth(K, 4); k.set(K);
  let Y = new Float64Array(n); for (let i = 0; i < n; i++) Y[i] = 6 * Math.sin(x[i] / 175 + seed) + 4 * Math.sin(z[i] / 121 + seed * 2) + 2 * Math.sin((x[i] + z[i]) / 90); Y = smooth(Y, 20);
  const bridges: Bridge[] = [];
  for (let a = 0; a < n; a++) for (let b = a + 40; b < n; b++) { const dx = x[b] - x[a], dz = z[b] - z[a]; if (Math.abs(dx) > 1.5 || Math.abs(dz) > 1.5 || n - b + a < 40) continue; if (bridges.some(q => Math.abs(q.over - a) < 60 || Math.abs(q.under - a) < 60)) continue; bridges.push({ over: b, under: a, angle: Math.acos(Math.min(1, Math.abs(tx[a] * tx[b] + tz[a] * tz[b]))) }); }
  for (const b of bridges) { const need = 7.2 - (Y[b.over] - Y[b.under]), R = 170 / ds; for (const [at, am] of [[b.over, need * .55], [b.under, -need * .45]]) for (let q = -R | 0; q <= R; q++) Y[mod(at + q, n)] += am * .5 * (1 + Math.cos(Math.PI * q / R)); }
  y.set(Y); for (let i = 0; i < n; i++) grade[i] = (Y[(i + 1) % n] - Y[mod(i - 1, n)]) / (2 * ds);
  const bk = smooth(Float64Array.from(K, v => { const t = Math.min(1, Math.max(0, (Math.abs(v) - 1 / 400) / (1 / 60 - 1 / 400))); return Math.sign(v) * 3.5 * Math.PI / 180 * t * t * (3 - 2 * t); }), 15); bank.set(bk);
  const corners: Corner[] = []; let c: Corner | null = null;
  for (let i = 0; i < n; i++) { const a = Math.abs(K[i]), d = K[i] > 0 ? 1 : -1; if (c && (a < 1 / 380 || d !== c.dir)) { c.exit = i; if (Math.abs(c.turn) > .2) corners.push(c); c = null; } if (!c && a > 1 / 220) c = { num: corners.length + 1, entry: i, apex: i, exit: i, dir: d, minR: 1 / a, turn: 0 }; if (c) { if (1 / a < c.minR) { c.minR = 1 / a; c.apex = i; } c.turn += K[i] * ds; } }
  halfW.fill(7); runoffL.fill(5); runoffR.fill(5); const kerbs: Kerb[] = [];
  for (const q of corners) { q.num = corners.indexOf(q) + 1; const out = q.dir > 0 ? runoffL : runoffR; for (let i = q.entry - 60; i < q.exit + 40; i++) { const e = Math.min(1, (i - q.entry + 60) / 40, (q.exit + 40 - i) / 30); out[mod(i, n)] = Math.max(out[mod(i, n)], 5 + 15 * Math.max(0, e)); }
    kerbs.push({ side: q.dir, from: mod(q.apex - 12, n), to: mod(q.apex + 12, n) }, { side: -q.dir as 1 | -1, from: mod(q.exit - 14, n), to: mod(q.exit + 16, n) }); }
  const off = smooth(Float64Array.from(K, v => Math.max(-5.4, Math.min(5.4, v * 900))), 14);
  const line = (o: Float32Array): RacingLine => ({ off: o, k: Float32Array.from(K), v: new Float32Array(n), q: new Float32Array(n).fill(1) });
  return { version: 1, seed, name, code: '', n, ds, length: L, x, y, z, tx, tz, k, grade, bank, halfW, runoffL, runoffR, lines: [line(Float32Array.from(off)), line(new Float32Array(n)), line(new Float32Array(n))], corners, kerbs, bridges, sectors: [L / 3, 2 * L / 3], grid: Array.from({ length: 8 }, (_, i) => ({ s: L - 6 - i * 8, n: i % 2 ? -3 : 3 })), sheet: { mPerUnit: m, cx, cy }, sheetLine: Array.from(x, (v, i) => [v / m + cx, z[i] / m + cy] as Vec2) };
}
