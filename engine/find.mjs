/** find.mjs — which PDF belongs to which report, from data/pdf-index.tsv (written by generate-pdf.mjs). */

import { statSync } from 'fs';
import { resolve } from 'path';
import { resolveWorkspaceRootFor, pathIsInside, pathIsInsideCanonical } from './tracker-utils.mjs';

// "008" in a report link and "8" in the tracker are one report. generate-pdf.mjs writes the manifest with the same rule.
export const normNum = (s) => String(s ?? '').trim().replace(/^0+(?=\d)/, '');

/**
 * The CV of each report number, from the rows report \t pdf \t html \t format \t date \t kind. A cover letter has a row of its own
 * and is left out, or it would take the place of the CV. An old row without a kind is a CV.
 *
 * @param {string} text - Full contents of pdf-index.tsv.
 * @returns {Map<string,string>}
 */
export function parsePdfIndex(text) {
  const map = new Map();
  for (const line of String(text ?? '').split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const fields = line.split('\t');
    if (!fields[0]?.trim() || !fields[1]) continue;
    if ((fields[5] ?? '').trim() === 'cover') continue;
    map.set(normNum(fields[0]), fields[1]);
  }
  return map;
}

/**
 * The rows whose PDF is still there: a row stays when a person deletes the file. A path that leaves the workspace, by its
 * spelling or through a symlink, does not count. When the disk gives no clear answer the row is left out and `warn` is told.
 *
 * @param {Map<string,string>} pdfIndex - parsePdfIndex() output.
 * @param {string} dataRoot - The Callback data root, getCallbackRoot().
 * @param {(message: string) => void} [warn]
 * @returns {Map<string,string>} The rows whose file exists.
 */
export function livePdfIndex(pdfIndex, dataRoot, warn = () => {}) {
  const workspaceRoot = resolveWorkspaceRootFor(dataRoot);
  const live = new Map();
  for (const [report, pdf] of pdfIndex) {
    const relPath = pdf.trim();
    const absPath = resolve(workspaceRoot, relPath);
    const leftWorkspace = () => warn(`report ${report}: ${relPath} is outside the workspace; its PDF flag is left as it is`);
    if (!pathIsInside(absPath, workspaceRoot)) {
      leftWorkspace();
      continue;
    }
    try {
      if (!statSync(absPath).isFile()) continue;
    } catch (err) {
      if (err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR') {
        warn(`report ${report}: cannot tell whether ${relPath} exists (${err?.code ?? err}); its PDF flag is left as it is`);
      }
      continue;
    }
    if (pathIsInsideCanonical(absPath, workspaceRoot)) live.set(report, pdf);
    else leftWorkspace();
  }
  return live;
}
