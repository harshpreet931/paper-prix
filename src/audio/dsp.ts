// Sample-level synthesis. Pure: no DOM, no Math.random, so it runs in the worklet, in Node tests and offline.
import { TONE, type Tone } from './tuning';

const TAU = Math.PI * 2;
export const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;

export class Rng {
  private s: number;
  constructor(seed: number) { this.s = (seed * 2654435761 >>> 0) || 1; }
  /** 0..1 */
  u() { let s = this.s; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.s = s >>> 0; return this.s / 4294967296; }
  /** -1..1 */
  b() { return this.u() * 2 - 1; }
}

/** Zavalishin state-variable filter; stays stable while its frequency moves. */
export class Svf {
  private a = 0; private b = 0; private g = 0; private k = 1; private d = 1;
  bp = 0; lp = 0;
  constructor(private sr: number, hz = 1000, q = 0.7) { this.set(hz, q); }
  set(hz: number, q: number) {
    this.g = Math.tan(Math.PI * clamp(hz, 5, this.sr * 0.45) / this.sr); this.k = 1 / q;
    this.d = 1 / (1 + this.g * (this.g + this.k));
  }
  /** bp is normalised to unity gain at the centre. */
  run(x: number) {
    const v1 = (this.a + this.g * (x - this.b)) * this.d, v2 = this.b + this.g * v1;
    this.a = 2 * v1 - this.a; this.b = 2 * v2 - this.b; this.lp = v2; return this.bp = v1 * this.k;
  }
  reset() { this.a = this.b = this.bp = this.lp = 0; }
}

// ---------------------------------------------------------------- band-limited combustion pulses
// One cylinder's pressure pulse, tabulated against phase in firing intervals and low-passed in that domain.
// Each firing picks the richest table that fits under Nyquist, so the pulse train cannot alias.
const RES = 1024, PAD = 0.2, SPAN = 2.2;
const LEN = Math.ceil((SPAN + 2 * PAD) * RES) + 2;
const HARM = [16, 24, 36, 54, 80, 120];          // table bandwidth, cycles per firing interval
interface Tables { off: Float32Array[]; on: Float32Array[]; env: Float32Array }

function pulse(p: number, decay: number, t: Tone) {
  if (p <= 0 || p >= SPAN) return 0;
  const u = TAU * Math.pow(p / SPAN, t.bend);
  return (1 - Math.exp(-t.attack * p)) * Math.exp(-decay * p) *
    (Math.sin(u) + t.h2 * Math.sin(2 * u) + t.h3 * Math.sin(3 * u) + t.h4 * Math.sin(4 * u));
}
export function buildTables(t: Tone): Tables {
  const make = (decay: number) => {
    const raw = new Float32Array(LEN); for (let i = 0; i < LEN; i++) raw[i] = pulse(i / RES - PAD, decay, t);
    return HARM.map(h => {
      const half = Math.min(PAD, 5 / h) * RES | 0, w = new Float32Array(half + 1), fc = h / RES; let sum = 0;
      for (let i = 0; i <= half; i++) {
        const s = i ? Math.sin(TAU * fc * i) / (Math.PI * i) : 2 * fc, a = i / half;
        w[i] = s * (0.42 + 0.5 * Math.cos(Math.PI * a) + 0.08 * Math.cos(TAU * a)); sum += i ? 2 * w[i] : w[i];
      }
      const o = new Float32Array(LEN);
      for (let i = 0; i < LEN; i++) {
        let y = raw[i] * w[0];
        for (let j = 1; j <= half; j++) y += w[j] * ((i >= j ? raw[i - j] : 0) + (i + j < LEN ? raw[i + j] : 0));
        o[i] = y / sum * Math.min(1, i / 16, (LEN - 1 - i) / 16);
      }
      return o;
    });
  };
  const env = new Float32Array(LEN);
  for (let i = 0; i < LEN; i++) { const p = i / RES - PAD; env[i] = p > 0 && p < SPAN ? (1 - Math.exp(-t.attack * p)) * Math.exp(-4.2 * p) : 0; }
  return { off: make(t.decayOff), on: make(t.decayOn), env };
}
const cache = new Map<string, Tables>();
function tables(t: Tone) {
  const k = [t.attack, t.decayOff, t.decayOn, t.bend, t.h2, t.h3, t.h4].join();
  let v = cache.get(k); if (!v) { if (cache.size > 3) cache.clear(); cache.set(k, v = buildTables(t)); } return v;
}

