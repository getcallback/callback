/**
 * Where an answer goes: what the person said is written into their own files here, and whatever repeats it follows, such as a form or a CV that has not gone out.
 * It knows no questions. questions.mjs says what to ask and calls this, and so do the You page and the morning.
 */
import path from 'node:path';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { getCallbackRoot, getProfilePath } from '../engine/path-resolver.mjs';
import { answeredBefore } from '../web/src/lib/apply/match-answers.mjs';
import { asMeant } from '../web/src/lib/as-meant.mjs';
import { changeHistory, unreadable } from '../web/src/lib/you/history.mjs';
import { changeNote, readNotes, setField, setLine, startFields, startWhen } from '../web/src/lib/you/notes.mjs';
import { changeSearch, readSearch } from '../web/src/lib/you/search.mjs';
import { loadApplications } from './applications.mjs';
import { datedJob, goesOn } from './cv-text.mjs';
import { afterEdit } from './grow.mjs';
import { allKits, loadKit, readJson, readText, sameQuestion, saveKit, writeWhole } from './kits.mjs';
import { markThese, stillOld } from './more-on-cvs.mjs';
import { readProfile, theirPay } from './person.mjs';
import { says } from './untrue.mjs';
import { addWork, isWork, listWork } from './work.mjs';

export const YOU_FILES = { profile: getProfilePath, notes: (root) => path.join(root, 'modes', '_profile.md'), brief: (root) => path.join(root, 'modes', '_brief.md') };
const readYou = (root) => Object.fromEntries(Object.entries(YOU_FILES).map(([name, file]) => [name, readText(file(root))]));
/** Change what the You page shows, in every file that repeats it. */
export function changeYou(root, edit) {
  const before = readYou(root);
  const after = { ...before, ...edit(before) };
  for (const [name, file] of Object.entries(YOU_FILES)) if (after[name] !== before[name]) writeWhole(file(root), after[name]);
}
/** `said`: their own words for it, when they gave them on a form. */
export function setProfile(root, section, fields, said) {
  const before = readText(getProfilePath(root));
  changeYou(root, ({ profile }) => ({ profile: Object.entries(fields).reduce((text, [name, value]) => setField(text, section, name, value), profile) }));
  formsFollow(before, root, said);
}
export const setRules = (root, edit) => changeYou(root, (files) => changeNote(files, 'rules', edit(readNotes(files.profile, files.notes).rules)).files);

export const NOTICE = 'notice period'; // as sameQuestion() calls it
/** Change the answer to one question on every form that has not gone out. */
export function onForms(root, same, edit) {
  const asks = (q) => q.needs_you && sameQuestion(q.question) === same;
  for (const { n, stage } of loadApplications(root)) {
    if (stage === 'ready' && loadKit(n, root)?.answers?.some(asks)) saveKit(n, ({ answers = [] }) => ({ answers: answers.map((q) => (asks(q) ? edit(q) : q)) }), root);
  }
}

/** What I wrote as an answer is what their profile said, in the same words or with some around it: "₹48 lakh fixed", "€52,000" for "52.000 €". */
function fromProfile(answer, old, currency) {
  if (answer === old || (/\d/.test(old) && answer.includes(old))) return true;
  const [mine, theirs] = [answer, old].map((words) => theirPay(words, currency));
  return Boolean(mine && theirs) && mine.currency === theirs.currency && mine.low >= theirs.low && mine.high <= theirs.high;
}

