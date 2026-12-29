// Changes to a CV. Each takes the CV and returns a new one, so undo only has to keep the old ones.
import { cleanDesign, readable } from "./design.mjs";
import { inBrackets, siteText } from "./one-row.mjs";
import { asPrinted, cut, lineRuns, marksOf, onPage, orderOf, paperHtml, plain, toMarkdown, usualName, wholeOrder } from "./paper.mjs";
import { datesAlike, periodKey } from "./periods.mjs";

/** @typedef {import("./types").Cv} Cv */

const keysOf = (path) => path.split(".").map((key) => (/^\d+$/.test(key) ? Number(key) : key));
export const getAt = (cv, path) => keysOf(path).reduce((value, key) => value?.[key], cv);

/** @param {Cv} cv @returns {Cv} */
export function setAt(cv, path, value) {
  const put = (node, [key, ...rest]) => {
    const copy = Array.isArray(node) ? [...node] : { ...node };
    copy[key] = rest.length ? put(node[key], rest) : value;
    return copy;
  };
  return put(cv, keysOf(path));
}

/** The list an item is in and its place there: "experience.0.bullets.2" is 2 in "experience.0.bullets". */
export function placeOf(item) {
  const dot = item.lastIndexOf(".");
  return { list: item.slice(0, dot), at: Number(item.slice(dot + 1)) };
}

const PLACE = /^(?:experience|education)\.\d+\.location$/;
/** The words of a line as they stand on the page. A link in the contact row is there as people say it, the place of a job has no brackets of its own, and a heading that they gave no name has its usual one. @param {Cv} cv @returns {string} */
export function textAt(cv, path) {
  const value = getAt(cv, path) ?? (path.startsWith("sections.") ? usualName(path.slice(9)) : "");
  return value && typeof value === "object" ? siteText(value) : PLACE.test(path) ? inBrackets(String(value)) : String(value);
}

