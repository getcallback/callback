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
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const { items } = await page.getTextContent();
      // A gap between words is an item of its own, so nothing goes between items: "work", "fl", "ow" is one word.
      text += items.map((item) => "str" in item ? item.str + (item.hasEOL ? "\n" : "") : "").join("") + "\n\n";
      page.cleanup();
      if (text.length > maxChars) throw new Error(messages.tooMuchText);
    }
    if (!text.trim()) throw new Error(messages.noText);
    return text.trim();
  } catch (error) {
    if (error?.name === "PasswordException") throw new Error(messages.password);
    if (error?.name === "InvalidPDFException") throw new Error(messages.invalid);
    throw error;
  } finally {
    await task.destroy();
  }
}
