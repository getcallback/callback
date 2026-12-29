/** What the person keeps here and I could not read. Today says it, so that nothing is missing without a word. */
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseAssessments } from '../engine/assessment-log.mjs';
import { loadTrackerRows, trackerStates } from '../engine/company-history.mjs';
import { parseContacts } from '../engine/contacts.mjs';
import { parseClearedDirectives, parseFollowups, parseNextOverrides, parseRedirects } from '../engine/followup-cadence.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { parseDate } from '../engine/lib/parse-date.mjs';
import { listTree } from '../engine/lib/walk-tree.mjs';
import { getCallbackRoot, resolveTrackerPath } from '../engine/path-resolver.mjs';
import { parseBlacklist } from '../engine/scan.mjs';
import { unclearRow } from '../engine/tracker-utils.mjs';
import { companyKey, signalsIn } from './companies.mjs';
import { plainName } from './jobs.mjs';
import { allKits, readText } from './kits.mjs';
import { dayWords } from './timeline.mjs';

const AT_ONCE = 3;
/** The first few, and how many more there are. */
const few = (lines, rest) => [...lines.slice(0, AT_ONCE), ...(lines.length > AT_ONCE ? [rest(lines.length - AT_ONCE)] : [])];
const cut = (line) => (line.length > 60 ? `${line.slice(0, 59)}…` : line);
/** The number of the report, which every screen knows an application by. */
const reportOf = (row) => Number(row.report?.match(/\[(\d+)\]/)?.[1] ?? 0);

