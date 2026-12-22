// Paper-circuit open-wheel vehicle model. No dependencies. SI units.
// World: three.js Y-up. Model faces +Z at yaw 0. Body axes: x forward, y left (+), yaw CCW-from-above (= rotation.y).
export const DT = 1 / 480;
export const Surf = { Asphalt: 0, Kerb: 1, Grass: 2, Gravel: 3, Paint: 4 } as const;
export interface GroundSample { h: number; nx: number; ny: number; nz: number; surf: number; grip: number }
export interface Ground { sample(x: number, z: number, hint: number, out: GroundSample): number } // returns hint for next call
export interface DriverInput { throttle: number; brake: number; steer: number; device: 'keys' | 'pad' | 'direct'; shift: -1 | 0 | 1 }
export interface Assists { tc: 0 | 1 | 2; abs: boolean; stability: boolean; autoShift: boolean }

export const SURF = [ // mu, slip-peak stretch, rolling resistance coeff, roughness amplitude (m)
  { mu: 1.00, ks: 1.0, rr: 0.012, amp: 0 },
  { mu: 0.94, ks: 1.0, rr: 0.014, amp: 0.012 },
  { mu: 0.42, ks: 1.7, rr: 0.070, amp: 0.010 },
  { mu: 0.50, ks: 2.2, rr: 0.280, amp: 0.012 },
  { mu: 0.88, ks: 1.0, rr: 0.012, amp: 0 },
];
export const P = {
  m: 800, g: 9.81, rho: 1.2, a: 1.87, b: 1.53, tf: 0.80, tr: 0.77, h: 0.29,
  Iz: 1000, Iy: 950, Ix: 140, R: 0.33, IwF: 1.0, IwR: 1.3, Ie: 0.045,
  // aero
  ClA: 5.0, CdA: 1.28, aeroF: 0.45, aeroPitch: 1.2, aeroCpH: 0.30,
  // suspension per wheel (series spring + tyre), N/m, Ns/m
  kf: 190e3, kr: 170e3, cf: 7600, cr: 7200, arbF: 70e3, arbR: 40e3, bump: 0.045, kb: 500e3,
  // tyre
  Fz1: 2000, Fz2: 6000, mux: [1.90, 1.54], muy: [2.02, 1.66], kpk: [0.11, 0.10], apk: [0.150, 0.130], Qx: 1.55, Qy: 1.5,
  sigX: 0.12, sigY: 0.28, rearMu: 1.03,
  // driveline
  rpmMax: 12500, idle: 4000, rpmShift: 11900, eff: 0.94, vGear: [102, 140, 178, 216, 252, 288, 324, 360], // km/h at 12000 rpm
  coastTq: 85, launchRpm: 8000, upT: 0.035, dnT: 0.06, shiftGap: 0.11,
  diffPre: 60, diffPow: 0.30, diffCoast: 0.35, diffK: 70,
  brakeMax: 17500, bias: 0.575,
  lock: 0.38, steerSlew: 3.5,
  // thermal
  T0: 100, Tw: 75, Tmin: 0.82, Cs: 9e3, Cc: 32e3, kSC: 420, hA: 20, hV: 1.9, slideFrac: 0.50, Tair: 27,
};
// full-throttle crank torque (N m), combined ICE + electric, peak 1000 hp class
const TQ_R = [3000, 5000, 7000, 9000, 10000, 10500, 11000, 11500, 12000, 12500, 13000];
const TQ_T = [360, 470, 570, 640, 660, 662, 645, 618, 588, 545, 300];
export function engineTorque(rpm: number) {
  if (rpm <= TQ_R[0]) return TQ_T[0];
  for (let i = 1; i < TQ_R.length; i++) if (rpm < TQ_R[i]) { const t = (rpm - TQ_R[i - 1]) / (TQ_R[i] - TQ_R[i - 1]); return TQ_T[i - 1] + t * (TQ_T[i] - TQ_T[i - 1]) }
  return 0;
}
const RATIO = P.vGear.map(v => (12000 * Math.PI / 30) * P.R / (v / 3.6));
const SX = Math.tan(Math.PI / 2 / P.Qx), SY = Math.tan(Math.PI / 2 / P.Qy);
const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;
const lerpLoad = (p: number[], fz: number) => p[0] + (p[1] - p[0]) * (clamp(fz, 300, 11000) - P.Fz1) / (P.Fz2 - P.Fz1);
const toward = (x: number, t: number, d: number) => x < t ? Math.min(t, x + d) : Math.max(t, x - d);