/** The lines that have a place, by their words: from the top of the page down, as `paint` counts them, and what is hidden after that. @param {Cv} cv @returns {Map<string, string[]>} */
function byWords(cv) {
  const paths = [cv, { ...cv, hidden: [] }].flatMap((one) => [...paperHtml(one).matchAll(/ data-path="([^"]+)"/g)].map(([, path]) => path));
  const lines = new Map();
  for (const path of new Set(paths)) { const words = plain(textAt(cv, path)); lines.set(words, [...(lines.get(words) ?? []), path]); }
  return lines;
}
const marksOn = (cv, words) => (cv.marks && Object.hasOwn(cv.marks, words) ? cv.marks[words] : []);
/** Which of the lines with the same words this one is. @param {Cv} cv @param {string} path */
export const nthOf = (cv, path) => byWords(cv).get(plain(textAt(cv, path)))?.indexOf(path) ?? 0;
/** The looks of a CV, by the line that has them. @param {Cv} cv */
const looksOf = (cv) => new Map([...byWords(cv)].flatMap(([words, paths]) => paths.map((path, nth) => [path, marksOn(cv, words).filter(([, , , at]) => at === undefined || at === nth).map(([start, end, look]) => [start, end, look])])));
/** The CV with these looks. A look says which line it is on only where others have the same words, so it stays with its words when I write the page again. */
const withLooks = (cv, looks) => ({ ...cv, marks: Object.fromEntries([...byWords(cv)].flatMap(([words, paths]) => {
  const all = paths.flatMap((path, nth) => (looks.get(path) ?? []).map((mark) => (paths.length > 1 ? [...mark, nth] : mark)));
  return words && all.length ? [[words, all]] : [];
})) });
/** The CV after lines changed their place on the page, each with its own look. `to`: where a line stands now, or null when it is gone. @param {Cv} cv as it was @param {Cv} next @param {(path: string) => string | null} [to] @returns {Cv} */
export const relook = (cv, next, to = (path) => path) => (cv.marks ? withLooks(next, new Map([...looksOf(cv)].map(([path, look]) => [to(path), look]))) : next);
/** A list in another order. `from` says for each place which one stands there now, and -1 is `entry`, a new one. */
function relist(cv, list, from, entry) {
  const all = getAt(cv, list);
  return relook(cv, setAt(cv, list, from.map((n) => (n < 0 ? entry : all[n]))), (path) => {
    if (!path.startsWith(`${list}.`)) return path;
    const [n, ...rest] = path.slice(list.length + 1).split(".");
    const at = from.indexOf(Number(n));
    return at < 0 ? null : [list, at, ...rest].join(".");
  });
}

/** "linkedin/tara" as the address it stands for, the other way round from `shownUrl`. */
const fullUrl = (text) => { const url = text.trim().replace(/^linkedin\//i, "www.linkedin.com/in/").replace(/^(github|gitlab|medium)\//i, "$1.com/"); return !url || /^https?:/i.test(url) ? url : `https://${url}`; };

/** What is true of them wherever it stands. A change to one keeps what it was in `was`, so saving knows what to put right in their files too. */
export const FACTS = { candidate: ["name", "location", "email", "phone", "linkedin", "github", "portfolio"], experience: ["role", "company", "location", "dates"], education: ["title", "org", "location", "year", "description"], certifications: ["title", "org", "year"] };
const LINKS = ["linkedin", "github", "portfolio"];

/** @param {Cv} cv @param {string} path @param {import("./types").Run[]} typed what the line says now, with how it looks @returns {Cv} */
export function setRuns(cv, path, typed) {
  let runs = typed.map((run) => ({ ...run, text: asPrinted(run.text) })); // a look is kept under the words as they print
  if (plain(toMarkdown(runs)) !== runs.map((run) => run.text).join("")) runs = runs.map(beside); // "A*" cannot be bold between stars
  const keys = path.split(".");
  const field = keys.at(-1);
  const home = keys.slice(0, -1).join(".");
  const linked = /^(?:awards|certifications)\.\d+\.title$/.test(path) && getAt(cv, home).url; // its link stands beside its words
  const text = toMarkdown(linked ? runs.map((run) => ({ ...run, href: null })) : runs);
  const same = !linkable(path) && text === plain(textAt(cv, path)); // only its look is new, so the file keeps what it says: a link its whole address
  let next = setAt(cv, path, same ? getAt(cv, path) : home === "candidate" && LINKS.includes(field) ? { url: fullUrl(text), display: text } : text);
  if (linked && linkable(path)) next = setAt(next, `${home}.url`, runs.find((run) => run.href)?.href);
  if (FACTS[keys[0]]?.includes(field) && !getAt(cv, home).was) next = setAt(next, `${home}.was`, Object.fromEntries(FACTS[keys[0]].map((fact) => [fact, getAt(cv, home)[fact]])));
  const marks = marksOf(runs);
  return cv.marks || marks.length ? withLooks(next, looksOf(cv).set(path, marks)) : next;
}
/** @param {Cv} cv @param {string} path @returns {import("./types").Run[]} */
export function runsAt(cv, path) {
  const text = textAt(cv, path);
  const url = /^(?:awards|certifications)\.\d+\.title$/.test(path) && getAt(cv, placeOf(path).list).url;
  const marks = marksOn(cv, plain(text));
  const nth = marks.some((mark) => mark.length > 3) ? nthOf(cv, path) : 0;
  const runs = lineRuns(text, marks.filter(([, , , at]) => at === undefined || at === nth));
  return url ? runs.map((run) => ({ ...run, href: run.href ?? url })) : runs;
}

/** Lines whose words other parts of Callback read as they are. Their bold is a look, and stands beside the words. */
const PLAIN = /^(?:candidate|sections|education|certifications)\.|\.(?:role|company|location|dates|year|org|badge|category|name)$/;
/** Lines that can hold a link. */
export const linkable = (path) => !PLAIN.test(path) || /^projects\.\d+\.name$/.test(path);

/** @typedef {{ path: string, start: number, end: number, heavy?: boolean }} Part a stretch of one line. `heavy`: the line is bold by design. */
/** Whether all of a stretch looks so. @param {Cv} cv @param {Part} part @param {import("./types").Format} format */
export function has(cv, { path, start, end, heavy }, { bold, italic, underline }) {
  const all = cut(cut(runsAt(cv, path), start)[1], end - start)[0];
  const words = all.filter((run) => run.text.trim());
  const picked = words.length ? words : all;
  return picked.length > 0 && picked.every(({ bold: strong, em, look }) => (bold ? (look?.w ? look.w === 700 : strong || Boolean(heavy)) : italic ? em || Boolean(look?.i) : underline ? Boolean(look?.u) : false));
}

/** Change how stretches of lines look. Bold, italic and underlined go off again when all of them have it. @param {Cv} cv @param {Part[]} parts @param {import("./types").Format} format @returns {Cv} */
export function format(cv, parts, format) {
  const on = !parts.every((part) => has(cv, part, format));
  /** @param {import("./types").Run} run @param {Part} part @returns {import("./types").Run} */
  const change = (run, { path, heavy }) => {
    if (format.clear) return { ...run, bold: false, em: false, look: null };
    if ("href" in format) return { ...run, href: format.href || null };
    const look = { ...run.look };
    const put = (key, value) => { if (value) look[key] = value; else delete look[key]; };
    const inWords = !heavy && !PLAIN.test(path); // its bold stands in the words
    if (format.bold) put("w", !inWords && (heavy ? !on && 400 : on && 700));
    if (format.italic) put("i", on && 1);
    if (format.underline) put("u", on && 1);
    if ("color" in format) put("c", format.color);
    if (format.scale) { const size = Math.round(Math.min(2, Math.max(0.7, (look.s ?? 1) * format.scale)) * 100) / 100; put("s", Math.abs(size - 1) > 0.03 && size); }
    return { ...run, bold: format.bold && inWords ? on : run.bold, em: format.italic ? false : run.em, look: Object.keys(look).length ? look : null };
  };
  return parts.filter(({ path }) => !("href" in format) || linkable(path)).reduce((next, part) => {
    const [before, rest] = cut(runsAt(next, part.path), part.start);
    const [picked, after] = cut(rest, part.end - part.start);
    return setRuns(next, part.path, [...before, ...picked.map((run) => change(run, part)), ...after]);
  }, cv);
}

/** What of a page is look and not words: a page I write again keeps it. @param {Cv} cv @returns {Partial<Cv>} */
export const lookOf = ({ order, moved, sections, hidden, more, design, marks }) => ({ order, moved, sections, hidden, more, design, marks });
/** `next` with each thing of `now` that is not as it `was`, one by one. */
const withChanges = (next = {}, was = {}, now = {}) => Object.fromEntries([...new Set([...Object.keys(next), ...Object.keys(now)])].map((key) => {
  const [theirs, old, mine] = [next, was, now].map((one) => one[key]);
  if (JSON.stringify(old) === JSON.stringify(mine)) return [key, theirs];
  return [key, mine && typeof mine === "object" && !Array.isArray(mine) ? withChanges(theirs, old, mine) : mine];
}).filter(([, value]) => value !== undefined));
/** A new version of the page, with what they changed in how it looks since the one that `was` there. @param {Cv} next @param {Cv} was @param {Cv} now @returns {Cv} */
export const withLookOf = (next, was, now) => ({ ...next, ...lookOf(withChanges(lookOf(next), lookOf(was), lookOf(now))) });

export const isBullet = (item) => /^(?:(?:experience|projects)\.\d+\.bullets|more\.\d+\.lines)\.\d+$/.test(item);
const EMPTY = { projects: { name: "", description: "" }, awards: { title: "", org: "" }, skills: { category: "", items: "" }, competencies: "" };

const without = (all, at) => all.map((_, n) => n).filter((n) => n !== at);
/** @param {Cv} cv @returns {{ cv: Cv, item: string } | null} null when it is already at the end */
export function moveItem(cv, item, to) {
  const { list, at } = placeOf(item);
  const all = list === "order" ? orderOf(cv) : getAt(cv, list);
  if (to < 0 || to >= all.length || to === at) return null;
  if (list === "order") {
    const order = wholeOrder(cv).filter((key) => key !== all[at]);
    order.splice(order.indexOf(all[to]) + (to > at ? 1 : 0), 0, all[at]);
    return { cv: relook(cv, { ...cv, order, moved: true }), item: `${list}.${to}` }; // from now on the order is theirs
  }
  const next = without(all, at);
  next.splice(to, 0, at);
  return { cv: relist(cv, list, next), item: `${list}.${to}` };
}

/** A job keeps one empty bullet, and the page one empty job, so there is always a line to click. A section of ours is hidden with all that is in it, and one of theirs goes. @param {Cv} cv */
export function removeItem(cv, item) {
  const { list, at } = placeOf(item);
  if (list === "order") {
    const key = orderOf(cv)[at];
    const own = cv.more?.findIndex(({ id }) => id === key) ?? -1;
    return own >= 0 ? relist(hide(cv, key, false), "more", without(cv.more, own)) : hide(cv, key); // the next one of theirs can get its id
  }
  const next = relist(cv, list, without(getAt(cv, list), at));
  if (getAt(next, list).length) return next;
  if (item === "experience.0") return ["role", "company", "location", "dates", "context"].reduce((page, key) => setRuns(page, `${item}.${key}`, []), setAt(cv, `${item}.bullets`, [""]));
  return /^experience\.\d+\.bullets$/.test(list) ? setAt(next, list, [""]) : next;
}

/** A section goes off the page, or comes back with all that is in it. @param {Cv} cv @param {string} key @param {boolean} [off] @returns {Cv} */
export const hide = (cv, key, off = true) => relook(cv, { ...cv, hidden: [...(cv.hidden ?? []).filter((one) => one !== key), ...(off ? [key] : [])] });

/** @param {Cv} cv @param {string} item @param {unknown} [value] empty unless given @returns {{ cv: Cv, item: string } | null} */
export function addAfter(cv, item, value) {
  const { list, at } = placeOf(item);
  const entry = value ?? (isBullet(`${list}.0`) ? "" : EMPTY[list]);
  if (entry === undefined) return null;
  const next = without(getAt(cv, list), -1);
  next.splice(at + 1, 0, -1);
  return { cv: relist(cv, list, next, entry), item: `${list}.${at + 1}` };
}

/** A new empty line in a section, which comes on the page with it. "own" is a new section with a name of their own. @param {Cv} cv @param {string} key @returns {{ cv: Cv, item: string }} */
export function addTo(cv, key) {
  const shown = cv.hidden?.includes(key) ? hide(cv, key, false) : cv;
  if (key === "summary") return { cv: { ...shown, summary: cv.summary ?? "" }, item: "summary" };
  if (key !== "own") return /** @type {{ cv: Cv, item: string }} */ (addAfter({ ...shown, [key]: cv[key] ?? [] }, `${key}.${(cv[key]?.length ?? 0) - 1}`));
  const more = cv.more ?? [];
  const id = `own${Math.max(0, ...more.map((one) => Number(one.id.slice(3)))) + 1}`;
  return { cv: { ...cv, more: [...more, { id, name: "", lines: [""] }] }, item: `more.${more.length}.name` };
}

/** A new empty bullet under the line they are in, or as the last of its job, its project or their own section. @param {Cv} cv @param {string} path */
export function addBullet(cv, path) {
  const [home, kind] = /^(experience|projects|more)\.\d+/.exec(path) ?? [];
  if (!home) return null;
  const list = `${home}.${kind === "more" ? "lines" : "bullets"}`;
  const all = getAt(cv, list) ?? [];
  return addAfter(setAt(cv, list, all), isBullet(path) ? path : `${list}.${all.length - 1}`);
}

/** Enter inside a bullet: what is after the caret becomes the next bullet. @param {Cv} cv @param {string} item @param {number} offset */
export function splitBullet(cv, item, offset) {
  const [left, right] = cut(runsAt(cv, item), offset);
  if (left.length) left.at(-1).text = left.at(-1).text.trimEnd();
  if (right.length) right[0].text = right[0].text.trimStart();
  const next = addAfter(setRuns(cv, item, left), item);
  return next && { ...next, cv: setRuns(next.cv, next.item, right) };
}

/**
 * Lines from the clipboard, at a place in a bullet: each is a bullet, the first after what stands before that place. What stands after it follows the last one, or is a bullet of its own when they copied whole lines (`apart`).
 * @param {Cv} cv @param {string} item @param {number} offset @param {import("./types").Run[][]} lines @param {boolean} apart @returns {{ cv: Cv, item: string, offset: number }} where the caret goes
 */
export function putLines(cv, item, offset, lines, apart) {
  const [before, after] = cut(runsAt(cv, item), offset);
  const all = lines.map((line, n) => [...(n ? [] : before), ...line, ...(n === lines.length - 1 && !apart ? after : [])]);
  let last = { cv: setRuns(cv, item, all[0]), item };
  for (const line of [...all.slice(1), ...(apart && after.length ? [after] : [])]) { const put = addAfter(last.cv, last.item); last = { ...put, cv: setRuns(put.cv, put.item, line) }; }
  const { list, at } = placeOf(item);
  return { cv: last.cv, item: `${list}.${at + lines.length - 1}`, offset: (lines.length === 1 ? offset : 0) + lines.at(-1).reduce((sum, { text }) => sum + text.length, 0) };
}

const SPACE = { text: " ", bold: false, em: false, href: null, look: null };
/** Backspace at the start of a bullet: it joins the one above. @param {Cv} cv */
export function joinWithPrevious(cv, item) {
  const { list, at } = placeOf(item);
  if (at === 0) return null;
  const [above, below] = [runsAt(cv, `${list}.${at - 1}`), runsAt(cv, item)];
  const words = above.map((run) => run.text).join("");
  const space = words && below.length && !/\s$/.test(words) ? [SPACE] : [];
  const without = removeItem(setRuns(cv, item, []), item); // its looks go with it
  return { cv: setRuns(without, `${list}.${at - 1}`, [...above, ...space, ...below]), item: `${list}.${at - 1}`, offset: words.length + space.length };
}

/** The bold and the italics of words, kept beside them. @param {import("./types").Run} run @returns {import("./types").Run} */
const beside = ({ bold, em, look, ...run }) => ({ ...run, bold: false, em: false, look: bold || em ? { ...look, ...(bold && { w: 700 }), ...(em && { i: 1 }) } : look });
/** Bold and italics as this line keeps them, and a link only where one can stand. */
const fitting = (path, runs) => (PLAIN.test(path) ? runs.map((run) => ({ ...beside(run), href: linkable(path) ? run.href : null })) : runs);
/** Put words where a stretch of a line was. @param {Cv} cv @param {string} path @param {number} start @param {number} end @param {import("./types").Run[]} runs @returns {Cv} */
export function putIn(cv, path, start, end, runs) {
  const [before, rest] = cut(runsAt(cv, path), start);
  return setRuns(cv, path, [...before, ...fitting(path, runs), ...cut(rest, end - start)[1]]);
}

// Word puts a tab after the mark of a list. "3. Platz" with a space is a third place, and "§ 15a" is a law.
const MARK = /^\s*(?:[•▪▫‣◦●○■□➢✓·]\s*|§\t\s*|[-–—*]\s+|o\t\s*|(?:\d{1,2}|[a-z])[.)]\t\s*)/i;
/** The lines of a text from elsewhere, without the marks of a list, as Word and a web page put them there. @param {string} text @returns {string[]} */
export const pastedLines = (text) => text.split(/\r?\n/).map((line) => line.replace(MARK, "").replace(/\s+/g, " ")).filter((line) => line.trim());

const inWord = (char) => /[\p{L}\p{N}]/u.test(char ?? "");
/** Words they drag to another place, in their line or in another. A space goes and comes with them, so no two words stand together and none stand two spaces apart. Null when they land where they were. @param {Cv} cv @param {{ path: string, start: number, end: number }} part @param {string} to the line @param {number} at the place in it @returns {{ cv: Cv, start: number, end: number } | null} */
export function moveWords(cv, { path, start, end }, to, at) {
  if (to === path && at >= start && at <= end) return null;
  const [from, line] = [path, to].map((where) => runsAt(cv, where).map((run) => run.text).join(""));
  const words = cut(cut(runsAt(cv, path), start)[1], end - start)[0];
  const after = from[end] === " " && (!start || from[start - 1] === " ");
  const before = !after && start > 0 && from[start - 1] === " " && (end === from.length || /[,.;:!?)\]]/.test(from[end]));
  const [first, last] = [start - Number(before), end + Number(after)];
  const whole = !(inWord(line[at - 1]) && inWord(line[at])); // and not into the middle of a word
  // "40%" and "C++" are words too. Only a bracket and a comma stand close.
  const space = (one, other) => (whole && /[^\s(\[]/.test(one ?? "") && /[^\s)\],.;:!?]/.test(other ?? "") ? [SPACE] : []);
  const [left, right] = [space(line[at - 1], from[start]), space(from[end - 1], line[at])];
  const spot = (to === path && at >= last ? at - (last - first) : to === path && at > first ? first : at) + left.length;
  const put = putIn(putIn(cv, path, first, last, []), to, spot - left.length, spot - left.length, [...left, ...words, ...right]);
  return { cv: put, start: spot, end: spot + end - start };
}