/** Feedback comb: y = x + g * (damped y one pipe length ago). */
class Comb {
  private b = new Float32Array(2048); private w = 0; private z = 0;
  run(x: number, d: number, g: number, a: number) {
    const r = this.w - d, i = Math.floor(r), f = r - i, m = this.b;
    const v = m[i & 2047] * (1 - f) + m[(i + 1) & 2047] * f;
    this.z = a * v + (1 - a) * this.z;
    return m[this.w++ & 2047] = x + g * this.z;
  }
  reset() { this.b.fill(0); this.z = 0; }
}

/** tanh at twice the sample rate, so its harmonics do not fold back. */
const HB = (() => { const h: number[] = []; let s = 0; for (let i = 0; i < 8; i++) { const n = 2 * i + 1, a = n / 16; h.push(Math.sin(Math.PI * n / 2) / (Math.PI * n) * (0.42 + 0.5 * Math.cos(Math.PI * a) + 0.08 * Math.cos(TAU * a))); s += 2 * h[i]; } return h.map(v => v / s); })();
class Saturator {
  private x = new Float32Array(32); private e = new Float32Array(32); private o = new Float32Array(32); private n = 0;
  run(x: number, k: number) {
    const n = this.n = (this.n + 1) & 31, X = this.x, E = this.e, O = this.o; X[n] = x;
    let m = 0; for (let i = 0; i < 8; i++) m += HB[i] * (X[(n - 7 + i) & 31] + X[(n - 8 - i) & 31]);
    E[n] = Math.tanh(X[(n - 8) & 31] * k); O[n] = Math.tanh(m * k);      // O sits half a sample after E
    let y = 0; for (let i = 0; i < 8; i++) y += HB[i] * (O[(n - 8 + i) & 31] + O[(n - 9 - i) & 31]);
    return 0.5 * (E[(n - 8) & 31] + y);
  }
  reset() { this.x.fill(0); this.e.fill(0); this.o.fill(0); }
}

// ---------------------------------------------------------------- engine voice
export interface VoiceParams {
  rpm: number; throttle: number; speed: number; doppler: number;
  gain: number; pan: number; air: number; mech: number;   // air = exhaust low-pass Hz; mech = turbo and gears relative to exhaust
  up: number; down: number;                               // counters; a change means a shift happened
}
export const VOICE_DEFAULTS: VoiceParams = { rpm: 4000, throttle: 0, speed: 0, doppler: 1, gain: 0, pan: 0, air: 16000, mech: 1, up: 0, down: 0 };
const CYL = [1, 0.93, 1.05, 0.96, 1.02, 0.9];

