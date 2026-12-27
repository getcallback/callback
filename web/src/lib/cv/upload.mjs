import { REFUSED, refusedFormat } from "../jd-upload.mjs";

export const CV_UPLOAD_ACCEPT = [".pdf", ".tex", ".md", ".markdown", ".txt", ".docx", ...Object.keys(REFUSED)].join();
/** 10,000,000 bytes and not 10 MiB: Next cuts a request off at 10 MiB (proxyClientMaxBodySize), and the form around the file needs room. */
export const MAX_CV_UPLOAD_BYTES = 10_000_000;
export const TOO_LARGE = "That file is too large. Use one under 10 MB.";
export const MAX_CV_SOURCE_CHARS = 60_000;

/** @param {{name: string, size: number}} file */
export function cvUploadError(file) {
  const refused = refusedFormat(file.name);
  if (refused) return refused;
  if (!/\.(pdf|tex|md|markdown|txt|docx)$/i.test(file.name)) return "Choose a PDF, TeX, Markdown, text or Word file.";
  if (!file.size) return "That file is empty. Choose a CV with text in it.";
  if (file.size > MAX_CV_UPLOAD_BYTES) return TOO_LARGE;
  return null;
}
