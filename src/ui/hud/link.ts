/** Links look like #t=<code>&g=<ghost>&ms=<lap ms>&n=<name>. Everything after # is untrusted. */
export interface ShareLink { code: string; ghost?: string; ms?: number; name?: string }
const B64 = /^[A-Za-z0-9_-]+$/;
export function cleanName(s: string): string { return s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24); }
export function buildShareUrl(base: string, l: ShareLink): string {
  let u = `${base.split('#')[0]}#t=${l.code}`; if (l.ghost) u += `&g=${l.ghost}`; if (l.ms && l.ms > 0) u += `&ms=${Math.round(l.ms)}`;
  const n = cleanName(l.name ?? ''); return n ? u + `&n=${encodeURIComponent(n)}` : u;
}
/** Null when there is no usable circuit. Bad optional parts are dropped, never thrown. */
export function parseShareUrl(hash: string): ShareLink | null {
  const i = hash.indexOf('#'); let q: URLSearchParams; if (hash.length > 20000) return null;
  try { q = new URLSearchParams(i >= 0 ? hash.slice(i + 1) : hash); } catch { return null; }
  const code = q.get('t') ?? ''; if (code.length < 8 || code.length > 6000 || !B64.test(code)) return null;
  const out: ShareLink = { code }, g = q.get('g') ?? '', ms = Number(q.get('ms') ?? NaN), n = cleanName(q.get('n') ?? '');
  if (g && g.length <= 6000 && B64.test(g)) out.ghost = g;
  if (Number.isFinite(ms) && ms >= 5000 && ms <= 3_600_000) out.ms = Math.round(ms);
  if (n) out.name = n; return out;
}
export async function copyLink(url: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(url); return true; } catch { /* older browsers and insecure pages */ }
  const t = document.createElement('textarea'), back = document.activeElement as HTMLElement | null; t.value = url; t.style.cssText = 'position:fixed;top:0;opacity:0'; (document.querySelector('[role=dialog]') ?? document.body).append(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* nothing left to try */ } t.remove(); back?.focus({ preventScroll: true }); return ok;
}
export const canNativeShare = () => typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches;
/** Must be called straight from a tap. 'no' means the caller should offer copy instead. */
export async function nativeShare(d: { url: string; text: string; title: string; image?: Blob | null }): Promise<'shared' | 'dismissed' | 'no'> {
  if (typeof navigator.share !== 'function') return 'no';
  const data: ShareData = { url: d.url, text: d.text, title: d.title };
  if (d.image) { const files = [new File([d.image], 'paper-prix.png', { type: 'image/png' })]; if (navigator.canShare?.({ files })) data.files = files; }
  try { await navigator.share(data); return 'shared'; } catch (e) { return (e as Error).name === 'AbortError' ? 'dismissed' : 'no'; }
}