export class EngineVoice {
  private t!: Tone; private tab!: Tables; private rng: Rng;
  private ph = 0; private q = new Float64Array(6).fill(5.9); private amp = new Float64Array(6); private jit = new Float64Array(6); private mip = new Uint8Array(6); private mix = new Float64Array(6);
  private r1 = 4000; private r2 = 4000; private thr = 0; private thrSlow = 0; private g = 0; private pl = 0.707; private pr = 0.707; private dop = 1; private spd = 0; private mech = 1; private airHz = 16000;
  private cut = 0; private blip = 0; private thump = 0; private thumpPh = 0; private crack = false; private up = NaN; private down = NaN;
  private pop = 0; private popIn = 0; private popTone = 0; private overrun = 0; private burst = 0; private dump = 0; private spool = 0.2; private nz = 0; private wob = 0;
  private cA = new Comb(); private cB = new Comb(); private cC = new Comb(); private sat = new Saturator();
  private dcX = 0; private dcY = 0; private dc2 = 0; private bright: Svf; private body: Svf; private air: Svf; private hiss: Svf; private popF: Svf;
  private pT = 0; private pG1 = 0; private pG2 = 0; private pM = 0;
  constructor(private sr: number, tone: Tone = TONE, seed = 1) {
    this.rng = new Rng(seed); this.ph = this.rng.u();
    this.bright = new Svf(sr, 6000, 0.6); this.body = new Svf(sr, 170, 0.8); this.air = new Svf(sr, 16000, 0.62); this.hiss = new Svf(sr, 3400, 1.2); this.popF = new Svf(sr, 420, 1.1);
    this.setTone(tone);
  }
  setTone(t: Tone) { this.t = { ...t }; this.tab = tables(t); }

