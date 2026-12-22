// Hands and feet. Turns "be on this line, no faster than this" into the same three controls a gamepad player has.
// The car's own steering assist commands FRONT SLIP ANGLE (physics brief, section 7), so the pilot works out the front axle force it needs
// and asks for the slip that produces it. It reads only what a driver can feel: speed, slide, yaw, grip, the road ahead.
import type { Loc, Track } from '../contracts';
import { engineTorque, P, type Car, type DriverInput } from '../sim/car';
import { brakeCap, drag, G, latCap, speedToStopIn, stopDist } from './grip';
import { cornerSpeed, MARGIN, speedProfile, tyreLat, type Feet, type Road } from './profile';

const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;
const WB = P.a + P.b, SY = Math.tan(Math.PI / 2 / P.Qy), RATIO = P.vGear.map(v => (12000 * Math.PI / 30) * P.R / (v / 3.6));
const load = (p: number[], fz: number) => p[0] + (p[1] - p[0]) * (clamp(fz, 300, 11000) - P.Fz1) / (P.Fz2 - P.Fz1);
/** Gains found by random search over nine circuits, then backed off: tighter ones track to 5 cm and look like a train on rails. */
export const TUNE = { KP: 20, KD: 10, KR: 20, KV: 3.5, PREVIEW: 0.05, VLEAD: 0.04 }; // line error, line rate, yaw rate, speed; seconds of lag to look through

const EASY = 0.8;                                           // share of full braking planned for when leaving the practised line

export interface Lines { track: Track; road: Road }
/** Speed profiles of the three lines at one pace. */
export function profilesFor(l: Lines, pace: number, feet?: Feet): Float32Array[] { return l.track.lines.map(g => { const v = new Float32Array(l.track.n); speedProfile(l.track, l.road, g, pace, v, feet); return v; }); }

export class Pilot {
  readonly out: DriverInput = { throttle: 0, brake: 0, steer: 0, device: 'pad', shift: 0 };
  lane = 0;
  /** Offset from the lane actually being steered to, its rate, and where it should settle. Right +. */
  d = 0; dV = 0; dTo = 0; hurry = 1;
  /** Limits set by the race brain each tick. */
  lo = -99; hi = 99;                                        // sideways limits set by cars alongside
  vSafe = 1e9; aSafe = 0; scale = 1;                                  // speed not to exceed for traffic; target-speed factor (mistakes, cool-down)
  lateBy = 0;                                               // metres the braking point is missed by
  // state others may read
  V = 0; n = 0; s = 0; nd = 0; sd = 0; vt = 0; ref = 0; cap = 20; lat = 0; slide = 0;
  private bindV = 1e9; private bindS = 0; private hot = 0; private scan = 0; private fresh = true;
  private readonly N: number; private readonly ds: number; private readonly L: number;
  constructor(readonly lines: Lines, public prof: Float32Array[], public pace: number, phase = 0) { this.N = lines.track.n; this.ds = lines.track.ds; this.L = lines.track.length; this.scan = phase % 4; }

  /** Linear lookup in a per-sample array at distance s (any value). */
  at(a: Float32Array, s: number) { const n = this.N; let u = s / this.ds; u -= n * Math.floor(u / n); const i = Math.min(n - 1, u | 0), f = u - i, j = i + 1 < n ? i + 1 : 0; return a[i] + (a[j] - a[i]) * f; }
  off(lane: number, s: number) { return this.at(this.lines.track.lines[lane].off, s); }
  /** Swap to another lane without a jump: the car keeps its present path and eases across. */
  setLane(l: number) {
    if (l === this.lane) return; const s = this.s, o = this.lane;
    this.d += this.off(o, s) - this.off(l, s); this.dV += ((this.off(o, s + 2) - this.off(o, s - 2)) - (this.off(l, s + 2) - this.off(l, s - 2))) / 4 * this.sd; this.lane = l;
  }
  /** Would swapping to that lane now keep the car on the road, with the grip left at this speed? */
  canTake(l: number): boolean {
    const s = this.s, o = this.lane, V = this.V, g = this.lines.track.lines[l]; let need = 0; for (let t = 0; t <= 0.9; t += 0.3) need = Math.max(need, Math.abs(this.at(g.k, s + V * t)));
    const d = this.d + this.off(o, s) - this.off(l, s), dV = this.dV + ((this.off(o, s + 2) - this.off(o, s - 2)) - (this.off(l, s + 2) - this.off(l, s - 2))) / 4 * this.sd;
    const A = clamp(0.65 * (0.9 * this.cap + Math.sign(dV) * this.at(g.k, s + V * 0.35) * V * V), 0.8, 9), far = d + dV * Math.abs(dV) / (2 * A), T = Math.abs(dV) / A, lim = this.at(this.lines.track.halfW, s) - 1.2, n = this.off(l, s + V * Math.min(T, 1.5)) + far;
    return Math.abs(n) < lim && T < 1.6 && (Math.abs(far) < 1.5 || need * V * V < 0.75 * this.cap);
  }
  /** Start steering from wherever the car is now. */
  relax() { this.d = this.n - this.off(this.lane, this.s); this.dV = 0; }

