/**
 * Writes the board addresses that verify-portals.mjs suggests into portals.yml. Only companies whose board
 * is `missing` and that have a suggestion are changed, and only Greenhouse, Ashby and Lever have those.
 *
 * The file is changed as text and not through a YAML parser, which would drop the person's comments.
 */

import { localToday } from './lib/local-today.mjs';
import { parseAtsSlug } from './verify-portals.mjs';

/** `  - name: Foo` */
const NAME_LINE_RE = /^([ \t]*)-\s*name:\s*(.+?)\s*$/;

/**
 * The name as a YAML parser reads it, without quotes or a comment after it. verify-portals reports a
 * company under that name.
 * @param {string} raw - Everything after `name:` on the line.
 * @returns {string}
 */
function nameScalar(raw) {
  const text = raw.trim();
  let m = text.match(/^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/);
  if (m) {
    try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
  }
  m = text.match(/^'((?:[^']|'')*)'\s*(?:#.*)?$/);
  if (m) return m[1].replace(/''/g, "'");
  // A comment starts at whitespace and a #.
  const hash = text.search(/\s#/);
  return (hash === -1 ? text : text.slice(0, hash)).trim();
}

/**
 * The lines of each company, and the list it is in. An example that is commented out (`# - name: ...`) does not match.
 * @param {string} text - Raw portals.yml contents.
 * @returns {{lines: string[], blocks: Array<{name: string, list: string|null, indent: string, startLine: number, endLine: number}>}}
 */
export function splitCompanyBlocks(text) {
  const lines = text.split('\n');
  const blocks = [];
  let current = null;
  let list = null;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(NAME_LINE_RE);
    const key = lines[i].match(/^([^\s#:-][^:]*):/)?.[1];
    if (!m && !key) continue;
    if (current) {
      current.endLine = i;
      blocks.push(current);
    }
    if (key) list = key;
    current = m ? { name: nameScalar(m[2]), list, indent: m[1], startLine: i, endLine: null } : null;
  }
  if (current) {
    current.endLine = lines.length;
    blocks.push(current);
  }
  return { lines, blocks };
}

function resolvedUrls({ ats, slug, eu, url }) {
  if (url) return { careersUrl: url, api: null };
  if (ats === 'greenhouse') {
    return {
      careersUrl: `https://job-boards.greenhouse.io/${slug}`,
      api: `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`,
    };
  }
  if (ats === 'ashby') {
    return { careersUrl: `https://jobs.ashbyhq.com/${slug}`, api: null };
  }
  return {
    careersUrl: `https://jobs.${eu ? 'eu.' : ''}lever.co/${slug}`,
    api: null,
  };
}

/** @returns {number} Line index, or -1 if the field is not present in the block. */
function findFieldLine(lines, startLine, endLine, fieldIndent, field) {
  const re = new RegExp(`^${fieldIndent}${field}:\\s*(.*)$`);
  for (let i = startLine; i < endLine; i++) {
    if (re.test(lines[i])) return i;
  }
  return -1;
}

function escapeForDoubleQuoted(str) {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Adds a note to an existing `notes:` field. A block (`notes: |`) gets one more line at its own
 * indentation, because rewriting its first line would break the rest. A value on one line is put in
 * double quotes, and what is already in double quotes is used as it stands.
 *
 * @param {string[]} lines - Full file, split by line (mutated).
 * @param {{indent: string, startLine: number, endLine: number}} block - Its endLine grows when a line is added.
 * @param {number} notesLine - Line index of the existing `notes:` field.
 * @param {string} fieldIndent - Indentation of fields inside this block.
 * @param {string} note - Made of vendor, slug and date, so it needs no quotes.
 */
function appendNote(lines, block, notesLine, fieldIndent, note) {
  const keyIdx = lines[notesLine].indexOf('notes:');
  const afterKey = lines[notesLine].slice(keyIdx + 'notes:'.length).trim();

  const blockScalarMatch = afterKey.match(/^([|>])[-+]?\d*\s*(#.*)?$/);
  if (blockScalarMatch) {
    // The block ends at the first line that is not indented further than the field.
    let contentIndent = null;
    let insertAt = notesLine + 1;
    for (let i = notesLine + 1; i < block.endLine; i++) {
      const line = lines[i];
      if (line.trim() === '') {
        insertAt = i + 1;
        continue;
      }
      const lineIndent = line.match(/^[ \t]*/)[0];
      if (lineIndent.length <= fieldIndent.length) break;
      contentIndent = lineIndent;
      insertAt = i + 1;
    }
    const noteIndent = contentIndent || `${fieldIndent}  `;
    lines.splice(insertAt, 0, `${noteIndent}${note}`);
    block.endLine += 1;
    return;
  }

  // The comment comes off first, or a quoted value with a comment looks unquoted and the comment
  // becomes part of it.
  const doubleQuotedRe = /^"((?:[^"\\]|\\.)*)"[ \t]*(#.*)?$/;
  const singleQuotedRe = /^'((?:[^']|'')*)'[ \t]*(#.*)?$/;

  let inner;
  let comment = '';
  const dq = afterKey.match(doubleQuotedRe);
  const sq = !dq && afterKey.match(singleQuotedRe);
  if (dq) {
    // Already escaped.
    inner = dq[1];
    comment = dq[2] || '';
  } else if (sq) {
    // YAML writes a single quote in single quotes as ''.
    inner = escapeForDoubleQuoted(sq[1].replace(/''/g, "'"));
    comment = sq[2] || '';
  } else {
    // A comment starts at a # at the beginning or after whitespace.
    let hashIdx = -1;
    for (let i = 0; i < afterKey.length; i++) {
      if (afterKey[i] === '#' && (i === 0 || /\s/.test(afterKey[i - 1]))) {
        hashIdx = i;
        break;
      }
    }
    const value = hashIdx === -1 ? afterKey : afterKey.slice(0, hashIdx).trimEnd();
    comment = hashIdx === -1 ? '' : afterKey.slice(hashIdx);
    inner = escapeForDoubleQuoted(value);
  }
  lines[notesLine] = `${fieldIndent}notes: "${inner} ${note}"${comment ? ` ${comment}` : ''}`;
}

