/**
 * The words of a PDF or a Word file. Only for the server. Nothing here writes a file, and nothing in the document is run.
 * pdf.js parses on the thread that calls it, so it gets a Node process of its own (web/scripts/jd-pdf-text.mjs) that can be stopped.
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { resolveCodeRoot } from "./core/code-root.mjs";
import { extractPdfText, withLinks } from "./pdf-text.mjs";

/** In characters. The same as MAX_PASTED_JD_CHARS in capture-jd.mjs. */
export const MAX_JD_CHARS = 200_000;
export const MAX_DOCX_XML_BYTES = 8 * 1024 * 1024;
/** A .docx has a few dozen entries. */
export const MAX_ZIP_ENTRIES = 5_000;
/** A posting is a few pages. */
export const MAX_PDF_PAGES = 30;
const PDF_TIMEOUT_MS = 20_000;
/** In MiB. A hostile file runs out of memory here, not in the server. */
const PDF_HEAP_MB = 256;

const PASTE = "Paste the posting text instead.";
const TOO_LONG = `That file holds more than ${MAX_JD_CHARS.toLocaleString("en-US")} characters of text, too long to store as one job description. Paste just the posting.`;

/** @typedef {{ ok: true, text: string } | { ok: false, error: string }} Extracted */

/** @param {string} error @returns {{ ok: false, error: string }} */
const fail = (error) => ({ ok: false, error });

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

/**
 * Whether the end record at `at` points to a directory that is there and fills its place exactly. Only the layout is checked.
 *
 * @param {Buffer} buf
 * @param {number} at
 */
