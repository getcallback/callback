// How a CV settles on its paper: the contact details on one row, and the lines over the whole page. The printer and the page they edit both use this, so what they see is what prints.
// Both functions with a `doc` run inside the page, so they can use nothing from outside themselves.

/** What the place becomes when the row is too long: without its city. "Bengaluru, India (moving to Berlin)" is "India (moving to Berlin)". @param {string} place */
export const shortPlace = (place) => place.replace(/^[^(]*,\s*(?=[^,(]+(?:\(|$))/, "");

/** A link as people say it: "linkedin/tara", "github/tara" and "tara.dev". The whole address is behind it. @param {string} url */
export const shownUrl = (url) => url.replace(/^(?:https?:\/\/)?(?:www\.)?/i, "").replace(/\/$/, "").replace(/^(?:[a-z]{2}\.)?linkedin\.com\/in\//i, "linkedin/").replace(/^(github|gitlab|medium)\.com\//i, (_, name) => `${name.toLowerCase()}/`);

/** A link in the contact row. A slash at its end stays while they type what comes after it. @param {{ url: string, display?: string }} site */
export const siteText = ({ url, display }) => { const short = shownUrl(display || url); return display === `${short}/` ? display : short; };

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
  const [title, place, permit] = [/** @type {HTMLElement | null} */ (doc.querySelector(".header-title")), /** @type {HTMLElement | null} */ (row.querySelector("[data-short]")), /** @type {HTMLElement | null} */ (row.querySelector(".permit"))];
  const box = (/** @type {Element} */ el) => { const range = doc.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect(); };
  const wraps = () => { const [first, ...rest] = [...row.children].filter((one) => !one.classList.contains("up")); return rest.length > 0 && box(/** @type {Element} */ (rest.at(-1))).top > box(first).bottom - 2; };
  const middle = getComputedStyle(row).textAlign === "center";
  const up = (/** @type {HTMLElement} */ one) => {
    if (!title?.textContent) return;
    one.classList.add("up");
    const [words, own, line, gap] = [box(title), box(one), row.getBoundingClientRect(), 16];
    if (middle ? words.width + own.width + gap > line.width : words.right + 12 >= own.left) return one.classList.remove("up");
    if (!middle) return;
    // Side by side with the headline, and the two of them in the middle.
    one.classList.add("beside");
    title.style.paddingInlineEnd = `${own.width + gap}px`;
    one.style.right = `${(line.width - words.width - own.width - gap) / 2}px`;
  };
  row.style.fontSize = "";
  // Measured again after each edit, and once more when the type has loaded, so what was cut is put back first.
  const say = (/** @type {string} */ words) => {
    if (!place || place.textContent === words) return; // the caret can stand in it
    const look = place.querySelector("[data-mark]");
    (look?.textContent === place.textContent ? look : place).textContent = words;
  };
  if (place) say(place.dataset.long ??= place.textContent ?? "");
  title?.style.removeProperty("padding-inline-end");
  for (const one of [place, permit]) { one?.classList.remove("up", "beside"); one?.style.removeProperty("right"); }
  if (permit) up(permit);
  const held = /** @type {HTMLElement | null} */ (doc.activeElement); // the line, or the whole page, that they are in
  const inIt = Boolean(place && held?.isContentEditable && held.contains(place));
  if (place && !inIt && wraps()) say(place.dataset.short ?? "");
  const body = parseFloat(getComputedStyle(/** @type {HTMLElement} */ (row.parentElement)).fontSize);
  // The largest size that fits, by halves: this runs after every key press, and each look at the row lays the page out again.
  const shrink = (/** @type {number} */ least) => {
    if (!wraps()) return;
    const sizes = [];
    for (let size = 0.9; size > least; size -= 0.02) sizes.push(`${size.toFixed(2)}em`);
    let [low, high] = [0, sizes.length - 1];
    while (low < high) {
      const half = (low + high) >> 1;
      row.style.fontSize = sizes[half];
      if (wraps()) low = half + 1; else high = half;
    }
    row.style.fontSize = sizes[low] ?? "";
  };
  shrink(inIt ? 0.6 : 9.9 / body); // while they are in the place it stays under the caret. In px, and no smaller than 7.4 pt on paper: the place is what a recruiter looks for first in this row
  if (place && wraps() && !row.querySelector(".up")) { row.style.fontSize = ""; up(place); }
  shrink(0.75);
}

/** What stands on a page with room moves apart until it ends near the foot of the paper. @param {number} height of the paper without its margins @param {Document} [doc] */
export function spread(height, doc = document) {
  const page = doc.querySelector(".page");
  const { style } = doc.documentElement;
  const own = style.getPropertyValue("--own-air"); // they set it themselves
  if (own) return style.setProperty("--air", own);
  style.removeProperty("--air");
  const full = () => !page || page.getBoundingClientRect().height > height * 0.94;
  // The most room that keeps the end on the paper, by halves, as in `onOneRow`.
  const airs = [];
  for (let air = 3.2; air > 1; air -= 0.1) airs.push(air.toFixed(1));
  let [low, high] = [0, airs.length];
  while (low < high) {
    const half = (low + high) >> 1;
    style.setProperty("--air", airs[half]);
    if (full()) low = half + 1; else high = half;
  }
  if (airs[low]) style.setProperty("--air", airs[low]);
  else style.removeProperty("--air");
}

// shortcut: two lines with the same words look the same. A line has no name of its own that outlives moving it or writing the page again.
/** What they underlined, coloured or made larger, laid over the lines of the page. `data-marks` on the root says it: for each line, by its words, which stretches get what. @param {Document} [doc] @param {Element | null} [only] one line */
export function paint(doc = document, only = null) {
  const marks = JSON.parse(doc.documentElement.dataset.marks || "{}");
  if (!Object.keys(marks).length) return;
  const lines = only ? [only] : doc.querySelectorAll("h1, .header-title, .contact-row > *, .section-title, .summary-text, .competency-tag, .job-role, .job-company, .job-period, .job-context, .project-title, .project-badge, .project-desc, .project-tech, .edu-org, .edu-year, .edu-desc, .cert-title, .cert-org, .cert-year, .award-title, .award-org, .award-year, .skill-category, .skill-items, .school, .place, li");
  for (const line of lines) {
    const words = line.textContent ?? "";
    for (const [start, end, look] of Object.hasOwn(marks, words) ? marks[words] : []) {
      const texts = doc.createTreeWalker(line, 4); // text only
      const found = [];
      for (let seen = 0; texts.nextNode();) {
        const node = /** @type {Text} */ (texts.currentNode);
        const [from, to] = [Math.max(0, start - seen), Math.min(node.length, end - seen)];
        seen += node.length;
        if (from < to) found.push({ node, from, to });
      }
      for (const { node, from, to } of found) {
        const rest = from ? node.splitText(from) : node;
        if (to - from < rest.length) rest.splitText(to - from);
        const span = doc.createElement("span");
        span.dataset.mark = JSON.stringify(look);
        Object.assign(span.style, look.c && { color: look.c }, look.s && { fontSize: `${look.s}em` }, look.w && { fontWeight: String(look.w) }, look.i && { fontStyle: "italic" }, look.u && { textDecoration: "underline" });
        rest.replaceWith(span);
        span.append(rest);
      }
    }
  }
}