/** What I put on a form from their profile, such as the pay to ask for, follows the profile until that form goes out. What they wrote to one employer stays. Only their notice is one fact for all, and the last they said of it holds. `before`: the text of the profile before the change. Gives the forms that say something else now, for whoever made the change. */
export function formsFollow(before, root = getCallbackRoot(), said = null) {
  const [file, text] = [path.join(root, 'data', 'profile-on-forms.yml'), readText(getProfilePath(root))];
  if (!text) return []; // a profile that is not there says nothing about what a form should say
  // What the forms followed last. Somebody can also change the file itself, and then `before` has it already.
  const seen = readText(file);
  const [was, now] = [asMeant(loadYaml(seen || before)), readProfile(root)];
  const changed = [];
  if (seen === text) return changed;
  for (const { n, company, stage } of loadApplications(root)) {
    const kit = stage === 'ready' && loadKit(n, root);
    if (!kit?.answers) continue;
    // Beside the others: "Address" is the street alone where the form asks for the postcode too.
    const from = (profile, all) => answeredBefore(all.map((q) => ({ ...q, answer: '', needs_you: true, from_you: undefined, from_last: undefined })), { kit, profile });
    const followed = (all) => { const [old, next] = [from(was, all), from(now, all)]; return all.map((q, at) => follow(q, old[at], next[at])); };
    const follow = (q, old, next) => {
      const notice = sameQuestion(q.question) === NOTICE;
      if (!q.answer || q.answer === said || (q.from_you && !notice)) return q;
      return old.answer === next.answer || (!notice && !fromProfile(q.answer, old.answer, was.compensation?.currency)) ? q : next;
    };
    const other = followed(kit.answers).find((q, at) => q !== kit.answers[at]);
    if (!other) continue;
    saveKit(n, ({ answers = [] }) => ({ answers: followed(answers) }), root);
    changed.push({ company, says: other.answer });
  }
  writeWhole(file, text);
  return changed;
}
/** The same after they changed the file of their profile by hand, which no page sees. The forms stay as they are when it cannot be read or saved, and whoever needs the profile says so. */
export function followByHand(root = getCallbackRoot()) {
  try { formsFollow(readText(getProfilePath(root)), root); } catch (err) { console.error('The forms do not follow the profile:', err.message); }
}

/** Change what is kept about a line on every CV that says it. */
export function onCvs(root, line, edit) {
  for (const { n, cv } of allKits(root)) if (cv?.json && says(readJson(path.join(root, cv.json)), line)) saveKit(n, ({ cv: now = cv }) => ({ cv: { ...now, ...edit(now) } }), root);
}

export const NOT_SENT = /^(ready|looked)$/;
/** Change what the CV of one application still has to say, or to leave out, and have it written again. One that was sent stays as it was. `write`: false when only the page offers to write it again. */
export function ontoCv(root, n, edit, write = true) {
  const { stage, job_id, company } = loadApplications(root).find((a) => a.n === String(Number(n))) ?? {};
  if (!NOT_SENT.test(stage) || !loadKit(n, root)?.cv) return;
  const { cv } = saveKit(n, (kit) => ({ cv: { ...kit.cv, told: edit(kit.cv.told ?? []) } }), root);
  // The writer looks for more before it stops, and a request that waits must keep what it asks for.
  const under = listWork(root).filter(isWork('cv', job_id)).some((item) => /^(queued|running|waiting)$/.test(item.status));
  if (write && cv.told.some((said) => !said.done) && job_id && !under) addWork({ kind: 'cv', subject: job_id, label: `${company}: CV`, input: { told: true } }, root);
}

/** Facts they told me, beside the CV and read with it by everything that writes for them. */
export const digest = (root) => path.join(root, 'article-digest.md');
const TOLD = 'What they told their agent';
export const addFact = (root, line) => writeWhole(digest(root), setLine(readText(digest(root)) || '# More about them\n', TOLD, line, line));
export function reword(root, from, to) {
  changeYou(root, ({ notes, brief }) => ({ notes: notes.replaceAll(from, () => to), brief: brief.replaceAll(from, () => to) }));
  const facts = readText(digest(root));
  if (facts.includes(from)) writeWhole(digest(root), facts.replaceAll(from, () => to));
}
export const dropLine = (text, line) => text.split('\n').filter((other) => other !== line).join('\n');

/** Change the titles my search looks for, as Settings does. */
export const changeTitles = async (root, edit, { block, ...how } = {}) => (await import('./watching.mjs')).changeList(root, (text) => {
  const doc = loadYaml(text);
  return changeSearch(text, { titles: edit(readSearch(doc).titles), ...(block && { block: block(doc.title_filter?.negative ?? []) }) }, how);
});

