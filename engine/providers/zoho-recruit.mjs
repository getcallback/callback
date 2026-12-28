// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Zoho Recruit, the career site of one employer: https://<tenant>.zohorecruit.<tld>, where <tld> is one of Zoho's regions.
// The list is always read from /jobs/Careers, which every tenant with the current career site has, whatever address the
// entry carries.
//
// The page holds the whole board: `<input type="hidden" id="jobs" value="[…]">`, JSON with escaped quotes.
//   - `[]` is a board with nothing open.
//   - Without that input it throws: an unknown tenant, or one with only the old career site, answers 200 as well.
// A row with `Is_Locked: true` or `Publish: false` is filled, and is left out.
//
// A posting's own page (/jobs/Careers/<id>) has its record in `var jobs = JSON.parse('[…]')`.
//
//   - name: Example Zoho Recruit Co
//     careers_url: https://exampleco.zohorecruit.com/jobs/Careers
//     provider: zoho-recruit # only for a board on the employer's own domain (careers.example.com)

import { decodeEntities } from './_html-entities.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { fetchTextWithRetry } from './_http.mjs';
import { safeEncodeURIComponent } from './_safe-url.mjs';
import { toEpochMs } from './_dates.mjs';

export const ZOHO_HOST_RE = /^([a-z0-9][a-z0-9-]*)\.zohorecruit\.(?:com|ca|eu|in|com\.au|jp|sa|com\.cn)$/;
const BOARD_PATH = '/jobs/Careers';

