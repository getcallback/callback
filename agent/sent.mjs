/**
 * The one way a message that went out is written down, whoever saw it go: they, with "I sent it", or I, in their Gmail.
 * It is one row more in data/follow-ups.md, in the columns that engine/followup-cadence.mjs reads. What they promised is kept by the message that has it, and owed again when they take that message back.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withFollowupsLock } from '../engine/followup-seed.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { readText, writeWhole } from './kits.mjs';
import { wentOut } from './reply.mjs';

const CODE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HEAD = '| num | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n';
/** The engine runs from the code folder, so a place that is not a whole path starts there. */
const logOf = (root) => (process.env.CALLBACK_FOLLOWUPS ? path.resolve(CODE, process.env.CALLBACK_FOLLOWUPS) : path.join(root, 'data', 'follow-ups.md'));

/** One cell: a line break or a bar in it would break the table. */
const cell = (words, most) => String(words ?? '').replace(/[\r\n]+/g, ' ').replaceAll('|', '/').trim().slice(0, most);

/** The engine writes this file too. A page cannot wait for it as long as a command can. `busy` on the error: nothing was written, and in a moment it works. */
const change = (root, act) => withFollowupsLock(logOf(root), () => act(readText(logOf(root)), (text) => writeWhole(logOf(root), text)), { timeoutMs: Number(process.env.CALLBACK_WEB_FOLLOWUPS_LOCK_TIMEOUT_MS) || 5_000 })
  .catch((err) => { throw err.code === 'LOCK_TIMEOUT' ? Object.assign(new Error('I am saving something else in that list. Try again in a moment.'), { busy: true }) : err; });

/** The row in the log stands whatever comes of this. */
function keepPromises(n, line, message, root) {
  if (!n) return;
  try { wentOut(n, line, message, root); } catch (err) { console.error('What they promised was not marked:', err); }
}

/**
 * @param {{ row: number | string, n?: string | null, company: string, title?: string, channel?: string, name?: string, message?: string | null, on?: string }} sent `row`: its number in the tracker, and `n` its report. `name`: what the log calls it, never cut. `message`: which of mine it was
 * @returns {Promise<number>} its number in the log
 */
export async function noteSent({ row, n = null, company, title = '', channel = 'Other', name = '', message = null, on = localToday() }, root = getCallbackRoot()) {
  const num = await change(root, (text, write) => {
    const before = text || '# Follow-ups\n\n';
    const firsts = before.split('\n').filter((line) => line.startsWith('|')).map((line) => line.split('|')[1]?.trim() ?? '');
    const next = Math.max(0, ...firsts.map((first) => Number.parseInt(first, 10)).filter(Number.isInteger)) + 1;
    // A file can say "#" where this writes "num", and can end without a line break.
    const head = firsts.some((first) => /^(num|#)$/i.test(first)) ? '' : HEAD;
    write(`${before}${before.endsWith('\n') ? '' : '\n'}${head}| ${next} | ${row} | ${on} | ${cell(company, 80)} | ${cell(title, 80)} | ${channel} |  | ${cell(name)} |\n`);
    return next;
  });
  if (message) keepPromises(n, num, message, root);
  return num;
}

/** Take one row out again and leave every other letter as it is. False when it is gone already. */
export async function takeBack(num, n = null, root = getCallbackRoot()) {
  const gone = await change(root, (text, write) => {
    const lines = text.split('\n');
    const at = lines.findIndex((line) => new RegExp(`^\\|\\s*0*${num}\\s*\\|`).test(line));
    if (at >= 0) write(lines.toSpliced(at, 1).join('\n'));
    return at >= 0;
  });
  if (gone) keepPromises(n, num, null, root);
  return gone;
}
