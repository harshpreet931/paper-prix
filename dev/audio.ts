// Sound bench: live sliders, plus window.renderScene(name) used by dev/audio.render.mjs to render the real graph offline.
import { PerspectiveCamera, Vector3 } from 'three';
import type { CameraMode, CarView, FrameCtx, RaceEvent } from '../src/contracts';
import { createAudio, MIX, TONE, type AudioEngine, type UiCue } from '../src/audio';

const TOP = [102, 140, 178, 216, 252, 288, 324, 360], rpmAt = (kmh: number, g: number) => 12000 * kmh / TOP[g - 1];
const view = (id: number): CarView => ({ id, isPlayer: id === 0, pos: new Vector3(), yaw: 0, pitch: 0, roll: 0, speed: 0, vx: 0, vz: 0, steer: 0, wheelAngle: new Float64Array(4), wheelY: new Float64Array(4), wheelUse: new Float64Array(4).fill(0.5), wheelSurf: new Uint8Array(4), wheelOmega: new Float64Array(4), wheelLoad: new Float64Array(4).fill(3500), rpm: 4000, gear: 1, throttle: 0, brake: 0, latG: 0, longG: 0, tow: 0, hit: 0 });
function move(c: CarView, dt: number) { c.pos.x += Math.sin(c.yaw) * c.speed * dt; c.pos.z += Math.cos(c.yaw) * c.speed * dt; c.wheelOmega.fill(c.speed / 0.33); }
/** Small longitudinal model with the game's gearbox, enough to exercise the sound. */
function powertrain(c: CarView & { cut?: number }, thr: number, brk: number, dt: number) {
  c.cut = Math.max(0, (c.cut ?? 0) - dt); const kmh = c.speed * 3.6; c.throttle = thr; c.brake = brk;
  const a = c.cut > 0 ? -1 : thr * Math.min(13, 1000 / Math.max(c.speed, 20)) - 0.0016 * c.speed ** 2 - brk * (18 + c.speed * 0.35) - (1 - thr) * 1.5; c.speed = Math.max(0, c.speed + a * dt);
  if (!c.cut) { if (rpmAt(kmh, c.gear) > 11900 && c.gear < 8) { c.gear++; c.cut = 0.15; } else if (c.gear > 1 && rpmAt(kmh, c.gear - 1) < (brk > 0.1 ? 11300 : 10400) && thr < 0.9) { c.gear--; c.cut = 0.14; } }
  c.rpm = Math.max(rpmAt(c.speed * 3.6, c.gear), c.gear === 1 ? 4000 + 4000 * thr : 4000); move(c, dt);
}
function look(cam: PerspectiveCamera, p: CarView, mode: CameraMode, tower?: Vector3) {
  if (mode === 'tv' && tower) { cam.position.copy(tower); cam.lookAt(p.pos); } else { const back = mode === 'chase' ? 5.4 : mode === 'tcam' ? 0.4 : 0; cam.position.set(p.pos.x - Math.sin(p.yaw) * back, p.pos.y + (mode === 'chase' ? 1.75 : 1), p.pos.z - Math.cos(p.yaw) * back); cam.lookAt(p.pos.x + Math.sin(p.yaw) * 40, p.pos.y + 1, p.pos.z + Math.cos(p.yaw) * 40); }
  cam.updateMatrixWorld();
}