/** What moves as one with this line in it: the bullet itself, or the project it is the name of. Null for a line that stands alone. */
const itemOf = (path) => (isBullet(path) || /^competencies\.\d+$/.test(path) ? path : /^(?:experience|projects|education|certifications|awards|skills)\.\d+/.exec(path)?.[0] ?? null);

/** What stands together in what they picked over several lines: bullets of one list, or else whole entries of one section. Null when it is neither. @param {string[]} paths @returns {import("./types").Together | null} */
export function together(paths) {
  const among = (/** @type {(string | null)[]} */ items) => {
    const places = items.map((item) => (item ? placeOf(item) : null));
    const list = places[0]?.list;
    return list && places.every((place) => place?.list === list) ? { list, from: Math.min(...places.map((place) => place?.at ?? 0)), to: Math.max(...places.map((place) => place?.at ?? 0)) } : null;
  };
  return among(paths.map((path) => (isBullet(path) ? path : null))) ?? among(paths.map((path) => itemOf(path.replace(/\.bullets\.\d+$/, ""))));
}
/** The least that can move with all of these lines in it, when they stand in more than one list: whole entries of one section, or whole sections. Null with a line of the top of the page, which stays there. @param {Cv} cv @param {string[]} paths @returns {import("./types").Together | null} */
export function around(cv, paths) {
  const keys = paths.map((path) => (path.startsWith("sections.") ? path.slice(9) : sectionOf(cv, path)));
  const order = orderOf(cv);
  const span = (list, places) => (places.length && places.every((at) => at >= 0) ? { list, from: Math.min(...places), to: Math.max(...places), whole: true } : null);
  const entries = paths.map((path) => itemOf(path.replace(/\.bullets\.\d+$/, "")));
  return new Set(keys).size === 1 && entries.every(Boolean) ? span(keys[0], entries.map((entry) => placeOf(entry).at)) : span("order", keys.map((key) => order.indexOf(key)));
}
/** How many can stand in a place of this list. @param {Cv} cv @param {string} list */
export const sizeOf = (cv, list) => (list === "order" ? orderOf(cv).filter((key) => onPage(cv, key)) : getAt(cv, list) ?? []).length;
/** They move as one, so what stood beside them goes to their other side. @param {Cv} cv @param {import("./types").Together} those @param {number} by @returns {Cv | null} null when there is no more room that way */
export function moveTogether(cv, { list, from, to }, by) {
  if (!by || from + by < 0 || to + by >= sizeOf(cv, list)) return null;
  const way = Math.sign(by);
  let next = cv;
  for (let n = 0; n !== by; n += way) next = /** @type {{ cv: Cv }} */ (moveItem(next, `${list}.${way < 0 ? from + n - 1 : to + n + 1}`, way < 0 ? to + n : from + n)).cv;
  return next;
}
/** @param {Cv} cv @param {import("./types").Together} those @returns {Cv} */
export const removeTogether = (cv, { list, from, to }) => Array.from({ length: to - from + 1 }, (_, n) => to - n).reduce((next, at) => removeItem(next, `${list}.${at}`), cv);

