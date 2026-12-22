// AudioWorklet entry. Bundled by Vite through `?worker&url`; keep its imports free of DOM and three.js.
import { EngineVoice, RoadVoice, ROAD_DEFAULTS, VOICE_DEFAULTS, type RoadParams, type VoiceParams } from './dsp';
import type { Tone } from './tuning';

declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(o?: unknown) }
declare function registerProcessor(name: string, c: unknown): void;
type Params = Record<string, Float32Array>;

const describe = (d: object) => Object.entries(d).map(([name, defaultValue]) => ({ name, defaultValue, automationRate: 'k-rate' }));
function read<T extends object>(into: T, p: Params) { for (const k in into) { const v = p[k][0]; if (v === v) (into as Record<string, number>)[k] = v; } return into; }

registerProcessor('paper-engine', class extends AudioWorkletProcessor {
  static get parameterDescriptors() { return describe(VOICE_DEFAULTS); }
  private v: EngineVoice; private p: VoiceParams = { ...VOICE_DEFAULTS };
  constructor(o: { processorOptions: { tone: Tone; seed: number } }) {
    super(); this.v = new EngineVoice(sampleRate, o.processorOptions.tone, o.processorOptions.seed);
    this.port.onmessage = e => this.v.setTone(e.data as Tone);
  }
  process(_: unknown, out: Float32Array[][], p: Params) { this.v.process(out[0][0], out[0][1], out[0][0].length, read(this.p, p)); return true; }
});

registerProcessor('paper-road', class extends AudioWorkletProcessor {
  static get parameterDescriptors() { return describe(ROAD_DEFAULTS); }
  private v = new RoadVoice(sampleRate); private p: RoadParams = { ...ROAD_DEFAULTS };
  process(_: unknown, out: Float32Array[][], p: Params) { this.v.process(out[0][0], out[0][1], out[0][0].length, read(this.p, p)); return true; }
});