/** The button gives a form "None", and only here does it say why. */
export const noticeSaid = (said) => (said === 'None' ? 'I have already left' : said);
/** The one saved answer: the resign-by day, the letters and the offer all go by it. Returns the one before it. */
export function keepNotice(root, same, said) {
  const when = same === NOTICE ? startWhen(said) : null;
  if (when === null) return {};
  const { notice_period_days = '', start_from = '', left_company = '' } = readProfile(root).cover_letter ?? {};
  setProfile(root, 'cover_letter', startFields(noticeSaid(said), notice_period_days), said);
  return { before: { notice_period_days, start_from, left_company } };
}
/** Their history, unless it holds letters I could not read: those would be lost for good. */
const writeHistory = (file, text) => { if (!unreadable(text)) writeWhole(file, text); };
/** In the profile, in their history and on every CV that has not gone out, as the You page changes it. */
export async function setLinkedIn(root, link) {
  const { inHistory, onCv } = await import('./contact.mjs');
  setProfile(root, 'candidate', { linkedin: link });
  const [cv, approved] = [path.join(root, 'cv.md'), path.join(root, 'data', 'cv-approved.json')];
  writeHistory(cv, inHistory(readText(cv), 'linkedin', link));
  const json = readJson(approved);
  if (json) writeWhole(approved, JSON.stringify(onCv(json, 'linkedin', link), null, 1));
  await printAgain(root);
}
/** Every CV that has not gone out and shows an older detail of theirs. */
export async function printAgain(root) {
  const { countOutdated } = await import('./contact.mjs');
  if (countOutdated(root)) addWork({ kind: 'contact', subject: 'cvs' }, root);
}
/** In their history and on the CV that every other one starts from. `was`: the dates they replace. */
export async function setDates(root, job, dates, was = '') {
  const [cv, approved] = [path.join(root, 'cv.md'), path.join(root, 'data', 'cv-approved.json')];
  writeHistory(cv, datedJob(readText(cv), job, dates, was));
  const json = readJson(approved);
  writeWhole(approved, JSON.stringify({ ...json, experience: json.experience.map((other) => (other.company === job.company && other.role === job.role && ((other.dates ?? '') === was || (goesOn(was) && goesOn(other.dates))) ? { ...other, dates } : other)) }, null, 1));
  await printAgain(root);
}
/** The job they left ends on the CV, written like its start, and its notice is no longer theirs to give. */
export async function endJob(root, job, day, notice) {
  const from = job.dates.replace(/^\W*since\s+/i, '').split(/\s*[-–—]\s*/)[0];
  const month = /\p{L}{4,}/u.test(from) ? 'long' : /\p{L}/u.test(from) ? 'short' : undefined;
  const dates = `${from} - ${new Date(`${day}T00:00`).toLocaleDateString('en-US', { month, year: 'numeric' })}`;
  const { notice_period_days = '', start_from = '' } = readProfile(root).cover_letter ?? {};
  await setDates(root, job, dates, job.dates);
  setProfile(root, 'cover_letter', { notice_period_days: notice ?? '', start_from: '' });
  return { dates, before: { notice_period_days, start_from } };
}
/** One line of their history, in other words. The CV that every other one starts from follows, and one that is not sent goes on no form with the old words. False when the line is not there. `shown`: a screen lists what I am not sure of. */
export async function changeLine(root, from, to, shown = false) {
  const [cv, approved] = [path.join(root, 'cv.md'), path.join(root, 'data', 'cv-approved.json')];
  const was = readText(cv);
  const now = changeHistory(was, from, to);
  if (now === null) return false;
  const page = readJson(approved);
  writeWhole(cv, now);
  if (page) writeWhole(approved, JSON.stringify(afterEdit(page, was, now).page, null, 1));
  const old = stillOld(was, now, root);
  if (!shown) markThese(old, root);
  await printAgain(root);
  return true;
}
export function setClient(name, client, root) {
  const file = path.join(root, 'data', 'companies.json');
  const list = readJson(file) ?? [];
  const entry = list.find((company) => company.name === name);
  const before = entry.client;
  entry.client = client;
  writeWhole(file, JSON.stringify(list, null, 1));
  return before;
}