/**
 * What they picked across several lines goes. Bullets and entries with nothing left go too, and what is left of the first and the last bullet of one list becomes one line.
 * @param {Cv} cv @param {{ path: string, start: number, end: number }[]} parts in page order @param {boolean} [writes] something comes in their place @returns {{ cv: Cv, path: string, offset: number }} where the caret goes
 */
export function cutAcross(cv, parts, writes = false) {
  const [first, last] = [parts[0], /** @type {typeof parts[0]} */ (parts.at(-1))];
  const emptied = parts.reduce((page, { path, start, end }) => putIn(page, path, start, end, []), cv);
  let next = emptied;
  const inOneList = first !== last && isBullet(first.path) && isBullet(last.path) && placeOf(first.path).list === placeOf(last.path).list;
  if (inOneList) {
    const { list, at } = placeOf(first.path);
    for (let n = placeOf(last.path).at - 1; n > at; n -= 1) next = removeItem(next, `${list}.${n}`);
    next = /** @type {{ cv: Cv }} */ (joinWithPrevious(next, `${list}.${at + 1}`)).cv;
    return { cv: next, path: first.path, offset: first.start };
  }
  const empty = (item) => { const it = getAt(next, item); return typeof it === "string" ? !it : Object.entries(it).every(([key, value]) => key === "was" || key === "url" || key === "location" || // it is not on the page where the top says it already
     (Array.isArray(value) ? value.every((one) => !one) : !value)); };
  const bullets = parts.slice(1).map(({ path }) => path).filter(isBullet);
  const items = [...new Set(parts.slice(1).map(({ path }) => itemOf(path.replace(/\.bullets\.\d+$/, ""))).filter((item) => item && !isBullet(item)))];
  // From the end, so the numbers of what is still to go stay right.
  for (const item of [...bullets.reverse(), ...items.reverse()]) if (item !== itemOf(first.path) && empty(item)) next = removeItem(next, item);
  for (let n = (next.more?.length ?? 0) - 1; n >= 0; n -= 1) {
    const { name, lines: own } = next.more[n];
    if (name || own.some(Boolean)) continue;
    if (!first.path.startsWith(`more.${n}.`)) next = relist(next, "more", without(next.more, n));
    else if (!own.length) next = setAt(next, `more.${n}.lines`, [""]); // the caret goes there, and what they write next
  }
  // A whole section with its heading keeps the name it had. What they write now is its first line: in the heading it would be gone with the next save, which hides a section that has nothing in it.
  const gone = (/** @type {string} */ key) => (key === "summary" ? !next.summary : key === "experience" ? next.experience.every((_, n) => empty(`experience.${n}`)) : !onPage(next, key));
  const [key, ...others] = parts.map(({ path }) => path.match(/^sections\.(\w+)$/)?.[1]);
  for (const one of [key, ...others]) if (one && gone(one)) { const { [one]: _gone, ...sections } = next.sections ?? {}; next = { ...next, sections: cv.sections?.[one] === undefined ? sections : { ...sections, [one]: cv.sections[one] } }; }
  if (key && gone(key)) {
    if (key === "experience") return { cv: next, path: "experience.0.role", offset: 0 };
    if (key === "summary") return { cv: next, path: key, offset: 0 };
    if (!writes) return { cv: next, path: first.path, offset: 0 };
    if (!(key in EMPTY)) return { cv: { ...next, [key]: [emptied[key][0]] }, path: `${key}.0.title`, offset: 0 }; // a school or a certificate is one of their history, and a save asks about what they changed in it
    const added = addTo(next, key);
    return { cv: added.cv, path: typeof EMPTY[key] === "string" ? added.item : `${added.item}.${Object.keys(EMPTY[key])[0]}`, offset: 0 };
  }
  return { cv: next, path: first.path, offset: first.start };
}