function directoryFits(buf, at) {
  const total = buf.readUInt16LE(at + 10);
  const start = buf.readUInt32LE(at + 16);
  const end = start + buf.readUInt32LE(at + 12);
  if (total === 0 || total > MAX_ZIP_ENTRIES || end > at) return false;
  let p = start;
  for (let n = 0; n < total; n++) {
    if (p + 46 > end || buf.readUInt32LE(p) !== CEN_SIG) return false;
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return p === end;
}

/**
 * @typedef {{ ok: true, data: Buffer }
 *   | { ok: false, reason: "not-zip" | "missing" | "encrypted" | "too-large" | "unsupported" | "corrupt" }} ZipRead
 */

/**
 * One named entry of a ZIP archive held in memory. It is found through the central directory, because a local header may
 * carry sizes of zero (Word writes those). A damaged, encrypted, ZIP64 or oversized entry is refused, never guessed at, and
 * so is a name that stands twice in the directory: two readers could see different text.
 *
 * @param {Uint8Array} bytes
 * @param {string} wanted  Entry name, e.g. "word/document.xml".
 * @param {{ maxBytes?: number }} [options]
 * @returns {ZipRead}
 */
export function readZipEntry(bytes, wanted, { maxBytes = MAX_DOCX_XML_BYTES } = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 22) return { ok: false, reason: "not-zip" };
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // The end record is last, but a comment of up to 64 KiB can follow it and hold the same four signature bytes.
  // Without a candidate whose directory fits, the last one is kept and the archive is called damaged.
  let eocd = -1;
  for (let i = buf.length - 22, floor = Math.max(0, buf.length - 22 - 0xffff); i >= floor; i--) {
    if (buf.readUInt32LE(i) !== EOCD_SIG || i + 22 + buf.readUInt16LE(i + 20) > buf.length) continue;
    if (eocd === -1) eocd = i;
    if (directoryFits(buf, i)) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) return { ok: false, reason: "not-zip" };

  const total = buf.readUInt16LE(eocd + 10);
  const dirSize = buf.readUInt32LE(eocd + 12);
  const dirStart = buf.readUInt32LE(eocd + 16);
  // Multi-disk or ZIP64: no word processor writes those.
  if (buf.readUInt16LE(eocd + 4) !== 0 || buf.readUInt16LE(eocd + 6) !== 0 || buf.readUInt16LE(eocd + 8) !== total) return { ok: false, reason: "unsupported" };
  if (total === 0xffff || dirStart === 0xffffffff || dirSize === 0xffffffff) return { ok: false, reason: "unsupported" };
  if (total > MAX_ZIP_ENTRIES) return { ok: false, reason: "unsupported" };
  const dirEnd = dirStart + dirSize;
  if (dirEnd > eocd) return { ok: false, reason: "corrupt" };

  /** @type {{ flags: number, method: number, crc: number, compSize: number, size: number, localOff: number } | null} */
  let found = null;
  let p = dirStart;
  for (let i = 0; i < total; i++) {
    if (p + 46 > dirEnd || buf.readUInt32LE(p) !== CEN_SIG) return { ok: false, reason: "corrupt" };
    const nameLen = buf.readUInt16LE(p + 28);
    const next = p + 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (next > dirEnd) return { ok: false, reason: "corrupt" };
    if (buf.toString("utf8", p + 46, p + 46 + nameLen) === wanted) {
      if (found) return { ok: false, reason: "corrupt" };
      found = {
        flags: buf.readUInt16LE(p + 8),
        method: buf.readUInt16LE(p + 10),
        crc: buf.readUInt32LE(p + 16),
        compSize: buf.readUInt32LE(p + 20),
        size: buf.readUInt32LE(p + 24),
        localOff: buf.readUInt32LE(p + 42),
      };
    }
    p = next;
  }
  // A record hidden past the declared count (a second word/document.xml) would escape the check for duplicates.
  if (p !== dirEnd) return { ok: false, reason: "corrupt" };
  if (!found) return { ok: false, reason: "missing" };

  const { flags, method, crc, compSize, size, localOff } = found;
  if (flags & 0x1) return { ok: false, reason: "encrypted" };
  if (compSize === 0xffffffff || size === 0xffffffff || localOff === 0xffffffff) return { ok: false, reason: "unsupported" };
  if (method !== 0 && method !== 8) return { ok: false, reason: "unsupported" };
  if (size > maxBytes) return { ok: false, reason: "too-large" };

  if (localOff + 30 > dirStart || buf.readUInt32LE(localOff) !== LOC_SIG) return { ok: false, reason: "corrupt" };
  const localNameLen = buf.readUInt16LE(localOff + 26);
  const start = localOff + 30 + localNameLen + buf.readUInt16LE(localOff + 28);
  const end = start + compSize;
  if (end > dirStart) return { ok: false, reason: "corrupt" };
  if (buf.readUInt16LE(localOff + 8) !== method || buf.toString("utf8", localOff + 30, localOff + 30 + localNameLen) !== wanted) return { ok: false, reason: "corrupt" };

  const raw = buf.subarray(start, end);
  let data;
  if (method === 0) {
    if (compSize !== size) return { ok: false, reason: "corrupt" };
    data = Buffer.from(raw);
  } else {
    try {
      // One byte more than declared: an entry that inflates past its size stops here and fails the length check.
      data = inflateRawSync(raw, { maxOutputLength: size + 1 });
    } catch {
      return { ok: false, reason: "corrupt" };
    }
  }
  if (data.length !== size || crc32(data) >>> 0 !== crc) return { ok: false, reason: "corrupt" };
  return { ok: true, data };
}

/** XML 1.0's Char production. */
function isXmlChar(n) {
  return n === 0x9 || n === 0xa || n === 0xd || (n >= 0x20 && n <= 0xd7ff) || (n >= 0xe000 && n <= 0xfffd) || (n >= 0x10000 && n <= 0x10ffff);
}

const NAMED = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };

/**
 * All in one pass, so a decoded "&" cannot start a second entity ("&amp;lt;" stays "&lt;").
 * A reference to something XML does not allow as a character is dropped.
 */
function decodeXmlEntities(s) {
  return s.replace(/&(?:(lt|gt|quot|apos|amp)|#[xX]([0-9a-fA-F]+)|#([0-9]+));/g, (_, name, hex, dec) => {
    if (name) return NAMED[name];
    const n = hex !== undefined ? parseInt(hex, 16) : Number(dec);
    return Number.isSafeInteger(n) && isXmlChar(n) ? String.fromCodePoint(n) : "";
  });
}