  /** Adds nothing when silent. Writes, does not mix. */
  process(L: Float32Array, R: Float32Array, n: number, p: VoiceParams) {
    const sr = this.sr, t = this.t, rng = this.rng, tab = this.tab;
    if (Number.isNaN(this.up)) { this.up = p.up; this.down = p.down; }
    if (p.gain < 1e-5 && this.g < 1e-5) {                    // asleep: hold state ready for the next car
      L.fill(0, 0, n); R.fill(0, 0, n); this.g = 0; this.r1 = this.r2 = p.rpm; this.thr = this.thrSlow = p.throttle; this.dop = p.doppler; this.spd = p.speed;
      this.up = p.up; this.down = p.down; this.cut = this.pop = this.popIn = this.burst = this.blip = this.thump = this.dump = 0; this.airHz = p.air; this.mech = p.mech; return;
    }
    if (p.up !== this.up) { this.up = p.up; this.cut = 0.035 * sr; this.thump = 1; this.thumpPh = 0; this.crack = p.throttle > 0.6; }
    if (p.down !== this.down) { this.down = p.down; this.cut = 0.03 * sr; this.thump = 0.6; this.thumpPh = 0; this.blip = 1; this.burst += rng.u() * 2 | 0; }

    const k = (s: number) => 1 - Math.exp(-1 / (s * sr)), kR = k(0.008), kT = k(0.012), kS = k(0.09), kG = k(0.025), kU = k(0.35), kD = k(0.6);
    const pa = (clamp(p.pan, -1, 1) + 1) * Math.PI / 4, tl = Math.cos(pa), tr = Math.sin(pa);
    const blipK = Math.exp(-1 / (0.07 * sr)), popK = Math.exp(-1 / (0.0045 * sr)), popA = k(0.00035), thK = Math.exp(-1 / (0.045 * sr)), dK = Math.exp(-1 / (0.1 * sr)), dcR = Math.exp(-TAU * 22 / sr);
    this.airHz += (p.air - this.airHz) * (1 - Math.exp(-n / (0.03 * sr))); this.air.set(this.airHz, 0.62);
    this.bright.set(t.closedHz + (t.openHz - t.closedHz) * this.thr * (0.5 + 0.5 * clamp(this.r2 / 12000, 0, 1)), 0.62);
    const f0 = this.r2 * this.dop / 20; let best = 0; while (best < HARM.length - 1 && HARM[best + 1] * f0 < sr * 0.44) best++;
    this.wob += (rng.b() * t.drift - this.wob) * 0.02;

    for (let s = 0; s < n; s++) {
      this.r1 += (p.rpm - this.r1) * kR; this.r2 += (this.r1 - this.r2) * kR; this.dop += (p.doppler - this.dop) * kG; this.spd += (p.speed - this.spd) * kG;
      this.g += (p.gain - this.g) * kG; this.pl += (tl - this.pl) * kG; this.pr += (tr - this.pr) * kG; this.mech += (p.mech - this.mech) * kG;
      this.blip *= blipK;
      const want = Math.max(p.throttle, this.cut > 0 ? 0 : this.blip * 0.8); this.thr += (want - this.thr) * kT; this.thrSlow += (p.throttle - this.thrSlow) * kS;
      const thr = this.thr, rpm = this.r2 * (1 + this.wob), dop = this.dop, white = rng.b();
      this.nz += (white - this.nz) * 0.55;
      if (this.cut > 0) { this.cut--; if (this.cut <= 0 && this.crack) { this.crack = false; this.popIn = 0.55 * t.pops; } }

      // lifting off at high revs: unburnt charge lights in the hot pipe
      if (this.thrSlow - thr > 0.35 && this.overrun <= 0 && rpm > 6500) { this.overrun = 1; this.burst += 2 + (rng.u() * 4 | 0); this.dump = Math.max(this.dump, this.spool); }
      if (thr > 0.3) this.overrun = 0;

      this.ph += rpm * dop / 120 / sr; if (this.ph >= 1) this.ph -= 1;
      let a = 0, b = 0;
      for (let i = 0; i < 6; i++) {
        let q = this.ph - i / 6 + PAD / 6 + this.jit[i]; q = (q - Math.floor(q)) * 6;
        if (q < this.q[i] - 3) {                              // this cylinder fires now
          const limit = rpm > 12450 && (i & 1) === 0 ? 0.12 : 1;
          this.amp[i] = (1 + (CYL[i] - 1) * t.uneven) * (1 + t.rough * (1.6 - thr) * rng.b()) * (this.cut > 0 ? 0.05 : limit * (0.25 + 0.75 * thr)) * (0.5 + 0.5 * Math.min(1.05, rpm / 12000));
          this.mix[i] = thr; this.mip[i] = best;
          if (thr < 0.2 && rpm > 5500 && this.cut <= 0) {     // 2-5 pops on the lift, then stragglers
            if (this.burst > 0 && rng.u() < 0.11) { this.burst--; this.popIn = (0.55 + 0.6 * rng.u()) * t.pops; }
            else if (this.overrun > 0) { this.overrun *= 0.994; if (rng.u() < 0.012 * this.overrun) this.popIn = (0.25 + 0.4 * rng.u()) * t.pops; }
          } else if (thr > 0.3) this.burst = 0;
        }
        this.q[i] = q;
        const x = q * RES, j = x | 0; if (j >= LEN - 1) continue;
        const f = x - j, on = tab.on[this.mip[i]], of = tab.off[this.mip[i]], m = this.mix[i];
        const v = (on[j] + (on[j + 1] - on[j]) * f) * m + (of[j] + (of[j + 1] - of[j]) * f) * (1 - m);
        const y = this.amp[i] * (v + tab.env[j] * this.nz * (t.hiss + t.jet * m));
        if (i & 1) b += y; else a += y;
      }
      this.pop += this.popIn * popA; this.popIn *= 1 - popA; this.pop *= popK;
      if (this.pop > 1e-4) { this.popTone = this.popF.run(this.nz); const x = this.pop * (this.popTone * 3.2 + this.nz * 0.9 + 0.7); a += x; b += x * 0.8; }

      const w = this.cC.run(this.cA.run(a, sr / t.pipeA / dop, -t.combG, 0.6) + this.cB.run(b, sr / t.pipeB / dop, -t.combG, 0.6), sr / t.pipeC / dop, -t.tailG, 0.55);
      this.dcY = w - this.dcX + dcR * this.dcY; this.dcX = w;
      this.body.run(this.dcY); this.bright.run(this.dcY + this.body.bp * t.body * 2);
      let e = this.sat.run(this.bright.lp, t.drive + t.driveOn * thr) * 0.7; this.dc2 += (e - this.dc2) * (1 - dcR); e -= this.dc2; // uneven pulses leave an offset after tanh
      if (this.thump > 1e-3) { this.thumpPh += (48 + 34 * this.thump) / sr; e += this.thump * Math.sin(TAU * this.thumpPh) * 0.3 * t.thump; this.thump *= thK; }
      this.air.run(e); e = this.air.lp;

      // mechanical layer: turbo, gears, electric motor
      const spin = (0.15 + 0.85 * thr) * Math.min(1, rpm / 11500); this.spool += (spin - this.spool) * (spin > this.spool ? kU : kD);
      this.pT += Math.min((6000 + 5000 * this.spool) * dop * (1 + this.wob * 3) / sr, 0.45); if (this.pT >= 1) this.pT -= 1;
      const hz = this.spd / 2.0735 * dop, off = 1 - thr, wg = Math.min(1, this.spd / 25);
      this.pG1 += 8.3 * hz / sr; if (this.pG1 >= 1) this.pG1 -= 1; this.pG2 += 16.6 * hz / sr; if (this.pG2 >= 1) this.pG2 -= 1;
      this.pM += rpm * dop / 60 * 12.5 / sr; if (this.pM >= 1) this.pM -= 1;
      // heard while it spins up; a constant pure tone at 10 kHz only tires the ear, and the helmet blocks it
      let m = Math.sin(TAU * this.pT) * (0.007 + 0.013 * clamp((spin - this.spool) * 5, 0, 1)) * this.spool * t.turbo / Math.max(1, this.mech);
      m += (Math.sin(TAU * this.pG1) * 0.022 + Math.sin(TAU * this.pG2) * 0.014) * (0.3 + 0.7 * off) * wg * t.whine;
      m += Math.sin(TAU * this.pM) * 0.012 * off * off * wg * t.whine;
      if (this.dump > 1e-3) { m += this.hiss.run(white) * this.dump * 0.1 * t.turbo; this.dump *= dK; }

      const o = (e + m * this.mech) * this.g; L[s] = o * this.pl; R[s] = o * this.pr;
    }
  }
}

