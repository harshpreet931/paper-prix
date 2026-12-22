// All sound, synthesised. Interface cues work as soon as there is a gesture; the race graph is built by resume().
import type { CameraMode, CarView, FrameCtx, RaceEvent } from '../contracts';
import workletUrl from './worklet.ts?worker&url';
import { ROAD_DEFAULTS, VOICE_DEFAULTS, clamp, type RoadParams, type VoiceParams } from './dsp';
import { crowdSteps, hit, paperNoise, spaceIR, whiteNoise } from './render';
import { MIX, TONE, type Mix, type Tone } from './tuning';

export { MIX, TONE, type Mix, type Tone };
export type UiCue = 'corner' | 'close' | 'race' | 'lamp' | 'best';
export interface AudioEngine {
  /** Call inside the click or key handler that starts the race. Resolves when the race graph is ready; never rejects. */
  resume(): Promise<void>;
  setMuted(b: boolean): void;
  frame(f: FrameCtx, mode: CameraMode): void;
  race(e: RaceEvent): void;
  ui(cue: UiCue): void;
  pencil(speedPxPerMs: number, down: boolean): void;
  setRunning(b: boolean): void;
  /** Where the crowd sits, world metres. Without it the crowd is placed at the start line. */
  setStands(at: { x: number; z: number }[]): void;
  /** Live tuning, used by dev/audio.html. */
  mix: Mix; setTone(t: Tone): void;
  readonly context: BaseAudioContext | null;
  dispose(): void;
}

const C = 343, WHEEL_R = 0.33, RIVALS = 3, FADE_SLOT = 0.11, Surf = { kerb: 1, grass: 2, gravel: 3 };
const sstep = (x: number) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
type Voice = { node: AudioWorkletNode; p: Record<keyof VoiceParams, AudioParam>; car: number; fade: number; gear: number; up: number; down: number };
type Road = { node: AudioWorkletNode; p: Record<keyof RoadParams, AudioParam> };
const params = <T extends object>(node: AudioWorkletNode, d: T) => Object.fromEntries(Object.keys(d).map(k => [k, node.parameters.get(k)!])) as Record<keyof T, AudioParam>;
const set = (p: AudioParam, v: number) => { if (v - v === 0) p.value = v; };