/**
 * What docxXmlToText stops at. `<w:tabs>` holds tab settings and `<mc:Fallback>` a second copy of a text box: neither is text.
 * XML allows whitespace before a tag's ">". Each alternative stops at the next "<" or ">", so unclosed tags are read in linear time.
 */
const DOCX_TOKEN = /(<!--|<!\[CDATA\[)|(<w:t)(?:[ \t\r\n]([^<>]*))?>|<w:(tab|br|cr)\b[^<>]*>|<\/w:(p|tc|tr)[ \t\r\n]*>|<(\/?)(w:tabs|mc:Fallback)\b([^<>]*)>/g;

const RUN_END = /<\/w:t[ \t\r\n]*>/y;

/**
 * The text of a run, from just past its start tag. text is null when other markup comes before the end tag: that is read next.
 * end: a comment, a CDATA section or the run itself never closes.
 *
 * @param {string} source
 * @param {number} from
 * @returns {{ end: true } | { end?: false, text: string | null, next: number }}
 */
function readRun(source, from) {
  let text = "";
  for (let at = from; ; ) {
    const lt = source.indexOf("<", at);
    if (lt === -1) return { end: true };
    text += decodeXmlEntities(source.slice(at, lt));
    if (source.startsWith("<![CDATA[", lt)) {
      const end = source.indexOf("]]>", lt + 9);
      if (end === -1) return { end: true };
      text += source.slice(lt + 9, end);
      at = end + 3;
    } else if (source.startsWith("<!--", lt)) {
      const end = source.indexOf("-->", lt + 4);
      if (end === -1) return { end: true };
      at = end + 3;
    } else {
      RUN_END.lastIndex = lt;
      return RUN_END.test(source) ? { text, next: RUN_END.lastIndex } : { text: null, next: lt };
    }
  }
}

const DOCX_SEPARATOR = { tab: "\t", br: "\n", cr: "\n", p: "\n", tc: "\t", tr: "\n" };

/**
 * WordprocessingML -> plain text. It reads the text out of `<w:t>` runs and does not strip tags: markup that one stripping
 * pass leaves behind would reach the saved file. Deleted revisions (`<w:delText>`) and field codes are not runs.
 * It stops past `maxChars`, so millions of tiny runs are never held in memory.
 *
 * @param {string} xml
 * @param {{ maxChars?: number }} [options]
 * @returns {string | null} null when the text runs past maxChars.
 */
export function docxXmlToText(xml, { maxChars = Infinity } = {}) {
  let out = "";
  let tabStops = 0; // inside <w:tabs>, where a <w:tab> is a setting
  let fallback = 0; // inside <mc:Fallback>, a copy of what mc:Choice holds
  let paragraphEnd = false;
  const source = String(xml ?? "");
  const token = new RegExp(DOCX_TOKEN.source, "g");
  for (let m = token.exec(source); m; m = token.exec(source)) {
    const [, skip, run, runAttrs, inline, close, slash, container, attrs] = m;
    // Not text. An unterminated one ends the text.
    if (skip) {
      const end = source.indexOf(skip === "<!--" ? "-->" : "]]>", token.lastIndex);
      if (end === -1) break;
      token.lastIndex = end + 3;
      continue;
    }
    let text;
    if (run) {
      if (runAttrs?.endsWith("/")) continue; // <w:t/>: an empty run
      const read = readRun(source, token.lastIndex);
      if (read.end) break;
      token.lastIndex = read.next;
      // None of the markup inside a run is text. It is read as usual from there on.
      if (read.text === null) continue;
      text = read.text;
    }
    if (container) {
      if (attrs.endsWith("/")) continue;
      const step = slash ? -1 : 1;
      if (container === "w:tabs") tabStops = Math.max(0, tabStops + step);
      else fallback = Math.max(0, fallback + step);
      continue;
    }
    if (fallback) continue;
    if (inline === "tab" && tabStops) continue;
    // A table cell wraps its text in a <w:p>, and the cell and row ends separate already.
    if (paragraphEnd && close !== "tc" && close !== "tr") out += "\n";
    paragraphEnd = close === "p";
    if (paragraphEnd) continue;
    out += text ?? DOCX_SEPARATOR[inline ?? close];
    if (out.length > maxChars) return null;
  }
  if (paragraphEnd) out += "\n";
  return tidy(out);
}

/** Transitional and strict. */
const WORD_NS = new Set(["http://schemas.openxmlformats.org/wordprocessingml/2006/main", "http://purl.oclc.org/ooxml/wordprocessingml/main"]);

/**
 * A comment or CDATA section (skipped whole), or the name that opens a start tag. Only the attributes after that name are
 * read, so a declaration quoted in the text is not taken for one. NS_ATTRIBUTE reads them in a loop: one repeated group would
 * overflow on a tag with a million. JavaScript's `\s` also matches characters that XML allows in names, such as U+FEFF.
 */
const NS_MARKUP = /<!--|<!\[CDATA\[|<[^ \t\r\n<>!?\/"'=][^ \t\r\n<>\/"'=]*/g;
const NS_ATTRIBUTE = /[ \t\r\n]+([^ \t\r\n<>\/"'=]+)[ \t\r\n]*=[ \t\r\n]*(?:"([^"<]*)"|'([^'<]*)')/y;

/**
 * Whether the document binds the WordprocessingML namespace to a prefix other than `w`, or as the default.
 * References in a value are resolved first, as XML compares namespace names.
 *
 * @param {string} xml
 */
function otherWordPrefix(xml) {
  const markup = new RegExp(NS_MARKUP.source, "g");
  const attribute = new RegExp(NS_ATTRIBUTE.source, "y");
  for (let m = markup.exec(xml); m; m = markup.exec(xml)) {
    if (m[0] === "<!--" || m[0] === "<![CDATA[") {
      const end = xml.indexOf(m[0] === "<!--" ? "-->" : "]]>", markup.lastIndex);
      if (end === -1) return false;
      markup.lastIndex = end + 3;
      continue;
    }
    attribute.lastIndex = markup.lastIndex;
    for (let a = attribute.exec(xml); a; a = attribute.exec(xml)) {
      markup.lastIndex = attribute.lastIndex;
      const [, name, double, single] = a;
      const prefix = name === "xmlns" ? "" : name.startsWith("xmlns:") ? name.slice(6) : null;
      if (prefix !== null && prefix !== "w" && WORD_NS.has(decodeXmlEntities(double ?? single))) return true;
    }
  }
  return false;
}

const DOCX_REFUSALS = {
  "not-zip": `That .docx could not be opened. Re-save it from Word, or ${PASTE.toLowerCase()}`,
  missing: `That .docx has no document text in it. Re-save it from Word, or ${PASTE.toLowerCase()}`,
  encrypted: "That .docx is password protected. Save an unlocked copy, or paste the posting text.",
  "too-large": TOO_LONG,
  unsupported: `That .docx uses a format this reader does not open. Save it again as .docx or PDF, or ${PASTE.toLowerCase()}`,
  corrupt: `That .docx is damaged and could not be read. Re-save it from Word, or ${PASTE.toLowerCase()}`,
};

/**
 * An OOXML part is UTF-8 or UTF-16 (ECMA-376 Part 2): told from the byte order mark, or from how "<?" is encoded when there
 * is none (XML 1.0, Appendix F).
 *
 * @param {Buffer} data
 */
function decodeXml(data) {
  const le = (data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0x3c && data[1] === 0x00 && data[2] === 0x3f && data[3] === 0x00);
  const be = (data[0] === 0xfe && data[1] === 0xff) || (data[0] === 0x00 && data[1] === 0x3c && data[2] === 0x00 && data[3] === 0x3f);
  if (!le && !be) return data.toString("utf8");
  const bom = data[0] === 0xff || data[0] === 0xfe ? 2 : 0;
  // Whole code units only. Buffer has no big-endian decoder, so a copy is swapped.
  const units = Buffer.from(data.subarray(bom, bom + ((data.length - bom) & ~1)));
  return (be ? units.swap16() : units).toString("utf16le");
}

/**
 * @param {Uint8Array} bytes
 * @param {string} name
 * @returns {Extracted}
 */
function docxPart(bytes, name) {
  const entry = readZipEntry(bytes, name);
  if (!entry.ok) return fail(DOCX_REFUSALS[entry.reason]);
  const xml = decodeXml(entry.data);
  // docxXmlToText reads only the prefix w:, so the text under any other prefix would be lost without a word.
  if (otherWordPrefix(xml)) return fail(DOCX_REFUSALS.unsupported);
  // Tidying shortens text, but by half only when it is padding.
  const text = docxXmlToText(xml, { maxChars: MAX_JD_CHARS * 2 });
  return text === null ? fail(TOO_LONG) : { ok: true, text };
}

/**
 * Where the links of one part go. Word keeps the addresses in a file beside it, or in a field code.
 * @param {Uint8Array} bytes @param {string} name @returns {{ url: string, line: string }[]}
 */
function docxLinks(bytes, name) {
  const xml = readZipEntry(bytes, `word/${name}`);
  if (!xml.ok) return [];
  const source = decodeXml(xml.data);
  const beside = readZipEntry(bytes, `word/_rels/${name}.rels`);
  const targets = new Map((beside.ok ? decodeXml(beside.data).match(/<Relationship\b[^<>]*>/g) ?? [] : []).map((tag) => [/\bId="([^"]*)"/.exec(tag)?.[1], decodeXmlEntities(/\bTarget="([^"]*)"/.exec(tag)?.[1] ?? "")]));
  return [...source.matchAll(/<w:p[ >]/g)].flatMap(({ index }, i, all) => {
    const paragraph = source.slice(index, all[i + 1]?.index);
    const urls = [
      ...[...paragraph.matchAll(/<w:hyperlink\b[^<>]*\br:id="([^"]*)"/g)].map(([, id]) => targets.get(id) ?? ""),
      ...[...paragraph.matchAll(/<w:instrText\b[^<>]*>\s*HYPERLINK\s+(?:"|&quot;)((?:[^"<>&]|&amp;)*)/g)].map(([, url]) => decodeXmlEntities(url)),
    ];
    const line = urls.length ? docxXmlToText(paragraph) ?? "" : "";
    return urls.map((url) => ({ url, line }));
  });
}

/**
 * The headers of the pages come first: a CV often has the name, the email and the phone there.
 * @param {Uint8Array} bytes
 * @returns {Extracted}
 */
export function extractDocx(bytes) {
  const body = docxPart(bytes, "word/document.xml");
  if (!body.ok) return body;
  // A CV that is a picture can have a header with words. It has to be called a picture all the same.
  if (!body.text) return fail(`That .docx has no readable text in it. ${PASTE}`);
  const headers = new Set(); // the first page often repeats the header of the others
  for (const n of [1, 2, 3]) {
    const header = docxPart(bytes, `word/header${n}.xml`);
    if (header.ok) headers.add(header.text);
    else if (header.error !== DOCX_REFUSALS.missing) return header;
  }
  const links = ["header1.xml", "header2.xml", "header3.xml", "document.xml"].flatMap((name) => docxLinks(bytes, name));
  return finish(withLinks([...headers, body.text].join("\n\n"), links), "");
}

const JD_PDF = {
  maxPages: MAX_PDF_PAGES,
  // The raw text has a separator after every item and a blank line after every page. finish() applies the exact limit.
  maxChars: MAX_JD_CHARS * 2,
  messages: {
    tooManyPages: `That PDF has more than ${MAX_PDF_PAGES} pages. Upload just the job description, or paste its text.`,
    tooMuchText: TOO_LONG,
    noText: `That PDF has no text layer, so it is probably a scan or an image. ${PASTE}`,
    password: "That PDF is password protected. Upload an unlocked copy, or paste the posting text.",
    invalid: `That PDF could not be read. ${PASTE}`,
    unavailable: `PDF reading is not available in this install (the web app's dependencies are missing; run npm install in web/). ${PASTE}`,
  },
};
const PDF_TIMEOUT = `That PDF took too long to read. ${PASTE}`;
const PDF_MESSAGES = new Set(Object.values(JD_PDF.messages));

/**
 * The PDF read itself, in this process. Only for web/scripts/jd-pdf-text.mjs, the child that extractPdf starts, and the tests.
 *
 * @param {Uint8Array} bytes
 * @param {{ load?: () => Promise<{ getDocument: Function }> }} [options]  Test seam.
 * @returns {Promise<Extracted>}
 */
export async function readPdf(bytes, { load } = {}) {
  try {
    const text = await extractPdfText(bytes, { ...JD_PDF, ...(load ? { load } : {}) });
    return finish(text, JD_PDF.messages.noText);
  } catch (error) {
    // pdf.js has more failure types than the two it names.
    const message = error instanceof Error && PDF_MESSAGES.has(error.message) ? error.message : JD_PDF.messages.invalid;
    return fail(message);
  }
}

/** The child's script, in the checkout: assembled at run time, like the root scripts. */
function pdfScript() {
  return path.join(/* turbopackIgnore: true */ resolveCodeRoot(process.cwd(), process.env), "web", "scripts", `jd-pdf-text${".mjs"}`);
}

/**
 * A PDF's text, read in a child Node process with a time limit and a small heap. The bytes go in on stdin and one line of
 * JSON comes back on stdout.
 *
 * @param {Uint8Array} bytes
 * @param {{ timeoutMs?: number, script?: string }} [options]  Test seams.
 * @returns {Promise<Extracted>}
 */
export function extractPdf(bytes, { timeoutMs = PDF_TIMEOUT_MS, script = pdfScript() } = {}) {
  if (!existsSync(/* turbopackIgnore: true */ script)) return Promise.resolve(fail(JD_PDF.messages.unavailable));
  // The server's own NODE_OPTIONS (an inspector, a larger heap) are not for the reader.
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      [`--max-old-space-size=${PDF_HEAP_MB}`, script],
      { env, timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: MAX_JD_CHARS * 6 + 4096, windowsHide: true, encoding: "utf8" },
      (error, stdout) => {
        if (error) {
          if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return resolve(fail(TOO_LONG));
          if (error.killed) return resolve(fail(PDF_TIMEOUT));
          return resolve(fail(JD_PDF.messages.invalid));
        }
        resolve(readPdfAnswer(stdout));
      },
    );
    // A child that exits before it has read all of stdin closes the pipe. The callback above reports that.
    child.stdin?.on("error", () => {});
    child.stdin?.end(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  });
}

/**
 * The child has read a hostile file: only a refusal in this file's own words is passed on, and its text is checked again.
 * @param {string} stdout
 * @returns {Extracted}
 */
function readPdfAnswer(stdout) {
  let answer;
  try {
    answer = JSON.parse(stdout);
  } catch {
    return fail(JD_PDF.messages.invalid);
  }
  if (answer?.ok === true && typeof answer.text === "string") return finish(answer.text, JD_PDF.messages.noText);
  if (answer?.ok === false && PDF_MESSAGES.has(answer.error)) return fail(answer.error);
  return fail(JD_PDF.messages.invalid);
}

/** @param {string} raw */
function tidy(raw) {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/\f/g, "\n\n")
    .replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, "")
    // Only from the start of a run: tried at every space, a long run that ends in text takes quadratic time.
    .replace(/(?<![ \t])[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * @param {string} raw
 * @param {string} emptyMessage
 * @returns {Extracted}
 */
function finish(raw, emptyMessage) {
  const text = tidy(raw);
  if (!text) return fail(emptyMessage);
  if (text.length > MAX_JD_CHARS) return fail(TOO_LONG);
  return { ok: true, text };
}
