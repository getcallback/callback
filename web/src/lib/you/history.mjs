/** Their whole history, cv.md, as a list of things they did, each of which opens to be changed. The rest of the file stays as it is, to the letter. */
import { plain } from "../cv-page/paper.mjs";

/** @typedef {{ title: string, sub: string, text: string }} Item `text`: its lines in the file, exactly. @typedef {{ name: string, items: Item[] }} Part */

const bare = (/** @type {string} */ line) => plain(line).replace(/^(?:[-*+•]|#{1,6})\s+/, "").replace(/^<!--.*-->$/, "").replace(/\s+/g, " ").trim();
const DATES = /^(?:[A-Z][a-z]{2,8}\.? )?\d{4}\b.{0,30}$|^\d{1,2}\/\d{4}\b.{0,30}$/;

/** Where each thing starts: a heading with all that is under it, or else a line of a list with what is indented below it, or a paragraph. @param {string[]} lines */
function starts(lines) {
  const headed = lines.findIndex((line) => /^### /.test(line));
  return lines.flatMap((line, i) => {
    if (!line.trim()) return [];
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

/** @param {string} cv @returns {Part[]} */
export function readHistory(cv) {
  return cv.replace(/\r\n/g, "\n").split(/^(?=## )/m).filter((part) => part.startsWith("## ")).flatMap((part) => {
    const [heading, ...lines] = part.split("\n");
    const at = starts(lines);
    const items = at.map((from, i) => itemOf(lines.slice(from, at[i + 1]).join("\n").trimEnd()));
    return items.length ? [{ name: heading.slice(3).trim(), items }] : [];
  });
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

/** The file with one thing changed, or without it when `text` is empty. Null when it is not there any more, or stands there twice. @param {string} cv @param {string} was the lines it had @param {string} text */
export function changeHistory(cv, was, text) {
  const all = `\n${cv.replace(/\r\n/g, "\n")}\n`;
  const at = all.indexOf(`\n${was}\n`);
  if (!was.trim() || at < 0 || all.indexOf(`\n${was}\n`, at + 1) >= 0) return null;
  const [before, after] = [all.slice(0, at), all.slice(at + was.length + 2)];
  // Taken out, it leaves the one empty line that stood around it, or none inside a list.
  const now = text.trim() ? `${before}\n${text.trimEnd()}\n${after}` : `${before}\n${before.endsWith("\n") ? after.replace(/^\n+/, "") : after}`;
  return now.slice(1, -1);
}