/** Keyboard steering: response rate rad/s at rest and at 300 km/h (easing in, letting go), share of peak grip a held key asks for, slip lead, yaw damping. */
export const KEY = { on: [11, 7.5], off: [13, 10], share: 0.93, under: 0.12, damp: 0.5 };

const [S0, S1, S2, S3, S4, S5, S6, S7] = Array.from({ length: 8 }, () => new Float64Array(4)); // scratch, no per-step allocation

export class Car {
  // pose
  x = 0; z = 0; y = 0.29; yaw = 0; pitch = 0; roll = 0;   // pitch + = nose down, roll + = left side up
  // velocities
  u = 0; v = 0; r = 0; vy = 0; dp = 0; dr = 0;
  w = new Float64Array(4); // wheel speeds FL FR RL RR
  sx = new Float64Array(4); sy = new Float64Array(4); // relaxed kappa, tan(alpha)
  Ts = new Float64Array(4).fill(85); Tc = new Float64Array(4).fill(85);
  N = new Float64Array(4); Fx = new Float64Array(4); Fy = new Float64Array(4);
  use = new Float64Array(4); // normalised combined slip rho, 1 = peak (drives sound / smoke / skids)
  comp = new Float64Array(4); surf = new Uint8Array(4); hint = new Int32Array(4).fill(-1);
  gear = 1; rpm = 4000; shiftT = 0; gapT = 0; shiftDir = 0;
  revT = 0; private arF = 0;
  // shaped controls
  thr = 0; brk = 0; st = 0; delta = 0; private stV = 0; private latCap = 15;
  input: DriverInput = { throttle: 0, brake: 0, steer: 0, device: 'keys', shift: 0 };
  assists: Assists = { tc: 1, abs: true, stability: true, autoShift: true };
  tow = 0; dirty = 0; // from slipstream pass: fraction of drag / downforce removed
  ax = 0; ay = 0; tcCut = 0; absOn = false; hit = 0;
  private gs: GroundSample = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0, grip: 1 };
  private dist = 0;

  speed() { return Math.hypot(this.u, this.v) }

  step(ground: Ground, dt = DT) {
    const I = this.input, As = this.assists, u = this.u, v = this.v, r = this.r;
    const sp = Math.hypot(u, v), kmh = sp * 3.6;
    // ---------- 1 input shaping
    const keys = I.device === 'keys';
    // reverse: hold brake at rest 0.35 s; pedals swap while in R (gear -1)
    let it = I.throttle, ib = I.brake; const wasR = this.gear === -1;
    if (As.autoShift) {
      if (!wasR) { this.revT = u < 0.5 && ib > 0.5 && it < 0.1 ? this.revT + dt : 0; if (this.revT > 0.35) { this.gear = -1; this.revT = 0 } }
      else if (it > 0.1 && u > -0.5) this.gear = 1;
    }
    if (this.gear === -1) { const q = it; it = ib * clamp((u + 8) / 2, 0, 0.35); ib = q }
    if (I.device === 'direct') { this.thr = it; this.brk = ib; }
    else {
      this.thr = toward(this.thr, it, dt / (it > this.thr ? (keys ? 0.22 : 0.05) : 0.08));
      this.brk = toward(this.brk, ib, dt / (ib > this.brk ? (keys ? 0.13 : 0.04) : 0.09));
    }
    const apF = lerpLoad(P.apk, (this.N[0] + this.N[1]) / 2) * SURF[this.surf[0]].ks;
    const apR = lerpLoad(P.apk, (this.N[2] + this.N[3]) / 2) * SURF[this.surf[2]].ks;
    const arN = (this.N[2] * this.sy[2] + this.N[3] * this.sy[3]) / Math.max(1, this.N[2] + this.N[3]) / apR;
    this.arF += (arN - this.arF) * dt / 0.05;                    // 50 ms lag, gives a derivative
    const arPred = arN + 1.6 * (arN - this.arF);                 // about 80 ms look-ahead
    let dT: number;
    if (I.device === 'direct') dT = I.steer * P.lock;
    else {
      const betaF = Math.atan2(v + P.a * r, Math.max(u, 3));
      const bl = clamp((u - 4) / 6, 0, 1);
      const over = As.stability && arPred * this.st > 0 ? clamp((Math.abs(arPred) - 0.80) / 0.45, 0, 1.3) : 0;
      if (keys) {
        // A key is on or off, a driver's hands are not. The key asks for a share of the cornering grip available now; a critically
        // damped filter turns it into a smooth ramp, and the wheel angle follows from that turn rate, damped by the real yaw rate.
        const hs = clamp(kmh / 300, 0, 1), easing = I.steer === 0 || I.steer * this.st < 0;
        const wn = easing ? KEY.off[0] + (KEY.off[1] - KEY.off[0]) * hs : KEY.on[0] + (KEY.on[1] - KEY.on[0]) * hs;
        this.stV += (wn * wn * (I.steer - this.st) - 2 * wn * this.stV) * dt;
        this.st = clamp(this.st + this.stV * dt, -1, 1);
        let cap = 0; for (let i = 0; i < 4; i++) cap += this.N[i] * lerpLoad(P.muy, this.N[i]) * SURF[this.surf[i]].mu;
        this.latCap += (cap / P.m - this.latCap) * dt / 0.12;
        const s = this.st * (1 - over), ayT = s * this.latCap * KEY.share, uu = Math.max(u, 8), rT = ayT / uu;
        const want = (P.a + P.b) * ayT / (uu * uu) + KEY.under * s * apF + KEY.damp * (rT - r) * clamp(30 / uu, 0.35, 1);
        const hi = clamp(want, betaF - 0.97 * apF, betaF + 0.97 * apF);      // never ask the front tyres for more than their peak
        dT = hi * bl + s * P.lock * (1 - bl);
      } else {
        this.st = toward(this.st, Math.sign(I.steer) * Math.pow(Math.abs(I.steer), 1.6), dt / 0.09);
        const s = this.st * (arPred * this.st > 0 ? 1 - over : 1);
        dT = (betaF + s * apF * 1.02) * bl + s * P.lock * (1 - bl);
      }
    }
    this.delta = toward(this.delta, clamp(dT, -P.lock, P.lock), P.steerSlew * dt);

    // ---------- 2 aero
    const q = 0.5 * P.rho * u * Math.abs(u), qa = Math.abs(q);
    const yawLoss = sp > 5 ? (u / sp) * (u / sp) : 1;
    const df = qa * P.ClA * (1 - this.dirty) * yawLoss * (u < 0 ? 0.3 : 1);
    const balF = clamp(P.aeroF + P.aeroPitch * this.pitch - 0.12 * this.dirty, 0.36, 0.50);
    const drag = q * P.CdA * (1 - this.tow);
    const L = P.a + P.b, dfF = df * balF, dfR = df - dfF;

    // ---------- 3 suspension: loads from absolute heave/pitch/roll vs ground height under each wheel
    const cy = Math.cos(this.yaw), sn = Math.sin(this.yaw), gs = this.gs;
    let sumN = 0, sumFx = 0, sumFy = 0, Mz = 0, Mp = 0, Mr = 0, slopeX = 0, slopeZ = 0;
    const cmp = this.comp, cd = S0, grip = S1, gN = S2;
    this.dist += u * dt;
    for (let i = 0; i < 4; i++) {
      const front = i < 2, xi = front ? P.a : -P.b, yi = (i & 1 ? -1 : 1) * (front ? P.tf : P.tr);
      const wx = this.x + sn * xi + cy * yi, wz = this.z + cy * xi - sn * yi;
      this.hint[i] = ground.sample(wx, wz, this.hint[i], gs);
      this.surf[i] = gs.surf; grip[i] = gs.grip * SURF[gs.surf].mu;
      let hh = gs.h; const amp = SURF[gs.surf].amp;
      if (amp) hh += amp * Math.sin(this.dist * (gs.surf === Surf.Kerb ? 7.0 : 2.3) + i * 1.7);
      const body = this.y - P.h - this.pitch * xi + this.roll * yi;   // body height at the corner
      const c = hh - body;                                            // + = compressed beyond free length ref
      cd[i] = (c - cmp[i]) / dt; cmp[i] = c;
      if (Math.abs(cd[i]) > 1.2) cd[i] = Math.sign(cd[i]) * 1.2;
      slopeX += gs.nx; slopeZ += gs.nz; gN[i] = gs.ny;
    }
    const mf = P.m * P.g * P.b / L / 2, mrr = P.m * P.g * P.a / L / 2;
    const arbF = P.arbF * (cmp[0] - cmp[1]) / 2, arbR = P.arbR * (cmp[2] - cmp[3]) / 2;
    for (let i = 0; i < 4; i++) {
      const f = i < 2, c = cmp[i];
      let n = (f ? mf : mrr) + (f ? P.kf : P.kr) * c + (f ? P.cf : P.cr) * cd[i] + (i & 1 ? -1 : 1) * (f ? arbF : arbR);
      if (c > P.bump) n += P.kb * (c - P.bump);
      this.N[i] = n > 0 ? n : 0; sumN += this.N[i];
    }

    // ---------- 4 gearbox and engine torque
    const inR = this.gear < 0, G = inR ? -RATIO[0] : RATIO[this.gear - 1], wr = (this.w[2] + this.w[3]) / 2;
    let rpmW = wr * G * 30 / Math.PI; const slipClutch = rpmW < P.launchRpm && this.gear <= 1;
    this.rpm = slipClutch ? Math.max(rpmW, P.idle + (P.launchRpm - P.idle) * this.thr) : clamp(rpmW, P.idle, 13500);
    this.gapT -= dt;
    if (this.shiftT > 0) { this.shiftT -= dt; }
    else if (this.gapT <= 0 && !inR) {
      let d = I.shift as number;
      if (As.autoShift && !d) {
        const vRpm = Math.max(u, 0) / P.R * G * 30 / Math.PI;
        if (this.gear < 8 && this.thr > 0.05 && vRpm > P.rpmShift * 0.975 && this.rpm > P.rpmShift) d = 1;
        else if (this.gear > 1) {
          const lo = RATIO[this.gear - 2] / G * vRpm, on = this.brk > 0.1 ? 11300 : 10400;
          if (lo < on) d = -1;
        }
      }
      if (d === 1 && this.gear < 8) { this.gear++; this.shiftT = P.upT; this.gapT = P.upT + P.shiftGap; this.shiftDir = 1 }
      if (d === -1 && this.gear > 1 && RATIO[this.gear - 2] / G * rpmW < 12900) { this.gear--; this.shiftT = P.dnT; this.gapT = P.dnT + 0.05; this.shiftDir = -1 }
      I.shift = 0;
    }
    // tyre peaks needed by TC / ABS
    const mux = S3, muy = S4, kp = S5, ap = S6;
    for (let i = 0; i < 4; i++) {
      const dT = this.Ts[i] * 0.5 + this.Tc[i] * 0.5 - P.T0;
      const th = Math.max(P.Tmin, 1 - (dT / P.Tw) * (dT / P.Tw) * (dT > 0 ? 0.25 : 0.12) * (dT > 0 ? 1.6 : 1));
      const m = grip[i] * th * (i > 1 ? P.rearMu : 1), ks = SURF[this.surf[i]].ks;
      mux[i] = lerpLoad(P.mux, this.N[i]) * m; muy[i] = lerpLoad(P.muy, this.N[i]) * m;
      kp[i] = lerpLoad(P.kpk, this.N[i]) * ks; ap[i] = lerpLoad(P.apk, this.N[i]) * ks;
    }
    const tq = engineTorque(this.rpm);
    let driveMax = this.shiftT > 0 ? 0 : tq * G * P.eff;
    let thr = this.thr; this.tcCut = 0;
    if (As.tc > 0 && thr > 0 && driveMax !== 0) {
      // slip-target traction control: cuts engine torque only
      let cap = 0, eMax = -9;
      for (let i = 2; i < 4; i++) {
        const an = this.sy[i] / ap[i], room = Math.sqrt(Math.max(0.03, 1 - an * an * 0.92));
        const kt = kp[i] * room * (As.tc === 2 ? 0.75 : 0.95);
        cap += mux[i] * this.N[i] * P.R * room;
        const e = ((inR ? -this.sx[i] : this.sx[i]) - kt) / kp[i], over = (Math.abs(this.w[i] * P.R) - Math.abs(u)) / 1.5; // m/s: below ~15 m/s kappa is too twitchy
        eMax = Math.max(eMax, Math.min(e, over - 1));
      }
      cap *= clamp(1.10 - 0.45 * Math.max(0, eMax + 0.25), 0.35, 1.10);
      let lim = cap / Math.abs(driveMax);
      if (As.stability) lim *= 1 - 0.8 * clamp((Math.abs(arPred) - 0.95) / 0.5, 0, 1);
      if (thr > lim) { this.tcCut = thr - lim; thr = lim }
    }
    let Td = driveMax * thr;
    if (this.shiftT <= 0 && !slipClutch) Td -= (1 - thr) * P.coastTq * G * clamp((this.rpm - P.idle) / 8000, 0, 1);

    // ---------- 5 tyres
    this.absOn = false;
    const cD = Math.cos(this.delta), sD = Math.sin(this.delta), Tb = S7;
    for (let i = 0; i < 4; i++) {
      const front = i < 2, xi = front ? P.a : -P.b, yi = (i & 1 ? -1 : 1) * (front ? P.tf : P.tr);
      const bx = u - r * yi, by = v + r * xi;
      const wu = front ? bx * cD + by * sD : bx, wv = front ? by * cD - bx * sD : by;
      const N = this.N[i], au = Math.abs(wu);
      const vsx = this.w[i] * P.R - wu, vsy = -wv;
      // first-order relaxation, implicit in the decay term: valid at zero speed, no division by speed
      const load = clamp(N / 4000, 0.4, 1.6), sX = P.sigX * load, sY = P.sigY * load;
      this.sx[i] = clamp((this.sx[i] + dt / sX * vsx) / (1 + dt * au / sX), -1.5, 1.5);
      this.sy[i] = clamp((this.sy[i] + dt / sY * vsy) / (1 + dt * au / sY), -1.5, 1.5);
      // low-speed damping of the carcass spring
      const ld = Math.max(0, 1 - au / 4) * 0.012;
      const kn = (this.sx[i] + ld * vsx) / kp[i], an = (this.sy[i] + ld * vsy) / ap[i];
      const rho = Math.sqrt(kn * kn + an * an);
      this.use[i] = rho;
      let fx = 0, fy = 0;
      if (rho > 1e-6 && N > 0) {
        fx = mux[i] * N * Math.sin(P.Qx * Math.atan(SX * rho)) * kn / rho;
        fy = muy[i] * N * Math.sin(P.Qy * Math.atan(SY * rho)) * an / rho;
      }
      const rr = SURF[this.surf[i]].rr * N * clamp(wu * 2, -1, 1);
      // brakes
      let tb = this.brk * P.brakeMax * (front ? P.bias : 1 - P.bias) / 2;
      if (As.abs && tb > 0 && sp > 3) {
        const room = Math.sqrt(Math.max(0.06, 1 - an * an * 0.9)), kt = kp[i] * room * 0.92;
        const cap = mux[i] * N * P.R * room * clamp(1.10 + 0.9 * Math.min(0, (this.sx[i] + kt) / kp[i] - 0.25), 0.05, 1.12);
        if (tb > cap) { tb = cap; this.absOn = true }
      }
      Tb[i] = tb;
      // thermal
      const slide = Math.abs(fx * vsx) + Math.abs(fy * vsy);
      const roll = 0.0045 * N * au;
      const Ts = this.Ts[i], Tc = this.Tc[i], ex = P.kSC * (Ts - Tc);
      this.Ts[i] = Ts + dt * (P.slideFrac * slide + roll - ex - (P.hA + P.hV * au) * (Ts - P.Tair)) / P.Cs;
      this.Tc[i] = Tc + dt * (ex + roll * 0.5 - 60 * (Tc - P.Tair)) / P.Cc;
      this.Fx[i] = fx; this.Fy[i] = fy;
      const f1 = fx - rr;
      const Fbx = front ? f1 * cD - fy * sD : f1, Fby = front ? f1 * sD + fy * cD : fy;
      sumFx += Fbx; sumFy += Fby; Mz += xi * Fby - yi * Fbx;
      Mp += N * xi; Mr += N * yi;
    }
    // ---------- 6 wheel spin. Rear: sum / difference modes with engine inertia and clutch-pack LSD
    for (let i = 0; i < 2; i++) this.w[i] = brakeTo(this.w[i] - dt * this.Fx[i] * P.R / P.IwF, dt * Tb[i] / P.IwF);
    {
      const J = (this.shiftT > 0 || slipClutch) ? 0 : P.Ie * G * G;
      const lockMax = P.diffPre + (thr > 0.02 ? P.diffPow : P.diffCoast) * Math.abs(Td);
      const D0 = this.w[2] - this.w[3], Tl = clamp(P.diffK * D0, -lockMax, lockMax);
      const tL = Td / 2 - this.Fx[2] * P.R - Tl, tR = Td / 2 - this.Fx[3] * P.R + Tl;
      const dS = dt * (tL + tR) / (P.IwR + J / 2), dD = dt * (tL - tR) / P.IwR;
      const Ieff = P.IwR + J / 2;
      this.w[2] = brakeTo(this.w[2] + (dS + dD) / 2, dt * Tb[2] / Ieff);
      this.w[3] = brakeTo(this.w[3] + (dS - dD) / 2, dt * Tb[3] / Ieff);
    }
    // ---------- 7 chassis (road-normal tilt gives grade and banking forces)
    const nX = slopeX / 4, nZ = slopeZ / 4;
    const gfx = sumN * (nX * sn + nZ * cy), gfy = sumN * (nX * cy - nZ * sn);
    sumFx += gfx - drag; sumFy += gfy;
    this.ax = sumFx / P.m; this.ay = sumFy / P.m;
    this.u += dt * (this.ax + r * v); this.v += dt * (this.ay - r * u);
    this.r += dt * Mz / P.Iz;
    this.yaw += dt * this.r;
    const c2 = Math.cos(this.yaw), s2 = Math.sin(this.yaw);
    this.x += dt * (s2 * this.u + c2 * this.v); this.z += dt * (c2 * this.u - s2 * this.v);
    // sprung attitude. inertial forces at cg height, aero at its own axle split
    const hcg = P.h;
    this.vy += dt * ((sumN * (gN[0] + gN[1] + gN[2] + gN[3]) / 4 - df) / P.m - P.g);
    this.dp += dt * (-Mp - (sumFx - gfx + drag) * hcg - drag * (P.aeroCpH - hcg) + dfF * P.a - dfR * P.b) / P.Iy;
    this.dr += dt * (Mr + (sumFy - gfy) * hcg) / P.Ix;
    this.y += dt * this.vy; this.pitch += dt * this.dp; this.roll += dt * this.dr;
  }
}
function brakeTo(w: number, d: number) { return w > d ? w - d : w < -d ? w + d : 0 }

