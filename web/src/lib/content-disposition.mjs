/**
 * A header takes bytes only, so a raw "cv-łukasz-….pdf" makes `new Response` throw. `filename` is an ASCII fallback and
 * `filename*` has the real name (RFC 6266).
 *
 * @param {"inline" | "attachment"} type
 * @param {string} filename
 * @returns {string}
 */
function contentDisposition(type, filename) {
  const ascii = filename.replace(/[^\x20-\x7E]/g, "?").replace(/(["\\])/g, "\\$1");
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export function inlineDisposition(filename) {
  return contentDisposition("inline", filename);
}