// ---------------------------------------------------------------- offline scenes
interface Scene { sec: number; run(t: number, dt: number, a: AudioEngine, cars: CarView[], first: boolean): { mode: CameraMode; tower?: Vector3 } | void }
const once = new Set<string>(), at = (k: string, t: number, when: number) => t >= when && !once.has(k) && !!once.add(k);
const dry = (a: AudioEngine) => Object.assign(a.mix, { wind: 0, roll: 0, crowd: 0, space: 0 });
const chase = { mode: 'chase' as CameraMode };
const SCENES: Record<string, Scene> = {
  sweep: { sec: 10, run(t, dt, a, [p], f) { if (f) dry(a); p.throttle = 1; p.gear = 3; p.rpm = 4000 + 8400 * Math.min(1, t / 9.5); return chase; } },
  steady: { sec: 6, run(t, dt, a, [p], f) { if (f) dry(a); p.throttle = t < 3 ? 1 : 0; p.gear = 4; p.speed = 50; p.rpm = 11000; return chase; } },
  shifts: { sec: 9, run(t, dt, a, [p], f) { if (f) { p.speed = 12; } powertrain(p, 1, 0, dt); return chase; } },
  overrun: { sec: 6, run(t, dt, a, [p], f) { if (f) { p.speed = 86; p.gear = 8; } powertrain(p, t < 1.2 ? 1 : 0, t > 1.25 && t < 3.6 ? 1 : 0, dt); return chase; } },
  passby: { sec: 7, run(t, dt, a, [p], f) { if (f) { p.pos.set(0, 0, -270); p.speed = 80; p.gear = 8; a.setStands([]); } powertrain(p, 1, 0, dt); return { mode: 'tv', tower: new Vector3(11, 4, 0) }; } },
  rivals: { sec: 8, run(t, dt, a, c, f) { if (f) { c.forEach((q, i) => { q.pos.set(i % 2 ? 3 : -3, 0, i ? 30 - i * 14 : 0); q.speed = i ? 72 + (i % 3) * 5 : 60; q.gear = i ? 7 : 6; }); } c.forEach(q => powertrain(q, 1, 0, dt)); return chase; } },
  cockpit: { sec: 6, run(t, dt, a, [p], f) { if (f) { p.speed = 45; p.gear = 4; } powertrain(p, 1, 0, dt); return { mode: t < 3 ? 'chase' : 'cockpit' }; } },
  surfaces: { sec: 14, run(t, dt, a, [p], f) {
    if (f) { p.speed = 55; p.gear = 5; a.mix.engine = 0.0001; } p.rpm = 9500; p.throttle = 0.2; p.wheelUse.fill(0.6); p.wheelSurf.fill(0); move(p, dt);
    if (t > 2 && t < 4) p.wheelUse.fill(t < 3 ? 1.25 : 1.7); if (t > 4.5 && t < 5.5) { p.wheelOmega[0] = p.wheelOmega[1] = 0; } if (t > 6 && t < 8) { p.wheelSurf[1] = 1; if (t > 6.5) p.wheelSurf[3] = 1; } if (t > 9 && t < 11) p.wheelSurf.fill(3); if (t > 11.5 && t < 13.5) p.wheelSurf.fill(2); return chase; } },
  hits: { sec: 5, run(t, dt, a, [p], f) { if (f) { a.mix.engine = 0.0001; dry(a); a.mix.space = MIX.space; } p.speed = 40; const h = (k: string, w: number, force: number) => at(k, t, w) && a.race({ t: 'hit', car: 0, force, x: 1, y: 0.5, z: p.pos.z }); h('a', 0.5, 1); h('b', 1.5, 5); h('c', 2.5, 14); if (t > 3.5 && t < 4.2) { p.hit = 0.6; at('s' + (t * 5 | 0), t, 0) && a.race({ t: 'hit', car: 0, force: 0.8, x: 1, y: 0.5, z: p.pos.z }); } else p.hit = 0; move(p, dt); return chase; } },
  crowd: { sec: 8, run(t, dt, a, [p], f) { if (f) { a.mix.engine = 0.0001; a.mix.road = 0; p.pos.z = -240; p.speed = 60; a.setStands([{ x: 24, z: 0 }]); } if (at('g', t, 4)) a.race({ t: 'finish', car: 0, pos: 1 }); move(p, dt); return chase; } },
  start: { sec: 12, run(t, dt, a, c, f) { if (f) { c.forEach((q, i) => q.pos.set(i % 2 ? 3 : -3, 0, -i * 8)); a.setStands([{ x: 22, z: 30 }]); } for (let i = 0; i < 5; i++) if (at('l' + i, t, 1 + i)) a.race({ t: 'lamp', count: i + 1 }); if (at('go', t, 6.4)) a.race({ t: 'go' }); c.forEach((q, i) => powertrain(q, t > 6.55 + i * 0.03 ? 1 : 0, 0, dt)); if (t < 6.5) c.forEach((q, i) => { q.throttle = t > 4.5 ? 0.45 + 0.25 * Math.sin(t * 5 + i) : 0; q.rpm = 4000 + 4000 * q.throttle; q.speed = 0; }); return chase; } },
  mixfull: { sec: 20, run(t, dt, a, c, f) {
    if (f) { c.forEach((q, i) => { q.pos.set(i % 2 ? 3 : -3, 0, 24 - i * 12); q.speed = 40; q.gear = 4; }); a.setStands([{ x: 24, z: 200 }]); }
    const u = t % 10, br = u > 6 && u < 8 ? 1 : 0; c.forEach((q, i) => { powertrain(q, u > 5.9 && u < 8.6 ? 0 : 1, i % 3 ? br : br * 0.97, dt); }); const p = c[0]; p.wheelUse.fill(br ? 1.05 : 0.8); p.wheelSurf.fill(0); if (u > 8.7 && u < 9.3) p.wheelSurf[0] = p.wheelSurf[2] = 1; p.tow = u < 5 ? 0.6 : 0; return chase; } },
  pause: { sec: 4, run(t, dt, a, [p]) { p.rpm = 9000; p.throttle = 0.8; p.speed = 50; if (at('p', t, 1.5)) a.setRunning(false); if (at('r', t, 2.6)) a.setRunning(true); return chase; } },
  ui: { sec: 13, run(t, dt, a, _c, f) { if (f) a.setRunning(false); (['corner', 'close', 'lamp', 'best', 'race'] as UiCue[]).forEach((c, i) => at(c, t, 0.4 + i) && a.ui(c)); if (t > 10 && t < 12) a.pencil(1.3 + 1.2 * Math.sin((t - 10) * 9), true); else if (at('pu', t, 12)) a.pencil(0, false); } },
};
function wav(b: AudioBuffer) { const n = b.length, o = new DataView(new ArrayBuffer(44 + n * 8)), s = (p: number, t: string) => [...t].forEach((c, i) => o.setUint8(p + i, c.charCodeAt(0))); s(0, 'RIFF'); o.setUint32(4, 36 + n * 8, true); s(8, 'WAVEfmt '); o.setUint32(16, 16, true); o.setUint16(20, 3, true); o.setUint16(22, 2, true); o.setUint32(24, b.sampleRate, true); o.setUint32(28, b.sampleRate * 8, true); o.setUint16(32, 8, true); o.setUint16(34, 32, true); s(36, 'data'); o.setUint32(40, n * 8, true); const l = b.getChannelData(0), r = b.getChannelData(1); for (let i = 0; i < n; i++) { o.setFloat32(44 + i * 8, l[i], true); o.setFloat32(48 + i * 8, r[i], true); } return new Uint8Array(o.buffer); }
async function renderScene(name: string, sr = 48000) {
  const s = SCENES[name], off = new OfflineAudioContext(2, s.sec * sr, sr), a = createAudio(off), cam = new PerspectiveCamera(), cars = Array.from({ length: name === 'rivals' || name === 'mixfull' || name === 'start' ? 8 : 1 }, (_, i) => view(i)); once.clear(); await a.resume(); a.setRunning(true);
  const q = 128 * Math.round(sr / 60 / 128) || 128, f: FrameCtx = { dt: q / sr, time: 0, camera: cam, views: cars, player: cars[0], quality: 'high' };
  const step = (i: number) => { const t = i * q / sr; f.time = t; const o = s.run(t, i ? q / sr : 0, a, cars, i === 0); if (o) { look(cam, cars[0], o.mode, o.tower); a.frame(f, o.mode); } };
  step(0); for (let i = 1; i * q < s.sec * sr; i++) void off.suspend(i * q / sr).then(() => { step(i); void off.resume(); });
  const t0 = performance.now(), b = await off.startRendering(), ms = performance.now() - t0, u = wav(b); let str = ''; for (let i = 0; i < u.length; i += 32768) str += String.fromCharCode(...u.subarray(i, i + 32768));
  return { b64: btoa(str), ms, sec: s.sec };
}
Object.assign(window, { renderScene, sceneNames: Object.keys(SCENES) });

