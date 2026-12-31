/** What the agent learned from each job post, one JSON line per reading in data/job-reads.jsonl. The last line for a job wins, and a line marked `note` only adds to the one before it. The posts themselves are in data/job-posts/. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { guardPosting, unmarked } from '../engine/posting-guard.mjs';
import { appendLedgerRows } from '../engine/tracker-utils.mjs';
import { normalizeUrl } from '../engine/url-key.mjs';
import { asOneStep, readShared, readText, writeWhole } from './kits.mjs';
import { inPost } from '../engine/lib/same-job.mjs';
import { fromFile, toFile, WEIGHTS } from './score.mjs';

const dataDir = (root) => path.join(root ?? getCallbackRoot(), 'data');
const readsFile = (root) => path.join(dataDir(root), 'job-reads.jsonl');
export const jobId = (url) => createHash('sha256').update(normalizeUrl(url) || url).digest('hex').slice(0, 12);

/** A reading with a rating missing cannot be scored or shown. It counts as unread, so one damaged line does not stop the whole list. Only the company can be null, when the post does not show it. */
const isWhole = ({ read }) => !read?.fit || Object.keys(WEIGHTS).every((part) => (part === 'company' && read.fit[part] === null) || (read.fit[part] >= 1 && read.fit[part] <= 5));

const asLine = (entry) => `${JSON.stringify({ ...entry, read: toFile(entry.read) })}\n`;
const lineRead = (line) => { const entry = JSON.parse(line); return entry.read ? { ...entry, read: fromFile(entry.read) } : entry; };

/** Every job by its id. The list is the caller's own, and what it holds is only to look at. */
export const loadReads = (root) => new Map(readShared(readsFile(root), readAll));

function readAll(file) {
  const reads = new Map();
  for (const line of readText(file).split('\n')) {
    if (!line.trim()) continue;
    try {
      const read = lineRead(line);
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
  asOneStep(readsFile(root), () => appendLedgerRows(readsFile(root), asLine(read)));
}

/** One line for each job again, with every note on it, because only that is ever read. */
export function tidyReads(root) {
  if (!existsSync(readsFile(root))) return;
  asOneStep(readsFile(root), () => {
    const reads = loadReads(root);
    if (!reads.size || readText(readsFile(root)).trimEnd().split('\n').length <= reads.size) return; // a list with no whole line is broken, not empty
    writeWhole(readsFile(root), [...reads.values()].map(asLine).join(''));
  });
}

/** Add to what is known about a job I have read, such as the day I last opened it. */
export const saveNote = (id, facts, root) => saveRead({ id, note: true, ...facts }, root);

const postFile = (id, root) => path.join(dataDir(root), 'job-posts', `${id}.txt`);

/** A post without the parts no person would see on it, and without a tag that would end it early in a question to Claude. */
export const cleanPost = (text) => unmarked('post', guardPosting(text).clean);

/** Kept clean, so that is what every later reader gets. The same text again leaves the file alone, so its time says when the post changed. */
export function savePost(id, text, root) {
  const clean = cleanPost(text);
  if (loadPost(id, root) !== clean) writeWhole(postFile(id, root), clean);
  return clean;
}
/** What of a post is compared with another. It is read once until it changes: the list of jobs looks into thousands, and is made again whenever something in it changes. */
export const seePost = (id, root) => readShared(postFile(id, root), (file) => inPost(readText(file)));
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
