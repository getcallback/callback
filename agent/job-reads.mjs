/**
 * What the agent learned from each job post, one JSON line per reading in data/job-reads.jsonl.
 * The last line for a job wins. A line marked `note` only adds to the one before it. The posts themselves are kept in data/job-posts/.
 */
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { guardPosting, unmarked } from '../engine/posting-guard.mjs';
import { appendLedgerRows } from '../engine/tracker-utils.mjs';
import { normalizeUrl } from '../engine/url-key.mjs';
import { asOneStep, readText, writeWhole } from './kits.mjs';
import { WEIGHTS } from './score.mjs';

const dataDir = (root) => path.join(root ?? getCallbackRoot(), 'data');
const readsFile = (root) => path.join(dataDir(root), 'job-reads.jsonl');
export const jobId = (url) => createHash('sha256').update(normalizeUrl(url) || url).digest('hex').slice(0, 12);

/** A reading with a rating missing cannot be scored or shown. It counts as unread, so one damaged line does not stop the whole list. */
const isWhole = ({ read }) => !read?.fit || Object.keys(WEIGHTS).every((part) => read.fit[part] >= 1 && read.fit[part] <= 5);

/** The end of a file, from the middle of a line on. */
function endOf(file, bytes) {
  const open = openSync(file, 'r');
  try {
    const end = Buffer.alloc(Math.min(bytes, fstatSync(open).size));
    return end.toString('utf8', 0, readSync(open, end, 0, end.length, fstatSync(open).size - end.length));
  } finally {
    closeSync(open);
  }
}

/** `newest`: only the readings in so many bytes at the end, for a page that asks about the last days. */
export function loadReads(root, { newest = null } = {}) {
  const file = readsFile(root);
  let text;
  try {
    text = newest ? endOf(file, newest) : readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return new Map();
    throw err;
  }
  const reads = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const read = JSON.parse(line);
      const { note, ...rest } = read;
      const { said, said_of } = reads.get(read.id) ?? {};
      // Only a note changes what they told me: a reading can have begun before they said it.
      if (!note) reads.set(read.id, { ...read, ...(!isWhole(read) && { read: null, score: null, state: 'unread' }), ...(said !== undefined && { said, said_of }) });
      else if (reads.has(read.id)) reads.set(read.id, { ...reads.get(read.id), ...rest });
    } catch {
      // a run stopped halfway through a line; the job is simply read again
    }
  }
  return reads;
}

export function saveRead(read, root) {
  asOneStep(readsFile(root), () => appendLedgerRows(readsFile(root), `${JSON.stringify(read)}\n`));
}

/** One line for each job again, with every note on it, because only that is ever read. */
export function tidyReads(root) {
  if (!existsSync(readsFile(root))) return;
  asOneStep(readsFile(root), () => {
    const reads = loadReads(root);
    if (!reads.size || readText(readsFile(root)).trimEnd().split('\n').length <= reads.size) return; // a list with no whole line is broken, not empty
    writeWhole(readsFile(root), [...reads.values()].map((read) => `${JSON.stringify(read)}\n`).join(''));
  });
}

/** Add to what is known about a job I have read, such as the day I last opened it. */
export const saveNote = (id, facts, root) => saveRead({ id, note: true, ...facts }, root);

const postFile = (id, root) => path.join(dataDir(root), 'job-posts', `${id}.txt`);

/** A post without the parts no person would see on it, and without a tag that would end it early in a question to Claude. */
export const cleanPost = (text) => unmarked('post', guardPosting(text, 'text').clean);

/** Kept clean, so that is what every later reader gets. The same text again leaves the file alone, so its time says when the post changed. */
export function savePost(id, text, root) {
  const clean = cleanPost(text);
  if (loadPost(id, root) !== clean) writeWhole(postFile(id, root), clean);
  return clean;
}
/** When the text of a post last changed, or 0 when I have none. */
export const postChangedAt = (id, root) => statSync(postFile(id, root), { throwIfNoEntry: false })?.mtimeMs ?? 0;

export function loadPost(id, root) {
  try {
    return readFileSync(postFile(id, root), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}
