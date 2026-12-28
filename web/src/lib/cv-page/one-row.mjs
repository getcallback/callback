// How a CV settles on its paper: the contact details on one row, and the lines over the whole page. The printer and the page they edit both use this, so what they see is what prints.
// Both functions with a `doc` run inside the page, so they can use nothing from outside themselves.

/** What the place becomes when the row is too long: without its city. "Bengaluru, India (moving to Berlin)" is "India (moving to Berlin)". @param {string} place */
export const shortPlace = (place) => place.replace(/^[^(]*,\s*(?=[^,(]+(?:\(|$))/, "");

/** A link as people say it: "linkedin/tara", "github/tara" and "tara.dev". The whole address is behind it. @param {string} url */
export const shownUrl = (url) => url.replace(/^(?:https?:\/\/)?(?:www\.)?/i, "").replace(/\/$/, "").replace(/^(?:[a-z]{2}\.)?linkedin\.com\/in\//i, "linkedin/").replace(/^(github|gitlab|medium)\.com\//i, (_, name) => `${name.toLowerCase()}/`);

/** The place of a job or a school, when the top of the page does not say it already. @param {string | undefined} place @param {string | undefined} home */
export const elsewhere = (place, home) => {
  const words = (/** @type {string} */ text) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `; // "US" is not in "Austin"
  return place && !words(home ?? "").includes(words(place)) ? place : "";
};

/** A bar between two skills, with more room around it than a space gives. @param {string} html */
export const withBars = (html) => html.replaceAll(" | ", '<span class="bar"> | </span>');

/** The right to work in the country of the job stands at the end of the headline, when there is room for both. When the row is too long, first the city goes, then the type gets a little smaller, then the place moves up there. @param {Document} [doc] */
export function onOneRow(doc = document) {
  const row = /** @type {HTMLElement | null} */ (doc.querySelector(".contact-row"));
  if (!row) return;
  const [title, place, permit] = [doc.querySelector(".header-title"), /** @type {HTMLElement | null} */ (row.querySelector("[data-short]")), row.querySelector(".permit")];
  const box = (/** @type {Element} */ el) => { const range = doc.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect(); };
  const wraps = () => { const [first, ...rest] = [...row.children].filter((one) => !one.classList.contains("up")); return rest.length > 0 && box(/** @type {Element} */ (rest.at(-1))).top > box(first).bottom - 2; };
  const up = (/** @type {Element} */ one) => one.classList.toggle("up", Boolean(title?.textContent) && (one.classList.add("up"), box(/** @type {Element} */ (title)).right + 12 < box(one).left));
  row.style.fontSize = "";
  // Measured again after each edit, and once more when the type has loaded, so what was cut is put back first.
  if (place) place.textContent = place.dataset.long ??= place.textContent ?? "";
  place?.classList.remove("up");
  if (permit) up(permit);
  if (place && wraps()) place.textContent = place.dataset.short ?? "";
  const body = parseFloat(getComputedStyle(/** @type {HTMLElement} */ (row.parentElement)).fontSize);
  const shrink = (/** @type {number} */ least) => { for (let size = 0.9; size > least && wraps(); size -= 0.02) row.style.fontSize = `${size.toFixed(2)}em`; };
  shrink(9.9 / body); // px, and no smaller than 7.4 pt on paper: the place is what a recruiter looks for first in this row
  if (place && wraps() && !row.querySelector(".up")) { row.style.fontSize = ""; up(place); }
  shrink(0.75);
}

/** What stands on a page with room moves apart until it ends near the foot of the paper. @param {number} height of the paper without its margins @param {Document} [doc] */
export function spread(height, doc = document) {
  const page = doc.querySelector(".page");
  const { style } = doc.documentElement;
  style.removeProperty("--air");
  const full = () => !page || page.getBoundingClientRect().height > height * 0.94;
  for (let air = 3.2; air > 1; air -= 0.1) {
    style.setProperty("--air", air.toFixed(1));
    if (!full()) return;
  }
  style.removeProperty("--air");
}
