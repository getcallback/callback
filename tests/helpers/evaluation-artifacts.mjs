// Writes the two files one evaluation leaves for merge-tracker.mjs: the report
// and its tracker addition. Refuses to replace a report, as the app does.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** One tracker addition: the header row, then the job. */
export function trackerTsvLine({ num, today, company, role, score, reportFile, notes, via, url }) {
  const row = { num, date: today, company, role, status: 'Evaluated', score, pdf: '❌', report: `[${num}](reports/${reportFile})`, notes, ...(via && { via }), ...(url && { url }) };
  return `${Object.keys(row).join('\t')}\n${Object.values(row).join('\t')}\n`;
}

export function writeEvaluationArtifacts(root, { markdown, num, today, company, role, score, url, notes, reportFile }) {
  const additions = join(root, 'batch', 'tracker-additions');
  mkdirSync(join(root, 'reports'), { recursive: true });
  mkdirSync(additions, { recursive: true });
  const slug = reportFile.slice(`${num}-`.length, -`-${today}.md`.length);
  writeFileSync(join(root, 'reports', reportFile), markdown, { flag: 'wx' });
  writeFileSync(join(additions, `${num}-${slug}.tsv`), trackerTsvLine({ num, today, company, role, score, reportFile, notes, url }), { flag: 'wx' });
}