// ---------------------------------------------------------------- live bench
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const engine = createAudio(), me = view(0), rival = view(1), cam = new PerspectiveCamera(); rival.gear = 6;
const S = { rpm: 6000, throttle: 0.6, speed: 40, gear: 4, tow: 0, slip: 0.6, kerb: 0, gravel: 0, grass: 0, lock: 0, rival: 0, gap: 20 };
let mode: CameraMode = 'chase', auto = false, running = true, clock = 0; const tone = { ...TONE };
function slider(into: string, name: string, lo: number, hi: number, get: () => number, put: (v: number) => void) {
  const l = document.createElement('label'), i = document.createElement('input'), o = document.createElement('output'); i.type = 'range'; i.min = String(lo); i.max = String(hi); i.step = String((hi - lo) / 400); i.name = name;
  const show = () => { i.value = String(get()); const v = get(); o.value = Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(Math.abs(v) < 0.1 && v ? 4 : 2); }; i.oninput = () => { put(+i.value); show(); }; l.append(name, i, o); $(into).append(l); show(); return show;
}
const live = ([['rpm', 4000, 13000], ['throttle', 0, 1], ['speed', 0, 98], ['tow', 0, 1], ['slip', 0, 2]] as const).map(([k, a, b]) => slider('car', k, a, b, () => S[k], v => { S[k] = v; }));
for (const k of ['kerb', 'gravel', 'grass', 'lock', 'rival'] as const) slider('surf', k, 0, 1, () => S[k], v => { S[k] = Math.round(v * 4) / 4; }); slider('surf', 'rival gap', -80, 80, () => S.gap, v => { S.gap = v; });
const tuned: (() => void)[] = [];
for (const k of Object.keys(TONE) as (keyof typeof TONE)[]) { const d = TONE[k]; tuned.push(slider('tone', k, k === 'bend' ? 0.4 : k === 'drive' ? 0.3 : 0, k.startsWith('comb') || k === 'tailG' ? 0.85 : k === 'bend' ? 1.2 : d * 2.5 || 1, () => tone[k], v => { tone[k] = v; engine.setTone(tone); })); }
for (const k of Object.keys(MIX) as (keyof typeof MIX)[]) tuned.push(slider('mix', k, 0, Math.max(1.2, MIX[k] * 2), () => engine.mix[k], v => { engine.mix[k] = v; }));
const button = (into: string, text: string, fn: (b: HTMLButtonElement) => void) => { const b = document.createElement('button'); b.textContent = text; b.onclick = () => fn(b); $(into).append(b); return b; };
const cams = (['chase', 'tcam', 'cockpit', 'tv'] as CameraMode[]).map(m => button('cam', m, () => { mode = m; cams.forEach(b => b.setAttribute('aria-pressed', String(b.textContent === m))); })); cams[0].setAttribute('aria-pressed', 'true');
for (const c of ['corner', 'close', 'race', 'lamp', 'best'] as UiCue[]) button('cues', c, () => engine.ui(c));
button('cues', 'shift up', () => { S.gear = Math.min(8, S.gear + 1); S.rpm *= 0.87; live[0](); }); button('cues', 'shift down', () => { S.gear = Math.max(1, S.gear - 1); S.rpm = Math.min(12400, S.rpm / 0.87); live[0](); });
const ev = (e: RaceEvent) => engine.race(e); for (const [n, force] of [['light hit', 1.5], ['heavy hit', 13]] as const) button('cues', n, () => ev({ t: 'hit', car: 0, force, x: me.pos.x + 1, y: 0.5, z: me.pos.z })); button('cues', 'cheer', () => { engine.setStands([{ x: me.pos.x + 20, z: me.pos.z + 40 }]); ev({ t: 'finish', car: 0, pos: 1 }); });
const toggle = (id: string, fn: (on: boolean) => void) => { $(id).onclick = () => { const on = $(id).getAttribute('aria-pressed') !== 'true'; $(id).setAttribute('aria-pressed', String(on)); fn(on); }; };
toggle('auto', on => { auto = on; me.speed = 30; me.gear = 3; clock = 0; }); toggle('mute', on => engine.setMuted(on)); toggle('pause', on => { running = !on; engine.setRunning(running); });
$('copy').onclick = () => { const j = JSON.stringify({ TONE: tone, MIX: engine.mix }, null, 2); console.log(j); void navigator.clipboard?.writeText(j); };
$('reset').onclick = () => { Object.assign(tone, TONE); Object.assign(engine.mix, MIX); engine.setTone(tone); tuned.forEach(f => f()); };
let ana: AnalyserNode | null = null;
$('start').onclick = async () => { await engine.resume(); engine.setRunning(running); $('start').textContent = 'Sound on'; };
let px = 0, py = 0, pt = 0; $('pad').onpointerdown = e => { px = e.clientX; py = e.clientY; pt = e.timeStamp; $('pad').setPointerCapture(e.pointerId); engine.pencil(0, true); }; $('pad').onpointermove = e => { if (!e.buttons) return; engine.pencil(Math.hypot(e.clientX - px, e.clientY - py) / Math.max(1, e.timeStamp - pt), true); px = e.clientX; py = e.clientY; pt = e.timeStamp; }; $('pad').onpointerup = () => engine.pencil(0, false);
// The bench listens to its own output by tapping connections to the destination.
const connect = AudioNode.prototype.connect as (...a: unknown[]) => AudioNode;
AudioNode.prototype.connect = function (this: AudioNode, ...a: unknown[]) { if (a[0] instanceof AudioDestinationNode && a[0].context instanceof AudioContext) { ana = this.context.createAnalyser(); ana.fftSize = 2048; ana.smoothingTimeConstant = 0; connect.call(this, ana); } return connect.apply(this, a); } as typeof AudioNode.prototype.connect;
const cv = $<HTMLCanvasElement>('scope'), g = cv.getContext('2d')!; cv.width = 1400; cv.height = 256; g.fillStyle = '#1b1c20'; g.fillRect(0, 0, 1400, 256); const bins = new Uint8Array(1024), col = g.createImageData(2, 256);
let last = performance.now(); const tower = new Vector3();
function tick(t: number) {
  const dt = Math.min(0.05, (t - last) / 1000); last = t;
  if (running) {
    if (auto) { clock = (clock + dt) % 14; powertrain(me, clock < 9 || clock > 12.5 ? 1 : 0, clock > 9 && clock < 11 ? 1 : 0, dt); S.rpm = me.rpm; S.speed = me.speed; S.throttle = me.throttle; S.gear = me.gear; live.forEach(f => f()); }
    else { Object.assign(me, { rpm: S.rpm, throttle: S.throttle, speed: S.speed, gear: S.gear }); move(me, dt); }
    me.tow = S.tow; me.wheelUse.fill(S.slip); for (let i = 0; i < 4; i++) me.wheelSurf[i] = S.gravel > i / 4 ? 3 : S.grass > i / 4 ? 2 : S.kerb > i / 4 ? 1 : 0; if (S.lock) me.wheelOmega[0] = me.wheelOmega[1] = 0;
    rival.pos.set(me.pos.x + 3, 0, me.pos.z + S.gap); rival.speed = me.speed; rival.rpm = me.rpm * 0.96; rival.throttle = me.throttle; rival.gear = me.gear;
    if (tower.distanceTo(me.pos) > 220) tower.set(me.pos.x + 11, 4, me.pos.z + 200);
    look(cam, me, mode, tower); engine.frame({ dt, time: t / 1000, camera: cam, views: S.rival ? [me, rival] : [me], player: me, quality: 'high' }, mode);
  }
  if (ana) { ana.getByteFrequencyData(bins); g.drawImage(cv, -2, 0); for (let y = 0; y < 256; y++) { const v = bins[(255 - y) * 2] / 255; for (let x = 0; x < 2; x++) { const o = (y * 2 + x) * 4; col.data[o] = 27 + 228 * Math.min(1, v * 1.5); col.data[o + 1] = 28 + 215 * v * v; col.data[o + 2] = 32 + 150 * v ** 4; col.data[o + 3] = 255; } } g.putImageData(col, 1398, 0); }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
