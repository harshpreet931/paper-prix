// Camera rig: chase, T-cam, cockpit, trackside TV, the grid shot and the post-finish shot.
import { Euler, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { CameraMode, CarView, Track } from '../contracts';
import type { Ground } from '../sim';
import { carMatrix } from './blur';
import { Spring, clamp, mix, ramp, smoother, wobble, wrap } from './spring';

export interface CameraPose { pos: Vector3; quat: Quaternion; fov: number; near: number }
export const newPose = (): CameraPose => ({ pos: new Vector3(), quat: new Quaternion(), fov: 58, near: 0.3 });

export interface CameraRigOptions {
  camera: PerspectiveCamera; track: Track; ground: Ground;
  /** From WorldHandle.cameraTowers. Without them the rig places its own positions around the lap. */
  towers?: { pos: Vector3; s: number; see?: Uint8Array }[];
  reducedMotion?: boolean;
  /** Called on every hard cut. Wire it to pipeline.cut(). */
  onCut?: () => void;
}
export interface CameraRig {
  readonly mode: CameraMode; readonly shot: 'none' | 'grid' | 'finish';
  /** Same-family changes cut, as on television. `blend` seconds > 0 glides instead. */
  setMode(m: CameraMode, blend?: number): void;
  /** Chase -> T-cam -> cockpit -> TV. */
  cycle(): CameraMode;
  /** Call once per rendered frame, after the race has produced its views. */
  update(dt: number, player: CarView): void;
  /** Settle instantly on the current mode (after a reset or a new race). */
  snap(player: CarView): void;
  /** The pose the reveal lands on. Identical to the first frame of the grid shot. */
  landing(player: CarView, out: CameraPose): CameraPose;
  /** Low arc round the car that ends exactly in the chase camera. Starts at the landing pose with zero velocity. */
  startGrid(seconds?: number): void;
  /** Leave the grid shot early (first throttle, lights out): glides to the driving camera. */
  endGrid(blend?: number): void;
  /** After the flag: crane up behind the car, then trackside cameras. */
  startFinish(player: CarView): void;
  reducedMotion: boolean;
}

const UP = new Vector3(0, 1, 0), D2R = Math.PI / 180;
const _m = new Matrix4(), _a = new Vector3(), _b = new Vector3(), _c = new Vector3(), _q = new Quaternion(), _q2 = new Quaternion(), _e = new Euler();
/** Orient a camera at `pos` toward `at` with a roll. */
function aim(pos: Vector3, at: Vector3, roll: number, out: Quaternion) {
  out.setFromRotationMatrix(_m.lookAt(pos, at, UP)); if (roll) out.multiply(_q.setFromAxisAngle(_c.set(0, 0, 1), roll)); return out;
}
/** Car faces +Z, a camera looks down -Z. */
const TURN = new Quaternion(0, 1, 0, 0);

export function createCameraRig(o: CameraRigOptions): CameraRig {
  const { camera, track, ground } = o;
  const gs = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0, grip: 1 }, wh = { d: 0, nx: 0, nz: 0 }, loc = { i: 0, s: 0, n: 0, heading: 0 };
  let mode: CameraMode = 'chase', shot: 'none' | 'grid' | 'finish' = 'none', time = 0, reduced = o.reducedMotion ?? false;
  let camHint = -1, carHint = -1;

  // ---- shared car reading
  const heave = new Spring(), camYaw = new Spring(), slope = new Spring(), fov = new Spring(58), push = new Spring(), lean = new Spring();
  const load = new Spring(), pitchLow = new Spring(), look = new Spring();
  let unwrapped = 0, lastYaw = 0, first = true, jolt = 0;
  const pose = newPose(), from = newPose(), fromLocal = newPose(), out = newPose(), chase = newPose();
  let blendT = 0, blendLen = 0;

  /** Keep a point above the ground and inside the barriers. */
  function keepClear(p: Vector3, minH: number) {
    if (camHint < 0) camHint = carHint;
    ground.wall(p.x, p.z, camHint, wh);
    const over = wh.d + 0.45; if (over > 0) { p.x += wh.nx * over; p.z += wh.nz * over; }
    camHint = ground.sample(p.x, p.z, camHint, gs);
    // smooth maximum: never pops when the ground starts to push
    const gap = p.y - gs.h - minH, s = 0.25; p.y = gs.h + minH + (gap > s ? gap : gap < -s ? 0 : (gap + s) * (gap + s) / (4 * s));
  }
  function shake(v: CarView, p: Vector3, scale: number) {
    if (reduced) return;
    const k = v.speed * 3.6, a = 0.0040 * scale * clamp(ramp(k, 200, 330) * (0.35 + jolt) + (k > 40 ? jolt * 0.6 : 0), 0, 1);
    if (a <= 0) return;
    p.x += a * wobble(time * 61, 1.3) * 0.6; p.z += a * wobble(time * 53, 4.1) * 0.6; p.y += a * wobble(time * 71, 2.7);
  }
  function read(v: CarView, dt: number) {
    carHint = ground.locate(v.pos.x, v.pos.z, carHint, loc);
    unwrapped += wrap(v.yaw - lastYaw); lastYaw = v.yaw;
    let sum = 0; for (let i = 0; i < 4; i++) sum += v.wheelLoad[i];
    if (first) { heave.set(v.pos.y); camYaw.set(unwrapped); slope.set(v.pitch); fov.set(58); push.set(0); lean.set(0); load.set(sum); pitchLow.set(v.pitch); look.set(0); jolt = 0; first = false; return; }
    const hp = Math.abs(sum - load.to(sum, 9, dt)) / 9000 + v.hit * 0.5;
    jolt = Math.max(clamp(hp, 0, 1), jolt * Math.exp(-dt * 9));
    // The camera looks where the car goes, not only where it points: a slide shows its flank.
    const drift = v.speed > 6 ? clamp(wrap(Math.atan2(v.vx, v.vz) - v.yaw), -0.5, 0.5) * 0.45 * ramp(v.speed, 6, 16) : 0;
    camYaw.to(unwrapped + drift, 8, dt);
    heave.to(v.pos.y, 13, dt, true); slope.to(v.pitch, 5, dt); pitchLow.to(v.pitch, 2.2, dt);
    push.to(clamp(v.longG, -5, 2.5), 5, dt); lean.to(clamp(v.latG, -5, 5), 4, dt);
    const k = v.speed * 3.6;
    fov.to(reduced ? 62 : 58 + 12 * ramp(k, 90, 320), 3, dt);
    // apex look: heading of the road about 0.9 s ahead
    const j = (loc.i + Math.round(clamp(v.speed * 0.9, 12, 70) / track.ds)) % track.n;
    look.to(clamp(wrap(Math.atan2(track.tx[j], track.tz[j]) - loc.heading) * 0.35, -6 * D2R, 6 * D2R) * ramp(v.speed, 8, 25), 3.5, dt);
  }

  /** On upright screens the vertical angle opens up, or the car would not fit across. */
  const fit = (deg: number) => camera.aspect >= 1.2 ? deg : Math.min(Math.max(deg, 84), 2 * Math.atan(Math.tan(deg * D2R / 2) * Math.pow(1.2 / camera.aspect, 0.6)) / D2R);

  function solveChase(v: CarView, out: CameraPose) {
    // Lateral lag is limited to 0.5 m at 5.4 m, softly.
    const lim = 0.5 / 5.4, yaw = unwrapped + lim * Math.tanh((camYaw.x - unwrapped) / lim), sn = Math.sin(yaw), cs = Math.cos(yaw), y = heave.x;
    const back = 5.4 + clamp(push.x, -4, 2) * 0.07, tilt = Math.tan(clamp(slope.x, -0.3, 0.3));                      // pitch + = nose down
    out.pos.set(v.pos.x - sn * back, y + 1.75 + tilt * back * 0.85, v.pos.z - cs * back);
    keepClear(out.pos, 0.55); shake(v, out.pos, 1);
    _a.set(v.pos.x + sn * 7, y + 0.72 - tilt * 7 * 0.85, v.pos.z + cs * 7);
    aim(out.pos, _a, reduced ? 0 : clamp(lean.x * 0.0022, -0.011, 0.011) + v.roll * 0.25, out.quat);
    out.fov = fit(fov.x); out.near = 0.3;
  }
  function solveTcam(v: CarView, out: CameraPose) {
    carMatrix(v, _m); out.quat.setFromRotationMatrix(_m); out.pos.set(0, 1.08, -0.34).applyMatrix4(_m); shake(v, out.pos, 1);
    out.quat.multiply(TURN).multiply(_q.setFromAxisAngle(_c.set(1, 0, 0), -4 * D2R)); out.fov = fit(72); out.near = 0.08;
  }
  function solveCockpit(v: CarView, out: CameraPose) {
    carMatrix(v, _m); out.pos.set(0, 0.73, 0.15).applyMatrix4(_m); shake(v, out.pos, 0.8);
    // 60 % of the fast pitch and of the roll is taken out, as a driver's neck does. Slow pitch (the hill itself) stays.
    const pitch = mix(pitchLow.x, v.pitch, 0.4), roll = v.roll * 0.4;
    out.quat.setFromEuler(_e.set(pitch, v.yaw + look.x, roll, 'YXZ')).multiply(TURN).multiply(_q.setFromAxisAngle(_c.set(1, 0, 0), -1.5 * D2R));
    out.fov = fit(74); out.near = 0.08;
  }

  // ---- television
  const towers = (o.towers?.length ? o.towers.map(t => ({ pos: t.pos.clone(), s: t.s, see: t.see as Uint8Array | undefined })) : autoTowers(track, ground).map(t => ({ ...t, see: undefined as Uint8Array | undefined }))).sort((a, b) => a.s - b.s);
  const ONBOARD = -2; let tower = -1, held = 0; const tvX = new Spring(), tvY = new Spring(), tvZ = new Spring(), zoom = new Spring(30);
  const ahead = (s: number, t: number) => { let d = (t - s) % track.length; if (d < -track.length / 2) d += track.length; if (d > track.length / 2) d -= track.length; return d; };
  const sees = (i: number, s: number) => { const m = towers[i].see; return !m || m[Math.floor(((s % track.length) + track.length) % track.length / 8) % m.length] === 1; };
  let blind = 0;
  function pickTower(v: CarView) {
    // the closest tower still ahead by at least a little that will hold the car in view for a second; -1 when houses or trees hide it from all
    let best = -1, score = Infinity;
    for (let i = 0; i < towers.length; i++) { if (!sees(i, loc.s) || !sees(i, loc.s + v.speed * .5) || !sees(i, loc.s + v.speed)) continue; const d = ahead(loc.s, towers[i].s), c = d > 25 ? d : 400 + Math.abs(d); if (c < score) { score = c; best = i; } }
    return best;
  }
  function solveTv(v: CarView, dt: number, out: CameraPose) {
    held += dt; blind = tower >= 0 && !sees(tower, loc.s) ? blind + dt : 0;
    if (tower === ONBOARD && held < 2.5) { solveTcam(v, out); return; }
    // Aim up to 0.25 s ahead, but never so far that the long lens loses the car: that leaves it nose room.
    const far = tower >= 0 ? towers[tower].pos.distanceTo(v.pos) : 60, lead = Math.min(0.25, 0.6 * Math.tan(zoom.x * D2R / 2) * far / Math.max(1, v.speed));
    _a.set(v.pos.x + v.vx * lead, v.pos.y + 0.5, v.pos.z + v.vz * lead);
    let cut = tower < 0 || blind > .12;
    if (!cut && held > 1.6) {
      const t = towers[tower], next = towers[(tower + 1) % towers.length], past = -ahead(loc.s, t.s), gap = Math.max(60, ahead(t.s, next.s));
      if (past > Math.min(130, gap * 0.45) || past < -Math.max(420, gap * 1.6)) cut = true;
    }
    if (cut) { let n = pickTower(v); if (n < 0) n = tower >= 0 && blind <= .12 ? tower : ONBOARD; if (n !== tower) { tower = n; held = 0; o.onCut?.(); } }
    if (tower === ONBOARD) { solveTcam(v, out); return; }                      // the director goes onboard
    const t = towers[tower];
    if (held === 0) { tvX.set(_a.x); tvY.set(_a.y); tvZ.set(_a.z); }
    // Operator: follows position tightly with a trace of lag, plus slow hand noise.
    tvX.to(_a.x, 9, dt, true); tvY.to(_a.y, 9, dt, true); tvZ.to(_a.z, 9, dt, true);
    out.pos.copy(t.pos); const dist = Math.max(4, t.pos.distanceTo(_a));
    _b.set(tvX.x, tvY.x, tvZ.x);
    if (!reduced) { const a = dist * 0.0032; _b.x += wobble(time * 1.7, 0.4) * a; _b.z += wobble(time * 1.9, 3.3) * a; _b.y += wobble(time * 1.4, 5.2) * a * 0.7; }
    const want = clamp(2 * Math.atan(4.6 / dist) / D2R, 4.5, 48);
    if (held === 0) zoom.set(want); else zoom.to(want, 2.6, dt);
    aim(out.pos, _b, 0, out.quat); out.fov = clamp(zoom.x, 4.5, 48); out.near = 0.3;
  }

  // ---- grid shot and landing pose. Car-local spherical path: azimuth 0 = straight behind, + = round the right flank.
  let gridT = 0, gridLen = 4.2;
  function solveGrid(v: CarView, k: number, out: CameraPose) {
    const e = smoother(k), arc = Math.sin(Math.PI * e); // zero velocity at both ends because e has none
    solveChase(v, chase);
    // landing framing (e = 0): behind and right of the car, looking a few degrees left, so the car sits lower left and the kerb runs to upper right
    const wide = ramp(camera.aspect, 0.45, 1.3);                                                                   // upright screens: car in the middle, orbit further out
    const az = mix(0.235 * wide, 0, e) + arc * 1.18, r = mix(6.9, 5.4, e) - arc * mix(-1.4, 0.75, wide), h = mix(1.50, 1.75, e) - arc * 0.70, ay = mix(0.78, 0.72, e) - arc * 0.22, turn = 1 - (1 - arc) * (1 - arc), reach = 7 - turn * 7.2;   // the aim comes round to the car before the camera does
    const sn = Math.sin(v.yaw), cs = Math.cos(v.yaw), lx = -Math.sin(az) * r, lz = -Math.cos(az) * r;                 // car-local, x = left
    out.pos.set(v.pos.x + cs * lx + sn * lz, v.pos.y + h, v.pos.z - sn * lx + cs * lz);
    const hint = camHint; keepClear(out.pos, 0.42); camHint = hint;
    const ax = mix(-wide, 0, e) * (1 - turn);
    _a.set(v.pos.x + cs * ax + sn * reach, v.pos.y + ay, v.pos.z - sn * ax + cs * reach);
    aim(out.pos, _a, 0, out.quat); out.fov = fit(mix(44, 58, e) - arc * 8); out.near = 0.3;
    const settle = ramp(e, 0.45, 1);                                                                                 // arrive exactly in the chase solution (slope, bank)
    if (settle > 0) { out.pos.lerp(chase.pos, settle); out.quat.slerp(chase.quat, settle); out.fov = mix(out.fov, chase.fov, settle); }
  }

  // ---- finish: crane up and back from the chase camera, then trackside
  let finT = 0;
  function solveFinish(v: CarView, dt: number, out: CameraPose) {
    finT += dt; const len = 3.2;
    if (finT >= len) { if (tower < 0 || finT - dt < len) { tower = -1; } solveTv(v, dt, out); return; }
    const e = smoother(finT / len * 0.5) * 2;                                       // starts from rest relative to the car, cuts while still moving
    solveChase(v, out); const sn = Math.sin(v.yaw), cs = Math.cos(v.yaw);
    out.pos.x += -sn * 9 * e - cs * 3.5 * e; out.pos.z += -cs * 9 * e + sn * 3.5 * e; out.pos.y += 5.2 * e; keepClear(out.pos, 0.6);
    _a.set(v.pos.x + sn * mix(7, 1.5, e), v.pos.y + 0.72, v.pos.z + cs * mix(7, 1.5, e)); aim(out.pos, _a, 0, _q2); out.quat.slerp(_q2, clamp(e * 3, 0, 1)); out.fov = mix(out.fov, 40, e);
  }

  function solve(v: CarView, dt: number, out: CameraPose) {
    if (shot === 'grid') { gridT += dt; solveGrid(v, gridT / gridLen, out); if (gridT >= gridLen) shot = 'none'; else return; }
    if (shot === 'finish') { solveFinish(v, dt, out); return; }
    if (mode === 'chase') solveChase(v, out); else if (mode === 'tcam') solveTcam(v, out); else if (mode === 'cockpit') solveCockpit(v, out); else solveTv(v, dt, out);
  }
  function apply(p: CameraPose) {
    camera.position.copy(p.pos); camera.quaternion.copy(p.quat);
    if (camera.fov !== p.fov || camera.near !== p.near || camera.far !== 4000) { camera.fov = p.fov; camera.near = p.near; camera.far = 4000; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
  }
  /** Remember the current camera relative to the car, so a blend moves with it. */
  function hold(v: CarView, seconds: number) {
    _q2.setFromAxisAngle(UP, v.yaw).invert(); from.pos.copy(camera.position); from.quat.copy(camera.quaternion);
    fromLocal.pos.copy(from.pos).sub(v.pos).applyQuaternion(_q2); fromLocal.quat.copy(_q2).multiply(from.quat); fromLocal.fov = camera.fov; fromLocal.near = camera.near;
    blendT = 0; blendLen = seconds;
  }
  let pending = 0, last: CarView | null = null;

  const rig: CameraRig = {
    get mode() { return mode; }, get shot() { return shot; },
    get reducedMotion() { return reduced; }, set reducedMotion(b) { reduced = b; },
    setMode(m, blend = 0) {
      if (m === mode && shot === 'none') return;
      mode = m; shot = 'none'; tower = -1; camHint = -1;                                   // a hint left behind on another part of the lap would drag the camera there pending = blend; blendLen = 0;
      if (!blend) o.onCut?.();
    },
    cycle() { const list: CameraMode[] = ['chase', 'tcam', 'cockpit', 'tv']; rig.setMode(list[(list.indexOf(mode) + 1) % 4]); return mode; },
    update(dt, v) {
      dt = clamp(dt, 0, 0.1); time += dt; last = v;
      if (!first && Math.hypot(v.pos.x - lx, v.pos.z - lz) > 15) { first = true; tower = -1; o.onCut?.(); }                // the car was put back on the track
      lx = v.pos.x; lz = v.pos.z;
      read(v, dt);
      if (pending > 0) { hold(v, pending); pending = 0; }
      solve(v, dt, pose);
      if (blendLen > 0) {
        blendT += dt; const e = smoother(blendT / blendLen);
        _q2.setFromAxisAngle(UP, v.yaw); out.pos.copy(fromLocal.pos).applyQuaternion(_q2).add(v.pos); out.quat.copy(_q2).multiply(fromLocal.quat);
        out.pos.lerp(pose.pos, e); out.quat.slerp(pose.quat, e); out.fov = mix(fromLocal.fov, pose.fov, e); out.near = Math.min(fromLocal.near, pose.near);
        if (blendT >= blendLen) blendLen = 0; apply(out);
      } else apply(pose);
    },
    snap(v) { first = true; tower = -1; shot = 'none'; blendLen = pending = 0; camHint = carHint = -1; lx = v.pos.x; lz = v.pos.z; read(v, 0); solve(v, 0, pose); apply(pose); o.onCut?.(); },
    landing(v, p) { first = true; carHint = -1; camHint = -1; read(v, 0); lx = v.pos.x; lz = v.pos.z; solveGrid(v, 0, p); return p; },
    startGrid(seconds = 4.2) { shot = 'grid'; mode = 'chase'; gridT = 0; gridLen = reduced ? 0.001 : seconds; blendLen = pending = 0; },
    endGrid(blend = 0.7) { if (shot !== 'grid') return; shot = 'none'; if (last) hold(last, blend); },
    startFinish(v) { if (shot === 'finish') return; if (mode !== 'chase') { o.onCut?.(); } finT = reduced ? 99 : 0; tower = -1; shot = 'finish'; mode = 'tv'; blendLen = pending = 0; last = v; },
  };
  let lx = 0, lz = 0;
  return rig;
}

function autoTowers(track: Track, ground: Ground) {
  const n = Math.max(6, Math.round(track.length / 300)), list: { pos: Vector3; s: number }[] = [], p = { x: 0, y: 0, z: 0, yaw: 0 }, gs = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0, grip: 1 };
  for (let i = 0; i < n; i++) {
    const s = (i + 0.5) / n * track.length, j = Math.floor(s / track.ds) % track.n;
    let k = 0; for (let a = -12; a <= 12; a++) k += track.k[(j + a + track.n) % track.n];
    const sideR = Math.abs(k) > 1e-3 ? (k > 0 ? -1 : 1) : (i & 1 ? 1 : -1);              // outside of the bend, otherwise alternate
    const wall = sideR > 0 ? ground.surface.wallR[j] : ground.surface.wallL[j], off = Math.max(track.halfW[j] + 8, Math.min(track.halfW[j] + 15, wall + 2));
    ground.place(s, sideR * off, p); ground.sample(p.x, p.z, j, gs);
    list.push({ pos: new Vector3(p.x, Math.max(gs.h, p.y) + 3.2 + (i * 37 % 5) * 0.55, p.z), s });
  }
  return list;
}
