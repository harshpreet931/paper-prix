type Kid = Node | string | null | undefined | false;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, any> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c) e.append(c);
  return e;
}
export function s(tag: string, attrs: Record<string, any> = {}, ...kids: Kid[]): SVGElement {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  for (const c of kids) if (c) e.append(c);
  return e;
}
export const media = (q: string) => typeof matchMedia === 'function' && matchMedia(q).matches;
export const calm = () => media('(prefers-reduced-motion: reduce)');
export const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** cubic-bezier as a function of time, for canvas motion that must match the CSS. */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
  const f = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  return (x: number) => { if (x <= 0) return 0; if (x >= 1) return 1; let lo = 0, hi = 1; for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (f(x1, x2, m) < x) lo = m; else hi = m; } return f(y1, y2, (lo + hi) / 2); };
}
export const easeOut = bezier(.23, 1, .32, 1), easeInOut = bezier(.77, 0, .175, 1);

/** Runs a frame callback with 0..1 progress. The returned function stops it. */
export function animate(ms: number, frame: (t: number) => void, done?: () => void): () => void {
  let id = 0, t0 = 0;
  const tick = (now: number) => { t0 ||= now; const t = ms <= 0 ? 1 : Math.min(1, (now - t0) / ms); frame(t); if (t < 1) id = requestAnimationFrame(tick); else { id = 0; done?.(); } };
  id = requestAnimationFrame(tick);
  return () => { if (id) cancelAnimationFrame(id); id = 0; };
}

const m2 = (n: number) => String(n).padStart(2, '0');
export const lapText = (ms: number) => { const t = Math.round(ms), m = Math.floor(t / 60000), s = Math.floor(t / 1000) % 60; return `${m}:${m2(s)}.${String(t % 1000).padStart(3, '0')}`; };
export const km = (m: number) => (m / 1000).toFixed(3);