  drive(c: Car, l: Loc, dt: number): DriverInput {
    const o = this.out, T = this.lines.track, R = this.lines.road, line = T.lines[this.lane], V = Math.hypot(c.u, c.v), s = l.s, n = l.n;
    const dev = wrap(c.yaw + (c.u > 1 ? Math.atan2(c.v, c.u) : 0) - l.heading), k0 = this.at(T.k, s);
    this.V = V; this.s = s; this.n = n; this.nd = -V * Math.sin(dev); this.sd = V * Math.cos(dev) / Math.max(0.3, 1 - k0 * n);
    if (this.fresh) { this.fresh = false; this.relax(); }
    const sb = this.at(R.sinBank, s), kv = this.at(R.kv, s), kNow = this.at(line.k, s), heavy = V * V * (kv + kNow * sb);
    const cap = this.cap = latCap(V, heavy, c.dirty), hw = this.at(T.halfW, s);

    // ---- where to be: ease sideways with whatever grip the corner leaves over
    // Leaving the lane costs grip only when it bends the path further than the corner does, so the two directions have different limits.
    const aLane = tyreLat(V, kNow, sb), e = this.dTo - this.d, sg = e < 0 ? -1 : 1, slow = clamp(V / 14, 0.15, 1), full = 0.9 * cap;
    const push = clamp(0.36 * (full - sg * aLane) * this.hurry, 0.8, 8) * slow, hold = clamp(0.8 * (full + sg * aLane), 1, 11) * slow, vm = Math.min(4.2 * this.hurry, 0.16 * V);
    const want = sg * Math.min(vm, Math.sqrt(1.3 * hold * Math.abs(e)), 2.6 * Math.abs(e)), aw = (want - this.dV) * 7, home = this.dV * aw < 0; // home = taking sideways speed off
    const up = home ? clamp(0.8 * (full - aLane), 1, 11) * slow : push, dn = home ? clamp(0.8 * (full + aLane), 1, 11) * slow : push, dA = clamp(aw, -dn, up);
    const dV0 = this.dV; this.dV += dA * dt;
    // edges: the road, or the space a neighbour needs. The path arrives there with no sideways speed left, and slides along them.
    const off = this.off(this.lane, s), slope = (this.off(this.lane, s + 2) - this.off(this.lane, s - 2)) / 4, rim = Math.max(hw - 1.1, Math.abs(off)), hi = Math.min(rim, this.hi), lo = Math.max(-rim, this.lo), n0 = off + this.d;
    let refV = slope * this.sd + this.dV; const stay = 0.5 * full;
    if (this.d > 0.12 || hi < rim) { const g = hi - n0, m = g > 0 ? Math.sqrt(stay * g) : Math.max(-2.2, 2.5 * g); if (refV > m) refV = m; }
    if (this.d < -0.12 || lo > -rim) { const g = n0 - lo, m = g > 0 ? Math.sqrt(stay * g) : Math.max(-2.2, 2.5 * g); if (refV < -m) refV = -m; }
    this.dV = refV - slope * this.sd; this.d += this.dV * dt; const dF = clamp((this.dV - dV0) / dt, -14, 14), ref = clamp(off + this.d, -rim, rim), err = ref - n; this.ref = ref;

    // ---- steering
    const sP = s + V * TUNE.PREVIEW, kl = this.at(line.k, sP), kp = kl / clamp(1 - kl * this.d, 0.6, 1.6);
    const aRight = clamp(V * V * kp + dF + clamp(TUNE.KD * (refV + clamp(TUNE.KP / TUNE.KD * err, -3.2, 3.2) - this.nd), -26, 26), -1.05 * cap, 1.05 * cap) * (1 - 0.38 * this.hot);
    const ayL = -(aRight - G * sb), rWant = -aRight / Math.max(V, 6);
    let muF = 0; for (let i = 0; i < 2; i++) muF += load(P.muy, c.N[i]) * c.N[i] * (c.surf[i] === 2 ? 0.42 : c.surf[i] === 3 ? 0.5 : 0.985);
    const x = clamp((P.m * ayL * P.b + P.Iz * TUNE.KR * (rWant - c.r)) / WB / Math.max(500, muF), -0.97, 0.97), ax = Math.abs(x);
    const kn = (c.sx[0] + c.sx[1]) / 2 / load(P.kpk, (c.N[0] + c.N[1]) / 2); let an = Math.tan(Math.asin(ax) / P.Qy) / SY; // slip for that force, longer when also braking
    if (kn * kn > 0.02) for (let q = 0; q < 2; q++) { const rho = Math.hypot(an, kn); an = Math.min(1, ax * rho / Math.sin(P.Qy * Math.atan(SY * rho))); }
    an = Math.min(an, 0.97) * Math.sign(x);
    const bl = clamp((c.u - 4) / 6, 0, 1); let st = an / 1.02;
    if (bl < 1) { // crawling: plain geometry towards a point ahead
      const la = 7 + 0.4 * V, tr = this.off(this.lane, s + la) + this.d - n, head = wrap(c.yaw - l.heading), hR = -head, kR = Math.abs(head) > 1.1 ? Math.sign(head) * 0.12 : k0 + 2 * (tr - la * Math.tan(hR)) / (la * la);
      const beta = Math.atan2(c.v + P.a * c.r, Math.max(c.u, 3)), ap = load(P.apk, (c.N[0] + c.N[1]) / 2), dl = clamp(-WB * kR * (c.gear < 0 ? -1 : 1), -P.lock, P.lock);
      st = (st * 1.02 * ap * bl * bl + (dl - beta * bl) * (1 - bl)) / (1.02 * ap * bl * bl + P.lock * (1 - bl) + 1e-3);
    }
    st = clamp(st, -1, 1); o.steer = Math.sign(st) * Math.pow(Math.abs(st), 1 / 1.6);

    // ---- how fast
    const V0 = this.prof[this.lane], sV = s + V * TUNE.VLEAD - this.lateBy, v0 = this.at(V0, sV) * this.scale, v1 = this.at(V0, sV + 4) * this.scale; let vt = v0, aff = (v1 * v1 - v0 * v0) / 8;
    if (++this.scan >= 4) { this.scan = 0; this.lookAhead(c, s, V); }
    if (this.bindV < 1e8) { const x = this.bindS - s, X = x < -this.L / 2 ? x + this.L : x, q = speedToStopIn(stopDist(this.bindV) + EASY * Math.max(0, X)); if (q < vt) { vt = q; aff = X > 2 ? -EASY * brakeCap(q) * 0.92 : 0; } }
    const late = Math.abs(err); if (late > 1.2) vt *= 1 - 0.04 * Math.min(4, late - 1.2);
    const over = Math.max(0, Math.abs(n) - hw); if (over > 0) vt = Math.min(vt, Math.max(14, vt * (1 - 0.12 * over)));
    if (Math.abs(dev) > 1.1 || (V < 10 && Math.abs(wrap(c.yaw - l.heading)) > 0.9)) vt = Math.min(vt, 7);
    this.vt = vt; this.hot = Math.max(clamp((V - vt - 1.5) / 5, 0, 1), clamp((V - this.vSafe - 1.5) / 5, 0, 1) * clamp(1.5 - 1.5 * late, V - this.vSafe > 7 && Math.abs(n) < hw - 1.5 ? 0.7 : 0, 1)); // too fast for the bend, or for the car ahead: slow down first, then turn; but not at the price of the road
    let a = aff + TUNE.KV * (vt - V); if (this.vSafe < 1e8) a = Math.min(a, 5 * (this.vSafe - V) + (this.vSafe < V + 3 ? this.aSafe : 0));

    // ---- pedals, within the grip cornering leaves over
    const latUse = Math.abs(V * c.r) / cap * (1 - 0.3 * this.hot), use = clamp(Math.max(latUse, Math.abs(aRight - G * sb) / cap), 0, 0.985), left = Math.sqrt(1 - use * use), dg = drag(V) * (1 - c.tow), gr = G * this.at(T.grade, s);
    this.lat = use; const rear = Math.max(Math.abs(c.sy[2]), Math.abs(c.sy[3])) / load(P.apk, (c.N[2] + c.N[3]) / 2); this.slide = rear; const calm = clamp((1.12 - rear) / 0.3, 0, 1);
    const f = a + dg + gr;                                   // specific force the tyres must make
    if (f >= -0.6 || c.gear < 0) {
      const Fmax = engineTorque(c.rpm) * RATIO[Math.max(1, c.gear) - 1] * P.eff / P.R / P.m, rearCap = (17 + 0.004 * V * V) * Math.max(0.12, left) * (0.3 + 0.7 * calm);
      o.throttle = f <= 0 ? 0 : clamp(Math.min(f, use > 0.35 ? rearCap : 99) / Fmax, 0, 1); o.brake = 0;
    } else {
      o.throttle = 0; o.brake = clamp(Math.min(-f, (brakeCap(V, heavy, c.dirty) - drag(V)) * Math.max(0.12, left) * (0.4 + 0.6 * calm)) * P.m * P.R / P.brakeMax, 0, c.surf[0] > 1 && c.surf[0] < 4 || c.surf[1] > 1 && c.surf[1] < 4 ? 0.4 : 1); // two wheels on the grass: ease off or the car will not steer
    }
    return o;
  }