/** What an entry can also say, and has no line for: a save leaves out what is empty. @param {Cv} cv @param {string} path a line of it @returns {{ path: string, say: string }[]} */
export function canSay(cv, path) {
  const [, item, kind] = path.match(/^((projects|awards|skills)\.\d+)\./) ?? [];
  const more = { projects: [["description", "What it does"], ["badge", "Its date or kind"]], awards: [["org", "Who gave it"], ["year", "Its year"]], skills: [["category", "The kind of skill"]] }[kind] ?? [];
  return more.filter(([field]) => getAt(cv, item)?.[field] === undefined && !(field === "description" && getAt(cv, item)?.bullets?.length)).map(([field, say]) => ({ path: `${item}.${field}`, say }));
}

/** The CV as the editor draws it, with an empty place for all that an entry can also say. Nothing of it is saved or printed. @param {Cv} cv @returns {Cv} */
export const withPlaces = (cv) => ["projects", "awards", "skills"].flatMap((kind) => (cv[kind] ?? []).flatMap((_, n) => canSay(cv, `${kind}.${n}.`))).reduce((page, { path }) => setAt(page, path, ""), cv);

/** Where the caret goes: to this line, or to the closest one above when a place or a date with nothing in it is not drawn any more. @param {string[]} before the lines as they stood @param {string[]} after as they stand now @param {string} path @returns {string | undefined} */
export const lineNear = (before, after, path) => (after.includes(path) ? path : before.slice(0, Math.max(0, before.indexOf(path))).findLast((one) => after.includes(one)));

