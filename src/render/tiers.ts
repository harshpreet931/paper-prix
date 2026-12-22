import type { Quality } from '../contracts';

export interface Tier {
  pixelRatioCap: number; msaa: number; ao: 'Low' | 'Performance' | null;
  bloom: boolean; blur: boolean; haze: boolean; smoke: number; debris: number; sparks: number;
}
export const TIERS: Record<Quality, Tier> = {
  high: { pixelRatioCap: 1.5, msaa: 4, ao: 'Low', bloom: true, blur: true, haze: true, smoke: 600, debris: 400, sparks: 200 },
  medium: { pixelRatioCap: 1.25, msaa: 4, ao: 'Performance', bloom: true, blur: false, haze: false, smoke: 300, debris: 200, sparks: 120 },
  low: { pixelRatioCap: 1.6, msaa: 2, ao: null, bloom: false, blur: false, haze: false, smoke: 100, debris: 80, sparks: 48 },
};
/** What a touch device was measured to manage. `rich`: room for smoother light and more detail than plain Low. `pixels`: how many it can draw. */
export interface Phone { rich: boolean; pixels: number }
/** Picture size grows with the measured speed (GFLOPS). A chip nobody could measure gets a cautious one. */
export const phoneOf = (speed: number, safe = false): Phone => ({ rich: !safe && speed >= PHONE_GFLOPS, pixels: safe || !speed ? 500_000 : Math.min(1_350_000, Math.max(330_000, speed * 1000)) });
/** An iPhone 13 or later, or an Android phone of that class. */
const PHONE_GFLOPS = 600;
export const RICH: Tier = { ...TIERS.low, pixelRatioCap: 2, bloom: true, smoke: 160, debris: 120 };
export const tierOf = (q: Quality, phone?: Phone): Tier => phone?.rich && q === 'low' ? RICH : TIERS[q];
/** Drawn pixels per CSS pixel for a view of w x h. On Low a laptop stays at 1:1 or below; a small phone screen gets more, or it would show one third of its sharpness. */
export function pixelRatioFor(q: Quality, dpr: number, w: number, h: number, phone?: Phone): number {
  const cap = Math.min(dpr, tierOf(q, phone).pixelRatioCap); return q === 'low' ? Math.max(Math.min(1, cap), Math.min(cap, Math.sqrt((phone?.pixels ?? 800_000) / (w * h)))) : cap;
}
