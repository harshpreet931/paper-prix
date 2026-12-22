// Every number worth tuning by ear lives here. dev/audio.html edits a copy live and prints it as JSON.

/** Timbre of the engine. Read by the worklet; changing it rebuilds the pulse tables. */
export const TONE = {
  attack: 38,        // sharpness of the pressure front, per firing interval
  decayOff: 5.5,     // pulse decay, throttle closed
  decayOn: 3.3,      // pulse decay, throttle open
  bend: 0.7,         // < 1 = sharp front, soft tail
  h2: 0.55, h3: 0.3, h4: 0.18,
  uneven: 1.8,        // cylinder-to-cylinder inequality; the growl
  rough: 0.07,       // firing-to-firing strength variation
  jet: 0.22,         // turbulent noise carried by each pulse
  hiss: 0.03,        // noise left with the throttle shut
  drift: 0.0016,     // slow wander of the revs
  combG: 0.55,       // bank pipe resonance
  tailG: 0.42,       // shared tailpipe resonance
  pipeA: 310, pipeB: 347, pipeC: 118, // Hz
  drive: 1.1, driveOn: 1.4,
  openHz: 9500, closedHz: 3200, // exhaust brightness, throttle open and closed
  body: 0.35,        // lift around 170 Hz
  pops: 1, turbo: 1, whine: 1, thump: 1,
};
export type Tone = typeof TONE;

/** Balance between layers, linear gain. Read by the graph every frame. */
export const MIX = {
  master: 0.5, engine: 0.5, rivals: 0.8, pack: 0.4, road: 0.9,
  wind: 1.1, roll: 0.7, squeal: 0.5, kerb: 0.5, gravel: 0.7, grass: 0.7, scrape: 1.2,
  crowd: 0.42, hits: 0.95, space: 0.2, ui: 0.4,
};
export type Mix = typeof MIX;
