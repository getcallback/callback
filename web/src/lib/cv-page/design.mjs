// How one CV looks, as the person set it. It is kept with the CV in `design`, and becomes the variables of the template (templates/one-page) here, for the printer and for the page they edit.

/** What is set by how much. `usual` is what the template has, and `tight` how far "Make it fit" may go. */
export const AMOUNTS = {
  size: { css: "--font-size", unit: "pt", least: 7.5, most: 12, step: 0.1, usual: 9.2, tight: 8.2 },
  lines: { css: "--line-height", unit: "", least: 1.1, most: 1.7, step: 0.01, usual: 1.315, tight: 1.2 },
  air: { css: "--own-air", unit: "", least: 0.4, most: 4, step: 0.1, usual: 1, tight: 0.6 },
  margin: { css: "--page-margin", unit: "mm", least: 5, most: 25, step: 0.5, usual: 9.7, tight: 7 },
  name: { css: "--name-size", unit: "em", least: 1.4, most: 4, step: 0.05, usual: 2.5, tight: 2 },
  headings: { css: "--heading-size", unit: "em", least: 0.9, most: 1.8, step: 0.01, usual: 1.163, tight: 1.05 },
};

/** What is one of a few. The first is what the template has. */
export const CHOICES = {
  top: { left: {}, center: { "--top-align": "center" } },
  rule: { beside: {}, under: { "--rule-beside": "0", "--rule-under": "1.4px" }, none: { "--rule-beside": "0" } },
  caps: { no: {}, yes: { "--heading-case": "uppercase" } },
  bullet: { dot: {}, dash: { "--bullet": '"\\2013\\a0\\a0"' }, square: { "--bullet": "square" }, none: { "--bullet": "none", "--bullet-room": "0in" } },
  edge: { ragged: {}, straight: { "--text-align": "justify" } },
  dates: { right: {}, after: { "--dates": "flex-start", "--dates-room": "0.06in" } }, // with more room a reader of the PDF takes the dates for a column of their own
  links: { line: {}, plain: { "--link-line": "0" } },
};

const COLOURS = { color: "--accent-color", ink: "--ink" };

/** A colour that can be read on white paper. White words that only a program finds are a trick, and employers know it. @param {unknown} hex */
export function readable(hex) {
  if (typeof hex !== "string" || !/^#[\da-f]{6}$/i.test(hex)) return false;
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255).map((one) => (one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 3;
}

/** Only what can be set, within its limits. Undefined when all of it is as usual. @param {unknown} sent @returns {import("./types").Design | undefined} */
export function cleanDesign(sent) {
  const from = /** @type {Record<string, any>} */ (sent && typeof sent === "object" ? sent : {});
  const kept = Object.entries(from).flatMap(([key, value]) => {
    if (Object.hasOwn(AMOUNTS, key)) { const { least, most } = AMOUNTS[/** @type {keyof typeof AMOUNTS} */ (key)]; return Number.isFinite(value) ? [[key, Math.min(most, Math.max(least, value))]] : []; }
    if (Object.hasOwn(CHOICES, key)) return typeof value === "string" && Object.keys(CHOICES[/** @type {keyof typeof CHOICES} */ (key)]).indexOf(value) > 0 ? [[key, value]] : [];
    return Object.hasOwn(COLOURS, key) && readable(value) ? [[key, value]] : [];
  });
  return kept.length ? Object.fromEntries(kept) : undefined;
}

/** The variables it sets. @param {unknown} design @returns {Record<string, string>} */
export function styleOf(design) {
  const set = /** @type {Record<string, any>} */ (cleanDesign(design) ?? {});
  return Object.assign({}, ...Object.entries(set).map(([key, value]) => {
    if (Object.hasOwn(AMOUNTS, key)) { const { css, unit } = AMOUNTS[/** @type {keyof typeof AMOUNTS} */ (key)]; return { [css]: `${value}${unit}` }; }
    return Object.hasOwn(COLOURS, key) ? { [COLOURS[/** @type {keyof typeof COLOURS} */ (key)]]: value } : /** @type {any} */ (CHOICES)[key][value];
  }));
}

/** Every variable a design can set, so the page can take one off again. */
export const VARIABLES = [...Object.values(AMOUNTS).map(({ css }) => css), ...Object.values(COLOURS), ...new Set(Object.values(CHOICES).flatMap((options) => Object.values(options).flatMap(Object.keys)))];

/** The same look, closer together: at 0 as it is, at 1 as tight as is still easy to read. @param {import("./types").Design | undefined} design @param {number} by */
export const tighter = (design, by) => cleanDesign({
  ...design,
  ...Object.fromEntries(Object.entries(AMOUNTS).flatMap(([key, { usual, tight }]) => {
    const now = /** @type {Record<string, any>} */ (design ?? {})[key] ?? usual;
    return by && now > tight ? [[key, Number((now - (now - tight) * by).toFixed(2))]] : [];
  })),
});
