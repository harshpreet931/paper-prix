import type { PathSample, Track } from '../../contracts';
import { button, h } from './dom';
import { RED, RedLine } from './drawing';
import { SheetLayer } from './layer';

export interface PauseData {
  track: Track; lap: number; laps: number; pos: number; cars: number;
  driven: readonly PathSample[];                      // race.recording(player): the whole race; only the current lap is drawn when lapTime is given
  lapTime?: number;                                   // state[player].lapTime
  source?: 'keys' | 'pad' | 'touch';                  // which controls to list first
}
export interface PauseCallbacks { onResume(): void; onRestart(): void; onLeave(): void }
export interface Pause {
  readonly isOpen: boolean;
  open(d: PauseData, o?: { instant?: boolean }): void; // instant for keyboard and pad, slide for touch and mouse
  close(o?: { instant?: boolean }): void;
  back(): void;                                       // Esc / B: closes an open question first, otherwise resumes
  dispose(): void;
}

const CONTROLS: Record<'keys' | 'pad' | 'touch', [string, string][]> = {
  keys: [['Drive', 'Arrows or W A S D'], ['Gears', 'Q and E'], ['Camera', 'C'], ['Return to track', 'R'], ['Race display', 'H'], ['Sound', 'M'], ['Pause', 'Esc or P']],
  pad: [['Steer', 'Left stick'], ['Throttle, brake', 'Right, left trigger'], ['Gears', 'Bumpers'], ['Camera', 'Y'], ['Return to track', 'X'], ['Race display', 'Back'], ['Pause', 'Start']],
  touch: [['Steer', 'Drag on the left half'], ['Throttle, brake', 'Right thumb, up or down'], ['Return to track', 'Round arrow'], ['Camera', 'Camera button'], ['Pause', 'Two bars']],
};

export function createPause(parent: HTMLElement, cb: PauseCallbacks): Pause {
  let data: PauseData | null = null, line: RedLine | null = null;
  const red = () => {
    if (!data) return; let path = data.driven; const lt = data.lapTime; if (lt !== undefined && path.length) { const from = path[path.length - 1].t - lt; path = path.filter(p => p.t >= from); }
    line = new RedLine(layer.g, path, data.track.sheet, layer.fit, layer.half * RED); line.all();
  };
  const layer = new SheetLayer(parent, 'pps-pause', 'Paused', () => data?.track ?? null, red);
  const status = h('p', 't-timing'), name = h('h2', 't-title');
  const head = h('header', 'pps-head', name, status), title = h('h1', 't-result pps-title', 'Paused');
  const resume = button('btn', 'Resume', () => cb.onResume()), restart = button('btn-text', 'Restart race', () => cb.onRestart());
  const ctl = button('btn-text', 'Controls', () => showControls(!!list.hidden)), leave = button('btn-text', 'Leave race', () => ask(true));
  const acts = h('div', 'pps-acts', leave, ctl, restart, resume);
  const askEl = h('div', 'pps-acts pps-ask', h('p', 't-label', 'Leave this race? Your circuit is saved.'), button('btn-text', 'Leave', () => cb.onLeave()), button('btn-text', 'Stay', () => ask(false))); askEl.hidden = true;
  const list = h('dl', 'pps-controls slip'); list.hidden = true; ctl.setAttribute('aria-expanded', 'false');
  layer.el.append(head, h('footer', 'pps-foot', title, h('div', 'pps-right', list, acts, askEl)));

  function ask(on: boolean) { askEl.hidden = !on; acts.hidden = on; if (on) { showControls(false); askEl.querySelectorAll('button')[1].focus(); } else if (layer.open) leave.focus(); }
  function showControls(on: boolean) { list.hidden = !on; ctl.setAttribute('aria-expanded', String(on)); }
  return {
    get isOpen() { return layer.open; },
    open(d, o = {}) {
      data = d; name.textContent = d.track.name; status.textContent = `Lap ${Math.max(1, Math.min(d.laps, d.lap))} of ${d.laps}, P${d.pos} of ${d.cars}`;
      list.replaceChildren(...CONTROLS[d.source ?? 'keys'].map(([k, v]) => h('div', '', h('dt', '', k), h('dd', '', v))));
      ask(false); showControls(false); layer.show(!!o.instant, resume); red();
    },
    close(o = {}) { layer.hide(!!o.instant); },
    back() { if (!askEl.hidden) ask(false); else if (!list.hidden) showControls(false); else cb.onResume(); },
    dispose() { layer.dispose(); },
  };
}
