import { extractJdFile } from "../jd-extract.mjs";

const INSTEAD = "Paste the text instead.";
/** What a job post's file is refused for, in words for a CV. */
const REASONS = /** @type {const} */ ([
  [/password/i, `That file is locked with a password. ${INSTEAD}`],
  [/no text layer|no readable text/i, `That file is a picture, with no words in it I can read. ${INSTEAD}`],
  [/took too long/i, "Your computer is busy, and reading that file took too long. Try it again, or paste the text instead."],
  [/more than [\d,]+ (?:pages|characters)/i, "That is longer than any CV. Give me just the CV."],
]);

/**
 * The words in a CV. A PDF is read in a process of its own that is stopped after 20 seconds, so a
 * broken or hostile file cannot hold up the app.
 * @param {Uint8Array} bytes @param {string} name
 * @param {Parameters<typeof extractJdFile>[2]} [options] for the tests
 */
export async function fileText(bytes, name, options) {
  if (!/\.(pdf|docx)$/i.test(name)) return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const read = await extractJdFile(bytes, name, options);
  if (read.ok) return read.text;
  throw new Error(REASONS.find(([re]) => re.test(read.error))?.[1] ?? `I could not read that file. ${INSTEAD}`);
}
