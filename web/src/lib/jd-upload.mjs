// Add job → Paste text → Choose file: which files the upload takes and
// how its answer reads. Browser-safe, no Node built-ins: the form checks a file
// here before sending it, and the route checks it again with the same rules.
// The extraction itself is server-only, in jd-extract.mjs.

/**
 * Largest file taken: 10 MB, as the messages say. A text-layer posting is
 * kilobytes. Decimal, not 10 MiB, so the whole multipart body stays under the
 * 10 MiB that Next's proxy buffers (proxyClientMaxBodySize): a body past that
 * reaches the route cut short, and would read as a damaged upload.
 */
export const MAX_JD_UPLOAD_BYTES = 10_000_000;

/** @type {Record<string, "pdf" | "docx" | "text">} */
const FORMATS = { ".pdf": "pdf", ".docx": "docx", ".md": "text", ".markdown": "text", ".txt": "text" };

/** Formats people do send, refused with their own way out rather than misread. A file picker lets them be picked, so that the way out is read. */
export const REFUSED = {
  ".doc": "Old Word .doc files cannot be read reliably. Save it as .docx or PDF, or paste the text.",
  ".rtf": "RTF is not supported. Save it as .docx or PDF, or paste the text.",
  ".odt": "OpenDocument .odt is not supported. Save it as .docx or PDF, or paste the text.",
  ".pages": "Apple Pages files are not supported. Export to PDF or Word, or paste the text.",
};

/**
 * Lowercase extension including the dot, or "" when the name has none.
 * @param {string} filename
 */
export function extensionOf(filename) {
  const name = String(filename ?? "");
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
}

/**
 * The reader a file name selects, or null for anything this upload refuses.
 * @param {string} filename
 * @returns {"pdf" | "docx" | "text" | null}
 */
export function jdUploadFormat(filename) {
  const ext = extensionOf(filename);
  return Object.hasOwn(FORMATS, ext) ? FORMATS[ext] : null;
}

/**
 * What to do with a format that is refused by name, or null for every other file. The CV upload says the same.
 * @param {string} filename
 * @returns {string | null}
 */
export function refusedFormat(filename) {
  const ext = extensionOf(filename);
  return Object.hasOwn(REFUSED, ext) ? REFUSED[ext] : null;
}

/**
 * Why this file is refused before anything reads it, or null when it may be sent.
 * @param {{ name: string, size: number }} file
 * @returns {string | null}
 */
export function jdUploadError(file) {
  const refused = refusedFormat(file?.name);
  if (refused) return refused;
  if (!jdUploadFormat(file?.name)) return "Choose a PDF, Word (.docx), Markdown or text file, or paste the text.";
  if (!file.size) return "That file is empty. Choose the job description itself.";
  if (file.size > MAX_JD_UPLOAD_BYTES) return "That file is larger than 10 MB. Choose the job description itself, or paste the text.";
  return null;
}

