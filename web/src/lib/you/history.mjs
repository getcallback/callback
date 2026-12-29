/** Their whole history, cv.md, as a list of things they did, each of which opens to be changed. The rest of the file stays as it is, to the letter. */
import { plain } from "../cv-page/paper.mjs";

/** @typedef {{ title: string, sub: string, text: string, at?: number }} Item `text`: its lines in the file, exactly. `at`: how many lines stand above it there. @typedef {{ name: string, items: Item[] }} Part */

/** The words of a line, without its signs. A remark is no words of theirs. */
const bare = (/** @type {string} */ line) => {
  const words = plain(line).trim().replace(/^(?:[-*+•]|#{1,6})\s+/, "").replace(/\s+/g, " ").trim();
  return words.startsWith("<!--") && words.endsWith("-->") ? "" : words;
};
const DATES = /^(?:[A-Z][a-z]{2,8}\.? )?\d{4}\b.{0,30}$|^\d{1,2}\/\d{4}\b.{0,30}$/;

/** Stands before each line that goes on inside a remark or a piece of code: a title or a list in there is none, and half a remark would hide all that comes after it. */
const INSIDE = "\u0001";

/** Where each thing starts: a heading with all that is under it, or else a line of a list with what is indented below it, or a paragraph. @param {string[]} lines */
function starts(lines) {
  const headed = lines.findIndex((line) => /^### /.test(line));
  const first = lines.findIndex((line) => line.trim());
  return lines.flatMap((line, i) => {
    if (!line.trim() || line.startsWith(INSIDE)) return [];
    if (i === first) return [i]; // a whole list can be indented
    if (headed >= 0 && i >= headed) return /^### /.test(line) ? [i] : [];
    return /^(?:[-*+•]|\d+[.)])\s/.test(line) || (!/^\s/.test(line) && !lines[i - 1]?.trim()) ? [i] : [];
  });
}

/** @param {string} text @returns {Item} */
function itemOf(text) {
  const [first, ...rest] = text.split("\n").filter((line) => line.trim());
  if (/^### /.test(first)) {
    const lines = rest.map(bare);
    const roles = rest.filter((line) => /^\*\*[^*]+\*\*\s*$/.test(line)).map(bare);
    return { title: bare(first).split(/ -- | \u2014 /)[0], sub: [roles.join(", "), lines.find((line) => DATES.test(line))].filter(Boolean).join(" · "), text };
  }
  const [, name, about] = first.match(/^(?:[-*+•]\s+)?\*\*(.+?):?\*\*:?\s*(?:\([^)]*\)\s*)?(?:--|\u2014)?\s*(.*)$/) ?? [];
  return name ? { title: bare(name), sub: bare([about, ...rest].join(" ")), text } : { title: bare(first), sub: rest.map(bare).join(" "), text };
}

/** The titled parts of a file, and before them what stands above the first one. A second big title starts a part too. @param {string} cv */
function cut(cv) {
  const [first, ...rest] = cv.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/<!--[\s\S]*?-->|^```[\s\S]*?^```/gm, (block) => block.replaceAll("\n", `\n${INSIDE}`)).split(/^(?=##? )/m);
  return first.startsWith("## ") ? ["", first, ...rest] : [first.replace(/^# .*/, ""), ...rest];
}
/** @param {string} name @param {string[]} lines @param {number} above how many lines of the file stand above these @returns {Part[]} */
function partOf(name, lines, above) {
  const at = starts(lines);
  const items = at.map((from, i) => ({ ...itemOf(lines.slice(from, at[i + 1]).join("\n").replace(/\n\s*$/, "").replaceAll(INSIDE, "")), at: above + from }));
  return items.length ? [{ name, items }] : [];
}

/** @param {string} cv @returns {Part[]} */
export const readHistory = (cv) => cut(cv).flatMap((part, i, all) => { const [heading, ...lines] = part.split("\n"); return i ? partOf(heading.replace(/^#+\s+/, "").trim(), lines, all.slice(0, i).join("").split("\n").length) : []; });

/** What stands above the first part and is not how to reach them. In a file that nobody made for Callback that can be all of it, and it must not look as if it were not there. @param {string} cv @returns {Part[]} */
export const aboveParts = (cv) => partOf("", cut(cv)[0].split("\n").map((line) => (/^\*\*[^*]+:\*\*/.test(line) ? "" : line)), 0);

/**
 * What tells a thing from the ones beside it that look the same, such as two jobs at one company. `nth`: how many above it have the same lines. `others`: the lines of the ones with its title. `twin`: how many above it look the same in the list.
 * @param {Part[]} parts @param {string} name the part it stands in @param {Item} item
 */
export function apart(parts, name, item) {
  const all = parts.filter((part) => part.name === name).flatMap(({ items }) => items);
  const above = all.slice(0, all.indexOf(item));
  return { nth: above.filter(({ text }) => text === item.text).length, others: all.filter((one) => one !== item && one.title === item.title).map(({ text }) => text), twin: above.filter(({ title, sub }) => title === item.title && sub === item.sub).length };
}

/**
 * Their words with the signs of the file, which nobody has to know: the one that the first line had, and a "- " before a line they put under a list or a date.
 * Null when the line that says where they worked is gone, because the rest would become part of the job above it. @param {string} was @param {string} text
 */
export function signed(was, text) {
  const lines = text.trimStart().split("\n");
  const had = new Set(was.split("\n"));
  const sign = was.match(/^(?:### |[-*+•] )/)?.[0] ?? "";
  const begins = sign === "### " ? /^### / : /^[-*+•] /;
  if (sign === "### " && !begins.test(lines[0]) && had.has(lines[0])) return null;
  if (sign && !begins.test(lines[0])) lines[0] = sign + lines[0].replace(/^#+\s*/, "");
  const isPlain = (/** @type {string | undefined} */ line) => Boolean(line?.trim()) && !/^(?:\s|[-*+•]\s|\d+[.)]\s|#|\*\*|<!--)/.test(line ?? "");
  const old = was.split("\n");
  /** A plain line that they put in other words, such as a title or "Technologies: Go", stays one. */
  const edited = (/** @type {number} */ i) => [old[i], old[i + old.length - lines.length]].some((line) => isPlain(line) && !lines.includes(/** @type {string} */ (line)));
  let listed = false;
  return lines.map((line, i) => {
    if (!line.trim()) return line;
    const own = listed && !had.has(line) && !edited(i) && isPlain(line) && !DATES.test(line) ? `- ${line}` : line;
    listed = (listed && /^\s/.test(own)) || /^\s*[-*+•]\s/.test(own) || DATES.test(own);
    return own;
  }).join("\n");
}

/**
 * The file with one thing changed, or without it when `text` is empty. Every other line stays as it is, with the ending it has: a file saved on Windows stays one.
 * Null when it is not there any more, stands there twice, or when the file holds letters that could not be read, which would be lost for good. @param {string} cv @param {string} was the lines it had @param {string} text @param {number} [only] how many lines stand above the one that is meant
 */
export function changeHistory(cv, was, text, only) {
  if (unreadable(cv) || !was.trim()) return null;
  if (cv.startsWith("\uFEFF")) return changeHistory(cv.slice(1), was, text, only)?.replace(/^/, "\uFEFF") ?? null;
  const lines = cv.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const old = was.split("\n");
  const found = lines.flatMap((_, at) => (old.every((line, i) => lines[at + i]?.replace(/\r?\n$/, "") === line) && (only ?? at) === at ? [at] : []));
  if (found.length !== 1) return null;
  const [before, taken, after] = [lines.slice(0, found[0]), lines.slice(found[0], found[0] + old.length), lines.slice(found[0] + old.length)];
  const end = (taken[0].match(/\r?\n$/) ?? cv.match(/\r?\n/))?.[0] ?? "\n";
  const last = /\n$/.test(taken.at(-1) ?? "") ? end : "";
  if (text.trim()) return [...before, text.replace(/\n\s*$/, "").split("\n").join(end) + last, ...after].join("");
  // Taken out, it leaves the one empty line that stood around it, or none inside a list.
  const gap = !before.length || !before.at(-1)?.trim();
  return [...before, ...(gap ? after.slice(after.findIndex((line) => line.trim()) < 0 ? after.length : after.findIndex((line) => line.trim())) : after)].join("");
}

/**
 * The same for a thing on the page, and never for lines that say the same in another place. One that has more lines by now keeps those under the new words, and is not taken out: they would stand under the thing above it.
 * @param {string} cv @param {{ part: string, was: string, nth?: number }} thing `nth` is what `apart` says @param {string} text
 */
export function changeThing(cv, { part, was, nth = 0 }, text) {
  const all = [...aboveParts(cv), ...readHistory(cv)].filter(({ name }) => name === part).flatMap(({ items }) => items);
  const same = all.filter((one) => one.text === was);
  const longer = same.length || !text.trim() ? [] : all.filter((one) => one.text.startsWith(`${was}\n`));
  const thing = same.at(Math.min(nth, same.length - 1)) ?? (longer.length === 1 ? longer[0] : null);
  return thing && changeHistory(cv, was, text, thing.at);
}

/** A file that was not saved as UTF-8, or not as text: some of its letters are not known here, and writing it again would lose them. @param {string} cv */
export const unreadable = (cv) => /[\uFFFD\0]/.test(cv);
/** Said where it stops them. */
export const UNREADABLE = "I cannot read some letters in cv.md, the file with your work, so I changed nothing in it. Open it in the program you wrote it with, save it as UTF-8, and try again.";