// ---------------------------------------------------------------- the player's tyres, wind and surfaces
export interface RoadParams {
  speed: number; gain: number; pan: number; air: number; tow: number;
  wind: number; roll: number; squealF: number; squealR: number; lock: number;
  kerbL: number; kerbR: number; gravel: number; grass: number; scrape: number;
}
export const ROAD_DEFAULTS: RoadParams = { speed: 0, gain: 0, pan: 0, air: 16000, tow: 0, wind: 0.5, roll: 0.35, squealF: 0, squealR: 0, lock: 0, kerbL: 0, kerbR: 0, gravel: 0, grass: 0, scrape: 0 };
const KEYS = Object.keys(ROAD_DEFAULTS) as (keyof RoadParams)[];
export const KERB_WAVE = 0.9;                                 // metres per tooth, as in the physics

export class RoadVoice {
  private v: RoadParams = { ...ROAD_DEFAULTS }; private d: RoadParams = { ...ROAD_DEFAULTS }; private rng: Rng;
  private wind: Svf[]; private low: Svf[]; private tread: Svf[]; private sq: Svf[]; private kb: Svf[]; private gr: Svf[]; private grPan = new Float64Array(6); private grHit = new Float64Array(6); private grLive = new Float64Array(6); private gs: Svf[]; private sc: Svf[]; private out: Svf[];
  private gust = 0; private gustT = 0; private buf = 0; private wobA = 0; private wobB = 0; private wobC = 0; private bump = 0; private bumpT = 0;
  private kPh = [0, 0.78]; private kHit = [0, 0, 0, 0]; private kIn = [0, 0, 0, 0]; private next = 0; private dc = [0, 0]; private rasp = 0;
  constructor(private sr: number, seed = 7) {
    this.rng = new Rng(seed); const mk = (n: number, hz: number, q: number) => Array.from({ length: n }, () => new Svf(sr, hz, q));
    this.wind = mk(2, 500, 0.6); this.low = mk(2, 90, 0.7); this.tread = mk(2, 750, 0.8); this.sq = [750, 1150, 645, 990, 1720].map(h => new Svf(sr, h, 24));
    this.kb = [88, 230, 88, 230].map(h => new Svf(sr, h, h < 100 ? 1.6 : 2.4)); this.gr = mk(6, 2500, 5); this.gs = mk(2, 520, 0.6); this.sc = [860, 2150, 3900].map(h => new Svf(sr, h, 5)); this.out = mk(2, 16000, 0.62);
  }
  process(L: Float32Array, R: Float32Array, n: number, p: RoadParams) {
    const v = this.v, d = this.d, sr = this.sr, rng = this.rng;
    if (p.gain < 1e-5 && v.gain < 1e-5) { L.fill(0, 0, n); R.fill(0, 0, n); for (const k of KEYS) v[k] = p[k]; v.gain = 0; return; }
    const c = 1 - Math.exp(-n / (0.03 * sr)); for (const k of KEYS) d[k] = (p[k] - v[k]) * c / n;   // glide to the target across the block
    const w = clamp(v.speed, 0, 110), w90 = w / 90;
    if (rng.u() < n / sr * 2.5) this.gustT = rng.b(); this.gust += (this.gustT - this.gust) * n / sr * 2;
    if (rng.u() < n / sr * 26) this.bumpT = rng.b(); this.bump += (this.bumpT - this.bump) * Math.min(1, n / sr * 60);
    this.wobA += (rng.b() - this.wobA) * n / sr * 14; this.wobB += (rng.b() - this.wobB) * n / sr * 14; this.wobC += (rng.b() - this.wobC) * n / sr * 40;
    const wf = 260 + 8.6 * w; this.wind[0].set(wf * (1 + 0.12 * this.gust), 0.6); this.wind[1].set(wf * 1.07 * (1 - 0.12 * this.gust), 0.6);
    this.tread[0].set(520 + 4 * w, 0.8); this.tread[1].set(560 + 4 * w, 0.8);
    const pf = 1 + 0.5 * this.wobA + 0.08 * v.squealF, pr = 1 + 0.5 * this.wobB + 0.08 * v.squealR;
    this.sq[0].set(750 * pf, 24); this.sq[1].set(1150 * pf, 20); this.sq[2].set(645 * pr, 24); this.sq[3].set(990 * pr, 20); this.sq[4].set(1720 * (1 + 0.6 * this.wobA), 14);
    this.out[0].set(v.air, 0.62); this.out[1].set(v.air, 0.62);
    const kInc = w / KERB_WAVE / sr, kA = 1 - Math.exp(-1 / (0.0012 * sr)), kK = Math.exp(-1 / (0.0022 * sr)), rate = clamp(w * 28, 0, 1300) / sr, gK = Math.exp(-1 / (0.0016 * sr)), buffet = 1 + v.tow * 1.1 * this.bump, dcR = 1 - TAU * 20 / sr;
    const gust = 1 + 0.45 * this.gust, slow = Math.min(1, w / 6), rough = 0.6 + 1.6 * Math.abs(this.wobC) * 3;

    for (let s = 0; s < n; s++) {
      for (let i = 0; i < KEYS.length; i++) { const k = KEYS[i]; v[k] += d[k]; }
      const a = rng.b(), b = rng.b(), v2 = w90 * w90;
      // wind: air over the helmet, choppy and quieter in another car's wake
      this.low[0].run(a); this.low[1].run(b);
      const wg = v.wind * v2 * (1 - 0.45 * v.tow) * buffet;
      let l = wg * (this.wind[0].run(a) * 0.55 * gust + this.low[0].lp * 1.5), r = wg * (this.wind[1].run(b) * 0.55 * (2 - gust) + this.low[1].lp * 1.5);
      const rg = v.roll * Math.min(1, w90 * 1.2); l += rg * (this.tread[0].run(b) * 0.22 + this.low[0].lp * 0.8); r += rg * (this.tread[1].run(a) * 0.22 + this.low[1].lp * 0.8);
      // rubber: noise-driven stick-slip resonances
      if (v.squealF + v.squealR + v.lock > 1e-4) {
        const f = this.sq[0].run(a) * 1.5 + this.sq[1].run(b) * 0.9, q = this.sq[2].run(b) * 1.5 + this.sq[3].run(a) * 0.9, k = this.sq[4].run(a) * 1.3;
        const F = Math.tanh(f * 3) * 0.42 * v.squealF, Q = Math.tanh(q * 3) * 0.42 * v.squealR, K = (k + f * 0.5 + this.tread[0].bp * 0.5) * v.lock, scrub = (this.tread[0].bp + this.tread[1].bp) * 0.16 * (v.squealF + v.squealR);
        l += (F * 1.05 + Q * 0.9 + K + scrub) * slow; r += (F * 0.9 + Q * 1.05 + K + scrub) * slow;
      }
      // kerb teeth: front axle, then rear axle one wheelbase later
      if (v.kerbL + v.kerbR > 1e-3 || this.kIn[0] + this.kIn[1] > 1e-3) {
        for (let x = 0; x < 2; x++) { this.kPh[x] += kInc; if (this.kPh[x] >= 1) { this.kPh[x] -= 1; const h = 0.75 + 0.4 * rng.u(); this.kHit[0] += h * v.kerbL; this.kHit[1] += h * v.kerbR; } }
        for (let x = 0; x < 2; x++) {
          const m = this.kHit[x] * kA; this.kHit[x] -= m; this.kIn[x] = (this.kIn[x] + m) * kK; const e = this.kIn[x];
          const y = this.kb[x * 2].run(e) * 2.6 + this.kb[x * 2 + 1].run(e * (1 + 0.5 * a)) * 1.5 + e * b * 0.3; if (x) { r += y; l += y * 0.45; } else { l += y; r += y * 0.45; }
        }
      }
      if (v.gravel > 1e-3) {                                  // stones: hundreds of small struck resonances
        if (rng.u() < rate * v.gravel) { const i = this.next = (this.next + 1) % 6; const u = rng.u(); this.gr[i].set(1100 + 4800 * rng.u(), 4); this.grHit[i] = 0.25 + 2.1 * u * u * u; this.grPan[i] = rng.u(); }
        for (let i = 0; i < 6; i++) { const m = this.grHit[i] * 0.12; this.grHit[i] -= m; this.grLive[i] = (this.grLive[i] + m) * gK; const y = this.gr[i].run(this.grLive[i] * a) * 0.9 * v.gravel; l += y * (1 - this.grPan[i]); r += y * this.grPan[i]; }
        const g = v.gravel * Math.min(1, w / 14); l += g * (this.low[0].lp * 3.2 * rough + this.tread[0].bp * 0.3); r += g * (this.low[1].lp * 3.2 * rough + this.tread[1].bp * 0.3);
      }
      if (v.grass > 1e-3) { const g = v.grass * Math.min(1, w / 16); l += g * (this.gs[0].run(a) * 0.32 * rough + this.low[0].lp * 2.6 * rough); r += g * (this.gs[1].run(b) * 0.32 * rough + this.low[1].lp * 2.6 * rough); }
      if (v.scrape > 1e-3) { this.rasp += (a - this.rasp) * 0.02; const x = a * (0.35 + 5 * Math.abs(this.rasp)), y = (this.sc[0].run(x) + this.sc[1].run(x) * 0.8 + this.sc[2].run(x) * 0.4 + this.low[0].lp * 2) * v.scrape * 0.6; l += y; r += y; }
      this.out[0].run(l); this.out[1].run(r); l = this.out[0].lp; r = this.out[1].lp;
      this.dc[0] += (l - this.dc[0]) * (1 - dcR); this.dc[1] += (r - this.dc[1]) * (1 - dcR);
      L[s] = (l - this.dc[0]) * v.gain * Math.min(1, 1 - v.pan); R[s] = (r - this.dc[1]) * v.gain * Math.min(1, 1 + v.pan);
    }
  }
}
