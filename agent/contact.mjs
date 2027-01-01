/** The user's own contact details: in their history, on the CV they approved, and on every CV not sent yet. */
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseExperienceStart } from '../engine/cv-experience-order.mjs';
import { isExperienceHeading } from '../engine/lib/cv-markdown.mjs';
import { aliasSectionKey } from '../engine/lib/cv-section-aliases.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { loadApplications } from './applications.mjs';
import { buildCv, draftFiles, publishCv, withLinks } from './cv.mjs';
import { site, withDates } from './grow.mjs';
import { loadKit, readJson, readText, saveKit } from './kits.mjs';
import { approvedCv, pagesFor, readProfile } from './person.mjs';
import { letterWithPermit, permitWords, placeFor } from './sponsor.mjs';
import { sameButForm } from './untrue.mjs';
import { reasonFor } from './work.mjs';
import { spacedPhone } from '../web/src/lib/you/start.mjs';

const LABELS = { email: 'Email', phone: 'Phone', location: 'Location', linkedin: 'LinkedIn', github: 'GitHub', portfolio: 'Portfolio' };
const LINKS = new Set(['linkedin', 'github', 'portfolio']);
const FIELDS = ['name', ...Object.keys(LABELS)];
const SHOWN = [...FIELDS, 'permit'];

