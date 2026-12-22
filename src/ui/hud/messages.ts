/** One line at a time, 2.2 s each, with a standing hint underneath the queue. Pure, so it can be tested. */
export type Tone = 'plain' | 'best' | 'flag' | 'loss';
export interface Msg { text: string; tone: Tone }
export const SHOW = 2.2, GAP = .14, MAX = 3;
export class MessageQueue {
  private q: Msg[] = []; private left = 0; private gap = 0; private cur: Msg | null = null; private hintMsg: Msg | null = null;
  push(text: string, tone: Tone = 'plain'): void {
    if (this.cur?.text === text) { this.left = SHOW; return; }
    if (this.q.some(m => m.text === text)) return;
    if (this.q.length >= MAX) this.q.shift();
    this.q.push({ text, tone });
  }
  hint(text: string, tone: Tone = 'plain'): void {
    if (!text) this.hintMsg = null; else if (this.hintMsg?.text !== text) this.hintMsg = { text, tone };
  }
  clear(): void { this.q.length = 0; this.cur = null; this.left = this.gap = 0; this.hintMsg = null; }
  /** Returns what should be on screen now. */
  step(dt: number): Msg | null {
    if (this.cur) { this.left -= dt; if (this.left <= 0) { this.cur = null; this.gap = GAP; } }
    else if (this.gap > 0) this.gap -= dt;
    if (!this.cur && this.gap <= 0 && this.q.length) { this.cur = this.q.shift()!; this.left = SHOW; }
    return this.cur ?? (this.gap > 0 ? null : this.hintMsg);
  }
}

export type Device = 'keys' | 'pad' | 'touch';
export const WORDS: Record<'go' | 'move' | 'steer' | 'reset', Record<Device, string>> = {
  go: { keys: 'When the lights go out, hold the up arrow.', pad: 'When the lights go out, hold the right trigger.', touch: 'When the lights go out, hold Throttle.' },
  move: { keys: 'Hold the up arrow to go.', pad: 'Hold the right trigger to go.', touch: 'Hold Throttle to go.' },
  steer: { keys: 'Steer with the left and right arrows.', pad: 'Steer with the left stick.', touch: 'Drag on the left to steer.' },
  reset: { keys: 'Press R to return to the track.', pad: 'Press X to return to the track.', touch: 'Tap the round arrow to return to the track.' },
};
/** Says one thing, only while it is needed, and stops as soon as the player does it. Pure, so it can be tested. */
export class Coach {
  private lost = 0; private still = 0; private wrong = 0; private turned = 0; private away = false;
  constructor(public steered = false) {}
  reset(): void { this.lost = this.still = this.wrong = 0; }
  /** time = seconds since lights out. */
  step(dt: number, phase: string, time: number, v: { speed: number; steer: number }, me: { offTrack: boolean; wrongWay: boolean; finished: boolean }, by: Device): string {
    if (phase === 'grid' || phase === 'lights') return WORDS.go[by];
    if (phase !== 'racing' || me.finished) { this.reset(); return ''; }
    if (!this.steered && Math.abs(v.steer) > .02 && v.speed > 8) { if ((this.turned += dt) > .4) this.steered = true; }
    if (v.speed > 5) this.away = true;
    this.still = v.speed < 2 ? this.still + dt : 0; this.wrong = me.wrongWay ? this.wrong + dt : 0;
    this.lost = me.offTrack && v.speed < 14 ? this.lost + dt : 0;                // in the gravel and slow: the car can still drive out, but this is quicker
    if (this.wrong > 1) return this.wrong > 3.5 ? WORDS.reset[by] : 'Wrong way';
    if (!this.away) return this.still > 1.2 ? WORDS.move[by] : '';
    if (this.still > 2.5 || this.lost > 1.5) return WORDS.reset[by];
    return !this.steered && time > 1.5 && v.speed > 8 ? WORDS.steer[by] : '';
  }
}
