import type { Track } from '../contracts';
export type MoodName = 'marsh' | 'alpine' | 'harbour' | 'forest' | 'parkland';
export type Species = 'oak' | 'birch' | 'poplar' | 'pine' | 'spruce' | 'stonepine' | 'shrub' | 'reed' | 'fern';
type RGB = [number, number, number];
export interface Mood {
  name: MoodName; id: number;
  sea: boolean; seaDepth: number;                       // water reaches the horizon on one side
  relief: number; reliefScale: number;                  // rolling ground away from the road, metres and wavelength
  hills: number; hillStart: number; hillScale: number;  // distant ground
  rock: number; snow: number;                           // 0..1; snow = height above the lap where it starts (0 = none)
  grassA: RGB; grassB: RGB; dry: RGB; soil: RGB; wild: RGB; // linear albedo: mown, second tone, dry, bare earth, rough ground
  rockCol: RGB; forestCol: RGB;
  scrub: Species; scrubby: number;                      // low growth behind the barrier, and how much of it
  species: [Species, number][]; trees: number; treeNear: number; clump: number; // relative amount, nearest distance behind the barrier, clumping
  farTrees: number; belts: number; tuft: RGB; tuftH: number;
  wall: 'armco' | 'concrete'; accent: string;           // one restrained accent colour for trackside paint
}
// Greens are deliberately grey and dark: real grass is about 0.05-0.09 in linear green, not the bright green of a toy.
const M: Record<MoodName, Omit<Mood, 'name' | 'id'>> = {
  marsh: { sea: true, seaDepth: 3, relief: 2.2, reliefScale: 210, hills: 16, hillStart: 700, hillScale: 1500, rock: 0, snow: 0,
    grassA: [.078, .092, .034], grassB: [.098, .102, .044], dry: [.21, .168, .086], soil: [.115, .088, .06], wild: [.155, .138, .066], rockCol: [.2, .18, .15], forestCol: [.05, .06, .032],
    scrub: 'reed', scrubby: 0.8, species: [['shrub', 4], ['stonepine', 1], ['birch', 1]], trees: .5, treeNear: 7, clump: .72, farTrees: .7, belts: .36, tuft: [.2, .17, .085], tuftH: .62, wall: 'armco', accent: '#2f5d73' },
  alpine: { sea: false, seaDepth: 0, relief: 16, reliefScale: 230, hills: 620, hillStart: 230, hillScale: 1250, rock: 1, snow: 270,
    grassA: [.062, .1, .03], grassB: [.082, .11, .036], dry: [.15, .135, .062], soil: [.1, .078, .055], wild: [.088, .105, .04], rockCol: [.21, .2, .19], forestCol: [.022, .036, .02],
    scrub: 'fern', scrubby: 0.42, species: [['spruce', 7], ['birch', 1], ['shrub', .8]], trees: 1.15, treeNear: 9, clump: .62, farTrees: 2.4, belts: .3, tuft: [.1, .115, .045], tuftH: .34, wall: 'armco', accent: '#8c2f25' },
  harbour: { sea: true, seaDepth: 5, relief: 4, reliefScale: 160, hills: 150, hillStart: 420, hillScale: 900, rock: .35, snow: 0,
    grassA: [.084, .094, .036], grassB: [.102, .1, .044], dry: [.225, .175, .096], soil: [.16, .125, .088], wild: [.13, .12, .058], rockCol: [.34, .3, .24], forestCol: [.045, .055, .028],
    scrub: 'fern', scrubby: 0.4, species: [['stonepine', 5], ['poplar', 2], ['shrub', 3]], trees: .5, treeNear: 9, clump: .5, farTrees: .9, belts: 0, tuft: [.17, .15, .075], tuftH: .3, wall: 'concrete', accent: '#c98a1b' },
  forest: { sea: false, seaDepth: 0, relief: 7, reliefScale: 260, hills: 130, hillStart: 330, hillScale: 1000, rock: .1, snow: 0,
    grassA: [.06, .088, .028], grassB: [.078, .096, .034], dry: [.15, .125, .064], soil: [.088, .064, .044], wild: [.072, .072, .032], rockCol: [.2, .19, .18], forestCol: [.026, .038, .018],
    scrub: 'fern', scrubby: 0.7, species: [['pine', 6], ['spruce', 3], ['birch', 1.4], ['shrub', 1.6]], trees: 1.7, treeNear: 7, clump: .28, farTrees: 2.2, belts: .4, tuft: [.1, .105, .045], tuftH: .3, wall: 'armco', accent: '#33533a' },
  parkland: { sea: false, seaDepth: 0, relief: 8, reliefScale: 330, hills: 85, hillStart: 380, hillScale: 1050, rock: 0, snow: 0,
    grassA: [.064, .102, .03], grassB: [.086, .112, .036], dry: [.175, .15, .072], soil: [.1, .075, .052], wild: [.1, .115, .042], rockCol: [.2, .19, .18], forestCol: [.036, .052, .022],
    scrub: 'fern', scrubby: 0.38, species: [['oak', 6], ['poplar', 1], ['birch', 2], ['shrub', 1.2]], trees: .75, treeNear: 9, clump: .72, farTrees: 1.3, belts: .34, tuft: [.13, .14, .055], tuftH: .32, wall: 'armco', accent: '#1f3f66' },
};
const ORDER: MoodName[] = ['marsh', 'alpine', 'harbour', 'forest', 'parkland'];
const PRESET: Record<string, MoodName> = { 'saltmarsh': 'marsh', 'col de verre': 'alpine', 'old harbour': 'harbour', 'pinewood': 'forest', 'little oval': 'parkland' };
export function moodOf(track: Pick<Track, 'seed' | 'name'>): Mood {
  const name = PRESET[track.name?.trim().toLowerCase() ?? ''] ?? ORDER[((track.seed % 5) + 5) % 5];
  return { name, id: ORDER.indexOf(name), ...M[name] };
}
