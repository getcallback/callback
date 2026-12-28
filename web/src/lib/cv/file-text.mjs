import { extractDocx, extractPdf } from "../jd-extract.mjs";

const INSTEAD = "Paste the text instead.";
/** Why jd-extract.mjs could not read a file, in words for a CV. */
const REASONS = /** @type {const} */ ([
  [/password/i, `That file is locked with a password. ${INSTEAD}`],
  [/no text layer|no readable text/i, "That file is a picture, with no words in it I can read. Choose the Word file it was made from, or tell me what is on it."],
  [/took too long/i, "Your computer is busy, and reading that file took too long. Try it again, or paste the text instead."],
  [/more than [\d,]+ (?:pages|characters)/i, "That is longer than any CV. Give me just the CV."],
  [/^That \.docx/, "I could not read that file. If Word opens it, save it there as a PDF and choose the PDF. If not, paste the text instead."],
]);

/**
 * The words in a CV. A PDF is read in a process of its own that is stopped after 20 seconds, so a
 * broken or hostile file cannot hold up the app.
 * @param {Uint8Array} bytes @param {string} name
 * @param {{ pdf?: Parameters<typeof extractPdf>[1] }} [options] for the tests
 */
export async function fileText(bytes, name, { pdf } = {}) {
  const isPdf = /\.pdf$/i.test(name);
  if (!isPdf && !/\.docx$/i.test(name)) return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  let error = "";
  try {
    const read = isPdf ? await extractPdf(bytes, pdf) : extractDocx(bytes);
    if (read.ok) return read.text;
    error = read.error;
  } catch { /* a fault in a reader is one more file I cannot read */ }
  throw new Error(REASONS.find(([re]) => re.test(error))?.[1] ?? `I could not read that file. ${INSTEAD}`);
}
