/** The words of an email saved as a file (.eml), with the invite inside it. Read as bytes, so no letter is lost. */
import { htmlToText } from '../engine/providers/_html-to-text.mjs';

const headerOf = (head, name) => head.replace(/\r?\n[ \t]+/g, ' ').match(new RegExp(`^${name}:[ \\t]*(.*)$`, 'im'))?.[1].trim() ?? '';
const fromQuoted = (text) => Buffer.from(text.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))), 'latin1');
const said = (bytes, charset) => {
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes);
  } catch {
    return bytes.toString('utf8'); // a letter set this computer does not know
  }
};
const words = (header) => header.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, charset, how, body) => said(/b/i.test(how) ? Buffer.from(body, 'base64') : fromQuoted(body.replaceAll('_', ' ')), charset));

function partsOf(raw) {
  const [gap] = raw.match(/\r?\n\r?\n/) ?? [''];
  const at = gap ? raw.indexOf(gap) : raw.length;
  const [head, body] = [raw.slice(0, at), raw.slice(at + gap.length)];
  const type = headerOf(head, 'Content-Type');
  const boundary = type.match(/boundary="?([^";]+)/i)?.[1];
  if (boundary) return body.split(`--${boundary}`).slice(1).filter((part) => !part.startsWith('--')).flatMap((part) => partsOf(part.replace(/^\r?\n/, '')));
  const how = headerOf(head, 'Content-Transfer-Encoding');
  const bytes = /base64/i.test(how) ? Buffer.from(body, 'base64') : /quoted/i.test(how) ? fromQuoted(body) : Buffer.from(body, 'latin1');
  return [{ type, text: said(bytes, type.match(/charset="?([^";]+)/i)?.[1]).trim() }];
}

/** @param {Uint8Array} bytes */
export function emailText(bytes) {
  const raw = Buffer.from(bytes).toString('latin1');
  const head = raw.split(/\r?\n\r?\n/)[0];
  const parts = partsOf(raw);
  const of = (kind) => parts.filter((part) => new RegExp(`^${kind}`, 'i').test(part.type)).map((part) => part.text);
  const plain = of('text/plain').join('\n\n') || of('text/html').map(htmlToText).join('\n\n') || parts.filter((part) => !part.type).map((part) => part.text).join('\n\n');
  const top = ['From', 'Date', 'Subject'].map((name) => [name, words(headerOf(head, name))]).filter(([, value]) => value).map(([name, value]) => `${name}: ${value}`);
  return [top.join('\n'), plain, ...of('text/calendar')].filter(Boolean).join('\n\n');
}