/** @param {unknown} value */
function str(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * A board on the employer's own domain counts only when the entry says `provider: zoho-recruit`.
 * @param {any} entry
 * @returns {URL | null}
 */
function parseZohoUrl(entry) {
  const raw = str(entry?.careers_url) || str(entry?.api);
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (entry.provider !== 'zoho-recruit' && !ZOHO_HOST_RE.test(parsed.hostname)) return null;
  return parsed;
}

/**
 * @param {any} entry
 * @returns {{ origin: string, boardUrl: string } | null}
 */
function resolveZohoBoard(entry) {
  const parsed = parseZohoUrl(entry);
  if (!parsed) return null;
  const origin = `https://${parsed.hostname}`;
  return { origin, boardUrl: `${origin}${BOARD_PATH}` };
}

// A tag ends at an unquoted `>`: the JSON in the attribute can hold one.
const INPUT_TAG_RE = /<input\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;

/**
 * Throws without the input or a JSON list in it: that is a changed page, never an empty board.
 * @param {unknown} html
 * @returns {any[]}
 */
function extractZohoListRecords(html) {
  if (typeof html !== 'string' || !html.trim()) {
    throw new Error('zoho-recruit: empty careers page');
  }
  let value = null;
  for (const [tag] of html.matchAll(INPUT_TAG_RE)) {
    if (!/\sid\s*=\s*["']?jobs["'\s/>]/i.test(tag)) continue;
    const attr = tag.match(/\svalue\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    value = attr ? (attr[1] ?? attr[2] ?? '') : '';
    break;
  }
  if (value === null) {
    const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim();
    throw new Error(`zoho-recruit: no id="jobs" input on ${BOARD_PATH} — an unknown tenant, or one with only the legacy career site, which is not supported${title ? ` (page title: "${decodeEntities(title)}")` : ''}`);
  }
  let records;
  try {
    records = JSON.parse(decodeEntities(value));
  } catch (err) {
    throw new Error(`zoho-recruit: id="jobs" value is not JSON (${/** @type {Error} */ (err).message})`);
  }
  if (!Array.isArray(records)) {
    const got = records && typeof records === 'object' ? `{${Object.keys(records).join(', ')}}` : typeof records;
    throw new Error(`zoho-recruit: id="jobs" value is not an array, got: ${got}`);
  }
  return records;
}

/** @param {any} record */
export function isZohoRecordClosed(record) {
  return record?.Is_Locked === true || record?.Publish === false;
}

/**
 * Some tenants fill in only `Country1`.
 * @param {any} record
 */
function locationOf(record) {
  const parts = [str(record.City), str(record.State), str(record.Country) || str(record.Country1)].filter(Boolean);
  if (record.Remote_Job === true) parts.push('Remote');
  return [...new Set(parts)].join(', ');
}

/**
 * @param {any} record
 * @param {{ origin: string }} board
 * @param {string} company
 * @returns {import('./_types.js').Job | null}
 */
function normalizeRecord(record, board, company) {
  if (!record || typeof record !== 'object' || isZohoRecordClosed(record)) return null;
  const title = str(record.Posting_Title) || str(record.Job_Opening_Name);
  if (!title) return null;
  const id = typeof record.id === 'number' ? String(record.id) : str(record.id);
  if (!id) return null;
  const seg = safeEncodeURIComponent(id);
  if (seg === null) return null;
  /** @type {import('./_types.js').Job} */
  const job = {
    title,
    url: `${board.origin}${BOARD_PATH}/${seg}`,
    company,
    location: locationOf(record),
  };
  const postedAt = toEpochMs(record.Date_Opened);
  if (postedAt !== undefined) job.postedAt = postedAt;
  const description = htmlToText(record.Job_Description);
  if (description) job.description = description;
  return job;
}

/**
 * @param {any[]} records
 * @param {{ origin: string }} board
 * @param {string} company
 * @returns {import('./_types.js').Job[]}
 */
function jobsFrom(records, board, company) {
  const seen = new Set();
  const out = [];
  for (const record of records) {
    const job = normalizeRecord(record, board, company);
    if (!job || seen.has(job.url)) continue;
    seen.add(job.url);
    out.push(job);
  }
  return out;
}

const JS_ESCAPES = /** @type {Record<string, string>} */ ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' });

/**
 * The text of a JavaScript string in single quotes. The code of the page is never run.
 * @param {string} body
 */
function unescapeJsString(body) {
  return body.replace(/\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|u\{([0-9a-fA-F]{1,6})\}|(\r\n|[\s\S]))/g,
    (_, hex, u4, uBraced, ch) => {
      if (hex) return String.fromCharCode(parseInt(hex, 16));
      if (u4) return String.fromCharCode(parseInt(u4, 16));
      if (uBraced) {
        const cp = parseInt(uBraced, 16);
        return cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      }
      if (ch === '\n' || ch === '\r' || ch === '\r\n' || ch === '\u2028' || ch === '\u2029') return '';
      return JS_ESCAPES[ch] ?? ch;
    });
}

const DETAIL_RECORD_RE = /\bjobs\s*=\s*JSON\.parse\(\s*'((?:[^'\\]|\\[\s\S])*)'\s*\)/;

/**
 * The record in a posting's page, or null: the posting is gone, or the page changed. liveness-api.mjs and
 * browser-extract.mjs read it.
 * @param {unknown} html
 * @returns {Record<string, any> | null}
 */
export function parseZohoDetailPage(html) {
  if (typeof html !== 'string') return null;
  const match = html.match(DETAIL_RECORD_RE);
  if (!match) return null;
  let parsed;
  try {
    parsed = JSON.parse(unescapeJsString(match[1]));
  } catch {
    return null;
  }
  const record = Array.isArray(parsed) ? parsed[0] : parsed;
  return record && typeof record === 'object' && !Array.isArray(record) ? record : null;
}

/** @type {Provider} */
export default {
  id: 'zoho-recruit',

  detect(entry) {
    const board = resolveZohoBoard(entry);
    return board ? { url: board.boardUrl } : null;
  },

  async fetch(entry, ctx) {
    const board = resolveZohoBoard(entry);
    if (!board) {
      throw new Error(`zoho-recruit: ${entry?.name || '(unnamed)'} needs an https://<tenant>.zohorecruit.<com|ca|eu|in|com.au|jp|sa|com.cn> careers_url, or provider: zoho-recruit for a board on its own domain`);
    }
    const html = await fetchTextWithRetry(ctx, board.boardUrl, { redirect: 'error' });
    return jobsFrom(extractZohoListRecords(html), board, str(entry?.name));
  },
};
