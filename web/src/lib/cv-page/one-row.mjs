// How a CV settles on its paper: the contact details on one row, and the lines over the whole page. The printer and the page they edit both use this, so what they see is what prints.
// Both functions with a `doc` run inside the page, so they can use nothing from outside themselves.

/** The room between the margins of a sheet, in px. A browser that prints cuts each margin to a 64th of a pixel, and makes the room whole and always larger: a row can end on that part of a pixel, and a page too. @param {number} paper @param {number} margins both of them */
export const between = (paper, margins) => Math.ceil(paper - Math.floor(margins * 32 + 0.01) / 32);

const named = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
const letters = [...Array(26).keys()].map((n) => String.fromCharCode(65 + n));
const COUNTRIES = new Set(["USA", "US", "UK", "UAE", ...letters.flatMap((one) => letters.map((two) => named.of(one + two)))]);
/** What the place becomes when the row is too long: its country, or its city where the last part is only a state. "Bengaluru, India (moving to Berlin)" is "India (moving to Berlin)", and "Baner, Pune, Maharashtra" is "Pune". @param {string} place */
export const shortPlace = (place) => {
  const [, names = "", after = ""] = place.match(/^([^(]*?)(\s*\(.*)?$/s) ?? [];
  const parts = names.split(/,\s*/);
  return parts.length < 2 ? place : `${COUNTRIES.has(parts.at(-1)) ? parts.at(-1) : parts.at(-2)}${after}`;
};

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
/** The same for a whole list. A town at one job and none at the next reads as forgotten, so one in another town brings back all of them. @template {{ location?: string }} T @param {T[]} list @param {string | undefined} home @returns {T[]} */
export const placed = (list, home) => {
  const beside = (/** @type {string | undefined} */ town) => list.map((one) => (one?.location ? { ...one, location: elsewhere(String(one.location), town) } : one));
  const others = beside(home);
  return others.some((one) => one?.location) ? beside("") : others;
};

const CODES = { "₹": "INR", "₩": "KRW", "₫": "VND", "₱": "PHP", "₴": "UAH", "₪": "ILS", "฿": "THB", "₵": "GHS", "₸": "KZT", "₾": "GEL", "₡": "CRC", "৳": "BDT", "₦": "NGN" };
/** The signs of money that the font of the page does not have, as codes: each computer would print them in another font. @param {string} text @param {() => void} [each] */
export const withCodes = (text, each = () => {}) => text.replace(/(?:GH)?₵|[₹₩₫₱₴₪฿₸₾₡৳₦]/g, (sign) => { each(); return `${CODES[/** @type {keyof typeof CODES} */ (sign.slice(-1))]} `; });

/** A page prints each long dash as a short one, for the programs that read it. The one between two dates is what they know, so it stays. */
export const OTHER_DASH = /(?<!(?:19|20)\d{2} )\u2013|\u2013(?! (?:[A-Z][a-z]{2} )?(?:19|20)\d{2}(?!\d)| Present\b)/g;

/** A bar between two skills, with more room around it than a space gives. @param {string} html */
export const withBars = (html) => html.replaceAll(" | ", '<span class="bar"> | </span>');

/** A long name gets a little smaller before it takes a second row. The right to work in the country of the job stands at the end of the headline, when there is room for both. When the row is too long, first the city goes, then the type gets a little smaller, then the place moves up there, with its city when it has room. Then the links go: the rest of the address of their own site, the site, and LinkedIn or GitHub. There is never a second row. Nor has the line of a job or of a school one: first goes what the company does, then the place, and then the type gets smaller. @param {Document} [doc] @returns {string[] | undefined} the links that are left out */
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
  const held = /** @type {HTMLElement | null} */ (doc.activeElement); // the line, or the whole page, that they are in
  /** Out of view, with its words still on the page: from this letter of a line to that one. */
  const hide = (/** @type {Element} */ el, /** @type {number} */ from, /** @type {number} */ to) => {
    const range = doc.createRange();
    const texts = doc.createTreeWalker(el, 4); // text only
    for (let seen = 0; texts.nextNode();) {
      const node = /** @type {Text} */ (texts.currentNode);
      if (from >= seen && from < seen + node.length) range.setStart(node, from - seen);
      if (to > seen && to <= seen + node.length) range.setEnd(node, to - seen);
      seen += node.length;
    }
    const rest = doc.createElement("span");
    rest.className = "rest out";
    rest.append(range.extractContents());
    range.insertNode(rest);
  };
  for (const rest of doc.querySelectorAll(".rest")) { const line = rest.parentElement; rest.replaceWith(...rest.childNodes); line?.normalize(); }
  const name = /** @type {HTMLElement | null} */ (doc.querySelector("h1"));
  for (const one of [name, /** @type {HTMLElement | null} */ (doc.querySelector(".contact"))]) { // the second is the row of a letter
    if (!one) continue;
    one.style.fontSize = "";
    const full = parseFloat(getComputedStyle(one).fontSize);
    // By its width: a part that they made larger is as tall as two rows.
    one.style.whiteSpace = "nowrap";
    const wide = () => box(one).width > one.clientWidth;
    const smaller = (/** @type {number} */ steps) => largest(one, Array.from({ length: steps }, (_, n) => `${(full * (0.98 - n * 0.02)).toFixed(2)}px`), wide);
    const last = one.querySelector(".last");
    last?.classList.remove("out");
    smaller(last ? 9 : 20);
    if (last && wide()) { // the CV that goes with the letter has the link too
      last.classList.add("out");
      one.style.fontSize = "";
      smaller(20);
    }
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
  // The line of a job and of a school. A place there has what the company does after it: "Berlin, parcel tracking, 180 people".
  const bare = (/** @type {string} */ text) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const top = /** @type {HTMLElement | null} */ (row.querySelector("[data-short]"));
  const home = bare(top?.dataset.long ?? top?.textContent ?? "");
  for (const line of /** @type {NodeListOf<HTMLElement>} */ (doc.querySelectorAll(".job-heading, .edu-title"))) {
    line.style.fontSize = "";
    const at = line.querySelector(".place");
    const around = at?.parentElement;
    around?.classList.remove("out");
    const wraps = () => { const range = doc.createRange(); range.selectNodeContents(line); const [first, ...rest] = range.getClientRects(); return rest.some(({ top }) => top > first.bottom - 2); };
    const inIt = (/** @type {Element} */ one) => Boolean(held?.isContentEditable && (held.contains(one) || one.contains(held))); // what they write in stays whole
    const [, town, about] = at?.textContent?.match(/^([^,]+)(, .+)$/) ?? [];
    const school = line.querySelector(".school");
    const org = line.querySelector(".edu-org");
    if (at && about && !inIt(at) && home.includes(bare(town)) && /\d|(?:\p{L}+[^\p{L}]+){2}\p{L}/u.test(about)) hide(at, 0, town.length + 2); // the top of the page says it already
    // "Génie Logiciel, INSAT at Institut National des Sciences Appliquées et de Technologie" names the school twice.
    const [twice, short] = school?.textContent?.match(/(?:, | \()(\p{Lu}{3,9})\)?$/u) ?? [];
    const big = (org?.textContent?.match(/(?<!\p{L})\p{Lu}/gu) ?? []).join("");
    const full = parseFloat(getComputedStyle(line).fontSize);
    const small = (/** @type {number} */ least) => largest(line, Array.from({ length: Math.round((1 - least) * 50) }, (_, n) => `${(full * (0.98 - n * 0.02)).toFixed(2)}px`), wraps);
    const last = org?.textContent?.lastIndexOf(", ") ?? -1;
    for (const step of [
      () => { if (school && twice && big.startsWith(short) && !inIt(school)) hide(school, (school.textContent ?? "").length - twice.length, (school.textContent ?? "").length); },
      () => { if (at && about && !inIt(at) && !at.querySelector(".rest")) hide(at, town.length, town.length + about.length); else if (at && !inIt(at)) around?.classList.add("out"); },
      () => { if (at && !inIt(at)) around?.classList.add("out"); },
      () => small(0.86),
      () => { if (org && last > 0 && !inIt(org)) { hide(org, last, (org.textContent ?? "").length); line.style.fontSize = ""; } small(0.6); },
    ]) { if (!wraps()) break; step(); }
  }
  const [title, place, permit] = [/** @type {HTMLElement | null} */ (doc.querySelector(".header-title")), /** @type {HTMLElement | null} */ (row.querySelector("[data-short]")), /** @type {HTMLElement | null} */ (row.querySelector(".permit"))];
  const wraps = () => { const [first, ...rest] = [...row.children].filter((one) => !one.matches(".up, .out")); return rest.length > 0 && box(/** @type {Element} */ (rest.at(-1))).top > box(first).bottom - 2; };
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
  for (const one of row.querySelectorAll(".out")) one.classList.remove("out");
  title?.style.removeProperty("padding-inline-end");
  for (const one of [place, permit]) { one?.classList.remove("up", "beside"); one?.style.removeProperty("right"); }
  if (permit) up(permit);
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
  // Then the links give way one by one, and only from view: the page keeps their words, so nothing they type is lost.
  const caret = doc.getSelection()?.anchorNode ?? null;
  const links = [.../** @type {NodeListOf<HTMLAnchorElement>} */ (row.querySelectorAll('a:not([href^="mailto:"], [href^="tel:"])'))].filter((one) => !one.contains(caret));
  const known = (/** @type {string} */ name) => links.filter((one) => one.href.toLowerCase().includes(name));
  const [linkedin, github] = [known("linkedin.com/"), known("github.com/")];
  const sites = links.filter((one) => !linkedin.includes(one) && !github.includes(one)).reverse();
  // Whoever writes code shows it on GitHub. For everybody else LinkedIn says more.
  const codes = /engineer|develop|program|software|scien|machine|data|research|\b(?:ai|ml|sre|devops|tech)\b/i.test(title?.textContent ?? "");
  // "tara.dev" is the site of Tara, whatever comes after it. "behance.net" is nobody's.
  const theirs = (/** @type {string} */ host) => (name?.textContent ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).some((word) => word.length > 2 && host.toLowerCase().includes(word));
  const steps = [
    ...sites.map((one) => () => {
      const text = /** @type {Text | null} */ (one.firstChild);
      const at = one.childNodes.length === 1 && text?.nodeType === 3 ? text.data.indexOf("/") : -1;
      if (!text || at < 0 || !theirs(text.data.slice(0, at))) return;
      const rest = doc.createElement("span");
      rest.className = "rest out";
      const path = text.splitText(at);
      path.replaceWith(rest);
      rest.append(path);
    }),
    ...[...sites, ...(codes ? [...linkedin, ...github] : [...github, ...linkedin])].map((one) => () => one.classList.add("out")),
  ];
  for (const step of steps) {
    if (!wraps()) break;
    step();
    row.style.fontSize = "";
    shrink(9.9 / body);
  }
  shrink(4 / body); // never a second row, also while the caret is in the link that would go
  return [...row.querySelectorAll(":scope > .out")].map((one) => one.textContent ?? "");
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
        // Some readers of a PDF measure a gap by the larger letters beside it, and would join the two words.
        if (look.s > 1 && /^\s/.test(span.nextSibling?.textContent ?? "")) span.style.marginInlineEnd = `${((look.s - 1) * 0.15).toFixed(3)}em`;
      }
    }
  }
}
