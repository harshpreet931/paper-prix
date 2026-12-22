import type { CarView } from '../contracts';
import { deadzone } from './shape';
import { TouchControls } from './touch';
import { menuItems, moveFocus, pressFocus } from './menu';
import './input.css';

/** Same shape as DriverInput in src/sim. steer: + is left. */
export interface PlayerInput { throttle: number; brake: number; steer: number; device: 'keys' | 'pad' | 'direct'; shift: -1 | 0 | 1 }
export type InputAction = 'camera' | 'reset' | 'pause' | 'hud' | 'mute' | 'confirm' | 'back';
export type InputSource = 'keys' | 'pad' | 'touch';
/** race: driving keys are live and touch controls show. menu: the pad moves focus and nothing drives. */
export type InputMode = 'race' | 'menu';
export interface Input {
  read(dt: number): PlayerInput;                               // once per frame, in every mode; returns the same object each time
  onAction(cb: (a: InputAction) => void): void;
  readonly source: InputSource;                                // last device used, remembered between visits
  readonly mode: InputMode; setMode(m: InputMode): void;       // starts in 'menu'
  feedback(view: CarView): void;                               // pad rumble from tyres, kerbs and contact; call once per frame while racing
  rumble(strong: number, weak: number, ms: number): void;
  dispose(): void;
}

