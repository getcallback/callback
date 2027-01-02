/** The colour they chose for their Mac, on the row that is chosen and around what the keyboard is on. A Mac writes white on all of them, which nobody can read on yellow. */

/** @param {string} hex @returns {number[]} */
const parts = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const hexOf = (/** @type {number[]} */ rgb) => `#${rgb.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
const light = (/** @type {string} */ hex) => parts(hex).map((part) => part / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)).reduce((sum, part, at) => sum + part * [0.2126, 0.7152, 0.0722][at], 0);
/** How well two colours stand apart, as WCAG counts it. @param {string} a @param {string} b */
export const contrast = (a, b) => { const [low, high] = [light(a), light(b)].sort((x, y) => x - y); return (high + 0.05) / (low + 0.05); };

/** The colour, and as little of `to` as it takes to stand apart from `from`. @param {string} color @param {string} from @param {string} to @param {number} least */
function away(color, from, to, least) {
  for (let step = 0; step <= 100; step += 2) {
    const mixed = hexOf(parts(color).map((part, at) => part + ((parts(to)[at] - part) * step) / 100));
    if (contrast(mixed, from) >= least) return mixed;
  }
  return to;
}

const [WHITE, BLACK, INK] = ["#ffffff", "#000000", "#1c1c1e"];
/** `canvas` in the light and `raised` in the dark, in globals.css: what stands out there stands out on every ground. */
const GROUND = { light: "#efece7", dark: "#2e2c2a" };

/** @param {string} color @param {boolean} dark @returns {{ chosen: string, ink: string, focus: string }} */
export function accentOn(color, dark) {
  const ink = contrast(color, WHITE) >= 2.5 ? WHITE : INK;
  return { chosen: away(color, ink, ink === WHITE ? BLACK : WHITE, 4.5), ink, focus: dark ? away(color, GROUND.dark, WHITE, 3) : away(color, GROUND.light, BLACK, 3) };
}
