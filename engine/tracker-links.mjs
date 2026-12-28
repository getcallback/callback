/**
 * A Markdown link starts at the file that holds it, so a report link depends on where the tracker is:
 * `../reports/...` from data/applications.md, `reports/...` from the root.
 */

import { join, relative, sep } from 'path';

/**
 * Make every report link in a text relative to the folder of the tracker. A second run changes nothing.
 *
 * @param {string} reportField  Text with one or more `[label](path)` links.
 * @param {string} trackerDir   Folder of the tracker file.
 * @param {string} repoRoot     Folder that holds `reports/`.
 * @returns {string}
 */
export function normalizeReportLink(reportField, trackerDir, repoRoot) {
  const text = String(reportField ?? '');
  let out = '';
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('](', i);
    if (open === -1) {
      out += text.slice(i);
      break;
    }
    // A file name can hold parentheses, so look for the matching one. Not past `|`: whole rows come here, and a `)` in
    // another cell does not belong to this link.
    let depth = 1;
    let j = open + 2;
    while (j < text.length && depth > 0 && text[j] !== '|') {
      if (text[j] === '(') depth++;
      else if (text[j] === ')') depth--;
      j++;
    }
    if (depth !== 0) {
      // Never closed: keep it as text and go on, so a good link after it is still changed.
      out += text.slice(i, open + 2);
      i = open + 2;
      continue;
    }
    const linkPath = text.slice(open + 2, j - 1);
    out += text.slice(i, open + 2);
    const m = linkPath.match(/^(?:\.\.\/)*(reports\/.+)$/);
    // join() would turn `reports/../../secret.md` into a working link out of the folder, so leave it as written.
    if (!m || m[1].split('/').includes('..')) {
      out += linkPath; // not a report path — leave untouched
    } else {
      const reportAbs = join(repoRoot, m[1]);
      out += relative(trackerDir, reportAbs).split(sep).join('/');
    }
    out += ')';
    i = j;
  }
  return out;
}
