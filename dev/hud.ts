// ?view=hud|pause|results|share|card  &bg=noon|golden|dark  &device=touch  &challenge=1  &pos=1  &format=wide|tall  &tall=1
import '../src/styles/tokens.css'; import '../src/styles/base.css';
import { buildShareUrl, createHud, createPause, createResults, renderShareCard, type ShareFrame, type CardFormat } from '../src/ui/hud';
import { createInput } from '../src/input';
import { fakeLap, fakeTrack, FakeRace } from './hud.fixture';

const q = new URLSearchParams(location.search), view = q.get('view') ?? 'hud', ui = document.getElementById('ui')!, bg = document.getElementById('bg')!;
const shot = (n: string) => new URL(`../docs/prototypes/proto/out/${n}.jpg`, import.meta.url).href;
bg.className = q.get('bg') ?? 'golden'; bg.style.backgroundImage = `url(${shot(q.get('img') ?? 'NEUTRAL-d')})`;
const real = q.get('track'), track = real ? (await import('../src/track')).buildPreset(real as never) : fakeTrack(q.has('tall')), gh = real ? (await import('../src/sim')).groundHeight : null, lap = fakeLap(track, 1, gh ? (s, n) => gh(track, s, n) : undefined), foe = fakeLap(track, .96), race = new FakeRace(track, lap, +(q.get('at') ?? 100));
const challenge = q.has('challenge') ? { ms: Math.round((q.get('challenge') === 'lost' ? lap.at(-1)!.t - .3 : foe.at(-1)!.t) * 1000), path: q.get('challenge') === 'lost' ? undefined : foe } : null;
if (q.has('real')) {                                         // ?real=1&track=little-oval : real race core, sped up to the flag
  const R = (await import('./hud.real')).realRace(track, 2), hud = createHud(ui, { track, laps: 2, playerId: 0 }), res = createResults(ui, { onAgain() {}, onNew() {} }), idle = { throttle: 0, brake: 0, steer: 0, device: 'keys' as const, shift: 0 as const }, log: string[] = [];
  hud.setVisible(true); R.start(); let shown = false; Object.assign(window, { R, hud, res, log }); const fast = +(q.get('real') ?? 1);
  const tick = () => { for (let i = 0; i < fast && !R.allFinished(); i++) { R.step(1 / 60, idle); for (const e of R.events) { hud.event(e); if ('car' in e ? e.car === 0 : true) log.push(e.t + ('cue' in e ? ':' + e.cue : '')); } R.events.length = 0; } hud.update(R, fast / 60);
    if (R.phase === 'finished' && !shown) { shown = true; setTimeout(() => { hud.setVisible(false); res.open({ track, playerId: 0, state: R.state, laps: 2, bestPath: R.bestLapPath(0), shareUrl: location.href, drawn: false }); }, 300); } if (shown) res.update(R.state); requestAnimationFrame(tick); };
  requestAnimationFrame(tick); await new Promise(() => {});
}
const input = createInput(ui), hud = createHud(ui, { track, laps: 3, playerId: 0, challenge, device: () => input.source });
let shooter: ((f: CardFormat) => Promise<ShareFrame | null>) | null = null; if (q.has('world')) shooter = await (await import('./hud.world')).createShooter(track, lap);
const frame = async (f: CardFormat): Promise<ShareFrame | null> => { if (shooter) return shooter(f); const i = new Image(); i.src = shot(f === 'wide' ? 'NEUTRAL-a' : 'NEUTRAL-d'); await i.decode();
  // hand-placed trail for the prototype stills; the game projects the real one
  const road = f === 'wide' ? Array.from({ length: 40 }, (_, k) => { const u = k / 39; return { x: .2 + .1 * u, y: .68 - .13 * u * u, m: .12 }; }) : Array.from({ length: 40 }, (_, k) => { const u = k / 39; return { x: .42 + .08 * Math.sqrt(u), y: 1 - .2 * u, m: .22 - .1 * u }; });
  return { image: i, road }; };
const url = buildShareUrl(location.href, { code: track.code, ms: 83214, name: track.name });
const results = createResults(ui, { onAgain: () => results.close(), onNew: () => results.close() });
const pause = createPause(ui, { onResume: () => { pause.close(); input.setMode('race'); }, onRestart: () => pause.close(), onLeave: () => pause.close() });
const openPause = (instant = false) => { const me = race.state[0]; pause.open({ track, lap: me.lap, laps: 3, pos: me.pos, cars: 8, driven: lap.filter(p => p.t <= me.lapTime), source: input.source }, { instant }); input.setMode('menu'); };
const openResults = () => { race.finish(+(q.get('pos') ?? 1)); hud.setVisible(false); input.setMode('menu'); results.open({ track, playerId: 0, state: race.state, laps: 3, bestPath: lap, shareUrl: url, captureFrame: frame, challenge }); };
input.onAction(a => { console.info('action', a); if (a === 'hud') hud.cycle(); if (a === 'pause') openPause(true); if (a === 'back') { if (pause.isOpen) pause.back(); else if (results.isOpen) results.back(); } });
Object.assign(window, { hud, race, input, pause, results, openPause, openResults, frames: [] as number[] });

if (view === 'card') { const f = (q.get('format') ?? 'wide') as CardFormat, b = await renderShareCard({ track, path: lap, bestLap: race.T, pos: 1, cars: 8, frame: q.has('noframe') ? null : await frame(f), format: f }); ui.innerHTML = ''; const i = new Image(); i.src = URL.createObjectURL(b); i.style.cssText = 'position:absolute;left:0;top:0'; ui.append(i); }
else {
  input.setMode('race'); hud.setVisible(true); let t0 = performance.now();
  const loop = (t: number) => { const dt = Math.min(.05, (t - t0) / 1000); t0 = t; input.read(dt); if (!pause.isOpen && !results.isOpen) race.step(dt); for (const e of race.events) hud.event(e); race.events.length = 0; const a = performance.now(); hud.update(race, dt); (window as any).frames.push(performance.now() - a); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  if (view === 'hud') { hud.event({ t: 'sector', car: 0, index: 0, time: 28.41, cue: 'personal' }); hud.event({ t: 'sector', car: 0, index: 1, time: 27.93, cue: 'best' }); hud.message(q.get('msg') ?? 'Fastest lap', (q.get('tone') ?? 'best') as any); }
  if (view === 'pause') openPause(); if (view === 'results' || view === 'share') openResults();
  if (view === 'share') setTimeout(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Share')!.click(), 100);
}
