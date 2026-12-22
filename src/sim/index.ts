export * from './car';
export * from './surface';
export type { Ground } from './surface';     // the car only needs sample(); this one adds wall, locate, place and surface
export { placeCar } from './place';
