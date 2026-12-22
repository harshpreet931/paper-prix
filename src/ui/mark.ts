// The wordmark, from brand/final (rules in BRAND.md; build.mjs there owns the shapes). Paths, not type, so it is right before any font loads.
const INK = '#26282C', RED = '#D7141A', H = 655, X0 = 39;
/** Letters sit on the baseline with y up. */
const GLYPH: Record<string, string> = {
  P: 'M49 0Q39 0 39 12V643Q39 655 49 655H185Q283 655 329.5 602.5Q376 550 376 439Q376 336 328 281Q280 226 188 226H163V12Q163 0 153 0ZM163 337H185Q220 337 236.5 362Q253 387 253 438Q253 495 237 519.5Q221 544 186 544H163Z',
  A: 'M9 0Q-2 0 1 13L136 646Q138 655 147 655H281Q291 655 293 646L427 14Q430 0 420 0H305Q296 0 294 9L234 398Q229 433 224 467Q219 501 215 535H213Q209 501 204.5 467Q200 433 194 398L132 10Q131 0 121 0ZM134 136 151 237H274L293 136Z',
  E: 'M50 0Q39 0 39 12V643Q39 655 49 655H335Q345 655 345 643V556Q345 544 335 544H163V384H319Q329 384 329 372V290Q329 279 319 279H163V111H335Q345 111 345 99V12Q345 0 335 0Z',
  R: 'M49 0Q39 0 39 12V643Q39 655 49 655H198Q298 655 344.5 608.5Q391 562 391 461Q391 389 371.5 345Q352 301 313 283L312 281L416 15Q420 0 408 0H295Q286 0 283 7L197 259H163V12Q163 0 153 0ZM163 361H198Q235 361 251.5 384.5Q268 408 268 456Q268 502 250.5 523Q233 544 197 544H163Z',
  I: 'M49 0Q39 0 39 12V643Q39 655 49 655H153Q163 655 163 643V12Q163 0 153 0Z',
};
const AT: [string, number][] = [['P', 0], ['A', 352], ['P', 776], ['E', 1166], ['R', 1533], ['P', 2066], ['R', 2456], ['I', 2882]];
/** The crossing: x offset, then the bridge stroke and the road under it. `small` has the wider gap, for 18 to 30 px. */
const CROSS = {
  regular: [3305.91, 'M-216.1 -644.7C-194.9 -580 -169.6 -516.6 -140.9 -454.9C-115.2 -399.4 -86.8 -344.9 -54 -293.2C2 -204.9 45.8 -107.8 81 -9.5Q84.4 0 94.4 0L209.4 0Q219.4 0 216.1 -10.3C194.9 -75 169.6 -138.4 140.9 -200.1C115.2 -255.6 86.8 -310.1 54 -361.8C-2 -450.1 -45.8 -547.2 -81 -645.5Q-84.4 -655 -94.4 -655L-209.4 -655Q-219.4 -655 -216.1 -644.7ZM82.3 -645L8.8 -491.6L84.1 -357L222.1 -645Q226.9 -655 216.9 -655L97.1 -655Q87.1 -655 82.3 -645ZM-84.1 -298L-222.1 -10Q-226.9 0 -216.9 0L-97.1 0Q-87.1 0 -82.3 -10L-8.8 -163.4Z'],
  small: [3316.13, 'M-225.4 -644.7C-202.9 -579.5 -175.9 -515.9 -145.5 -454.1C-118.1 -398.2 -87.9 -343.5 -53.1 -291.8C5.6 -204.5 52.1 -107.7 89.5 -9.5Q93.1 0 103.1 0L218.9 0Q228.9 0 225.4 -10.3C202.9 -75.5 175.9 -139.1 145.5 -200.9C118.1 -256.8 87.9 -311.5 53.1 -363.2C-5.6 -450.5 -52.1 -547.3 -89.5 -645.5Q-93.1 -655 -103.1 -655L-218.9 -655Q-228.9 -655 -225.4 -644.7ZM90.6 -645L17.1 -500.2L93.1 -371.6L232.1 -645Q237.1 -655 227.1 -655L105.7 -655Q95.7 -655 90.6 -645ZM-93.1 -283.4L-232.1 -10Q-237.1 0 -227.1 0L-105.7 0Q-95.7 0 -90.6 -10L-17.1 -154.8Z'],
} as const;
const WIDTH = 3493.82;

/** Inline SVG holding both crossings; the stylesheet shows .x-small under 30 px. Hidden from assistive tech: label the parent. */
export const markSvg = () => `<svg viewBox="${X0} ${-H} ${WIDTH} ${H}" aria-hidden="true"><g fill="${INK}">${AT.map(([g, x]) => `<path transform="matrix(1 0 0 -1 ${x} 0)" d="${GLYPH[g]}"/>`).join('')}</g><g fill="${RED}">`
  + `<path class="x-regular" transform="translate(${CROSS.regular[0]} 0)" d="${CROSS.regular[1]}"/><path class="x-small" transform="translate(${CROSS.small[0]} 0)" d="${CROSS.small[1]}"/></g></svg>`;

/** Prints the mark on a canvas with its left edge at x and its foot at y. Returns its width. For 30 px and up. */
export function drawMark(g: CanvasRenderingContext2D, x: number, y: number, height: number): number {
  const k = height / H; g.save(); g.translate(x - X0 * k, y); g.scale(k, k);
  g.fillStyle = INK; for (const [c, at] of AT) { g.save(); g.translate(at, 0); g.scale(1, -1); g.fill(new Path2D(GLYPH[c])); g.restore(); }
  g.fillStyle = RED; g.translate(CROSS.regular[0], 0); g.fill(new Path2D(CROSS.regular[1])); g.restore();
  return WIDTH * k;
}
