# Paper Prix: architecture

Draw a closed loop in pencil. The line becomes a real circuit. Race it against seven rivals in a realistic open-wheel car.
This is the working plan the agents built from. The research briefs it mentions are not in the repo. `src/contracts.ts` overrides everything.

## The bar

The one shot that matters is the uncut move from pencil line to asphalt to starting grid. Everything else must be good enough that nobody laughs at it once they are driving: weighty car, rivals that fight, a world that looks photographed.
Realistic, not arcade: no force is ever faked, for the player or for rivals.

## Settled conflicts

| Topic | Decision |
|---|---|
| Scale | Base 1 sheet unit = 1.75 m, sheet 1600x1000 units (1000x1600 portrait). If the fitted loop is outside 2.0-6.5 km, change `sheet.mPerUnit` to bring it inside. Never reject for length. Because `sheet` is stored on the track, the drawn line and the 3D road always coincide. Do not use the turning-based length formula. |
| Too little ink | Only strokes under 150 CSS px or 8 points are refused: "Draw a bigger loop." |
| Crossings | Up to 2 clean crossings become bridges; others are untangled. Never reject. |
| Road | 14 m wide, 15 m on the grid. |
| Yaw | Physics convention: yaw 0 faces +Z, positive steer is left. The AI prototype and the car prototype differ; convert them at the boundary (rendering brief's car faces -Z). |
| Pace names | Club (default, player starts P5), Pro and Ace (player starts last). The numbers live in `src/ai/people.ts`; slower rivals brake earlier, corner slower and make more mistakes. |
| Difficulty | Never changes grip, power or drag. No rubber-banding. |
| URL | `#t=<code>&g=<ghost>&ms=<lap ms>&n=<name>`. Codec from track-ai brief A6. Everything after `#` is untrusted input. |
| Reveal | Design brief section 6B timings (5.2 s, no cuts), using `src/render/reveal.ts`. |
| Default light | Golden hour. Noon and Overcast also ship. No dusk. |
| Paper scan | CUT by the owner on 2026-12-22. Drawing happens on the website only. No photo upload, camera or scan UI, code or copy anywhere, whatever the briefs say. Integrator: remove any that landed (`scanPhoto`, "Use a photo", its tests). Put the effort into how the on-screen pencil feels. |
| Physics rate | 480 Hz on the main thread. |
| Words | Never F1, Formula 1, Grand Prix, FIA, or a real team, driver, sponsor or circuit name, in UI, code-visible text or metadata. |

## Data flow

```
pointer -> Vec2[] (sheet units) -> track worker -> Track (typed arrays, lines filled by practice laps)
Track -> Ground (analytic height, normal, surface) -> Car.step 480 Hz -> Race -> CarView[] (interpolated)
CarView[] -> car models, world, effects, cameras, audio; Race state + events -> HUD
```

## Ownership. Write only inside your own paths

| Owner | Paths | Public exports |
|---|---|---|
| sim | `src/sim/**`, `src/race/**` | `createGround(track): Ground`, `Car`, `createRace(track, opts, makeDriver): Race` |
| track | `src/track/**` | `buildFromStroke(points, opts): BuildResult`, `decodeTrack(code, name?): Track`, `locate(track, x, z, hint, out)`, `trackClient` (worker wrapper, async), `PRESETS`, `encodeGhost/decodeGhost` |
| ai | `src/ai/**` | `prepareLines(track, ground)`, `createDriver(track, carIndex, opts): Driver` |
| car | `src/car/**` | `createCarModel(opts): CarModel` |
| world | `src/world/**` | `createWorld(track, env, quality): WorldHandle`, `createEnv(renderer, scene, tod, track): Env` |
| render | `src/render/**` | `createPipeline(canvas, quality): RenderPipeline`, `createCameraRig(...)`, `createEffects(...)` (skids, smoke, sparks), `createReveal(...)`, quality governor |
| audio | `src/audio/**` | `createAudio(): AudioEngine` |
| sheet | `src/ui/sheet/**`, `src/styles/tokens.css`, `src/styles/base.css`, `public/fonts/**` | `createSheet(root, cb): Sheet` (drawing, circuits rail, settings strip) |
| hud | `src/ui/hud/**`, `src/input/**` | `createHud`, `createPause`, `createResults`, `renderShareCard`, `createInput(): Input` (keyboard, gamepad, touch) |
| integrator | `src/main.ts`, `src/app/**`, `index.html`, `src/contracts.ts` | wiring, game loop, state machine |

`src/render/reveal.ts` is shared and already written. Anyone may import types from anywhere. Tests go in `tests/<owner>.*.test.ts`. Visual test pages go in `dev/<owner>.html` with their script beside it.

### Interfaces between owners that are not in contracts.ts

```ts
// sim
interface Ground { sample(x, z, hint, out): number; wall(x, z, hint, out: {d, nx, nz}): void }   // hint keeps cars on the right bridge deck
interface Driver { update(self: Car, race: Race, dt: number): DriverInput }                       // called at 120 Hz
interface Race { phase; time; cars: Car[]; state: CarRace[]; views: CarView[]; events: RaceEvent[];
  start(): void; step(frameDt: number, playerInput: DriverInput): void;                            // fixed-step inside; fills views and appends events (consumer drains)
  resetCar(id): void; recording(id): PathSample[]; bestLapPath(id): PathSample[]; order(): number[] }
// ai
interface DriverOpts { pace: Pace; personality: string; seed: number }
// audio
interface AudioEngine { resume(): Promise<void>; setMuted(b): void; frame(f: FrameCtx, mode: CameraMode): void; race(e: RaceEvent): void;
  ui(cue: 'corner' | 'close' | 'race' | 'lamp' | 'best'): void; pencil(speedPxPerMs: number, down: boolean): void; setRunning(b): void }
// hud
interface Input { read(dt): DriverInput; onAction(cb: (a: 'camera' | 'reset' | 'pause' | 'hud' | 'mute' | 'confirm' | 'back') => void): void; dispose(): void }
```

## Engineering rules

- TypeScript strict, no framework, no new dependencies. Plain DOM and CSS for the interface.
- No per-frame allocation in sim, AI, render or HUD loops. Dispose every GPU resource when a track is replaced.
- Track building, sim and AI are pure and deterministic: no DOM, no `Math.random`, no `Date`. They must run in Node for tests.
- All world-space static geometry carries `aS` and uses `applyReveal`; shadow casters also use `revealDepth`.
- Budgets on High: 450 draw calls and 2.0M triangles including shadows; 6 ms GPU at 1080p on an M4 Pro. Sim plus AI under 1.5 ms per frame.
- First ink within 1 s: `src/ui/sheet` must not import three.js. The 3D bundle loads in the background.
- The page ships no external requests: fonts and assets are local.