export function createAudio(given?: BaseAudioContext): AudioEngine {
  const mix: Mix = { ...MIX }; let tone: Tone = { ...TONE };
  let ctx: BaseAudioContext | null = null, dead = false, muted = false, running = false, loading: Promise<void> | null = null, sleep = 0;
  // buses
  let master: GainNode, uiBus: GainNode, raceBus: GainNode, raceGain: GainNode, helmet: BiquadFilterNode, send: GainNode, white: AudioBuffer;
  let pencilGain: GainNode, pencilBand: BiquadFilterNode, pencilSrc: AudioBufferSourceNode;
  let own: Voice | null = null, rivals: Voice[] = [], pack: Voice, road: Road, crowdGain: GainNode, crowdPan: StereoPannerNode, crowdLp: BiquadFilterNode, hits: AudioBuffer[] = [];
  // listener and race state
  let playerId = -1, playerX = 0, playerZ = 0, lx = 0, lz = 0, ly = 0, lvx = 0, lvz = 0, rx = 1, rz = 0, seen = false, tv = false, inside = false;
  let stands: { x: number; z: number }[] = [], guessed = false, excite = 0, scrape = 0, stopAt = 0;
  const lastHit = new Map<number, number>(), lastCue = new Map<string, number>();

  const now = () => ctx!.currentTime;
  const gain = (v: number, to?: AudioNode) => { const g = ctx!.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
  const filter = (type: BiquadFilterType, hz: number, q: number, to?: AudioNode) => { const f = ctx!.createBiquadFilter(); f.type = type; f.frequency.value = hz; f.Q.value = q; if (to) f.connect(to); return f; };
  const buffer = (ch: Float32Array[], sr: number) => { const b = ctx!.createBuffer(ch.length, ch[0].length, sr); ch.forEach((c, i) => b.getChannelData(i).set(c)); return b; };
  const glide = (p: AudioParam, v: number, tau: number) => { if (v - v === 0) p.setTargetAtTime(v, now(), tau); };

  /** Interface half: cheap, no worklet. */
  function open(): boolean {
    if (dead) return false; if (ctx) return true;
    try { ctx = given ?? new AudioContext({ latencyHint: 'interactive' }); } catch { return false; }
    const clip = ctx.createWaveShaper(), curve = new Float32Array(4097);  // straight to .7, then rounds off below full scale
    for (let i = 0; i < curve.length; i++) { const x = (i / 2048 - 1) * 4, a = Math.abs(x); curve[i] = Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.27 * Math.tanh((a - 0.7) / 0.27)); }
    clip.curve = curve; clip.connect(ctx.destination); const pre = gain(0.25, clip);
    master = gain(muted ? 0 : mix.master, pre); uiBus = gain(mix.ui, master); white = buffer([whiteNoise(ctx.sampleRate)], ctx.sampleRate);
    pencilGain = gain(0, uiBus); pencilBand = filter('bandpass', 1800, 0.9, pencilGain); const sr = Math.min(ctx.sampleRate, 48000);
    pencilSrc = ctx.createBufferSource(); pencilSrc.buffer = buffer([paperNoise(sr)], sr); pencilSrc.loop = true; pencilSrc.connect(pencilBand); pencilSrc.start();
    return true;
  }

  async function build() {
    const c = ctx!; await c.audioWorklet.addModule(workletUrl); if (dead) return;
    const sr = c.sampleRate, comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.knee.value = 10; comp.attack.value = 0.004; comp.release.value = 0.16; comp.connect(master);
    raceGain = gain(0, comp); helmet = filter('highshelf', 3000, 0.7, raceGain); helmet.gain.value = 0; raceBus = gain(1, helmet);
    const verb = c.createConvolver(); verb.normalize = false; verb.buffer = buffer(spaceIR(sr), sr); verb.connect(raceBus); send = gain(mix.space, verb);
    const voice = (seed: number): Voice => {
      const node = new AudioWorkletNode(c, 'paper-engine', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { tone, seed } });
      node.connect(raceBus); node.connect(send); return { node, p: params(node, VOICE_DEFAULTS), car: -1, fade: 0, gear: 0, up: 0, down: 0 };
    };
    // hundreds of thousands of samples of noise shaping: spread over tasks so the reveal never drops a frame
    const breathe = () => given ? Promise.resolve() : new Promise<void>(r => setTimeout(r));
    await breathe(); for (let i = 0; i < 6; i++) { hits.push(buffer([hit(24000, i < 3 ? 0.3 : 0.95, i)], 24000)); await breathe(); }
    crowdPan = c.createStereoPanner(); crowdPan.connect(raceBus); crowdGain = gain(0, crowdPan); crowdLp = filter('lowpass', 5000, 0.5, crowdGain);
    const roar = c.createBufferSource(); const sides: Float32Array[] = [];
    for (const seed of [21, 22]) { const g = crowdSteps(16000, 6, seed); let r = g.next(); while (!r.done) { await breathe(); r = g.next(); } sides.push(r.value); }
    roar.buffer = buffer(sides, 16000); roar.loop = true; roar.connect(crowdLp); roar.start(); await breathe(); if (dead) return;
    const node = new AudioWorkletNode(c, 'paper-road', { numberOfInputs: 0, outputChannelCount: [2] }); node.connect(raceBus); road = { node, p: params(node, ROAD_DEFAULTS) };
    pack = voice(97); rivals = Array.from({ length: RIVALS }, (_, i) => voice(31 + i * 17)); own = voice(5);
    if (running) glide(raceGain.gain, 1, 0.2);
  }

  /** One place decides whether the hardware should be running. */
  function power() {
    if (!ctx || given || dead) return; const c = ctx as AudioContext; clearTimeout(sleep);
    if (document.hidden) void c.suspend().catch(() => {});
    else if (muted) sleep = window.setTimeout(() => { if (muted && !dead) void c.suspend().catch(() => {}); }, 250);
    else void c.resume().catch(() => {});
  }
  // Opening the first context can block for over 100 ms. Do it on the first mouse move, not under the first pencil stroke.
  const onVisible = () => power(), prime = () => { open(); }, page = !given && typeof document !== 'undefined';
  if (page) { document.addEventListener('visibilitychange', onVisible); window.addEventListener('pointermove', prime, { once: true, passive: true }); }

  function shot(b: AudioBuffer, to: AudioNode, g: number, pan: number, rate: number, wet = 0) {
    const s = ctx!.createBufferSource(), p = ctx!.createStereoPanner(), a = gain(g, p); s.buffer = b; s.playbackRate.value = rate; p.pan.value = clamp(pan, -1, 1); p.connect(to); if (wet) p.connect(gain(wet, send)); s.connect(a); s.start();
  }
  /** attack and release in seconds; exponential tail, ends at true zero */
  function env(t: number, peak: number, hold: number, release: number, to: AudioNode, attack = 0.002) {
    const g = gain(0, to); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + attack); g.gain.setValueAtTime(peak, t + Math.max(attack, hold)); g.gain.linearRampToValueAtTime(0, t + Math.max(attack, hold) + release); return g;
  }
  function tone1(hz: number, t: number, peak: number, dur: number, to = uiBus, end = hz) { const o = ctx!.createOscillator(); o.frequency.setValueAtTime(hz, t); if (end !== hz) o.frequency.exponentialRampToValueAtTime(end, t + dur); o.connect(env(t, peak, dur - 0.025, 0.025, to, 0.004)); o.start(t); o.stop(t + dur + 0.05); }
  function noise(t: number, dur: number, into: AudioNode) { const s = ctx!.createBufferSource(); s.buffer = white; s.connect(into); s.start(t, (t * 7.13) % 1, dur); }
  function tick(t: number, peak: number) { noise(t, 0.012, filter('highpass', 3000, 0.7, env(t, peak, 0.0015, 0.0045, uiBus, 0.0006))); }

  /** Distance gain, 0..1, for a source; also leaves `dist`, `side` and `closing` (m/s towards the listener). */
  let dist = 1, side = 0, closing = 0, facing = 0;
  function place(x: number, y: number, z: number, vx: number, vz: number, yaw: number) {
    const dx = x - lx, dy = y - ly, dz = z - lz; dist = Math.max(0.5, Math.sqrt(dx * dx + dy * dy + dz * dz));
    closing = -((vx - lvx) * dx + (vz - lvz) * dz) / dist; facing = -(Math.sin(yaw) * dx + Math.cos(yaw) * dz) / dist;
    side = (dx * rx + dz * rz) / dist * sstep(dist / 5); const ref = tv ? 13 : 6; return ref / Math.max(ref, dist);
  }
  const doppler = () => clamp(C / (C - closing), 0.75, 1.35);
  function drive(v: Voice, c: CarView, g: number, own: boolean) {
    if (v.gear !== c.gear) { if (v.gear >= 1 && c.gear > v.gear) v.up++; else if (c.gear >= 1 && c.gear < v.gear) v.down++; v.gear = c.gear; }
    const p = v.p, attached = own && !tv;
    set(p.rpm, c.rpm); set(p.throttle, clamp(c.throttle, 0, 1)); set(p.speed, Math.abs(c.speed)); set(p.up, v.up); set(p.down, v.down);
    set(p.doppler, attached ? 1 : doppler()); set(p.pan, attached ? 0 : side * 0.85);
    set(p.gain, g * (attached ? 1 : 1 - 0.22 * facing));     // louder behind, where the exhaust points
    set(p.air, attached ? (inside ? 2500 : 15000) : clamp(16000 / (1 + dist / 45) * (1 - 0.15 * facing), 700, inside ? 3200 : 15000));
    set(p.mech, attached ? (inside ? 3.4 : 1) : (1 + 0.6 * facing) * 14 / (14 + dist));
  }

  function frame(f: FrameCtx, mode: CameraMode) {
    if (!own || !ctx) return;
    const m = f.camera.matrixWorld.elements, me = f.player, dt = clamp(f.dt, 1e-3, 0.1), cx = m[12], cz = m[14];
    const wasTv = tv; tv = mode === 'tv'; inside = mode === 'cockpit'; playerId = me.id; playerX = me.pos.x; playerZ = me.pos.z;
    const jump = !seen || wasTv !== tv || Math.hypot(cx - lx, cz - lz) > 4 + 130 * dt;
    if (!tv) { lvx = Math.sin(me.yaw) * me.speed; lvz = Math.cos(me.yaw) * me.speed; }
    else if (jump) lvx = lvz = 0; else { const k = 1 - Math.exp(-dt / 0.08); lvx += ((cx - lx) / dt - lvx) * k; lvz += ((cz - lz) / dt - lvz) * k; }
    lx = cx; ly = m[13]; lz = cz; seen = true; const rl = Math.hypot(m[0], m[2]) || 1; rx = m[0] / rl; rz = m[2] / rl;
    glide(helmet.gain, inside ? -5 : 0, 0.05); glide(send.gain, mix.space * (tv ? 1.6 : inside ? 0.25 : 1), 0.05); glide(uiBus.gain, mix.ui, 0.05); if (!muted) glide(master.gain, mix.master, 0.03);

    // the player
    const at = place(me.pos.x, me.pos.y + 0.5, me.pos.z, Math.sin(me.yaw) * me.speed, Math.cos(me.yaw) * me.speed, me.yaw), selfG = tv ? at : 1;
    const go = running || now() < stopAt ? 1 : 0; drive(own, me, go * mix.engine * selfG, true);
    const rp = road.p, v = Math.abs(me.speed), S = me.wheelSurf, U = me.wheelUse; let grass = 0, gravel = 0, sqF = 0, sqR = 0, lock = 0;
    for (let i = 0; i < 4; i++) {
      const s = S[i], hard = s !== Surf.grass && s !== Surf.gravel, load = clamp(me.wheelLoad[i] / 3500, 0, 1);
      if (s === Surf.grass) grass += 0.25; else if (s === Surf.gravel) gravel += 0.25;
      if (hard) { const q = sstep((U[i] - 0.98) / 0.6) * load; if (i < 2) sqF = Math.max(sqF, q); else sqR = Math.max(sqR, q); if (v > 4 && Math.abs(me.wheelOmega[i]) * WHEEL_R < v * 0.45) lock = Math.max(lock, load); }
    }
    const k = mix.kerb * (inside ? 1.25 : 1);
    set(rp.speed, v); set(rp.gain, go * mix.road * selfG); set(rp.pan, tv ? side * 0.85 : 0); set(rp.air, tv ? clamp(16000 / (1 + dist / 45), 700, 15000) : inside ? 5500 : 15000); set(rp.tow, clamp(me.tow, 0, 1));
    set(rp.wind, mix.wind * (tv ? 0.4 : inside ? 1.15 : mode === 'tcam' ? 1.1 : 0.9)); set(rp.roll, mix.roll); set(rp.squealF, sqF * mix.squeal); set(rp.squealR, sqR * mix.squeal); set(rp.lock, lock * mix.squeal);
    set(rp.kerbL, (S[0] === Surf.kerb ? 0.5 : 0) * k + (S[2] === Surf.kerb ? 0.5 : 0) * k); set(rp.kerbR, (S[1] === Surf.kerb ? 0.5 : 0) * k + (S[3] === Surf.kerb ? 0.5 : 0) * k);
    set(rp.gravel, gravel * mix.gravel); set(rp.grass, grass * mix.grass); scrape *= Math.exp(-dt / 0.09); if (running && me.hit > 0.02) scrape = Math.max(scrape, clamp(0.3 + me.hit / 6, 0, 1) * Math.min(1, v / 10)); // still touching the wall
    set(rp.scrape, scrape > 0.01 ? scrape * mix.scrape : 0);

    // nearest three rivals keep a voice of their own; a slot fades out before it changes car
    let a = -1, b = -1, c = -1, da = 1e9, db = 1e9, dc = 1e9; const V = f.views;
    for (let i = 0; i < V.length; i++) {
      const o = V[i]; if (o.id === me.id) continue; let d = (o.pos.x - cx) ** 2 + (o.pos.z - cz) ** 2; if (rivals[0].car === i || rivals[1].car === i || rivals[2].car === i) d *= 0.7; // hysteresis
      if (d < da) { c = b; dc = db; b = a; db = da; a = i; da = d; } else if (d < db) { c = b; dc = db; b = i; db = d; } else if (d < dc) { c = i; dc = d; }
    }
    for (const s of rivals) {
      const keep = s.car >= 0 && (s.car === a || s.car === b || s.car === c);
      if (keep) s.fade = Math.min(1, s.fade + dt / FADE_SLOT); else {
        s.fade -= dt / FADE_SLOT;
        if (s.fade <= 0) { s.fade = 0; s.car = -1; for (const w of [a, b, c]) if (w >= 0 && rivals.every(r => r.car !== w)) { s.car = w; s.gear = V[w].gear; break; } }
      }
      const o = V[s.car]; if (!o) { set(s.p.gain, 0); continue; }
      const g = place(o.pos.x, o.pos.y + 0.5, o.pos.z, Math.sin(o.yaw) * o.speed, Math.cos(o.yaw) * o.speed, o.yaw); drive(s, o, go * mix.rivals * mix.engine * g * sstep(s.fade), false);
    }
    // everyone else shares one voice
    let w = 0, rpm = 0, thr = 0, spd = 0, pan = 0, dop = 0, far = 0;
    for (let i = 0; i < V.length; i++) {
      const o = V[i]; if (o.id === me.id || rivals[0].car === i || rivals[1].car === i || rivals[2].car === i) continue;
      const g = place(o.pos.x, o.pos.y, o.pos.z, Math.sin(o.yaw) * o.speed, Math.cos(o.yaw) * o.speed, o.yaw), q = g * g; w += q; rpm += o.rpm * q; thr += o.throttle * q; spd += Math.abs(o.speed) * q; pan += side * q; dop += doppler() * q; far += dist * q;
    }
    const pp = pack.p; if (w > 1e-7) { set(pp.rpm, rpm / w); set(pp.throttle, thr / w); set(pp.speed, spd / w); set(pp.pan, pan / w * 0.7); set(pp.doppler, dop / w); set(pp.air, clamp(16000 / (1 + far / w / 45), 700, 9000)); set(pp.mech, 0.2); }
    set(pp.gain, go * mix.pack * mix.engine * Math.sqrt(w));

    // crowd: swells as the listener passes a stand
    excite *= Math.exp(-dt / 2.2); let near = 1e9, sx = 0, sz = 0;
    for (let i = 0; i < stands.length; i++) { const d = Math.hypot(stands[i].x - cx, stands[i].z - cz); if (d < near) { near = d; sx = stands[i].x - cx; sz = stands[i].z - cz; } }
    const prox = stands.length ? 1 / (1 + (near / 38) ** 2) : 0;
    glide(crowdGain.gain, mix.crowd * (0.55 * prox + excite * Math.min(1, prox * 3)) * (inside ? 0.6 : 1), 0.12); glide(crowdPan.pan, near > 1 ? clamp((sx * rx + sz * rz) / near, -1, 1) * 0.6 * sstep(near / 20) : 0, 0.12); glide(crowdLp.frequency, 1200 + 4800 * prox, 0.12);
  }

  function ui(cue: UiCue) {
    if (cue === 'close') try { navigator.vibrate?.(10); } catch { /* not supported */ }
    if (!open() || muted) return; power(); const t = now() + 0.004, last = lastCue.get(cue); if (last !== undefined && t - last < 0.05) return; lastCue.set(cue, t);
    if (cue === 'corner') tick(t, 0.6);
    else if (cue === 'close') { tick(t, 0.7); tick(t + 0.07, 0.85); tone1(98, t + 0.14, 0.95, 0.08, uiBus, 82); }
    else if (cue === 'lamp') tone1(440, t, 0.55, 0.09);
    else if (cue === 'best') { tone1(880, t, 0.42, 0.06); tone1(1320, t + 0.06, 0.42, 0.06); }
    else {                                                     // paper slides off the desk, and outside air comes in
      const s = filter('bandpass', 600, 1.1, env(t, 0.95, 0.2, 0.08, uiBus, 0.05)); s.frequency.setValueAtTime(600, t); s.frequency.exponentialRampToValueAtTime(3000, t + 0.26); noise(t, 0.3, s);
      const g = gain(0, uiBus), w = filter('bandpass', 700, 0.5, g); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.3, t + 0.5); g.gain.setValueAtTime(0.3, t + 2.6); g.gain.linearRampToValueAtTime(0, t + 5.2);
      w.frequency.setValueAtTime(1500, t); w.frequency.exponentialRampToValueAtTime(420, t + 1.2); w.frequency.linearRampToValueAtTime(620, t + 3); w.frequency.linearRampToValueAtTime(380, t + 5.2);
      const src = ctx!.createBufferSource(); src.buffer = white; src.loop = true; src.connect(w); src.start(t); src.stop(t + 5.3);
    }
  }

  function impact(e: { car: number; force: number; x: number; y: number; z: number }) {
    if (!own || !running) return; const t = now(), last = lastHit.get(e.car) ?? -9, mine = e.car === playerId; lastHit.set(e.car, t);
    const f = clamp(e.force / 12, 0, 1);                       // force = speed change in m/s
    if (e.force < 0.15 || (t - last < 0.45 && e.force < 2)) return; // grinding along a wall is the scrape layer, not a row of thuds
    const g = mine && !tv ? 1 : place(e.x, e.y, e.z, 0, 0, 0), i = (f > 0.35 ? 3 : 0) + ((t * 997 | 0) % 3);
    shot(hits[i], raceBus, mix.hits * g * (0.25 + 0.75 * Math.sqrt(f)), mine && !tv ? clamp(((e.x - playerX) * rx + (e.z - playerZ) * rz) / 3, -1, 1) * 0.5 : side * 0.85, 0.9 + (t * 313 % 1) * 0.25, 0.8);
  }

  function race(e: RaceEvent) {
    if (e.t === 'lamp') { if (e.count === 1 && seen && (guessed || !stands.length)) { stands = [{ x: playerX - rx * 22, z: playerZ - rz * 22 }]; guessed = true; } ui('lamp'); }
    else if (e.t === 'go') { try { navigator.vibrate?.(20); } catch { /* not supported */ } excite = 1; }
    else if (e.t === 'sector' || e.t === 'lap') { if (e.car === playerId && e.cue === 'best' && (e.t === 'sector' || e.valid)) ui('best'); }
    else if (e.t === 'pass') { if (e.car === playerId) excite = Math.max(excite, 0.7); }
    else if (e.t === 'finish') excite = Math.max(excite, e.car === playerId ? 1 : 0.6);
    else if (e.t === 'lastlap') excite = Math.max(excite, 0.6);
    else if (e.t === 'hit') impact(e);
    else if (e.t === 'reset' && e.car === playerId) { seen = false; scrape = 0; }
  }

  return {
    mix, get context() { return ctx; },
    resume() {
      if (!open()) return Promise.resolve(); power();
      return loading ??= build().catch(err => { if (!dead) console.warn('Paper Prix: race sound unavailable.', err); loading = null; });
    },
    setMuted(b) { muted = b; if (ctx) { const g = master.gain; g.cancelScheduledValues(now()); glide(g, b ? 0 : mix.master, 0.015); power(); } },
    setRunning(b) { if (running === b) return; running = b; if (own) { const g = raceGain.gain; g.cancelScheduledValues(now()); glide(g, b ? 1 : 0, b ? 0.12 : 0.07); if (!b) { stopAt = now() + 0.4; for (const v of [own, pack, ...rivals]) v.p.gain.setValueAtTime(0, now() + 0.4); road.p.gain.setValueAtTime(0, now() + 0.4); scrape = 0; } else for (const v of [own, pack, ...rivals, road]) v.p.gain.cancelScheduledValues(0); } },
    frame, race, ui,
    pencil(speed, down) {
      if (!open() || muted) return; if (down && (ctx as AudioContext).state !== 'running') power();
      const t = now(), s = clamp(speed, 0, 6), g = pencilGain.gain; g.cancelScheduledValues(t);
      if (!down) { g.setTargetAtTime(0, t, 0.01); return; }    // 30 ms release
      const k = s / (s + 0.7); g.setTargetAtTime(0.42 * k, t, 0.01); g.setTargetAtTime(0, t + 0.07, 0.02); // a pen at rest is silent
      pencilBand.frequency.setTargetAtTime(1800 + 2700 * k, t, 0.02); pencilSrc.playbackRate.setTargetAtTime(0.75 + 0.6 * k, t, 0.03);
    },
    setStands(at) { stands = at.map(p => ({ x: p.x, z: p.z })); guessed = false; },
    setTone(t) { tone = { ...t }; if (own) for (const v of [own, pack, ...rivals]) v.node.port.postMessage(tone); },
    dispose() { if (dead) return; dead = true; clearTimeout(sleep); if (page) { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('pointermove', prime); } own = null; if (ctx && !given) void (ctx as AudioContext).close().catch(() => {}); },
  };
}