/** One detail changed at the top of cv.md. An empty one leaves it. */
export function inHistory(cv, field, value) {
  const lines = cv.split('\n');
  const first = lines.findIndex((line) => /^\uFEFF?# /.test(line));
  const says = lines[first]?.replace(/^\uFEFF?# /, '').trim() ?? '';
  const title = isExperienceHeading(says) || aliasSectionKey(says) ? -1 : first; // the title of a section is no name
  if (field === 'name') return title < 0 ? cv : lines.with(title, `# CV -- ${value}`).join('\n');
  const body = lines.findIndex((line) => line.startsWith('## '));
  const top = lines.slice(0, body < 0 ? undefined : body);
  const at = top.findIndex((line) => line.toLowerCase().startsWith(`**${LABELS[field].toLowerCase()}:**`));
  const line = `**${LABELS[field]}:** ${value}`;
  if (at >= 0) lines.splice(at, 1, ...(value ? [line] : []));
  else if (value) {
    const last = top.findLastIndex((entry) => /^\*\*[\w ]+:\*\*/.test(entry));
    lines.splice((last < 0 ? title : last) + 1, 0, ...(last < 0 ? ['', line] : [line]));
  }
  return lines.join('\n');
}

/** The same change on an approved CV. */
export function onCv(cv, field, value) {
  const candidate = { ...cv.candidate, [field]: LINKS.has(field) ? site(value, field) : value };
  if (LINKS.has(field) && !value) delete candidate[field];
  return { ...cv, candidate };
}

const began = ({ dates }) => JSON.stringify(parseExperienceStart(dates));
/** This job of a page as the approved CV has it. By when it began too: someone can come back to the same job. With one left over on both, a start they put right is still that job. */
function sameJob(job, page, approved) {
  const [mine, theirs] = [page, approved].map((jobs) => jobs.filter((one) => one.company === job.company && one.role === job.role));
  const alone = (jobs, others) => jobs.filter((one) => !others.some((other) => began(other) === began(one)));
  const [left, right] = [alone(mine, theirs), alone(theirs, mine)];
  return theirs.find((one) => began(one) === began(job)) ?? (left.length === 1 && right.length === 1 ? right[0] : job);
}

/** A CV with their details, but for those that they gave this CV alone (`own`), and the place and the dates of their jobs and studies, as they are on the approved one, and what they told me about working where the job of this `study` is. */
export function withDetails(cv, approved, study, root) {
  const kept = Object.fromEntries(Object.entries(cv.candidate).filter(([field]) => !SHOWN.includes(field)));
  const details = Object.fromEntries(FIELDS.filter((field) => approved.candidate[field] !== undefined).map((field) => [field, approved.candidate[field]]));
  const { line: permit } = permitWords(study?.where, readProfile(root).location);
  const experience = cv.experience?.map((job) => { const { dates, location } = sameJob(job, cv.experience, approved.experience); return { ...job, dates: dates || job.dates, ...(location !== undefined && { location }) }; });
  const education = cv.education?.map((one) => ({ ...one, year: approved.education?.find(({ title, org }) => title === one.title && org === one.org)?.year || one.year }));
  return { ...cv, candidate: { ...kept, ...details, ...(details.location && { location: placeFor(details.location, study?.where, root) }), ...(permit && { permit }), ...cv.candidate.own }, experience, ...(education && { education }) };
}

/** The rest of it: what no print with newer details changes. */
export const withoutDetails = (cv) => ({ ...cv, candidate: Object.fromEntries(Object.entries(cv.candidate ?? {}).filter(([field]) => !SHOWN.includes(field))), experience: cv.experience?.map(({ dates, location, ...job }) => job), education: cv.education?.map(({ year, ...one }) => one) });

const detailsOf = ({ candidate, experience = [], education = [] }) => [...SHOWN.map((field) => candidate[field]), ...experience.flatMap(({ dates, location }) => [dates, location]), ...education.map(({ year }) => year)].map((one) => one || null);

/** Every CV that still shows older details, and every letter whose words about their permit are no longer true. One already sent stays as the employer has it. `only`: the number of one application. `was`: the file as it was just before I read it. */
function outdated(root, only = null) {
  const file = (name) => path.join(root, name);
  const [json, html, pdf] = ['data/cv-approved.json', 'output/approved-cv.html', 'output/approved-cv.pdf'].map(file);
  const saved = readText(json);
  const approved = approvedCv(root);
  if (!approved) return [];
  const { location } = readProfile(root);
  const asWritten = withDates(approved, readText(file('cv.md'))); // a new CV gets its dates this way too, or it would be old at once
  const isOld = () => statSync(json).mtimeMs > statSync(pdf).mtimeMs || JSON.stringify(detailsOf(readJson(json))) !== JSON.stringify(detailsOf(approved));
  const first = !only && existsSync(pdf) && isOld() ? [{ files: { json, html, pdf }, was: saved, cv: approved, name: 'Your main CV', most: pagesFor(null) }] : [];
  return [...first, ...loadApplications(root).filter((entry) => (!only || entry.n === only) && (entry.stage === 'ready' || entry.stage === 'looked')).flatMap((entry) => {
    const { cv: made, evaluation, letter_permit: said } = loadKit(entry.n, root) ?? {};
    const { line } = permitWords(evaluation?.where, location);
    const letter = Boolean(said) && said !== line && { n: entry.n, line };
    // One that says something untrue is kept off every form, and gets these details when it is written again.
    const was = made?.json && readText(file(made.json));
    const cv = made?.json && !made.untrue?.length && readJson(file(made.json));
    const now = cv && withDetails(cv, asWritten, evaluation, root);
    const is = now ? detailsOf(now) : [];
    const pairs = (cv ? detailsOf(cv) : []).map((was, i) => [was, is[i]]).filter((both) => new Set(both.map((one) => JSON.stringify(one))).size > 1);
    const untrue = pairs.filter(([was, now]) => was && spacedPhone(String(was), location?.country) !== now).map((both) => { const [line, instead] = both.map((one) => one?.display ?? one?.url ?? one); return { line, instead }; }).filter(({ line, instead }) => !instead || !sameButForm(line, instead)); // the old page is still true then
    const old = pairs.length > 0;
    return !old && !letter ? [] : [{ n: entry.n, letter, ...(old && { files: { json: file(made.json), html: file(made.html), pdf: file(made.pdf) }, was, cv: now, untrue, name: `Your CV for ${entry.company}`, most: pagesFor(made) }) }];
  })];
}

/** The letter, and the one from before a rewrite, which they can bring back. */
const lettersWith = (line) => ({ letter, letter_permit: was, letter_before: before }) => ({ ...(letter && { letter: letterWithPermit(letter, line, was) }), letter_permit: line, ...(before?.letter && { letter_before: { ...before, letter: letterWithPermit(before.letter, line, was) } }) });

/** The applications whose CV Claude writes at this moment. That page is printed again when it is through, or two would change it at once. */
export const writing = new Set();

export const countOutdated = (root = getCallbackRoot()) => outdated(root).length;

/** Print them again with the details as they are now. Changes made while this runs are picked up too. One that cannot be printed again is marked, so the old page goes on no form. */
export async function refreshCvs(step, root = getCallbackRoot(), only = null) {
  const failed = new Map();
  let done = 0;
  for (let next; (next = outdated(root, only).filter(({ n, files, letter }) => (only || !writing.has(n)) && (letter || !failed.has(files.json)))).length;) {
    const [{ n, files, was: before, cv, name, most, letter, untrue }] = next;
    step(`Putting your new details on your CVs, ${next.length} to go`);
    // First, and whether or not the page still fits: what the letter says of it is no longer true.
    if (letter) saveKit(letter.n, lettersWith(letter.line), root);
    if (!files || failed.has(files.json)) continue;
    const draft = draftFiles(root);
    try {
      const { wrong, needs, links_out: links } = await buildCv(cv, draft, most, '', files.html);
      // Someone who edited this CV since I read it keeps their edit, and it is printed on the next turn.
      if (readFileSync(files.json, 'utf8') !== before) continue;
      if (wrong && n) saveKit(n, (kit) => ({ cv: { ...kit.cv, untrue } }), root);
      if (wrong) failed.set(files.json, needs ?? (/pages; the allowed maximum/.test(wrong) ? `${name} no longer fits with your new details. Open it, take a line out and save it.` : `${name} did not pass my checks with your new details. Open it, change a line and save it, and I say what is wrong.`));
      else {
        await publishCv(draft, files, { root });
        if (n) saveKit(n, (kit) => ({ cv: { ...kit.cv, left_out: withLinks(kit.cv.left_out, links) } }), root);
      }
      done += wrong ? 0 : 1;
    } finally {
      draft.clear();
    }
  }
  if (failed.size) throw new Error([...new Set(failed.values())].join(' '));
  return { cvs: done };
}

/** The last look before the CV of an application leaves: why it has to stay, or null when what its PDF says of them is true today. It is printed again first when it has to be. */
export async function whyKept(n, root = getCallbackRoot()) {
  const problem = await refreshCvs(() => {}, root, String(Number(n))).then(() => null, (err) => { console.error(`The CV of ${n} was not printed again:`, err); return reasonFor(err); });
  const untrue = outdated(root, String(Number(n))).some(({ untrue: lines }) => lines?.length) || loadKit(n, root)?.cv?.untrue?.length;
  return untrue ? problem ?? 'It says something that is not true any more. The page of this application shows what.' : null;
}
export const mayLeave = async (n, root) => (await whyKept(n, root)) === null;
