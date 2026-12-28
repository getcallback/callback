/** Files that people do send and I cannot read, with what to do instead. A picker lets them be chosen, so that this is read. @type {Record<string, string>} */
export const REFUSED = {
  ".doc": "Old Word .doc files cannot be read reliably. Save it as .docx or PDF, or paste the text.",
  ".rtf": "RTF is not supported. Save it as .docx or PDF, or paste the text.",
  ".odt": "OpenDocument .odt is not supported. Save it as .docx or PDF, or paste the text.",
  ".pages": "Apple Pages files are not supported. Export to PDF or Word, or paste the text.",
};

const PICTURE = /\.(png|jpe?g|heic|heif|webp|gif|tiff?|bmp)$/i;

export const CV_UPLOAD_ACCEPT = [".pdf", ".tex", ".md", ".markdown", ".txt", ".docx", ...Object.keys(REFUSED)].join();
/** 10,000,000 bytes and not 10 MiB: Next cuts a request off at 10 MiB (proxyClientMaxBodySize), and the form around the file needs room. */
export const MAX_CV_UPLOAD_BYTES = 10_000_000;
export const TOO_LARGE = "That file is too large. Use one under 10 MB.";
/** The most I read at once, of a CV and of what a company wrote. */
export const MAX_CV_SOURCE_CHARS = 60_000;
/** The most I take of what they say or type themselves: over 20 minutes of talking. */
const MAX_SAID_CHARS = 20_000;
const tooMuch = (/** @type {number} */ most) => `That is too much to read at once. Give me only the part that matters. I can take ${most.toLocaleString("en-US")} characters.`;
export const TOO_LONG = tooMuch(MAX_CV_SOURCE_CHARS);
/** Why I cannot take these words, or null. They are never cut, because nobody would see what is missing. @param {unknown} words */
export const tooLong = (words, most = MAX_SAID_CHARS) => (typeof words === "string" && words.trim().length > most ? tooMuch(most) : null);

/** @param {{name: string, size: number}} file */
export function cvUploadError(file) {
  const ending = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  if (Object.hasOwn(REFUSED, ending)) return REFUSED[ending];
  if (!/\.(pdf|tex|md|markdown|txt|docx)$/i.test(file.name)) return PICTURE.test(file.name) ? "That file is a picture. Choose a PDF or a Word file, or tell me what is on it." : "I cannot read that kind of file. Choose a PDF or a Word file, or paste the text.";
  if (!file.size) return "That file is empty. Choose a CV with text in it.";
  if (file.size > MAX_CV_UPLOAD_BYTES) return TOO_LARGE;
  return null;
}
