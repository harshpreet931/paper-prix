// Physics check: draws exactly the surface the cars drive on, coloured by grip, with block cars posed from CarView only.
// ?track=pinewood|eight|circuit &t=seconds to skip &cam=chase|wheel|top|bridge &drive=1 (arrow keys) &laps=
import * as THREE from 'three';
import { createRace, type Race } from '../src/race/index';
import { groundOf, P, Surf, type DriverInput } from '../src/sim/index';
import { buildPreset } from '../src/track/index';
import { circuit, eight, follower } from '../tests/sim.fixture';

const q = new URLSearchParams(location.search), name = q.get('track') ?? 'pinewood', cam = q.get('cam') ?? 'chase';
const track = name === 'eight' ? eight() : name === 'circuit' ? circuit() : buildPreset(name as 'pinewood'), g = groundOf(track), S = g.surface;
const R = new THREE.WebGLRenderer({ antialias: true }); R.setSize(innerWidth, innerHeight); document.body.append(R.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color('#cfd6d8'); const C = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 4000);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a80, 1.4)); const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(0.5, 0.35, 0.3); scene.add(sun);
const COL: Record<number, THREE.Color> = { [Surf.Asphalt]: new THREE.Color('#4a4c4f'), [Surf.Kerb]: new THREE.Color('#c4161c'), [Surf.Grass]: new THREE.Color('#5c7a3c'), [Surf.Gravel]: new THREE.Color('#b39a6b'), [Surf.Paint]: new THREE.Color('#f0f0ea') };
{ // cross-sections every metre, dense at the kerbs, normals from sample()
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [], M = 56, NS = Math.round(track.length), at = { x: 0, y: 0, z: 0, yaw: 0 }, o = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0, grip: 1 };
  const wl: number[] = [];
  for (let i = 0; i <= NS; i++) { const s = (i / NS) * track.length % track.length, w = S.halfW(s), L = S.wallAt(s, -1), r = S.wallAt(s, 1);
    for (let j = 0; j < M; j++) { const e = (side: 1 | -1, W: number, k: number) => side * (k < 11 ? w - 0.2 + k * 0.14 : w + 1.34 + (W - w - 1.34) * (k - 10) / 7);
      const n = j < 18 ? e(-1, L, 17 - j) : j >= M - 18 ? e(1, r, j - (M - 18)) : -w + 0.2 + (2 * w - 0.4) * (j - 17) / (M - 35); g.place(s, n, at); g.sample(at.x, at.z, Math.min(track.n - 1, Math.floor(s / track.ds)), o); pos.push(at.x, at.y, at.z); nor.push(o.nx, o.ny, o.nz); let c = COL[S.surf(s, n)]; if (c === COL[Surf.Kerb] && Math.floor(s / 2) % 2) c = COL[Surf.Paint]; col.push(c.r, c.g, c.b);
      if (i < NS && j < M - 1) { const a = i * M + j; idx.push(a, a + 1, a + M, a + 1, a + M + 1, a + M); } if (j === 0 || j === M - 1) wl.push(at.x, at.y, at.z, at.x, at.y + 0.9, at.z); } }
  const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); G.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); G.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); G.setIndex(idx); scene.add(new THREE.Mesh(G, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide })));
  const wi: number[] = []; for (let i = 0; i < NS; i++) for (const k of [0, 2]) { const a = i * 4 + k; wi.push(a, a + 1, a + 4, a + 1, a + 5, a + 4); } const W = new THREE.BufferGeometry(); W.setAttribute('position', new THREE.Float32BufferAttribute(wl, 3)); W.setIndex(wi); W.computeVertexNormals(); scene.add(new THREE.Mesh(W, new THREE.MeshStandardMaterial({ color: '#d8dadb', side: THREE.DoubleSide })));
}
const race: Race = createRace(track, { laps: +(q.get('laps') ?? 3), rivals: 7, pace: 'pro', seed: 4 }, i => follower(track, i, 0.74 + 0.012 * i, i % 2 ? -2 : 2)); race.autopilot = !q.has('drive');
const carG = race.state.map((s, i) => { const root = new THREE.Group(); root.rotation.order = 'YXZ'; const body = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: i ? s.colour : '#f4f4f0' }); const b = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 4.6), m), f = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.06, 0.5), m), t = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.7, 0.35), m); b.position.set(0, 0.37, 0); f.position.set(0, 0.1, 2.35); t.position.set(0, 0.7, -2.2); body.add(b, f, t); root.add(body); const ws = [0, 1, 2, 3].map(k => { const p = new THREE.Group(), w = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.34, 20).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#17181a' })); p.position.set((k & 1 ? -1 : 1) * (k < 2 ? P.tf : P.tr), 0.33, k < 2 ? 1.7 : -1.7); p.add(w); w.add(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.5, 0.05), new THREE.MeshStandardMaterial({ color: '#ffd400' }))); root.add(p); return { p, w }; }); scene.add(root); return { root, body, ws }; });
const K = new Set<string>(); addEventListener('keydown', e => { K.add(e.key); if (e.key === 'r') race.resetCar(0); }); addEventListener('keyup', e => K.delete(e.key));
const inp: DriverInput = { throttle: 0, brake: 0, steer: 0, device: 'keys', shift: 0 }, log: string[] = [];
const step = (dt: number) => { inp.throttle = K.has('ArrowUp') ? 1 : 0; inp.brake = K.has('ArrowDown') ? 1 : 0; inp.steer = (K.has('ArrowLeft') ? 1 : 0) - (K.has('ArrowRight') ? 1 : 0); race.step(dt, inp); for (const e of race.events) if (e.t !== 'sector' && e.t !== 'hit') log.push(JSON.stringify(e).slice(0, 90)); race.events.length = 0; };
race.start(); for (let t = +(q.get('t') ?? 0); t > 0; t -= 1 / 60) step(1 / 60);
const info = document.getElementById('i')!, cx = (document.getElementById('s') as HTMLCanvasElement).getContext('2d')!;
let last = performance.now(), ms = 0; const freeze = q.has('freeze');
function frame(now: number) {
  requestAnimationFrame(frame); const a = performance.now(); if (!freeze) step((now - last) / 1000); last = now; ms += (performance.now() - a - ms) * 0.05;
  race.views.forEach((v, i) => { const c = carG[i]; c.root.position.copy(v.pos); c.root.rotation.set(v.pitch, v.yaw, v.roll); let m = 0; for (let k = 0; k < 4; k++) m += v.wheelY[k] / 4; c.body.position.y = -m; for (let k = 0; k < 4; k++) { c.ws[k].p.position.y = 0.33 + v.wheelY[k] - m; if (k < 2) c.ws[k].p.rotation.y = v.steer; c.ws[k].w.rotation.x = v.wheelAngle[k]; } });
  const id = +(q.get('car') ?? 0), v = race.views[id], f = new THREE.Vector3(Math.sin(v.yaw), 0, Math.cos(v.yaw)), up = new THREE.Vector3(0, 1, 0);
  if (cam === 'top') { C.position.set(0, 1500, 1); C.lookAt(0, 0, 0); } else if (cam === 'bridge') { const b = track.bridges[0], p = new THREE.Vector3(track.x[b.under], track.y[b.under], track.z[b.under]), j = (b.under + track.n - 28) % track.n; C.position.set(track.x[j] + 9, track.y[j] + 5, track.z[j] + 9); C.lookAt(p.add(new THREE.Vector3(0, 3, 0))); }
  else if (cam === 'wheel') { C.position.copy(v.pos).addScaledVector(f, 4.2).add(new THREE.Vector3(f.z, 0, -f.x).multiplyScalar(2.6)).addScaledVector(up, 0.7); C.lookAt(v.pos.clone().addScaledVector(up, 0.3)); } else { C.position.copy(v.pos).addScaledVector(f, -8).addScaledVector(up, 2.6); C.lookAt(v.pos.clone().addScaledVector(f, 8).addScaledVector(up, 0.8)); }
  const s = race.state[id]; info.textContent = `${race.phase} ${race.time.toFixed(2)}  P${s.pos} lap ${s.lap} gap ${s.gap.toFixed(3)}  ${(v.speed * 3.6).toFixed(0)} km/h g${v.gear} ${v.rpm.toFixed(0)}\npitch ${v.pitch.toFixed(3)} roll ${v.roll.toFixed(3)}  latG ${v.latG.toFixed(2)} longG ${v.longG.toFixed(2)} tow ${v.tow.toFixed(2)}\nsim ${ms.toFixed(2)} ms\n` + race.order().map(i => race.state[i].code + ' +' + race.state[i].gap.toFixed(2)).join('  ') + '\n' + log.slice(-4).join('\n');
  cx.clearRect(0, 0, 460, 150); const l = race.locs[id], h0 = S.height(l.s, 0); for (let x = 0; x < 460; x++) { const n = (x - 230) / 9, y = 90 - (S.height(l.s, n) - h0) * 90; cx.fillStyle = '#' + COL[S.surf(l.s, n)].getHexString(); cx.fillRect(x, y, 1, 150 - y); } cx.fillStyle = '#26282c'; for (const d of [-1, 1] as const) cx.fillRect(230 + d * S.wallAt(l.s, d) * 9, 20, 2, 80); cx.fillStyle = '#d7141a'; cx.fillRect(230 + l.n * 9 - 8, 60, 16, 5);
  R.render(scene, C);
}
requestAnimationFrame(frame); Object.assign(window, { race });
