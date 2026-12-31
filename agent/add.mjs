/** A job the person brings: a link, the text of a post, or both. It is read and checked like one I found myself. */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { appendPendingRow, captureJd, validatePastedText } from '../engine/capture-jd.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { cleanPost, jobId, loadReads } from './job-reads.mjs';
import { isOnline } from './online.mjs';
import { fetchPost, jobReader, profileNotes, readPost } from './read-jobs.mjs';
import { refusesSoftware } from '../engine/lib/refused.mjs';
import { saidOf } from './trust.mjs';

export const cell = (text) => String(text ?? '').replace(/[|\s]+/g, ' ').trim();
export const NO_CV = 'Give me your CV first. I need it to tell you how well a job fits you.';
const PASTE_IT = 'Open it yourself, copy the whole post and paste the text here.';

/** @returns {Promise<{ job: string, known?: boolean }>} the job's id, as the Jobs page knows it */
export async function addJob({ url = '', text = '' }, { root = getCallbackRoot(), step = () => {}, open = fetchPost, reach = isOnline, ask, find } = {}) {
  if (!existsSync(path.join(root, 'modes', '_brief.md'))) throw new Error(NO_CV);
  const reads = loadReads(root);
  const seen = url ? reads.get(jobId(url)) : null;
  const known = seen?.to ? reads.get(seen.to) : seen;
  const theySay = known?.state === 'closed' && saidOf(known) === 'open'; // they saw it open, so its text is worth reading
  if (known?.state === 'read' || (known?.state === 'closed' && !theySay)) return { job: known.id, known: true };

  let post = text;
  let link = url;
  let opened = null; // a post I was only given the text of has never been opened by me
  let posted = null;
  if (post) {
    const checked = validatePastedText(post);
    if (!checked.ok) throw new Error(checked.error.replaceAll('posting', 'post'));
  } else {
    const refuses = refusesSoftware(url);
    if (refuses) throw new Error(`${refuses} does not let software read its pages. ${PASTE_IT}`);
    step('Opening the post');
    const page = await open(url);
    if (page.closed) throw new Error(theySay ? `Its page still looks closed to me. ${PASTE_IT}` : 'I find no open job at this link, so I did not add it. It has closed, or a part of the link is missing. If you can see it, copy the whole post and paste the text here.');
    if (!page.text) throw new Error(await reach() ? `I could not read that page. ${PASTE_IT}` : 'I cannot open that page, because there is no internet connection. Try again once it is back.');
    post = page.text;
    link = page.url ?? url;
    posted = page.posted ?? null;
    opened = new Date().toISOString();
  }

  // Nobody has said whose job this is yet, so the post says it.
  step('Reading the post');
  const reading = await readPost({ company: '', title: '', place: '', posted }, cleanPost(post), { notes: profileNotes(root), ask });
  const { read } = reading;
  if (read.one_job === false) throw Object.assign(new Error(`That is not one job post. ${url ? 'Open the job itself and paste its own link.' : 'Paste the text of a single job.'}`), { many: !url });

  if (url) await appendPendingRow(path.join(root, 'data', 'pipeline.md'), `- [ ] ${link} | ${cell(read.company)} | ${cell(read.title)}`, link);
  else {
    const saved = await captureJd({ text: post, company: read.company, role: read.title, dataRoot: root });
    if (!saved.ok) throw new Error(saved.error);
    link = saved.reference;
  }
  const job = { id: jobId(link), url: link, company: read.employer_named ? read.company : '', title: read.title, place: read.city ?? '', posted, opened, added: true, ...(seen?.state === 'dropped' && { left_out: seen.why }) };
  const kept = await jobReader(root, { open, ask, find, reach })(job, { pasted: post, reading, step });
  return { job: kept.id };
}
