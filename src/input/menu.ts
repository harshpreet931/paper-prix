// Gamepad focus for menus: moves DOM focus to the nearest control in a direction, inside the topmost open dialog.
const SEL = 'button:not([disabled]), a[href], input:not([disabled]), [tabindex="0"]';
const usable = (e: HTMLElement) => e.offsetParent !== null && !e.closest('[inert], .pp-touch');
export function menuItems(): HTMLElement[] {
  const layers = [...document.querySelectorAll<HTMLElement>('[role=dialog]')].filter(d => d.offsetParent !== null || d.getClientRects().length > 0);
  return [...(layers.at(-1) ?? document).querySelectorAll<HTMLElement>(SEL)].filter(usable);
}
export function moveFocus(dx: number, dy: number): void {
  const all = menuItems(); if (!all.length) return;
  const cur = document.activeElement as HTMLElement | null;
  if (!cur || !all.includes(cur)) { focus(all.find(e => e.classList.contains('btn')) ?? all[0]); return; }
  const c = cur.getBoundingClientRect(), cx = c.left + c.width / 2, cy = c.top + c.height / 2; let best: HTMLElement | null = null, bs = Infinity;
  for (const e of all) {
    if (e === cur) continue; const r = e.getBoundingClientRect(), x = r.left + r.width / 2 - cx, y = r.top + r.height / 2 - cy;
    const along = x * dx + y * dy, off = Math.abs(x * dy) + Math.abs(y * dx); if (along < 4) continue;
    const s = along + off * 2; if (s < bs) { bs = s; best = e; }
  }
  if (best) focus(best);
}
const focus = (e: HTMLElement) => e.focus({ focusVisible: true } as FocusOptions);
/** Press the focused control. False when nothing suitable has focus. */
export function pressFocus(): boolean {
  const a = document.activeElement as HTMLElement | null; if (!a || a === document.body || !a.matches(SEL) || !usable(a)) return false; a.click(); return true;
}
