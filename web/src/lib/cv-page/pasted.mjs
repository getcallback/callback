// What comes with words they copied from Word or a web page: bold, italics and links. Nothing else is taken, so no colour, size or script from outside reaches the page.
import { decode, toHtml } from "./paper.mjs";

/** @typedef {import("./types").Run} Run */

/** These hold nothing, so nothing closes them. */
const EMPTY = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;

/** No real page has so many tags inside each other. The words after that come without their looks. */
const DEEPEST = 500;

/** The words of a page elsewhere as stretches that look the same. It is read as text and never made into a page, so nothing in it can load or run. @param {string} html @returns {Run[]} */
export function runsFrom(html) {
  /** @type {Run[]} */
  const runs = [];
  /** What is open around the words, the innermost last. The nearest that says bold or not bold is right: Google Docs puts all of a copy in a <b> that says it is not bold. */
  const open = [{ tag: "", bold: false, em: false, href: /** @type {string | null} */ (null), unseen: false }];
  for (const [part] of html.matchAll(/<[^<>]*>|[^<]+/g)) {
    const around = open[open.length - 1];
    if (part[0] !== "<") {
      if (!around.unseen) runs.push({ text: decode(part), bold: around.bold, em: around.em, href: around.href, look: null });
      continue;
    }
    const tag = /^<\/?([a-z][\w:-]*)/i.exec(part)?.[1].toLowerCase();
    if (!tag || EMPTY.test(tag)) continue;
    if (open.length > DEEPEST) return runs;
    if (part[1] === "/") {
      const at = open.findLastIndex((one) => one.tag === tag);
      if (at > 0) open.length = at;
      continue;
    }
    const said = (/** @type {string} */ name) => { const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(part); return decode(found?.[1] ?? found?.[2] ?? "").trim(); };
    const css = said("style");
    const weight = /(?:^|;)\s*font-weight\s*:\s*([\w-]+)/i.exec(css)?.[1].toLowerCase();
    const slant = /(?:^|;)\s*font-style\s*:\s*([\w-]+)/i.exec(css)?.[1].toLowerCase();
    const href = tag === "a" ? said("href") : "";
    open.push({
      tag,
      bold: weight ? /^(?:bold|bolder|[6-9]00)$/.test(weight) : /^(?:b|strong)$/.test(tag) || around.bold,
      em: slant ? /^(?:italic|oblique)$/.test(slant) : /^(?:i|em)$/.test(tag) || around.em,
      href: href ? (/^https?:\/\//i.test(href) ? href : null) : around.href,
      unseen: around.unseen || /^(?:style|script|title|xml)$/.test(tag),
    });
  }
  return runs;
}

/** Words they copy, as Word or a mail reads them. @param {Run[]} runs */
export const copiedHtml = (runs) => runs.map(({ text, bold, em, href, look }) => {
  const words = [(look?.w ? look.w === 700 : bold) && "b", (em || look?.i) && "i", look?.u && "u"].filter(Boolean).reduce((inner, tag) => `<${tag}>${inner}</${tag}>`, toHtml(text));
  return href ? `<a href="${toHtml(href)}">${words}</a>` : words;
}).join("");

/** Pasted lines with the looks their words have in `runs`. The two have other spaces and other marks of a list, so they are laid side by side by their letters, and a line that is not found there stays plain. @param {string[]} lines @param {Run[]} runs @returns {Run[][]} */
export function dressed(lines, runs) {
  const plain = { text: "", bold: false, em: false, href: null, look: null };
  const alike = (/** @type {Run | undefined} */ one, /** @type {Run | undefined} */ other) => one && other && one.bold === other.bold && one.em === other.em && one.href === other.href;
  const looks = runs.flatMap((run) => Array(run.text.replace(/\s/g, "").length).fill(run));
  const letters = runs.map((run) => run.text.replace(/\s/g, "")).join("");
  let from = 0;
  return lines.map((line) => {
    const words = line.replace(/\s/g, "");
    const at = letters.indexOf(words, from);
    if (at < 0) return [{ ...plain, text: line }];
    from = at + words.length;
    /** @type {Run[]} */
    const put = [];
    let next = at;
    for (const [part] of line.matchAll(/\s+|\S/g)) {
      // A space belongs to a stretch when it stands inside of it.
      const look = part.trim() ? looks[next++] : alike(looks[next - 1], looks[next]) ? looks[next] : plain;
      const last = put.at(-1);
      if (last && alike(last, look)) last.text += part;
      else put.push({ ...look, text: part });
    }
    return put;
  });
}
