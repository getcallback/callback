// How a CV settles on its paper: the contact details on one row, and the lines over the whole page. The printer and the page they edit both use this, so what they see is what prints.
// Both functions with a `doc` run inside the page, so they can use nothing from outside themselves.

/** The room between the margins of a sheet, in px. A browser that prints cuts each margin to a 64th of a pixel, and makes the room whole and always larger: a row can end on that part of a pixel, and a page too. @param {number} paper @param {number} margins both of them */
export const between = (paper, margins) => Math.ceil(paper - Math.floor(margins * 32 + 0.01) / 32);

/** What the place becomes when the row is too long: without its city. "Bengaluru, India (moving to Berlin)" is "India (moving to Berlin)". @param {string} place */
export const shortPlace = (place) => place.replace(/^[^(]*,\s*(?=[^,(]+(?:\(|$))/, "");

/** A link as people say it: "linkedin/tara", "github/tara" and "tara.dev". The whole address is behind it. @param {string} url */
export const shownUrl = (url) => url.replace(/^(?:https?:\/\/)?(?:www\.)?/i, "").replace(/\/$/, "").replace(/^(?:[a-z]{2}\.)?linkedin\.com\/in\//i, "linkedin/").replace(/^(github|gitlab|medium)\.com\//i, (_, name) => `${name.toLowerCase()}/`);

/** A link in the contact row. A slash at its end stays while they type what comes after it. @param {{ url: string, display?: string }} site */
export const siteText = ({ url, display }) => { const short = shownUrl(display || url); return display === `${short}/` ? display : short; };

/** The place of a job or a school stands in brackets, so its own become a comma: "Halle (Saale)" is "Halle, Saale". @param {string} place */
export const inBrackets = (place) => place.replace(/(?<=\S)\s+\(([^()]+)\)/g, ", $1");

/** The place of a job or a school, when the top of the page does not say it already. @param {string | undefined} place @param {string | undefined} home */
export const elsewhere = (place, home) => {
  const words = (/** @type {string} */ text) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `; // "US" is not in "Austin"
  return place && !words(home ?? "").includes(words(place)) ? inBrackets(place) : "";
};

/** A bar between two skills, with more room around it than a space gives. @param {string} html */
export const withBars = (html) => html.replaceAll(" | ", '<span class="bar"> | </span>');

/** A long name gets a little smaller before it takes a second row. The right to work in the country of the job stands at the end of the headline, when there is room for both. When the row is too long, first the city goes, then the type gets a little smaller, then the place moves up there, with its city when it has room. @param {Document} [doc] */
export function onOneRow(doc = document) {
  const box = (/** @type {Element} */ el) => { const range = doc.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect(); };
  /** The largest of these sizes that fits, by halves: this runs after every key press, and each look at the row lays the page out again. */
  const largest = (/** @type {HTMLElement} */ el, /** @type {string[]} */ sizes, /** @type {() => boolean} */ wraps) => {
    if (!wraps()) return;
    let [low, high] = [0, sizes.length - 1];
    while (low < high) {
      const half = (low + high) >> 1;
      el.style.fontSize = sizes[half];
      if (wraps()) low = half + 1; else high = half;
    }
    el.style.fontSize = sizes[low] ?? "";
  };
  const name = /** @type {HTMLElement | null} */ (doc.querySelector("h1"));
  for (const one of [name, /** @type {HTMLElement | null} */ (doc.querySelector(".contact"))]) { // the second is the row of a letter
    if (!one) continue;
    one.style.fontSize = "";
    const full = parseFloat(getComputedStyle(one).fontSize);
    // By its width: a part that they made larger is as tall as two rows.
    one.style.whiteSpace = "nowrap";
    largest(one, Array.from({ length: 20 }, (_, n) => `${(full * (0.98 - n * 0.02)).toFixed(2)}px`), () => box(one).width > one.clientWidth);
    one.style.whiteSpace = "";
  }
  if (name) {
    // Print cuts off what stands over the margin, and the accents of a tall letter do: the "Ź" of a Polish name, a Vietnamese and a Hindi one. The name goes down by as much.
    name.style.paddingTop = "";
    const pen = doc.createElement("canvas").getContext("2d");
    const texts = doc.createTreeWalker(name, 4); // text only
    let over = 0;
    while (pen && texts.nextNode()) {
      const { fontStyle, fontWeight, fontSize, fontFamily } = getComputedStyle(/** @type {Element} */ (texts.currentNode.parentElement));
      pen.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
      const { fontBoundingBoxAscent, actualBoundingBoxAscent } = pen.measureText(texts.currentNode.textContent ?? "");
      const range = doc.createRange();
      range.selectNodeContents(texts.currentNode);
      over = Math.max(over, name.getBoundingClientRect().top - range.getBoundingClientRect().top - fontBoundingBoxAscent + actualBoundingBoxAscent);
    }
    if (over > 0) name.style.paddingTop = `${Math.ceil(over)}px`;
  }
  const row = /** @type {HTMLElement | null} */ (doc.querySelector(".contact-row"));
  if (!row) return;
  const [title, place, permit] = [/** @type {HTMLElement | null} */ (doc.querySelector(".header-title")), /** @type {HTMLElement | null} */ (row.querySelector("[data-short]")), /** @type {HTMLElement | null} */ (row.querySelector(".permit"))];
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
    const text = place?.textContent ?? "";
    if (!place || text === words) return; // the caret can stand in it
    if (words === place.dataset.long && place.dataset.whole) { place.innerHTML = place.dataset.whole; return; }
    place.dataset.whole = place.innerHTML; // with its looks, for when there is room again
    if (!text.endsWith(words)) { const look = place.querySelector("[data-mark]"); (look?.textContent === text ? look : place).textContent = words; return; } // a dash in it prints as another one
    const texts = doc.createTreeWalker(place, 4); // text only
    for (let left = text.length - words.length; left > 0 && texts.nextNode();) { const node = /** @type {Text} */ (texts.currentNode); const cut = Math.min(left, node.length); node.deleteData(0, cut); left -= cut; }
  };
  if (place) say(place.dataset.long ??= place.textContent ?? "");
  title?.style.removeProperty("padding-inline-end");
  for (const one of [place, permit]) { one?.classList.remove("up", "beside"); one?.style.removeProperty("right"); }
  if (permit) up(permit);
  const held = /** @type {HTMLElement | null} */ (doc.activeElement); // the line, or the whole page, that they are in
  const inIt = Boolean(place && held?.isContentEditable && held.contains(place));
  if (place && !inIt && wraps()) say(place.dataset.short ?? "");
  const body = parseFloat(getComputedStyle(/** @type {HTMLElement} */ (row.parentElement)).fontSize);
  const shrink = (/** @type {number} */ least) => {
    const sizes = [];
    for (let size = 0.9; size > least; size -= 0.02) sizes.push(`${size.toFixed(2)}em`);
    largest(row, sizes, wraps);
  };
  shrink(inIt ? 0.6 : 9.9 / body); // while they are in the place it stays under the caret. In px, and no smaller than 7.4 pt on paper: the place is what a recruiter looks for first in this row
  if (place && wraps() && !row.querySelector(".up")) {
    row.style.fontSize = "";
    const cut = place.textContent ?? "";
    say(place.dataset.long ?? cut);
    up(place);
    if (!place.classList.contains("up")) { say(cut); up(place); }
  }
  shrink(6 / body); // small type is better than a second row, and the page they edit says that it is small. In px here too: in larger type the row has to get smaller by more
}

/** What stands on a page with room moves apart until it ends near the foot of the paper. @param {number} height of the paper without its margins @param {Document} [doc] */
export function spread(height, doc = document) {
  const page = doc.querySelector(".page");
  const { style } = doc.documentElement;
  style.removeProperty("--air");
  if (style.getPropertyValue("--own-air")) return; // they set it themselves
  const full = () => !page || page.getBoundingClientRect().height > height * 0.98;
  // The most room that keeps the end on the paper, by halves, as in `onOneRow`.
  const airs = [];
  for (let air = 4; air > 1; air -= 0.05) airs.push(air.toFixed(2));
  let [low, high] = [0, airs.length];
  while (low < high) {
    const half = (low + high) >> 1;
    style.setProperty("--air", airs[half]);
    if (full()) low = half + 1; else high = half;
  }
  if (airs[low]) style.setProperty("--air", airs[low]);
  else style.removeProperty("--air");
}

/** What they underlined, coloured or made larger, laid over the lines of the page. `data-marks` on the root says it: for each line, by its words, which stretches get what. A fourth number says which of the lines with these words, from the top. @param {Document} [doc] @param {Element | null} [only] one line @param {number} [nth] which of the lines with its words that one is */
export function paint(doc = document, only = null, nth = 0) {
  const marks = JSON.parse(doc.documentElement.dataset.marks || "{}");
  if (!Object.keys(marks).length) return;
  const lines = only ? [only] : doc.querySelectorAll("h1, .header-title, .contact-row > *, .section-title, .summary-text, .competency-tag, .job-role, .job-company, .job-period, .job-context, .project-title, .project-badge, .project-desc, .project-tech, .edu-org, .edu-year, .edu-desc, .cert-title, .cert-org, .cert-year, .award-title, .award-org, .award-year, .skill-category, .skill-items, .school, .place, li");
  const seen = new Map();
  for (const line of lines) {
    const words = line.textContent ?? "";
    const here = only ? nth : seen.get(words) ?? 0;
    seen.set(words, here + 1);
    for (const [start, end, look, at = here] of Object.hasOwn(marks, words) ? marks[words] : []) {
      if (at !== here) continue;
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