/** Every line that can be edited, in page order. @param {Cv} cv @returns {{ path: string, text: string }[]} */
export function linesOf(cv) {
  const lines = [];
  const add = (path) => { if (typeof getAt(cv, path) === "string") lines.push({ path, text: getAt(cv, path) }); };
  add("candidate.title");
  add("summary");
  cv.competencies?.forEach((_, n) => add(`competencies.${n}`));
  cv.experience.forEach((job, n) => { add(`experience.${n}.context`); job.bullets.forEach((_, b) => add(`experience.${n}.bullets.${b}`)); });
  cv.projects?.forEach((project, n) => { add(`projects.${n}.name`); add(`projects.${n}.description`); project.bullets?.forEach((_, b) => add(`projects.${n}.bullets.${b}`)); add(`projects.${n}.tech`); });
  cv.awards?.forEach((_, n) => { add(`awards.${n}.title`); add(`awards.${n}.org`); });
  cv.skills?.forEach((_, n) => { add(`skills.${n}.category`); add(`skills.${n}.items`); });
  cv.more?.forEach(({ lines: own }, n) => own.forEach((_, l) => add(`more.${n}.lines.${l}`)));
  return lines;
}

/** The section a line is in, as `order` and `hidden` name it. @param {Cv} cv @param {string} path */
export const sectionOf = (cv, path) => { const [part, n] = path.split("."); return part === "more" ? cv.more?.[Number(n)]?.id ?? part : part; };

/** The lines that are on the page: those of a hidden section are not. @param {Cv} cv */
export const linesOn = (cv) => linesOf(cv).filter(({ path }) => path.startsWith("candidate.") || onPage(cv, sectionOf(cv, path)));

/** Whether a line leaves half a row white. One row may be shorter than two may end: a short line is quick to read. @param {{ rows: number, last: number } | null} row */
export const loose = (row) => Boolean(row) && row.last < (row.rows > 1 ? 0.5 : 0.6);

/** "In 2024", "March 2024" and "(2024)" are years. "2000 teachers" is not. */
const YEAR = /(?:\b(?:in|since|from|to|until|by|during|of|early|late|mid|spring|summer|autumn|fall|winter|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)\.?\s+|\()(?:19|20)\d\d\b/gi;
const FIGURE = /(?<![\p{L}\d.-])\d|\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|dozens?|half|third|quarter|halv(?:ed|ing)|doubl(?:ed|ing)|tripl(?:ed|ing)|twice|hundreds?|thousands?|millions?)\b/iu;
/** The lines about work that name no figure: the first to ask about, because a number is what an employer remembers. @param {Cv} cv @returns {{ path: string, text: string }[]} */
export const withoutFigure = (cv) => linesOn(cv).filter(({ path, text }) => /\.bullets\.|^projects\.\d+\.description$/.test(path) && text.split(/\s+/).length > 3 && !FIGURE.test(plain(text).replace(YEAR, "")));

/** What a project was: the line under its name, and its bullets. @param {{ description?: string, bullets?: string[] }} project @returns {string[]} */
export const projectLines = ({ description, bullets = [] }) => [description ?? "", ...bullets].filter(Boolean);

const words = (text) => new Set((plain(text).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.+#%]*/gu) ?? []).map((word) => word.replace(/\.+$/, "")).filter((word) => word.length > 3 || /\d/.test(word)));

/** How much of `text` is also in `other`, 0 to 1. */
export function overlap(text, other) {
  const wanted = words(text);
  if (!wanted.size) return 0;
  const found = words(other);
  return [...wanted].filter((word) => found.has(word)).length / wanted.size;
}

/** The line on the page that still says what `quote` says, after any edits. @param {Cv} cv @returns {string | null} */
export function lineSaying(cv, quote) {
  if (!quote) return null;
  const [best] = linesOn(cv).map(({ path, text }) => ({ path, score: plain(text) === plain(quote) ? 2 : overlap(quote, text) })).sort((a, b) => b.score - a.score);
  return best?.score >= 0.6 ? best.path : null;
}

const asSaid = (text) => plain(text).replace(/\s+/g, " ").replace(/ (?=[,.;:])/g, "").trim();
/** Whether a claim is the whole of a line, or whole sentences or a whole skill of it. @param {string} text @param {string} claim */
export function holds(text, claim) {
  const [line, part] = [asSaid(text), asSaid(claim).replace(/[.!?]+$/, "")];
  for (let at = part ? line.indexOf(part) : -1; at >= 0; at = line.indexOf(part, at + 1)) {
    if (/(?:^|[.!?] |\| ?)$/.test(line.slice(0, at)) && /^(?:[.!?]*$|[.!?]+ | ?\|)/.test(line.slice(at + part.length))) return true;
  }
  return false;
}
/** The line that a claim I am not sure of stands in: I check a CV sentence by sentence and skill by skill, and the first line of a project with its name before it. @param {Cv} cv @param {string} claim @returns {string | null} */
export function lineHolding(cv, claim) {
  const named = (path, text) => { const [, n, first] = path.match(/^projects\.(\d+)\.(description|bullets\.0)$/) ?? []; return first && (first === "description" || !cv.projects[n].description) ? `${cv.projects[n].name}: ${text}` : text; };
  const badges = onPage(cv, "projects") ? (cv.projects ?? []).map(({ badge = "" }, n) => ({ path: `projects.${n}.badge`, text: badge })) : [];
  return [...linesOn(cv), ...badges].find(({ path, text }) => holds(text, claim) || holds(named(path, text), claim))?.path ?? null;
}

/** Whether a need stands only in a list of words there. That a tool is named proves no work with it. @param {string | null} path what `lineSaying` found */
export const onlyListed = (path) => /^(?:skills|competencies)\./.test(path ?? "");

const asDates = (text) => periodKey(plain(text)).replace(/\s+/g, "");
/** What proves a need when no line of `linesOf` says it, because it cannot be edited: when they worked ("4+ years"), or what they studied. @param {Cv} cv @returns {"dates" | "studies" | null} */
export function byFacts(cv, quote) {
  if (quote && ["education", "certifications"].flatMap((key) => (onPage(cv, key) ? cv[key] : [])).some((one) => overlap(quote, [one.title, one.org, one.year, one.description].join(" ")) >= 0.6)) return "studies";
  const parts = (quote ?? "").split(/[;\n]/).map(asDates).filter(Boolean);
  const worked = cv.experience.map((job) => asDates(job.dates));
  return parts.length > 0 && parts.every((part) => worked.includes(part)) ? "dates" : null;
}

export const tidy = (text) => String(text ?? "").replace(/\*\*(\s*)([^*]*?)(\s*)\*\*/g, (_, before, inner, after) => (inner ? `${before}**${inner}**${after}` : before || after)).replace(/\s+/g, " ").trim();
const tidyAll = (entry, keys) => Object.fromEntries(keys.map((key) => [key, tidy(entry[key])]).filter(([, value]) => value));
/** A CV as the page opens it. A field that is empty on disk is not on paper, and a save drops it, so it is no line here either. @param {Cv} cv @returns {Cv} */
export const opened = (cv) => datesAlike({ ...cv, ...Object.fromEntries(["projects", "skills"].filter((kind) => cv[kind]).map((kind) => [kind, cv[kind].map((entry) => Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== "")))])) });
const lines = (all) => (Array.isArray(all) ? all : []).map(tidy).filter(Boolean);
const list = (value) => (Array.isArray(value) ? value.filter((entry) => entry && typeof entry === "object") : []);
export const KEYS = { experience: ["company", "role", "dates"], education: ["title", "org", "year"], certifications: ["title", "org", "year"] };
const keyOf = (kind, entry) => KEYS[kind].map((fact) => periodKey(entry[fact])).join("|"); // their history may write a date in another way
const allSites = (value) => (value && typeof value === "object" ? { url: tidy(value.url), display: tidy(value.display || value.url).replace(/\/$/, "") } : tidy(value));
/** The facts they changed on the page: those that are not what they were when they began. @param {string} kind @param {any} entry @returns {Record<string, any>} */
const changedFacts = (kind, entry) => (entry?.was && typeof entry.was === "object" ? Object.fromEntries(FACTS[kind].filter((fact) => JSON.stringify(allSites(entry[fact])) !== JSON.stringify(allSites(entry.was[fact]))).map((fact) => [fact, allSites(entry[fact])])) : {});

