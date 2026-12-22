<div align="center">

<a href="https://paperprix.harshpreet.com"><img src="docs/media/paper-prix.webp" width="100%" alt="A pencil line loops across paper, rises into a real circuit in the mountains, and open-wheel cars race on it."></a>

# Paper Prix

### Draw a track. Then race it.

One pencil loop becomes a 3D circuit, with seven rivals waiting on the grid.<br>
Free, in your browser, nothing to install.

## [▶ Play it now](https://paperprix.harshpreet.com)

</div>

<br>

> [!NOTE]
> **There are no 3D models, texture images or sound files in this repo.** The car, the trees, the crowd, the mountains and the engine note are all made by code when you press Race. The only assets are two fonts and the icons.

## How it goes

| 1. Draw | 2. Watch it rise | 3. Race |
|:---:|:---:|:---:|
| ![A pencil circuit on graph paper, with corners numbered](docs/media/1-draw.jpg) | ![The same line, half pencil and half real landscape](docs/media/2-rise.jpg) | ![Racing in a pack at 338 km/h](docs/media/3-race.jpg) |
| Any loop works. If your line crosses itself, you get a bridge. | The camera goes from paper to starting grid without a cut. | Three speeds of rival: Club, Pro and Ace. |

Finish a race and hit **Challenge a friend**. Your whole track fits inside the link, so there is no account, no server and no database.

Can't draw? Neither can I. Five circuits come ready made: Saltmarsh, Col de Verre, Old Harbour, Pinewood and Little Oval.

## Controls

| | Keyboard |
|---|---|
| Drive | <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> or arrow keys |
| Shift down, up | <kbd>Q</kbd> <kbd>E</kbd> |
| Change camera | <kbd>C</kbd> |
| Back to the track | <kbd>R</kbd> |
| Hide the display | <kbd>H</kbd> |
| Mute | <kbd>M</kbd> |
| Pause | <kbd>Esc</kbd> or <kbd>P</kbd> |

Gamepads and phones work too. Braking help is on by default, because I am horrible at braking.

## Run it yourself

You need Node 20.19 or newer.

```sh
git clone https://github.com/harshpreet931/paper-prix.git
cd paper-prix
npm install
npm run dev
```

`npm test` runs the 274 tests. `npm run build` makes a static site in `dist/` that you can host anywhere.

## Under the bonnet

- **Your line becomes a road.** A worker smooths the stroke, untangles it, opens corners that are too tight, adds hills, banking and bridges, and finds a racing line. → [`src/track`](src/track)
- **The car is simulated 480 times a second.** It has tyre slip and temperature, suspension, downforce, slipstream, gears and a differential. → [`src/sim/car.ts`](src/sim/car.ts)
- **The rivals don't cheat.** They drive the same car as you, through the same pedals and wheel. No extra grip and no rubber-banding: slower ones brake earlier and make more mistakes. → [`src/ai`](src/ai)
- **The engine is synthesised live** in an audio worklet. → [`src/audio`](src/audio)
- **The world is grown around your track**, from forest to street circuit. → [`src/world`](src/world)

It is TypeScript and [three.js](https://threejs.org), with [postprocessing](https://github.com/pmndrs/postprocessing) and [n8ao](https://github.com/N8python/n8ao), and no UI framework. [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) is the plan it was built from.

## How it was made

Built with Claude Opus 5.6 in Claude Code, using lots of agents, in about a day. My job was driving it and saying what felt wrong.

## Things to try

- Make the car slide: change the grip numbers in [`src/sim/car.ts`](src/sim/car.ts).
- Give a rival a new personality in [`src/ai/people.ts`](src/ai/people.ts).
- Add a circuit in [`src/track/presets.ts`](src/track/presets.ts).

Found a bug, or drew something cursed? [Open an issue](https://github.com/harshpreet931/paper-prix/issues) and paste your track link.

## Licence

The code is [MIT](LICENSE). The fonts, Sofia Sans Extra Condensed and PP Drafting (a renamed subset of Routed Gothic), are under the [SIL Open Font Licence](public/fonts). If you publish your own version, please give it its own name and logo.

The clip at the top is from the launch film, which was shot inside the game's engine. Paper Prix is not connected to any real racing series, team or driver.