const KEY = 'pp.input';
/** One bit per key; left, right, up, down are bit pairs. */
const DRIVE: Record<string, number> = { ArrowLeft: 1, KeyA: 2, ArrowRight: 4, KeyD: 8, ArrowUp: 16, KeyW: 32, ArrowDown: 64, KeyS: 128 };
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function createInput(root: HTMLElement = document.body): Input {
  const out: PlayerInput = { throttle: 0, brake: 0, steer: 0, device: 'keys', shift: 0 };
  let held = 0; const cbs: ((a: InputAction) => void)[] = [];
  const emit = (a: InputAction) => { for (const cb of cbs) cb(a); };
  const coarse = matchMedia('(pointer: coarse)');
  let source: InputSource = coarse.matches ? 'touch' : 'keys', mode: InputMode = 'menu', shift: -1 | 0 | 1 = 0;
  try { const s = localStorage.getItem(KEY); if (s === 'keys' || s === 'pad' || (s === 'touch' && coarse.matches)) source = s; } catch { /* private mode */ }
  const use = (s: InputSource) => {
    if (s === source) return; source = s; touch.show(mode === 'race' && s === 'touch');
    try { localStorage.setItem(KEY, s); } catch { /* not remembered, still works */ }
  };
  const touch = new TouchControls(root, emit, () => use('touch'));

  // ---- keyboard
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
    const c = e.code, race = mode === 'race';
    if (race && DRIVE[c]) { held |= DRIVE[c]; use('keys'); e.preventDefault(); return; }
    if (e.repeat) return;
    if (c === 'KeyM') { emit('mute'); return; }
    if (race) switch (c) {
      case 'KeyQ': shift = -1; use('keys'); return;
      case 'KeyE': shift = 1; use('keys'); return;
      case 'KeyC': emit('camera'); return;
      case 'KeyR': emit('reset'); return;
      case 'KeyH': emit('hud'); return;
      case 'Escape': case 'KeyP': e.preventDefault(); emit('pause'); return;
      case 'Enter': emit('confirm'); return;
    } else switch (c) {
      case 'Escape': case 'KeyP': emit('back'); return;
      case 'Enter': if (!(e.target instanceof HTMLElement && e.target.closest('button, a'))) emit('confirm'); return;
    }
  };
  const onUp = (e: KeyboardEvent) => { held &= ~(DRIVE[e.code] ?? 0); };
  const release = () => { held = 0; shift = 0; touch.release(); };
  const lost = () => { release(); if (mode === 'race') emit('pause'); };
  const onVis = () => { if (document.hidden) lost(); };
  const onTouch = (e: PointerEvent) => { if (e.pointerType === 'touch') use('touch'); };
  addEventListener('keydown', onKey); addEventListener('keyup', onUp); addEventListener('blur', lost);
  document.addEventListener('visibilitychange', onVis); addEventListener('pointerdown', onTouch, { capture: true, passive: true });

  // ---- gamepad. Standard mapping: LT 6, RT 7, LB 4, RB 5, A 0, B 1, X 2, Y 3, Back 8, Start 9, d-pad 12-15.
  const was = new Uint8Array(20), now = new Uint8Array(20); let pad: Gamepad | null = null, ps = 0, pt = 0, pb = 0, navT = 0, navX = 0, navY = 0, primed = false;
  const hit = (i: number) => now[i] === 1 && was[i] === 0;
  const val = (p: Gamepad, i: number) => p.buttons[i]?.value ?? 0;
  function poll(dt: number) {
    pad = null; const list = navigator.getGamepads?.(); if (!list) return;
    for (let i = 0; i < list.length; i++) { const p = list[i]; if (p && p.connected && p.axes.length >= 2 && p.buttons.length >= 8 && (!pad || p.timestamp > pad.timestamp)) pad = p; }
    if (!pad) { ps = pt = pb = 0; primed = false; return; }
    const n = Math.min(now.length, pad.buttons.length); for (let i = 0; i < n; i++) { was[i] = now[i]; now[i] = pad.buttons[i].pressed ? 1 : 0; }
    if (!primed) { was.set(now); primed = true; }                             // a button already held when the pad appears is not a press
    ps = -deadzone(pad.axes[0], .08); if (now[14]) ps = 1; if (now[15]) ps = -1;
    pt = Math.max(0, deadzone(val(pad, 7), .04)); pb = Math.max(0, deadzone(val(pad, 6), .04));
    let any = ps !== 0 || pt > .1 || pb > .1; for (let i = 0; i < n; i++) if (hit(i)) any = true;
    if (any) use('pad');
    if (hit(9)) emit(mode === 'race' ? 'pause' : 'back');
    if (mode === 'race') {
      if (hit(4)) shift = -1; if (hit(5)) shift = 1; if (hit(3)) emit('camera'); if (hit(2)) emit('reset'); if (hit(8)) emit('hud'); if (hit(0)) emit('confirm'); if (hit(1)) emit('back');
    } else {
      const ax = pad.axes[0], ay = pad.axes[1], x = now[14] || ax < -.6 ? -1 : now[15] || ax > .6 ? 1 : 0, y = now[12] || ay < -.6 ? -1 : now[13] || ay > .6 ? 1 : 0;
      navT -= dt;
      if ((x || y) && (x !== navX || y !== navY || navT <= 0)) { navT = x !== navX || y !== navY ? .4 : .14; moveFocus(y ? 0 : x, y); }
      navX = x; navY = y;
      if (hit(0) && !pressFocus()) { if (menuItems().length && document.querySelector('[role=dialog]')) moveFocus(0, 0); else emit('confirm'); }
      if (hit(1)) emit('back');
    }
  }

  // ---- rumble
  let quiet = 0;
  function rumble(strong: number, weak: number, ms: number) {
    const a = (pad as any)?.vibrationActuator; if (!a?.playEffect || source !== 'pad') return;
    a.playEffect('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) })?.catch?.(() => { /* unsupported */ });
  }
  function feedback(v: CarView) {
    if (source === 'touch') { if (v.hit > 2 && performance.now() > quiet) { quiet = performance.now() + 250; navigator.vibrate?.(Math.min(60, 10 + v.hit * 6)); } return; }
    if (source !== 'pad' || !pad) return; const t = performance.now(); if (v.hit > .8) { rumble(.25 + v.hit / 8, .3, 140); quiet = t + 140; return; }
    if (t < quiet) return;
    let slip = 0, rough = 0; for (let i = 0; i < 4; i++) { slip = Math.max(slip, v.wheelUse[i]); const s = v.wheelSurf[i]; rough = Math.max(rough, s === 1 ? .55 : s === 2 || s === 3 ? .4 : 0); }
    const k = Math.min(1, v.speed / 25), weak = Math.max(0, Math.min(.5, (slip - .95) * 1.6)) * k, strong = rough * k;
    if (weak > .03 || strong > .03) { rumble(strong * .6, weak + strong * .3, 90); quiet = t + 70; }
  }

  return {
    get source() { return source; }, get mode() { return mode; },
    read(dt) {
      poll(dt);
      out.device = source === 'keys' ? 'keys' : 'pad'; out.steer = out.throttle = out.brake = 0; out.shift = 0;
      if (mode !== 'race') { shift = 0; return out; }
      if (source === 'keys') {
        out.steer = (held & 3 ? 1 : 0) - (held & 12 ? 1 : 0); out.throttle = held & 48 ? 1 : 0; out.brake = held & 192 ? 1 : 0;
      } else if (source === 'pad') { out.steer = ps; out.throttle = pt; out.brake = pb; }
      else { out.steer = touch.steer; out.throttle = touch.throttle; out.brake = touch.brake; }
      out.shift = shift; shift = 0; return out;
    },
    onAction(cb) { cbs.push(cb); },
    setMode(m) { if (m === mode) return; mode = m; release(); touch.show(m === 'race' && source === 'touch'); },
    feedback, rumble,
    dispose() {
      removeEventListener('keydown', onKey); removeEventListener('keyup', onUp); removeEventListener('blur', lost); document.removeEventListener('visibilitychange', onVis);
      removeEventListener('pointerdown', onTouch, { capture: true }); touch.el.remove(); cbs.length = 0;
    },
  };
}