/** The line of dashes under the names of the columns. */
const rule = (line) => /^[\s|:-]*-[\s|:-]*$/.test(line ?? '');
/** The other files of theirs with one thing on a line: whether I can read a line or it is not one of those, and how such a line is written. */
const LISTS = {
  'data/might-be-hiring.jsonl': [(line) => signalsIn(line).length, 'Give it one whole {...} with a "company" and a "signal" in it.'],
  'data/contacts.tsv': [(line) => line.trim().startsWith('#') || parseContacts(line).contacts.length, 'Start it with the name, a tab and the company.'],
  'data/follow-ups.md': [(line) => !/\||^\s*[-*]\s*(?:\d+[-/.]\d|(?:next|cleared|moved)\b.*\d)/i.test(line) || parseNextOverrides(line).size || parseClearedDirectives(line).size || parseRedirects(line).size || parseDate(parseFollowups(line)[0]?.date), 'A row has its number, the number of the application, the day as 2026-01-31 and the company, with a "|" at both ends. The day of the next one is written "- next #42 2026-01-31".'],
  'data/assessments.tsv': [(line) => !parseAssessments(line).malformed.length, 'It has the day, the company, the report number, who sent the test and what it is about, with a tab between them. A ninth cell says take-home or skills-test.'],
  'data/blacklist.md': [(line, at, lines) => at < lines.findIndex(rule) || /^(?:#|<!--)/.test(line) || parseBlacklist(line).size, 'Write it as "| Company |".'],
};
const linesLeftOut = (root) => Object.entries(LISTS).flatMap(([file, [fine, how]]) => readText(path.join(root, file)).split(/\r?\n/).flatMap((line, at, lines) => (
  /^[\s|:-]*$/.test(line) || rule(lines[at + 1]) || fine(line, at, lines) ? [] : [{ file, key: line, say: `Line ${at + 1} is not written like the others: "${cut(line.trim().replace(/\s+/g, ' '))}". ${how}` }])));

/** Every row of the tracker that is on no list, or on one with its cells mixed up. `key`: the row as it stands, so it is a new one once they have changed it. Then the lines of their other lists. */
export function rowsLeftOut(root = getCallbackRoot()) {
  const file = resolveTrackerPath(root).split(path.sep).slice(-2).join('/'); // with its folder, and short
  const { rows, unread } = loadTrackerRows(root);
  const states = trackerStates();
  const taken = new Set(rows.map(reportOf));
  let last = Math.max(0, ...taken, ...[...rows, ...unread].map(({ num }) => num ?? 0));
  const numbered = (row) => {
    const which = `Row #${row.num}, ${plainName(row.company) || 'with no company'},`;
    if (taken.has(row.num)) return `${which} has no report number, and another application has its number. Write ${last += 1} under # and [${last}] under Report.`;
    taken.add(row.num);
    return `${which} has no report number. Write [${row.num}] under Report.`;
  };
  return [...[
    ...unread.map(({ num, line }) => ({ key: line, say: num ? `Row #${num} is not written like the others: "${cut(line)}". Give it as many cells as they have, with a "|" at both ends.` : `This row has no number that I can read: "${cut(line)}". Write ${last += 1} under #.` })),
    ...rows.flatMap((row) => {
      const say = unclearRow(row, states, file) ?? (reportOf(row) ? null : numbered(row));
      return say ? [{ key: row.raw, say }] : [];
    }),
  ].map((one) => ({ ...one, file })), ...linesLeftOut(root)];
}

/** One note for each file with such rows. */
export const aboutRows = (all) => [...Map.groupBy(all, ({ file }) => file)].map(([file, rows]) => {
  const one = rows.length === 1;
  const until = file in LISTS ? (one ? 'it is right, I go on without it.' : 'they are right, I go on without them.') : `${one ? 'it is right, its application is' : 'they are right, their applications are'} missing or wrong here.`;
  return {
    title: `I cannot read ${one ? 'one row' : `${rows.length} rows`} of ${file}.`,
    lines: [...few(rows.map(({ say }) => say), (more) => `I name the other ${more === 1 ? 'one' : more} when these are right.`), `Until ${until} I changed nothing in the file.`],
  };
});

/** The companies I prepared something for that have no row at all, not even one I cannot read: the end of the file is cut off, or somebody took them out. */
export function rowsGone(root = getCallbackRoot()) {
  const tracker = resolveTrackerPath(root);
  const { rows, unread } = loadTrackerRows(root);
  const here = new Set(rows.map(({ company }) => companyKey(company)));
  const gone = [...new Set(allKits(root).map(({ company }) => company).filter((company) => company && !here.has(companyKey(company)) && !unread.some(({ line }) => line.includes(company))))];
  const before = readText(`${tracker}.bak`);
  const file = tracker.split(path.sep).slice(-2).join('/');
  return gone.length ? [{ key: `gone: ${gone.join(', ')}`, gone, file, copy: gone.every((company) => before.includes(company)) ? { file: `${file}.bak`, on: localToday(statSync(`${tracker}.bak`).mtime) } : null }] : [];
}

/** The note about them, or nothing. */
export const aboutGone = (found) => found.map(({ gone, file, copy }) => ({
  title: `${gone.length === 1 ? 'One company is' : `${gone.length} companies are`} missing from ${file}.`,
  lines: [
    `I have what I prepared for ${gone.length > AT_ONCE ? `${gone.slice(0, AT_ONCE).join(', ')}, and ${gone.length - AT_ONCE} more` : new Intl.ListFormat('en').format(gone)}, and no row in that file. If you did not take ${gone.length === 1 ? 'it' : 'them'} out, a part of the file is lost.`,
    ...(copy ? [`${copy.file}, from ${dayWords(copy.on)}, still has ${gone.length === 1 ? 'its row. Copy it' : 'their rows. Copy them'} from there. What changed after that day is not in it.`] : []),
  ],
}));

/** I make these again by myself, so nothing of theirs is gone with one. */
const MADE_AGAIN = /^data\/(?:(?:cache|logos)\/|(?:board-check|board-owners|claude-refused|morning|newest-version|source-reads|today)\.json)/;

/** Every file that readJson put aside because it could not be read. `key`: where what it held is now. */
export function putAside(applications, root = getCallbackRoot()) {
  const found = ['data', 'output'].map((folder) => path.join(root, folder)).filter((folder) => existsSync(folder)).flatMap((folder) => listTree(folder, { match: /\.damaged-\d+$/, skip: ({ name }) => name === 'job-posts' }));
  return found.map((file) => path.relative(root, file).split(path.sep).join('/')).flatMap((key) => {
    const [, file, at] = key.match(/^(.+)\.damaged-(\d+)$/);
    if (MADE_AGAIN.test(file)) return [];
    const n = file.match(/^data\/applications\/0*(\d+)\.json$/)?.[1];
    const company = applications.find((a) => a.n === n)?.company;
    return [{ key, say: `On ${dayWords(localToday(new Date(Number(at))))} I found ${file} damaged${company ? `. It has what I prepared for ${company}` : ''}. What is left of it is in ${key}.` }];
  });
}

/** The note about these files, or nothing. `copy`: when they last made a copy of everything. */
export function aboutFiles(files, copy) {
  if (!files.length) return [];
  const [one, it] = files.length === 1 ? [true, 'it'] : [false, 'them'];
  return [{
    title: `I could not read ${one ? 'one' : files.length} of your files.`,
    lines: [
      ...few(files.map(({ say }) => say), (more) => `${more === 1 ? 'One more is' : `${more} more are`} in the same folders, with "damaged" in the name.`),
      `${one ? 'It is' : 'They are'} missing here now. ${copy ? `Your copy from ${dayWords(localToday(new Date(copy)))} may have ${it}. Bring ${it} back before you save a new copy.` : `There is no copy of your files to bring ${it} back from, so ask me again for what you miss. Save a copy now, and the next time I can bring such a file back.`}`,
    ],
    button: copy ? `Bring ${it} back` : 'Save a copy',
  }];
}
