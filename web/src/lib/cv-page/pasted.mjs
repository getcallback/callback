// What comes with words they copied from Word or a web page: bold, italics and links. Nothing else is taken, so no colour, size or script from outside reaches the page.

/** @typedef {import("./types").Run} Run */

/** The words of a page elsewhere as stretches that look the same. The page is only read: a document made this way loads nothing and runs nothing. This one needs a browser. @param {string} html @returns {Run[]} */
export function runsFrom(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const texts = doc.createTreeWalker(doc.body, 4); // text only
  /** The nearest thing around the words that says so. Google Docs puts all of a copy in a <b> that says it is not bold. */
  const is = (/** @type {Element | null} */ el, /** @type {"fontWeight" | "fontStyle"} */ style, /** @type {RegExp} */ yes, /** @type {RegExp} */ tags) => {
    for (; el; el = el.parentElement) {
      const said = /** @type {HTMLElement} */ (el).style?.[style];
      if (said) return yes.test(said);
      if (tags.test(el.tagName)) return true;
    }
    return false;
  };
  const runs = [];
  while (texts.nextNode()) {
    const el = texts.currentNode.parentElement;
    if (!el || el.closest("style, script")) continue;
    const href = el.closest("a[href]")?.getAttribute("href") ?? "";
    runs.push({ text: texts.currentNode.textContent ?? "", bold: is(el, "fontWeight", /^(?:bold|bolder|[6-9]00)$/, /^(?:B|STRONG)$/), em: is(el, "fontStyle", /^(?:italic|oblique)/, /^(?:I|EM)$/), href: /^https?:\/\//i.test(href) ? href : null, look: null });
  }
  return runs;
}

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
