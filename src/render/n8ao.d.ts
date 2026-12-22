declare module 'n8ao' {
  import type { Camera, Color, Scene } from 'three';
  import { Pass } from 'postprocessing';
  export class N8AOPostPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number);
    autoDetectTransparency: boolean;
    configuration: {
      aoSamples: number; aoRadius: number; distanceFalloff: number; intensity: number; denoiseSamples: number; denoiseRadius: number;
      color: Color; halfRes: boolean; gammaCorrection: boolean; screenSpaceRadius: boolean; transparencyAware: boolean; accumulate: boolean;
    };
    setQualityMode(m: 'Performance' | 'Low' | 'Medium' | 'High' | 'Ultra'): void;
  }
}