/** The only job, after they took it off: its place stays on the page, with nothing in it. @param {any} entry */
export const isBlank = (entry) => Object.entries(entry).every(([key, value]) => key === "was" || key === "url" || (Array.isArray(value) ? value.every((one) => !tidy(one)) : typeof value === "string" && !tidy(value)));
/** @param {Cv} sent */
const contactIn = (sent) => { const { name, ...others } = changedFacts("candidate", sent.candidate); return name ? { name, ...others } : others; }; // nobody has no name

/**
 * What they changed that is a fact about them, to be put right in their files too. `was` and `now` hold only the facts that changed.
 * @param {Cv} sent @returns {{ contact: Record<string, any>, entries: { path: string, kind: string, was: Record<string, string>, now: Record<string, string> }[] }}
 */
export function factsIn(sent) {
  const entries = ["experience", "education", "certifications"].flatMap((kind) => list(sent[kind]).flatMap((entry, n) => {
    if (isBlank(entry)) return [];
    const now = changedFacts(kind, entry);
    const [fact] = Object.keys(now);
    return fact ? [{ path: `${kind}.${n}.${fact}`, kind, was: tidyAll(entry.was, FACTS[kind]), now }] : [];
  }));
  return { contact: contactIn(sent), entries };
}

const factsOf = (kind, entry) => Object.fromEntries(FACTS[kind].filter((fact) => entry[fact] !== undefined).map((fact) => [fact, entry[fact]]));
/** Any CV of the undo history once `sent` is saved: the facts on disk are the ones of `sent` now, so taking one back is a change again. @param {Cv} cv @param {Cv} sent @returns {Cv} */
export function afterSave(cv, sent) {
  const { contact, entries } = factsIn(sent);
  if (!entries.length && !Object.keys(contact).length) return cv;
  const now = new Map([["candidate", [sent.candidate]], ["experience", sent.experience], ["education", sent.education ?? []], ["certifications", sent.certifications ?? []]]
    .flatMap(([kind, all]) => all.filter((entry) => entry.was).map((entry) => [kind + JSON.stringify(factsOf(kind, entry.was)), factsOf(kind, entry)])));
  const follow = (kind) => (entry) => { const is = now.get(kind + JSON.stringify(factsOf(kind, entry.was ?? entry))); return is ? { ...entry, was: is } : entry; };
  return { ...cv, candidate: follow("candidate")(cv.candidate), ...Object.fromEntries(["experience", "education", "certifications"].filter((kind) => cv[kind]).map((kind) => [kind, cv[kind].map(follow(kind))])) };
}

/** Where a character of a line stands once the line is tidy. */
const tidyAt = (text, at) => Math.min(text.slice(0, at).replace(/\s+/g, " ").trimStart().length, text.replace(/\s+/g, " ").trim().length);
/** The looks of the lines that are still there, and only what `paint` knows. */
function cleanMarks(sent, cv) {
  const there = byWords(cv);
  const marks = Object.entries(sent && typeof sent === "object" ? sent : {}).flatMap(([text, all]) => {
    const line = text.replace(/\s+/g, " ").trim();
    const kept = (Array.isArray(all) ? all : []).flatMap(([start, end, look, nth] = []) => {
      const { c, s, w, i, u } = look ?? {};
      const clean = { ...(readable(c) && { c }), ...(s >= 0.7 && s <= 2 && { s: Number(s) }), ...([400, 700].includes(w) && { w }), ...(i && { i: 1 }), ...(u && { u: 1 }) };
      const [from, to] = [tidyAt(text, Number(start) || 0), tidyAt(text, Number(end) || 0)];
      return from < to && Object.keys(clean).length ? [[from, to, clean, ...(Number.isInteger(nth) ? [nth] : [])]] : [];
    });
    return there.has(line) && kept.length ? [[line, kept]] : [];
  });
  return marks.length ? Object.fromEntries(marks) : undefined;
}

