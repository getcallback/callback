/** The words of an email saved as a file (.eml), with the invite inside it. Read as bytes, so no letter is lost. */
import { createHash } from 'node:crypto';
import { linkedInCanonicalKey } from '../engine/lib/linkedin-url.mjs';
import { parseFileInput } from '../engine/paste-reply.mjs';
import { guardPosting } from '../engine/posting-guard.mjs';
import { parseFromHeader } from '../engine/reply-matcher.mjs';
import { jdHtmlToText } from '../engine/browser-extract.mjs';
import { decodeEntities } from '../engine/providers/_html-entities.mjs';
import { stripTrackingParams } from '../engine/url-key.mjs';

const headerOf = (head, name) => head.replace(/\r?\n[ \t]+/g, ' ').match(new RegExp(`^${name}:[ \\t]*(.*)$`, 'im'))?.[1].trim() ?? '';
const fromQuoted = (text) => Buffer.from(text.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))), 'latin1');
const inPage = (bytes) => Buffer.from(bytes.subarray(0, 2048)).toString('latin1').match(/<meta\b[^>]*\bcharset\s*=\s*["']?([\w-]+)/i)?.[1];
/** The words in a file or a part of an email: in the letter set that its first bytes, the email or the page names. Without one it is UTF-8, or else from an older Windows program. @param {Uint8Array} bytes */
export function inLetters(bytes, named = inPage(bytes)) {
  const set = { '255,254': 'utf-16le', '254,255': 'utf-16be' }[bytes.subarray(0, 2).join()] ?? named;
  if (set) try { return new TextDecoder(set).decode(bytes); } catch { /* a letter set this computer does not know */ }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}
const words = (header) => inLetters(Buffer.from(header, 'latin1')).replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, charset, how, body) => inLetters(/b/i.test(how) ? Buffer.from(body, 'base64') : fromQuoted(body.replaceAll('_', ' ')), charset));

function partsOf(raw) {
  const [gap] = raw.match(/\r?\n\r?\n/) ?? [''];
  const at = gap ? raw.indexOf(gap) : raw.length;
  const [head, body] = [raw.slice(0, at), raw.slice(at + gap.length)];
  const type = headerOf(head, 'Content-Type');
  const boundary = type.match(/boundary="?([^";]+)/i)?.[1];
  if (boundary) return body.split(`--${boundary}`).slice(1).filter((part) => !part.startsWith('--')).flatMap((part) => partsOf(part.replace(/^\r?\n/, '')));
  const how = headerOf(head, 'Content-Transfer-Encoding');
  const bytes = /base64/i.test(how) ? Buffer.from(body, 'base64') : /quoted/i.test(how) ? fromQuoted(body) : Buffer.from(body, 'latin1');
  return [{ type, bytes, text: inLetters(bytes, type.match(/charset="?([^";]+)/i)?.[1]).trim() }];
}

const textOf = (parts) => (kind) => parts.filter((part) => new RegExp(`^${kind}`, 'i').test(part.type)).map((part) => part.text);

/** Each email in the file: the email itself, and every one attached to it, as when several are forwarded at once. @param {Uint8Array} bytes @returns {{ html: string, text: string }[]} */
export function mailsIn(bytes) {
  const parts = partsOf(Buffer.from(bytes).toString('latin1'));
  const of = textOf(parts);
  const own = { html: of('text/html').join('\n'), text: of('text/plain').join('\n\n') || parts.filter((part) => !part.type).map((part) => part.text).join('\n\n') };
  return [own, ...parts.filter((part) => /^message\/rfc822/i.test(part.type)).flatMap((part) => mailsIn(part.bytes))].filter(({ html, text }) => html || text);
}

const LINK = (n) => `[link ${n}] `;
/** The address a person opens. LinkedIn puts a key to their account in the links of its emails, so its jobs get their plain address. */
function plainLink(url) {
  const job = linkedInCanonicalKey(url).split(':')[1];
  return job ? `https://www.linkedin.com/jobs/view/${job}` : stripTrackingParams(url);
}

/** The address in "Dev <dev@site.com>" looks like a tag once its signs are read, so it would go with the tags. */
// It has one "@" and no second beginning, so that a page of nothing but these signs is read at once.
const ADDRESS = /&lt;(?:<[^<>]*>)*([^\s<>&@]+@[^\s<>&@]+)(?:<[^<>]*>)*&gt;/gi;

/** An email as a person sees it, with a number where each link stands: "[link 3] Data Engineer". `links` holds their addresses, so Claude reads none of them. */
export function mailWords({ html = '', text = '' }) {
  const links = [];
  const mark = (address) => {
    const url = plainLink(address.trim());
    if (!/^https?:\/\/./i.test(url)) return '';
    return LINK(links.includes(url) ? links.indexOf(url) + 1 : links.push(url));
  };
  const words = html
    ? jdHtmlToText(html.replace(ADDRESS, '‹$1›').replace(/<a\b[^<>]*?\bhref\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)')[^<>]*>/gi, (tag, one, two) => tag + mark(decodeEntities(one ?? two)))).replace(/‹([^\s‹›@]+@[^\s‹›@]+)›/g, '<$1>')
    : text.replace(/https?:\/\/[^\s<>"')\]]*[^\s<>"')\].,;]/gi, mark);
  return { text: guardPosting(words).clean.trim(), links };
}
export const withoutLinks = (text) => text.replace(/\[link \d+\] /g, '');

/** @param {Uint8Array} bytes */
export function emailText(bytes) {
  const raw = Buffer.from(bytes).toString('latin1');
  const head = raw.split(/\r?\n\r?\n/)[0];
  const parts = partsOf(raw);
  const of = textOf(parts);
  const plain = of('text/plain').join('\n\n') || of('text/html').map(jdHtmlToText).join('\n\n') || parts.filter((part) => !part.type).map((part) => part.text).join('\n\n');
  const top = ['From', 'Date', 'Subject'].map((name) => [name, words(headerOf(head, name))]).filter(([, value]) => value).map(([name, value]) => `${name}: ${value}`);
  return [top.join('\n'), plain, ...of('text/calendar')].filter(Boolean).join('\n\n');
}

export const idOf = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);
/** When it was written, as the lines over the email say, or null. */
export const writtenAt = (text) => Date.parse(text.split(/\n\s*\n/)[0].match(/^\W*(?:Date|Sent):\W*(.+)$/m)?.[1]) || null;
/** What tells an email from others, however it was saved: its words without the lines over them, and who sent it at which minute, where those lines say so. `words`: as `mailWords` gives them */
export function marksOf(text, words = mailWords({ text }).text) {
  const [body, sender, at] = [parseFileInput(withoutLinks(words)).body.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''), parseFromHeader(parseFileInput(text).from).email, writtenAt(text)];
  return { words: body && idOf(body), head: sender && at && idOf(`${sender} ${Math.floor(at / 60_000)}`) };
}
/** Two sets of marks from one email. Without who sent it and when, the words alone say so. */
export const isSame = (one, other) => Boolean(one.words) && one.words === other.words && !(one.head && other.head && one.head !== other.head);