// ---------- slipstream: call once per frame or at 60 Hz. O(n^2), n = 8
export function slipstream(cars: Car[]) {
  for (const c of cars) {
    let tow = 0, dirty = 0;
    for (const o of cars) if (o !== c && o.u > 15) {
      const f0 = Math.sin(o.yaw), f1 = Math.cos(o.yaw), dx = c.x - o.x, dz = c.z - o.z;
      const back = -(dx * f0 + dz * f1) - 5.4;         // gap nose-to-tail
      if (back < -1 || back > 80) continue;
      const lat = dx * f1 - dz * f0, wd = 1.0 + 0.045 * Math.max(0, back);
      const g = Math.exp(-(lat * lat) / (wd * wd)) * clamp(o.u / 40, 0, 1), d = Math.max(0, back);
      tow = Math.max(tow, 0.26 * Math.exp(-d / 32) * g);
      dirty = Math.max(dirty, 0.34 * Math.exp(-d / 23) * g);
    }
    c.tow += (tow - c.tow) * 0.15; c.dirty += (dirty - c.dirty) * 0.15;
  }
}

// ---------- collisions. Body box half extents
export const HX = 2.7, HY = 0.95;
/** Where and how hard the last resolved contact was. Overwritten by every contact(). */
export const lastContact = { x: 0, z: 0, nx: 0, nz: 0, impulse: 0 };
/** Impulse at world point (px,pz) with normal (nx,nz) pointing away from the obstacle, into car A. b = null => static wall. */
export function contact(a: Car, b: Car | null, px: number, pz: number, nx: number, nz: number, depth: number, e: number, mu: number) {
  const im = 1 / P.m, iI = 1 / P.Iz;
  const as = Math.sin(a.yaw), ac = Math.cos(a.yaw), arx = px - a.x, arz = pz - a.z;
  const bs = b ? Math.sin(b.yaw) : 0, bc = b ? Math.cos(b.yaw) : 0, brx = b ? px - b.x : 0, brz = b ? pz - b.z : 0;
  const rvx = as * a.u + ac * a.v + a.r * arz - (b ? bs * b.u + bc * b.v + b.r * brz : 0);
  const rvz = ac * a.u - as * a.v - a.r * arx - (b ? bc * b.u - bs * b.v - b.r * brx : 0), vn = rvx * nx + rvz * nz;
  const share = b ? 0.5 : 1; a.x += nx * depth * share; a.z += nz * depth * share; if (b) { b.x -= nx * depth * share; b.z -= nz * depth * share }
  lastContact.x = px; lastContact.z = pz; lastContact.nx = nx; lastContact.nz = nz; lastContact.impulse = 0;
  if (vn >= 0) return 0;
  const an = arz * nx - arx * nz, bn = brz * nx - brx * nz;      // torque about +Y of force (x,z) at arm R = Rz*x - Rx*z
  const Kn = im + an * an * iI + (b ? im + bn * bn * iI : 0);
  const jn = -(1 + (vn < -1 ? e : 0)) * vn / Kn;
  const tx = -nz, tz = nx, vt = rvx * tx + rvz * tz, at = arz * tx - arx * tz, bt = brz * tx - brx * tz;
  const Kt = im + at * at * iI + (b ? im + bt * bt * iI : 0);
  const jt = clamp(-vt / Kt, -mu * jn, mu * jn);
  const jx = jn * nx + jt * tx, jz = jn * nz + jt * tz;
  a.u += (as * jx + ac * jz) * im; a.v += (ac * jx - as * jz) * im; a.r += (arz * jx - arx * jz) * iI; a.hit = Math.max(a.hit, jn * im);
  if (b) { b.u -= (bs * jx + bc * jz) * im; b.v -= (bc * jx - bs * jz) * im; b.r -= (brz * jx - brx * jz) * iI; b.hit = Math.max(b.hit, jn * im) }
  lastContact.impulse = jn;
  return jn;
}
const WO = { d: 0, nx: 0, nz: 0 };
/** wall given as signed distance: depth>0 when the point is past the barrier; n points back to track */
export function collideWall(c: Car, wall: (x: number, z: number, out: { d: number; nx: number; nz: number }) => void) {
  const o = WO, s = Math.sin(c.yaw), q = Math.cos(c.yaw); let n = 0, X = 0, Z = 0, NX = 0, NZ = 0, D = 0;
  for (let k = 0; k < 4; k++) {
    const ex = k < 2 ? HX : -HX, ey = k & 1 ? HY : -HY;
    const px = c.x + s * ex + q * ey, pz = c.z + q * ex - s * ey; wall(px, pz, o);
    if (o.d > 0) { n += o.d; X += px * o.d; Z += pz * o.d; NX += o.nx * o.d; NZ += o.nz * o.d; D = Math.max(D, o.d) }
  }
  if (!n) return 0;
  const l = Math.hypot(NX, NZ) || 1;
  return contact(c, null, X / n, Z / n, NX / l, NZ / l, D, 0.12, 0.35);
}
let cpx = 0, cpz = 0, cpn = 0;
/** Adds the corners of c that lie inside o to the running contact point. */
function corners(c: Car, o: Car) {
  const s = Math.sin(c.yaw), k = Math.cos(c.yaw), S = Math.sin(o.yaw), K = Math.cos(o.yaw);
  for (let i = 0; i < 4; i++) {
    const e = i < 2 ? HX : -HX, f = i & 1 ? HY : -HY, X = c.x + s * e + k * f, Z = c.z + k * e - s * f, dx = X - o.x, dz = Z - o.z;
    if (Math.abs(dx * S + dz * K) <= HX + .02 && Math.abs(dx * K - dz * S) <= HY + .02) { cpx += X; cpz += Z; cpn++ }
  }
}
/** OBB SAT car-car */
export function collideCars(a: Car, b: Car) {
  const dx = a.x - b.x, dz = a.z - b.z; if (dx * dx + dz * dz > 34) return 0;
  const as = Math.sin(a.yaw), ac = Math.cos(a.yaw), bs = Math.sin(b.yaw), bc = Math.cos(b.yaw);
  let best = 1e9, nx = 0, nz = 0;
  for (let i = 0; i < 4; i++) {                                    // forward and left axis of each box
    const tx = i === 0 ? as : i === 1 ? ac : i === 2 ? bs : bc, tz = i === 0 ? ac : i === 1 ? -as : i === 2 ? bc : -bs;
    const d = dx * tx + dz * tz, o = HX * Math.abs(as * tx + ac * tz) + HY * Math.abs(ac * tx - as * tz) + HX * Math.abs(bs * tx + bc * tz) + HY * Math.abs(bc * tx - bs * tz) - Math.abs(d);
    if (o <= 0) return 0;
    if (o < best) { best = o; const g = d < 0 ? -1 : 1; nx = tx * g; nz = tz * g }
  }
  cpx = 0; cpz = 0; cpn = 0; corners(a, b); corners(b, a);          // contact point = mean of corners of each box inside the other
  if (!cpn) { cpx = (a.x + b.x) / 2; cpz = (a.z + b.z) / 2; cpn = 1 }
  return contact(a, b, cpx / cpn, cpz / cpn, nx, nz, best, 0.10, 0.25);
}