/**
 * @param {string[]} lines - Full file, split by line (mutated).
 * @param {{name: string, indent: string, startLine: number, endLine: number}} block
 * @param {{ats: string, slug?: string, eu?: boolean, url?: string}} suggested - The new ATS/slug, or its provider and the address of the board.
 * @param {string} oldAts - The ATS the entry used to resolve to (for the note).
 * @param {string} dateStr - YYYY-MM-DD, embedded in the migration note.
 * @returns {{careersUrlOld: string, careersUrlNew: string}} Summary for the diff printout.
 */
function applyFix(lines, block, suggested, oldAts, dateStr) {
  const fieldIndent = `${block.indent}  `;
  const { careersUrl, api } = resolvedUrls(suggested);

  const careersLine = findFieldLine(lines, block.startLine, block.endLine, fieldIndent, 'careers_url');
  const careersUrlOld = careersLine !== -1 ? lines[careersLine].split(':').slice(1).join(':').trim() : '';
  let insertAfter = careersLine;
  if (careersLine !== -1) {
    lines[careersLine] = `${fieldIndent}careers_url: ${careersUrl}`;
  } else {
    lines.splice(block.startLine + 1, 0, `${fieldIndent}careers_url: ${careersUrl}`);
    insertAfter = block.startLine + 1;
    block.endLine += 1;
  }

  const apiLine = findFieldLine(lines, block.startLine, block.endLine, fieldIndent, 'api');
  if (api) {
    if (apiLine !== -1) {
      lines[apiLine] = `${fieldIndent}api: ${api}`;
      insertAfter = Math.max(insertAfter, apiLine);
    } else {
      lines.splice(insertAfter + 1, 0, `${fieldIndent}api: ${api}`);
      block.endLine += 1;
      insertAfter += 1;
    }
  } else if (apiLine !== -1) {
    // Not Greenhouse any more: the scanner would still ask the old `api:` address.
    lines.splice(apiLine, 1);
    block.endLine -= 1;
  }
  // `provider:` wins over the address, so the old one would read the new page with the wrong reader.
  const providerLine = findFieldLine(lines, block.startLine, block.endLine, fieldIndent, 'provider');
  if (providerLine !== -1) lines[providerLine] = `${fieldIndent}provider: ${suggested.ats}`;

  const note = `(slug migrated ${oldAts}->${suggested.ats} ${dateStr}, verify-portals)`;
  const notesLine = findFieldLine(lines, block.startLine, block.endLine, fieldIndent, 'notes');
  if (notesLine !== -1) {
    appendNote(lines, block, notesLine, fieldIndent, note);
  } else {
    lines.splice(insertAfter + 1, 0, `${fieldIndent}notes: "${note}"`);
    block.endLine += 1;
  }

  return { careersUrlOld, careersUrlNew: careersUrl };
}

/**
 * The changed text and what was changed. It writes no file.
 * @param {string} rawText - Current portals.yml contents.
 * @param {Array<object>} results - verifyCompanies()/verifyPortalsFile() rows.
 * @param {{dryRun?: boolean, dateStr?: string}} [opts]
 * @returns {{text: string, fixes: Array<{name: string, oldAts: string, newAts: string, careersUrlOld: string, careersUrlNew: string}>}}
 */
export function computeFixes(rawText, results, { dateStr = localToday() } = {}) {
  // The patterns do not match a line that ends in "\r", so edit with LF and put the CRLF back.
  const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
  const { lines, blocks } = splitCompanyBlocks(eol === '\n' ? rawText : rawText.replace(/\r\n/g, '\n'));
  /** The entry a row is about. Two can share a name, and then the old address tells which. */
  const blockOf = (r) => {
    const named = blocks.filter((b) => b.name === r.name && (!r.list || b.list === r.list));
    return named.length < 2 ? named[0] : named.find((b) => lines.slice(b.startLine, b.endLine).some((line) => {
      const at = parseAtsSlug(line.match(/^\s*(?:api|careers_url):\s*["']?([^\s"']+)/)?.[1]);
      return at?.ats === r.ats && at?.slug === r.slug;
    }));
  };

  // From the last block to the first: a change moves only the lines below it, so the line numbers of the
  // blocks that are still to do stay right.
  const pending = [];
  for (const r of results) {
    // A suggestion can hold only `rejectedAlternate`, a board that was refused. That is for the report.
    if (r.status !== 'missing' || !r.suggested) continue;
    if (!r.suggested.ats || !(r.suggested.slug || r.suggested.url)) continue;
    const block = blockOf(r);
    if (!block) continue; // another name, or one of two: leave it alone and do not guess
    pending.push({ r, block });
  }
  pending.sort((a, b) => b.block.startLine - a.block.startLine);

  const fixesByRow = new Map();
  for (const { r, block } of pending) {
    const { careersUrlOld, careersUrlNew } = applyFix(lines, block, r.suggested, r.ats || 'unknown', dateStr);
    fixesByRow.set(r, {
      name: r.name,
      oldAts: r.ats || 'unknown',
      newAts: r.suggested.ats,
      careersUrlOld,
      careersUrlNew,
    });
  }

  // In the order of the report, not from last to first.
  const fixes = results.map((r) => fixesByRow.get(r)).filter(Boolean);

  return { text: lines.join(eol), fixes };
}
