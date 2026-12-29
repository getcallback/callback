// The text layer of a PDF, read on this computer with pdf.js. Nothing is rendered and nothing in the document is run.
// pdf.js parses on the thread that calls it, so no timer here can stop a slow document. jd-extract.mjs runs this in a child
// process that it can end.

/**
 * @typedef {object} PdfTextMessages
 * @property {string} tooManyPages
 * @property {string} tooMuchText
 * @property {string} noText
 * @property {string} password
 * @property {string} invalid
 * @property {string} [unavailable]  Said when pdf.js does not load, in place of the loader's own error.
 */

/**
 * @typedef {object} PdfTextOptions
 * @property {number} maxPages
 * @property {number} maxChars
 * @property {PdfTextMessages} messages
 * @property {() => Promise<{ getDocument: Function }>} [load]  Test seam.
 */

// The copy in the root folder, so it is left for Node to find.
const loadPdfJs = () => import(/* turbopackIgnore: true */ "pdfjs-dist/legacy/build/pdf.mjs");

const MAX_LINKS = 60;
/** Stands over the addresses that I put below the words of a file. It is mine, so agent/grow.mjs never asks for it. */
export const LINKS_BELOW = "Links in this file:";
const asRead = (/** @type {string} */ address) => address.replace(/^(?:https?:\/\/|mailto:)(?:www\.)?/i, "").replace(/\/$/, "").toLowerCase();

/**
 * The text, and below it the addresses that a click opens and the words do not show: "LinkedIn", "Demo". `line`: where the link stands, because several can be called "Demo".
 * @param {string} text @param {{ url?: string, line: string }[]} links
 */
export function withLinks(text, links) {
  const shown = text.toLowerCase().replace(/\s/g, "");
  const seen = new Set();
  const lines = links.flatMap(({ url = "", line }) => {
    const address = asRead(url);
    if (!/^(?:https?:\/\/|mailto:)[^\s]{4,300}$/i.test(url) || seen.has(address) || shown.includes(address)) return [];
    seen.add(address);
    const said = line.replace(/\s+/g, " ").trim().slice(0, 160);
    return [`${url.replace(/^mailto:/i, "")}${said && `, on the line "${said}"`}`];
  });
  return text.trim() && lines.length ? `${text.trim()}\n\n${LINKS_BELOW}\n${lines.slice(0, MAX_LINKS).join("\n")}` : text;
}

/** The line that a link stands on. pdf.js gives a line in one piece, so which of its words is the link is not known. */
const lineAt = (items, [left, low, right, high]) => items.filter(({ str, width, transform: [, , , , x, y] = [] }) => str && x < right && x + width > left && y >= low - 2 && y <= high).map(({ str }) => str).join("");

/**
 * @param {ArrayBuffer | Uint8Array} bytes
 * @param {PdfTextOptions} options
 * @returns {Promise<string>} Every refusal is a thrown Error with one of `options.messages`.
 */
export async function extractPdfText(bytes, { maxPages, maxChars, messages, load = loadPdfJs }) {
  let getDocument;
  try {
    ({ getDocument } = await load());
  } catch (error) {
    if (messages.unavailable) throw new Error(messages.unavailable);
    throw error;
  }
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, stopAtErrors: true, verbosity: 0 });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > maxPages) throw new Error(messages.tooManyPages);
    let text = "";
    const links = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const { items } = await page.getTextContent();
      // A gap between words is an item of its own, so nothing goes between items: "work", "fl", "ow" is one word.
      text += items.map((item) => "str" in item ? item.str + (item.hasEOL ? "\n" : "") : "").join("") + "\n\n";
      // A page whose links cannot be read still has its words.
      for (const { subtype, url, rect } of await Promise.resolve(page.getAnnotations?.()).catch(() => null) ?? []) if (subtype === "Link" && url && rect) links.push({ url, line: lineAt(items, rect) });
      page.cleanup();
      if (text.length > maxChars) throw new Error(messages.tooMuchText);
    }
    if (!text.trim()) throw new Error(messages.noText);
    return withLinks(text.trim(), links);
  } catch (error) {
    if (error?.name === "PasswordException") throw new Error(messages.password);
    if (error?.name === "InvalidPDFException") throw new Error(messages.invalid);
    throw error;
  } finally {
    await task.destroy();
  }
}