/** The entries of one kind on the page, each with the one on disk that it is, or null. One that was put right there after they opened the page is the entry that the page does not name. @param {string} kind @param {Cv} stored @param {Cv} sent @param {import("./types").History[]} known */
function onDisk(kind, stored, sent, known) {
  const there = new Map(known.flatMap((cv) => cv[kind] ?? []).map((entry) => [keyOf(kind, entry), entry]));
  const first = (entry) => ({ ...entry, ...entry.was });
  const named = new Set(list(sent[kind]).map((entry) => keyOf(kind, first(entry))));
  const unnamed = (stored[kind] ?? []).filter((entry) => !named.has(keyOf(kind, entry)));
  return list(sent[kind]).map((entry) => {
    const was = first(entry);
    const found = there.get(keyOf(kind, was));
    if (found) return [entry, found];
    const alike = (other) => KEYS[kind].filter((fact) => other[fact] && other[fact] === was[fact]).length;
    const [closest] = unnamed.filter(alike).sort((a, b) => alike(b) - alike(a));
    return [entry, closest ? unnamed.splice(unnamed.indexOf(closest), 1)[0] : null];
  });
}
/** The first job, school or certificate on the page that is in none of their files, so a save would leave it out. @param {Cv} stored @param {Cv} sent @param {import("./types").History[]} known @returns {{ path: string, name: string } | null} */
export function strangerOn(stored, sent, known) {
  for (const kind of Object.keys(KEYS)) {
    const at = onDisk(kind, stored, sent, known).findIndex(([entry, found]) => !found && !isBlank(entry));
    if (at >= 0) { const fact = kind === "experience" ? "role" : "title"; return { path: `${kind}.${at}.${fact}`, name: plain(sent[kind][at][fact] ?? "") }; }
  }
  return null;
}

/**
 * What the editor sent, laid over what is on disk. Jobs, schools and certificates come from `known`, the CVs and the history there, and only a fact that they changed on the page is theirs from the page: see `factsIn`.
 * @param {Cv} stored @param {Cv} sent @param {import("./types").History[]} known @param {{ unsaved?: boolean }} [how] `unsaved`: they go on with it, so each changed fact still says what it was @returns {Cv}
 */
export function withEdits(stored, sent, known, { unsaved = false } = {}) {
  const { summary, competencies, more: _more, hidden: _hidden, order: _order, sections: _sections, design: _design, marks: _marks, moved: _moved, ...rest } = stored;
  /** The entries of one kind as they are on disk. */
  const laid = (kind) => onDisk(kind, stored, sent, known).filter(([entry, found]) => found && (unsaved || !isBlank(entry))).map(([entry, { was: _was, ...found }]) => {
    const changed = changedFacts(kind, entry);
    const facts = Object.fromEntries(Object.entries({ ...found, ...changed }).filter(([fact, value]) => value !== "" || !(fact in changed)));
    return [entry, { ...facts, ...(unsaved && Object.keys(changed).length && { was: factsOf(kind, found) }) }];
  });
  const { was: _was, ...candidate } = stored.candidate;
  const contact = contactIn(sent);
  const sections = tidyAll(sent.sections ?? {}, Object.keys(sent.sections ?? {}).filter((key) => usualName(key)));
  const more = list(sent.more).map(({ id, name, lines: own }) => ({ id: String(id), name: tidy(name), lines: lines(own) })).filter(({ id, name, lines: own }) => /^own\d+$/.test(id) && own.length);
  const hidden = lines(sent.hidden).filter((key) => (usualName(key) && key !== "experience") || more.some(({ id }) => id === key));
  const cv = {
    ...rest,
    candidate: { ...candidate, ...Object.fromEntries(Object.entries(contact).map(([field, value]) => [field, value?.url === "" ? undefined : value])), title: tidy(sent.candidate?.title), ...(unsaved && Object.keys(contact).length && { was: factsOf("candidate", candidate) }) },
    ...(["a4", "letter"].includes(sent.page_format) && { page_format: sent.page_format }),
    ...(tidy(sent.summary) ? { summary: tidy(sent.summary) } : {}),
    ...(competencies || lines(sent.competencies).length ? { competencies: lines(sent.competencies) } : {}),
    experience: laid("experience").map(([job, { context: _context, ...facts }]) => ({ ...facts, ...tidyAll(job, ["context"]), bullets: lines(job.bullets) })),
    projects: list(sent.projects).map((project) => ({ ...tidyAll(project, ["name", "badge", "description", "tech"]), ...(lines(project.bullets).length && { bullets: lines(project.bullets) }) })).filter((project) => project.name),
    skills: list(sent.skills).map((row) => tidyAll(row, ["category", "items"])).filter((row) => row.items),
    awards: list(sent.awards).map((award) => tidyAll(award, ["title", "org", "year", "url"])).filter((award) => award.title),
    education: laid("education").map(([, facts]) => facts),
    certifications: laid("certifications").map(([, facts]) => facts),
    ...(Object.keys(sections).length && { sections }),
    ...(more.length && { more }), ...(hidden.length && { hidden }),
    ...(sent.moved === true && { moved: true }),
    ...(cleanDesign(sent.design) && { design: cleanDesign(sent.design) }),
  };
  const marks = cleanMarks(sent.marks, datesAlike(cv)); // as the lines stand on the page
  return { ...cv, ...(Array.isArray(sent.order) && { order: wholeOrder({ ...cv, order: lines(sent.order) }) }), ...(marks && { marks }) };
}