  /** Corners ahead that the stored profile does not know about: less downforce in a wake, or a path off the usual line. */
  private lookAhead(c: Car, s: number, V: number) {
    const T = this.lines.track, g = T.lines[this.lane], R = this.lines.road, D = Math.max(Math.abs(this.d), Math.abs(this.dTo)); this.bindV = 1e9; const held = this.hi < 50 || this.lo > -50; if (c.dirty < 0.015 && D < 0.4 && !held) return;
    const pr = this.prof[this.lane], reach = Math.max(12, (stopDist(V) - 7) / EASY); let best = 1e9;
    for (let x = 4; x <= reach; x += 7) {
      let k = this.at(g.k, s + x); if (held && x < V * 1.3) { const kr = this.at(T.k, s + x), kh = kr / clamp(1 - kr * this.n, 0.6, 1.6); if (Math.abs(kh) > Math.abs(k)) k += (kh - k) * 0.7; } // boxed in beside someone: expect to follow the road, not the line
      if (Math.abs(k) < 0.0018) continue;
      const q = this.at(g.q, s + x), d = this.d + (this.dTo - this.d) * Math.min(1, x / Math.max(20, V * 1.2)), ke = k / clamp(1 - k * d, 0.6, 1.6), vp = this.at(pr, s + x);
      if (Math.abs(ke) * vp * vp < 0.6 * latCap(vp)) continue;
      const vl = Math.min(vp, cornerSpeed(ke, this.at(R.kv, s + x), this.at(R.sinBank, s + x), MARGIN * this.pace * q, c.dirty * 0.9)) * this.scale, now = speedToStopIn(stopDist(vl) + EASY * x);
      if (now < best) { best = now; this.bindV = vl; let S = s + x; if (S >= this.L) S -= this.L; this.bindS = S; }
    }
  }
}
export const wrap = (a: number) => a > Math.PI ? a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI)) : a < -Math.PI ? a + 2 * Math.PI * Math.floor((Math.PI - a) / (2 * Math.PI)) : a;
