/** What they can say about the level of a job, beside a number of years. The agent understands these and nothing else (agent/corrections.mjs), so no words of theirs are ever guessed at. */
export const LEVEL = { senior: "Too senior for me", junior: "Too junior for me", right: "It is right for me" };

/** The years in "5", "5+", "2.5" or "5+ years", or null when it is no number from 0 to 40. @param {string} said */
export function yearsSaid(said) {
  const [, figure] = said.trim().match(/^(\d{1,2}(?:[.,]\d+)?)\s*\+?(?:\s*years?)?$/i) ?? [];
  const years = figure ? Number(figure.replace(",", ".")) : NaN;
  return years <= 40 ? years : null;
}
