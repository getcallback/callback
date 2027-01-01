/** What the agent does for each kind of work in the queue. */
import { copyFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { addJob } from './add.mjs';
import { keepAlert, readAlert } from './alert.mjs';
import { firstJob, look } from './first-look.mjs';
import { writeAsk } from './ask.mjs';
import { writeNote } from './circle.mjs';
import { beforeRewrite, keepTyped, writeApplication } from './application.mjs';
import { restoreCopy, saveCopy } from './backup.mjs';
import { applicationsNow, loadApplications } from './applications.mjs';
import { companyKey, companyNamed, emptyCompany, loadCompanies } from './companies.mjs';
import { draftFiles, publishCv, toldAfter, withTold, writeCv } from './cv.mjs';
import { claudeIsAway } from './claude.mjs';
import { mailWords } from './email.mjs';
import { evaluateJob, run, saveReport } from './evaluate.mjs';
import { planAgain, planId } from './interview.mjs';
import { planLearning } from './grow.mjs';
import { keepEdit } from './habits.mjs';
import { loadJobs, viewOf } from './jobs.mjs';
import { loadPost, loadReads, saveRead } from './job-reads.mjs';
import { pageText } from './cv-text.mjs';
import { comesClose, cvOf, fromLastTime, holdsUp, loadKit, readJson, readText, saveKit, studyDoubt, whereFound, worthATry } from './kits.mjs';
import { readProfile, yearsOfExperience } from './person.mjs';
import { writeMessage, wroteBefore } from './message.mjs';
import { partsOf } from '../web/src/lib/money.mjs';
import { lookAt, lookForPeople, savedAt, toLookFor, writeTo } from './people.mjs';
import { morning } from './morning.mjs';
import { readPackage } from './ctc.mjs';
import { heldAgainst } from './on-phone.mjs';
import { backing, heardOf, payToAsk, readOffer, reasonToGive, replyWithReason } from './offer.mjs';
import { fileOutcome } from './outcome.mjs';
import { answerReply, asChosen } from './reply.mjs';
import { readGmail, saveDrafts } from './gmail.mjs';
import { readSaved } from './saved-mail.mjs';
import { checkTest } from './test-check.mjs';
import { planTest, theirLimits } from './test-task.mjs';
import { writePitch } from './pitch.mjs';
import { KEEP_OUT } from '../engine/lib/refused.mjs';
import { researchCompany } from './research.mjs';
import { A_LOOK, jobReader, readAgain, toReadAgain } from './read-jobs.mjs';
import { addWork, countIn, isMine, limitIn, LOOKS_FIRST } from './work.mjs';
import { refreshCvs, writing } from './contact.mjs';
import { findPay } from './pay-range.mjs';
import { setStatus } from './status.mjs';
import { writeProfiles } from './profiles.mjs';
import { markThese, stillOld } from './more-on-cvs.mjs';
import { printAgain } from './their-files.mjs';
import { planFirstDays } from './settle.mjs';
import { lookBack, realRounds } from './redflags.mjs';
import { readsWorse, reviewCv } from './review.mjs';
import { makeShortlist, toCompare } from './shortlist.mjs';
import { sponsorOf } from './sponsor.mjs';
import { planTalk, writeLines } from './talk.mjs';
import { dayWords, noShow } from './timeline.mjs';
import { findWork } from './find-work.mjs';
import { pauseNow, wasOnToday } from './today.mjs';
import { openedOn } from './trust.mjs';
import { markAgain, says, withoutThem } from './untrue.mjs';
import { followWanted } from './wanted.mjs';
import { weighOffers } from './weigh.mjs';
import { lookWider } from './wider.mjs';
import { answeredBefore } from '../web/src/lib/apply/match-answers.mjs';
import { ended } from '../web/src/lib/typeset.mjs';

const CODE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** `heard`: gets what the script prints while it works. */
const script = (name, args = [], heard = () => {}) => {
  const going = run(process.execPath, [...KEEP_OUT, path.join(CODE_ROOT, name), ...args], { cwd: getCallbackRoot(), maxBuffer: 32e6 });
  for (const stream of [going.child.stdout, going.child.stderr]) stream.on('data', heard);
  return going.catch((err) => { throw limitIn(err); });
};

/** What asking again cannot change, so the screen offers no other try. */
const final = (message) => Object.assign(new Error(message), { final: true });

function findJob(id) {
  // One opening can be listed twice; either listing leads to it.
  const jobs = loadJobs(getCallbackRoot(), { years: yearsOfExperience() });
  const job = jobs.find((entry) => entry.ids.includes(id));
  if (!job) throw final('This job is no longer on the list.');
  const post = [id, ...job.ids].map((entry) => loadPost(entry)).find(Boolean);
  if (!post) throw final("I could not read this post, so there is nothing to work from. Open it, and paste its text under “Add a job”.");
  // Each listing may have an application of its own. The work belongs to the one it was asked for.
  const own = job.tracked && loadApplications(getCallbackRoot(), { jobs }).find((row) => row.job_id === id);
  if (!own || own.n === job.tracked.report) return { job, post };
  return { job: { ...job, id, url: own.url, title: own.title, tracked: { ...job.tracked, report: own.n, status: own.status, date: own.date, score: own.score } }, post };
}

/** Why a job that they read about on Today as a good one is none after my study. Null for any other, which is no news to them. `was`: the job before it. */
function whyLowered(was, kit) {
  if (viewOf(was) !== 'best' || !wasOnToday(was)) return null;
  const { words, why } = findJob(was.id).job.rescored ?? {};
  return words ? `${why ? `${ended(why)} ` : ''}${words}` : studyDoubt(kit)?.what ?? kit.evaluation.verdict;
}

/** Study a job once. Doing it again needs `again`. `of`: the application this post belongs to, when they told me of it before I had the post. */
async function study(id, step, { again = false, of = null } = {}) {
  const { job, post } = findJob(id);
  if (of) job.company = loadKit(of).company; // the row of their list has the name they gave
  const number = of ?? job.tracked?.report ?? null;
  const kit = number ? loadKit(number) : null;
  if (kit?.evaluation && !again) return { ...kit, job, post };
  step(`Researching ${job.company || 'the job'}`);
  // The post is read already, so a search that fails for good does not take the study with it.
  const research = await researchCompany({ company: job.company, title: job.title, url: job.url }).catch((err) => { if (claudeIsAway(err)) throw err; return null; });
  const sponsor = await sponsorOf(job, readProfile().location);
  step('Comparing the job with your CV');
  const open = loadReads().get(job.id);
  const openOn = open?.state === 'read' && openedOn(open) ? new Date(openedOn(open)).toLocaleDateString('en-CA') : null;
  const evaluation = {
    ...await evaluateJob({ job, post, research, openOn, sponsor }),
    checked: { on: localToday(), open_on: openOn, own_page: job.own },
    before: kit?.evaluation && (({ score, fit, dealbreakers, pay_below_floor, ends }) => ({ score, fit, dealbreakers, pay_below_floor, ends }))(kit.evaluation),
  };
  // The post did not give a last day but the web did: keep it with the job, so every list shows it.
  const seen = loadReads().get(job.id);
  if (evaluation.closes_on && seen?.read && !seen.read.closes_on) saveRead({ ...seen, read: { ...seen.read, closes_on: evaluation.closes_on } });
  const report = await saveReport({ job, evaluation, research: research ?? {}, post, number });
  return { ...saveKit(report, { job_id: job.id, url: job.url, company: job.company, title: job.title, evaluation, ...(research && { research }) }), job, post };
}

/** The kit of a job in the tracker, or its bare facts when nothing was prepared here. */
async function tracked(n) {
  const row = (await applicationsNow()).find((entry) => entry.n === String(Number(n)));
  if (!row) throw final('This application is no longer in your list.');
  return { job_id: row.job_id, url: row.url, company: row.company, title: row.title, ...loadKit(n), applied: ['ready', 'looked'].includes(row.stage) ? null : row.unsent ? undefined : row.applied, gone: row.sent.length, offered: row.stage === 'offer', leaves: /^hired$/i.test(row.status) && Boolean(row.signed_with), ask_letter: row.ask_letter, clash: row.clash, answer_by: row.answer_by, in_hand: row.in_hand, staying: row.staying, next_note: row.wrote ? null : row.message?.purpose, on_phone: row.offer?.phone, asks: payToAsk(loadKit(n), row.row) };
}

async function lookUpPay(n, kit, step) {
  step('Looking up what this job pays');
  saveKit(n, { pay_range: await findPay(kit, { post: loadPost(kit.job_id) ?? '' }) });
}

const historyNow = () => readText(path.join(getCallbackRoot(), 'cv.md'));
/** What they put right in their history while I wrote. Nobody was shown the lines I have just written (`fresh`), so all of those wait that may say it the old way. */
const markNew = (n, history, fresh) => markThese(stillOld(history, historyNow()).filter((one) => one.n === String(Number(n)) && fresh(one.line)));

/** `mine`: the change is my own idea, not theirs. @returns false when they changed the page meanwhile, and 'right' when a line that is not true came off it too */
async function cv({ n, job, post, evaluation, cv: made }, step, asked, mine = false) {
  step('Writing the CV');
  const told = (made?.told ?? []).filter((said) => !said.done);
  const wish = withoutThem(made?.untrue ?? [], withTold(told, asked));
  // A change is made to the CV as it stands, with the user's own edits in it.
  const file = made && path.join(getCallbackRoot(), made.json);
  const before = file ? readText(file) : '';
  const history = historyNow();
  const now = wish && before ? JSON.parse(before) : null;
  const one = String(Number(n));
  writing.add(one);
  const written = await writeCv({ number: n, job, post, evaluation, step, wish, asked: mine ? null : asked, byThem: Boolean(wish) && !(mine && wish === asked), now, was: now && made.html ? path.join(getCallbackRoot(), made.html) : null, asks: made?.asks, stillWanted: () => !file || readText(file) === before }).finally(() => writing.delete(one)).catch(async (err) => { await printAgain(getCallbackRoot()); throw err; });
  if (!written) { await printAgain(getCallbackRoot()); return false; }
  if (made?.untrue?.length) await letterWithout(made.untrue, { ...loadKit(n), n, job, post, evaluation, cv: written }, step);
  // What was said about a page stands for as long as the page does.
  const page = readJson(path.join(getCallbackRoot(), written.json));
  const same = before && pageText(JSON.parse(before)) === pageText(page);
  // A line they pressed for while I wrote is still to do.
  const since = (kit) => (kit.cv?.untrue ?? []).filter(({ line }) => !made?.untrue?.some((one) => one.line === line));
  saveKit(n, (kit) => ({ cv: { ...written, untrue: [...written.untrue, ...since(kit)], told: toldAfter(kit.cv?.told ?? [], told, written.asks), ...(same && { review: kit.cv?.review }) } }));
  markAgain(n);
  markNew(n, history, (line) => says(page, line));
  const { cv: kept } = loadKit(n);
  if (kept.untrue.length) return await cv({ n, job, post, evaluation, cv: kept }, step) && 'right';
  await printAgain(getCallbackRoot()); // they may have told me something about themselves while I wrote it
  await script('engine/sync-pdf-flags.mjs');
  return true;
}

/** `improving`: its doubts are answered next. Work that ends before that has not finished this CV. */
async function review({ n, job, post, research }, step, improving = false) {
  const { cv: made } = loadKit(n);
  if (!made) throw new Error('There is no CV to read yet.');
  step('Reading your CV as the hiring manager');
  const file = path.join(getCallbackRoot(), made.json);
  const page = readText(file);
  const found = await reviewCv({ job, post, research, cv: JSON.parse(page) });
  // They may have changed the CV meanwhile, and this is about the old one.
  saveKit(n, (kit) => (readText(file) === page ? { cv: { ...kit.cv, review: improving && found.doubts.length ? { ...found, improving } : found } } : {}));
  return found;
}

/** Is this CV still to be read as the hiring manager, or its doubts still to be answered? */
export const toImprove = ({ review: made }) => !made || Boolean(made.improving);

/** The doubts another wording can answer. What only a new fact settles is asked beside the page, and no rewriting helps it. */
export const canAnswer = ({ doubts }) => doubts.filter((d) => !d.needs_fact);

/** Nothing else needs this part, so what is finished stands without it. Claude out of reach is waited for. */
const unlessAway = (err) => { if (claudeIsAway(err)) throw err; console.error('One part was left out:', err); };

/** They said "Not for me" to it, maybe while I was writing. */
const passedOn = async (n) => /^skip$/i.test((await applicationsNow()).find((row) => row.n === String(Number(n)))?.status);

/** Read the CV as the hiring manager, answer the doubts that true facts can answer, and read it once more. The page that reads better stays, with what was said about it. A page that would get them called stays as it is, unless they `asked`. Without that, it ends once they have said no to the job. */
async function improve(kit, step, asked = false) {
  const { n } = kit;
  const found = loadKit(n).cv.review ?? await review(kit, step, true);
  const over = (kept) => saveKit(n, (now) => ({ cv: { ...now.cv, review: now.cv.review && { ...now.cv.review, improving: undefined, kept } } }));
  const doubts = canAnswer(found);
  if (!doubts.length || (found.advance === 'yes' && !asked)) return void over();
  if (!asked && await passedOn(n)) return;
  const { cv: before } = loadKit(n);
  const history = historyNow();
  const at = ({ json, html, pdf }) => Object.fromEntries(Object.entries({ json, html, pdf }).map(([kind, file]) => [kind, path.join(getCallbackRoot(), file)]));
  const kept = draftFiles();
  try {
    for (const [kind, file] of Object.entries(at(before))) copyFileSync(file, kept[kind]);
    const mine = await cv({ ...kit, ...loadKit(n) }, step, `Someone who hires for such a job read the page and had these doubts. Answer them. Use only true facts from their history, and leave a doubt alone when nothing true answers it.\n${doubts.map((d) => `- ${d.doubt} ${d.fix}`).join('\n')}`, true);
    const { cv: after } = loadKit(n);
    if (after.review) return void over(true); // it came out the same
    if (!asked && await passedOn(n)) return;
    const page = readText(at(after).json);
    const again = await review(kit, step);
    // A line that is not true, or something they told me or put right, is on the new page only.
    const owed = mine === 'right' || loadKit(n).cv.untrue?.length || before.untrue?.length || before.told?.some((said) => !said.done) || historyNow() !== history;
    if (!mine || owed || !readsWorse(again, found) || readText(at(after).json) !== page) return;
    await publishCv(kept, at(before));
    saveKit(n, (now) => ({ cv: { ...before, told: now.cv.told, review: { ...found, improving: undefined, kept: true } } }));
  } finally {
    kept.clear();
  }
}

/** What they said is not true leaves the letter with the CV. Before the CV is saved, so a retry does both. What they typed on the form stays. */
export async function letterWithout(untrue, kit, step) {
  if (kit.letter == null) return;
  step('Taking it out of the letter');
  const { left_out, ...written } = await writeApplication({ ...kit, page: pageText(cvOf(kit)), wish: `${withoutThem(untrue)}\nIt was on the CV. Where the letter or an answer says it, put that right. Everything else stays word for word.`, now: { letter: kit.letter, answers: kit.answers } });
  saveKit(kit.n, (now) => (now.letter === kit.letter ? { ...written, ...(kit.letter === '' && { letter: '', letter_doubts: [] }), letter_before: undefined, answers: answeredBefore(keepTyped(written.answers, now.answers), { kit: now, profile: readProfile() }) } : {}));
}

async function application({ n, job, post, evaluation, research, letter, answers, cv: made }, step, wish) {
  step('Writing the letter and answers');
  const history = historyNow();
  const page = made ? readJson(path.join(getCallbackRoot(), made.json)) : null;
  const { left_out, ...written } = await writeApplication({ job, post, evaluation, research, did_first: loadKit(n).did_first, page: made ? pageText(page) : '', wish, now: wish && letter != null ? { letter, answers } : null });
  const live = loadKit(n);
  if (wish && letter) keepEdit({ key: `${n}:letter:asked`, what: `a cover letter, written again after they asked: ${wish.replace(/["\s]+/g, ' ').slice(0, 300)}`, company: job.company, before: letter, after: written.letter });
  saveKit(n, { ...written, ...(wish && letter != null && { letter_before: { ...beforeRewrite(live), left_out } }), ...(live.letter === letter ? {} : { letter: live.letter, letter_doubts: live.letter_doubts }), answers: answeredBefore(fromLastTime(whereFound(keepTyped(written.answers, live.answers, wish && answers), job)), { kit: live, profile: readProfile() }) });
  markNew(n, history, (line) => !says(page, line));
}

/** After a day the list of open jobs is an old one, and I get it again. */
const PAGES_HOLD_MS = 24 * 60 * 60_000;

const WORK = {
  /** A job the person brought. One worth applying to is studied and written up too, like the ones I find. */
  async add(_, step, input) {
    let added;
    try {
      added = await addJob(input ?? {}, { step });
    } catch (err) {
      if (!err.many) throw err;
      // Several jobs in one text is a list of them, such as an alert that did not look like one to me.
      const alert = keepAlert([mailWords({ text: input.text })], getCallbackRoot());
      addWork({ kind: 'alert', subject: alert });
      return { alert };
    }
    const job = loadJobs(getCallbackRoot(), { years: yearsOfExperience() }).find((entry) => entry.ids.includes(added.job));
    // It is the post of an interview they have, so how they interview there is what matters now.
    if (input?.n) addWork({ kind: 'evaluate', subject: added.job, label: `${loadKit(input.n).company}: study the job`, input: { n: input.n } });
    else if (!added.known && job && viewOf(job) === 'best' && job.trust.verdict === 'verified') addWork({ kind: 'prepare', subject: job.id, label: `${job.company}: application`, input: { auto: true, pressed: true } });
    return { job: added.job, ...(added.known && { known: true }), ...(job && { name: `${job.title} at ${job.company}` }) };
  },
  /** A job alert they brought. It reads its own file, so it goes on where it stopped, and does what they asked for since. */
  alert: (id, step) => readAlert(id, { root: getCallbackRoot(), step }),
  /** What is new in the folder where they save emails for me. */
  mail: (_, step) => readSaved(getCallbackRoot(), step),
  gmail: (what, step) => (what === 'drafts' ? saveDrafts : readGmail)(getCallbackRoot(), step),
  /** A job I left out by its title, read because they asked. From then on it is on the list like any other, as one found now. */
  async reread(id, step) {
    const { state, why, at, ...job } = loadReads().get(id) ?? {};
    if (!state) throw final('This job is no longer on the list.');
    return { job: state === 'dropped' ? (await jobReader(getCallbackRoot())(job, { step })).id : id };
  },
  /**
   * Everything needed to apply. Each part is saved as it finishes, and a retry carries on from there. "Not for me", said while it waits or while I am at it, ends it before the next part.
   * When the agent chose the job itself (`auto`), a study that ends in anything but Apply, that finds the pay too low, or that doubts the employer or the opening, stops it there, and says why (`why`) when Today had called it a good one. One they said yes to (`wanted`) goes on when it is worth a try, the closest of the first look (`closest`) a little under my line, and one whose employer I could not confirm (`unsure`) is studied, because the study looks the employer up.
   */
  async prepare(id, step, input) {
    const { job, post } = findJob(id);
    if (job.let_go && !job.tracked) return {};
    if (!job.own && !job.tracked?.report) {
      const { read, score, trust, state, tries, why, ...entry } = loadReads().get(job.id);
      const found = await jobReader(getCallbackRoot())(entry, { pasted: post, reading: read && { read, score }, step });
      if (input?.auto && found.trust.verdict !== 'verified' && !(input.unsure && found.trust.verdict === 'check')) return { stopped: true };
      if (findJob(id).job.trust.verdict === 'closed') throw final('They have closed this job, so I wrote nothing for it.');
    }
    const kit = await study(id, step);
    if (!job.tracked && findJob(id).job.let_go) return void await setStatus(getCallbackRoot(), '--report', String(Number(kit.n)), 'SKIP');
    const maybe = worthATry(kit);
    if (input?.auto && !holdsUp(kit) && !(input.wanted && maybe && !kit.evaluation.pay_below_floor) && !(input.closest && comesClose(kit))) {
      const why = maybe ? null : whyLowered(job, kit); // one that is worth a try is a question on Today
      return { report: String(Number(kit.n)), stopped: maybe ? 'ask' : true, ...(why && { why }) };
    }
    const n = String(Number(kit.n));
    const let_go = { report: n, stopped: 'passed' };
    if (await passedOn(n)) return let_go;
    // The letter goes with the page, so it is written once there is one, while the page is read as the hiring manager. When one fails, what the other finished is kept.
    let wrong = null;
    if (!kit.cv || kit.cv.untrue?.length) await cv(kit, step).catch((err) => { wrong = err; });
    if (wrong && claudeIsAway(wrong)) throw wrong;
    if (await passedOn(n)) return let_go;
    const writing = [wrong ? Promise.reject(wrong) : (async () => {
      if (toImprove(loadKit(kit.n).cv)) await improve(kit, step).catch(unlessAway);
      if (loadKit(kit.n).letter == null) step('Writing the letter and answers');
    })(), kit.letter != null ? null : application({ ...kit, cv: loadKit(kit.n).cv }, () => {})];
    const failed = (await Promise.allSettled(writing)).flatMap(({ reason }) => reason ?? []);
    if (failed.length) throw failed.find(claudeIsAway) ?? failed[0];
    if (await passedOn(n)) return let_go;
    if (!loadKit(n).people && toLookFor(job.company)) addWork({ kind: 'people', subject: n, label: `${job.company}: who to write to`, input: { auto: true } });
    return { report: n };
  },
  async evaluate(id, step, input) {
    const { n, company, people, evaluation: { score, before } } = await study(id, step, { again: true, of: input?.n });
    if (input?.n) planAgain(input.n, getCallbackRoot());
    const report = String(Number(n));
    // They applied without me, so nothing of this was made on the way.
    if (!people && toLookFor(company) && (await applicationsNow()).find((entry) => entry.n === report)?.stage === 'applied') addWork({ kind: 'people', subject: report, label: `${company}: who to write to`, input: { auto: true } });
    return { report, score, was: before?.score ?? null };
  },
  async cv(id, step, input) {
    const kit = await study(id, step);
    const write = async (from, wish) => { if (!await cv(from, step, wish)) throw new Error('You edited this CV while I was working on it, so I kept yours. Ask again and I start from it.'); };
    if (input?.improve) await improve(kit, step, true);
    else if (!input?.untrue && !input?.told) await write(kit, input?.wish);
    // What they said is not true, and what they told me beside the page, come last, so what they say while I am at work counts too.
    const more = ({ cv: made }) => made?.told?.some((said) => !said.done);
    for (let now = loadKit(kit.n); now.cv?.untrue?.length || more(now); now = loadKit(kit.n)) {
      await write({ ...kit, ...now });
      if (more(now) && now.cv.review && !loadKit(kit.n).cv.review) await review(kit, step); // does what they told me settle the doubt?
    }
    const { review: read, not_done: notDone } = loadKit(kit.n).cv ?? {};
    if (input?.improve && read?.kept) return { kept: true };
    if (input?.wish && notDone) return { not_done: notDone };
  },
  async review(id, step) {
    await review(await study(id, step), step);
  },
  async letter(id, step, input) {
    await application(await study(id, step), step, input?.wish);
  },
  /** `subject` is a report number: these come after applying, when the post may be gone. */
  async message(n, step, input) {
    const kit = await tracked(n);
    let owed = kit.next_note;
    // The offer has gone since, or they took it back. Or they said meanwhile that nobody came, or that somebody did. Or the company has answered, so the note that I began by myself to ask for news is not owed any more.
    const over = (now) => (input.purpose === 'sooner' ? !kit.in_hand : input.auto && /^(chase|follow_up)$/.test(input.purpose) ? owed !== input.purpose : input.purpose === 'new_time' ? !noShow(now) : input.purpose === 'thank_you' && Boolean(noShow(now)));
    if (over(kit)) return;
    step('Writing the message');
    // Of two messages that wait, it answers the one they are at.
    const theirs = ({ replies }) => replies?.find(({ text }) => text === input.received) ?? replies?.[0];
    const message = await writeMessage({ job: { ...kit, against: theirs(kit)?.against, wants: theirs(kit)?.asks, choice: theirs(kit)?.interview }, post: loadPost(kit.job_id) ?? '', answers: kit.answers, ...(input.purpose === 'more_time' && kit.offer && { received: kit.offer.text }), ...input });
    const { sent, wrote, message: next } = (await applicationsNow()).find((entry) => entry.n === String(Number(n)));
    owed = wrote ? null : next?.purpose;
    // They may have pressed Undo, or picked a time, while I wrote.
    saveKit(n, (now) => { const { messages = [] } = now; const fits = input.purpose === 'reply' ? asChosen(message, theirs(now)?.interview, theirs(kit)?.interview) : !over(now) && message; return fits ? { messages: [{ ...fits, logged: sent.length, ...(input.purpose === 'reply' && { answers: theirs(kit)?.at }) }, ...messages] } : {}; });
  },
  /** Find who to write to about this job, and write to the first of them. With a `name`, only the message to that person. */
  async people(n, step, input, { kept } = {}) {
    const kit = await tracked(n);
    if (!input?.name && !companyKey(kit.company)) return; // the page says why there is nobody to look for
    if (input?.auto && await passedOn(n)) return;
    const found = input?.name ? [input] : (input?.auto && kit.people?.at && kit.people.found) || kept?.people || (step(`Looking for who to write to at ${kit.company}`), await lookForPeople(n, kit));
    const first = found[0] ?? savedAt(kit.company);
    if (!first || (!input?.name && found.some((person) => person.message))) return;
    step(`Writing the message to ${first.name}`, { people: found });
    await writeTo(n, { ...kit, ...loadKit(n), applied: kit.applied }, first);
  },
  async ask(_, step, input) {
    step('Writing the message');
    if (input.company !== undefined) return writeAsk(input);
    // A note to somebody who knows their work is about no company. A job that somebody named in the answer goes on the list.
    const { friend, links } = await writeNote(input);
    for (const url of links) addWork({ kind: 'add', subject: url.slice(-70), label: `Adding the job ${friend} named`, input: { url, text: '' } });
    return { friend };
  },
  /** What this job pays, for the first call about it. */
  async pay(n, step) {
    await lookUpPay(n, await tracked(n), step);
  },
  async settle(n, step) {
    const { company, title } = await tracked(n);
    saveKit(n, { company, title });
    step('Planning your first 90 days');
    const plan = await planFirstDays(n);
    saveKit(n, (kit) => ({ settle: { ...kit.settle, plan } }));
  },
  async profiles(_, step) {
    step('Writing your profiles from your CV');
    await writeProfiles();
  },
  async reply(n, step, input) {
    const kit = await tracked(n);
    // Without it, a reply to "What do you expect?" has a gap where the figure belongs. It is written in any case.
    const figure = () => lookUpPay(n, kit, step).then(() => tracked(n)).then(({ asks }) => asks, (err) => console.error('The pay for this reply was not looked up:', err));
    return answerReply(n, kit, step, input, undefined, kit.pay_range ? undefined : figure);
  },
  /** The days before their interview. */
  async plan(n, step) {
    step('Planning your days');
    const { writePlan } = await import('./interview-ai.mjs'); // only here: it loads the browser that code runs in
    await writePlan(planId(n));
  },
  async test(n, step) {
    const kit = await tracked(n);
    step('Planning the test');
    const plan = await planTest({ n, kit, post: loadPost(kit.job_id) ?? '' });
    saveKit(n, (now) => ({ test: { ...now.test, plan } }));
  },
  /** `input`: their task, whether they let AI near it, and where the work is. The files I read are not kept, only what I found. */
  async check(n, step, input) {
    const kit = await tracked(n);
    const check = await checkTest({ company: kit.company, title: kit.title, ...input, limits: theirLimits(kit) }, { step });
    saveKit(n, (kit) => ({ test: { ...kit.test, brief: input.brief, ai: input.ai, check } }));
  },
  /** How it ended is already on the page; this files it with the engine, with what was sent. */
  async outcome(n, step) {
    step('Filing it');
    await fileOutcome(n, loadApplications().find((entry) => entry.n === String(Number(n))));
  },
  async offer(n, step, input) {
    const kit = await tracked(n);
    step('Reading the offer');
    // Each half is kept once it is done, so another try pays only for the one that is missing.
    const of = JSON.stringify(input);
    const once = async (half, read) => {
      if (kit.offer_halves?.of === of && kit.offer_halves[half]) return kit.offer_halves[half];
      const made = await read();
      saveKit(n, ({ offer_halves: kept }) => ({ offer_halves: { ...(kept?.of === of && kept), of, [half]: made } }));
      return made;
    };
    const before = [kit.offer, kit.offer_before].find((one) => one?.text && !input.offer.includes(one.text.trim()))?.text;
    const halves = await Promise.allSettled([once('read', () => readOffer({ company: kit.company, title: kit.title, post: loadPost(kit.job_id) ?? '', stated: kit.evaluation?.pay?.stated, place: loadJobs().find(({ ids }) => ids.includes(kit.job_id))?.place, asks: kit.asks, proof: backing(kit), wrote: wroteBefore(kit, partsOf(input.offer)[0]), talks: realRounds(kit.company).map(({ date, told }) => `After the talk on ${dayWords(date)}: ${told}`).join('\n\n'), before, keeps: kit.keeps, ...input })), once('package', () => readPackage({ company: kit.company, title: kit.title, offer: input.offer }))]);
    const failed = halves.flatMap(({ reason }) => reason ?? []);
    if (failed.length) throw failed.find(claudeIsAway) ?? failed[0];
    const [read, parts] = halves.map(({ value }) => value);
    const { sent, offer: was } = (await applicationsNow()).find((entry) => entry.n === String(Number(n)));
    const heard = heardOf(kit.offer, was?.answered);
    // Read again as it was, it is the same version, and the one before it stays the one before.
    saveKit(n, ({ offer: last, offer_before: before }) => ({ offer: { at: new Date().toISOString(), logged: sent.length, text: input.offer, ...read, promised: heldAgainst(read.promised, was?.phone, { text: input.offer, package: parts }), package: parts, ...(heard && { heard }) }, ...(last && { offer_before: last.text.trim() === input.offer.trim() ? before : last }) }));
    if (kit.offer?.lever && !was?.answered) await WORK.reason(n, step); // they agreed to it, and it has not gone out yet
    step('Looking back at your interviews');
    await lookBack(n).catch(unlessAway); // what they saw there is part of the weighing, which follows
    saveKit(n, { offer_halves: undefined });
  },
  async weigh(_, step) {
    step('Weighing your offers against what you want');
    await weighOffers(loadApplications());
  },
  /** They agreed to tell this company that they hold another offer. */
  async reason(n, step) {
    const applications = loadApplications();
    const row = applications.find((entry) => entry.n === String(Number(n)));
    const reason = row?.offer && reasonToGive(row, applications);
    if (!reason) return; // the other offer has gone since
    step('Writing your reply again');
    const written = await replyWithReason({ company: row.company, offer: loadKit(n).offer, reason });
    saveKit(n, ({ offer }) => ({ offer: { ...offer, lever: { ...reason, ...written } } }));
  },
  async research(company, step) {
    step('Searching the web');
    await researchCompany({ company }, { again: true });
  },
  async pitch(name, step) {
    const find = () => companyNamed(loadCompanies([]), name) ?? emptyCompany(name);
    let company = find();
    if (company.client) throw final(`This ${company.client === 'maybe' ? 'may be' : 'is'} a client of your employer, so I will not write to them.`);
    step('Searching the web');
    const research = await researchCompany({ company: name });
    if (!company.people.length) {
      step('Looking for who to write to');
      await lookAt({ company: name, title: `none is open. The note proposes one in engineering, to whoever could create it`, research });
      company = find();
    }
    step('Finding the job they need');
    await writePitch({ company, research });
  },
  async contact(_, step) {
    return refreshCvs(step);
  },
  async backup(_, step, input) {
    step('Copying your files');
    return saveCopy(input ?? {});
  },
  async restore(_, step, input) {
    step('Bringing your files back');
    return restoreCopy(input ?? {});
  },
  async skills(_, step) {
    await planLearning(step);
  },
  async talk(_, step) {
    await planTalk(step);
  },
  async lines(_, step) {
    return writeLines(step);
  },
  async work(_, step, { picks }, { kept }) {
    return findWork(picks, step, undefined, { kept });
  },
  async look(_, step) {
    await look(step);
  },
  /** `auto`: I began it by myself, after the full search. */
  async first(_, step, input) {
    return firstJob(step, undefined, { again: Boolean(input?.auto) });
  },
  /** What I do each morning, at the moment they ask for it. */
  async morning(_, step, input, { kept, addedAt, share }) {
    if (input?.auto && pauseNow()) return { found: 0, good: 0 }; // one that waited for their Claude plan while they went on a break
    const since = Date.now() - Date.parse(kept?.since) < PAGES_HOLD_MS ? kept.since : addedAt; // started again after a stop, it is the same look
    step('Starting', { since });
    const { found, good } = await morning(getCallbackRoot(), { step, since, auto: Boolean(input?.auto), asked: () => WORK.find('all', step, input, { kept, share }) });
    return { found, good };
  },
  /** When Claude stopped me after the pages, I go on with the reading and do not get the pages again. */
  async find(_, step, input, { kept, share }) {
    let pages = kept?.pages;
    if (!pages || Date.now() - Date.parse(pages.at) > PAGES_HOLD_MS) {
      step('Checking careers pages');
      await followWanted().catch((err) => console.error('The companies they want were not added:', err.message));
      const { stdout } = await script('agent/sources.mjs', [], countIn(/(\d+)\/(\d+) sources done/g, (done, all) => (done === all ? `Checked all ${all} careers pages. I am sorting what I found` : `Checked ${done} of ${all} careers pages`), step));
      pages = { at: new Date().toISOString(), warnings: stdout.trim().split('\n').slice(0, -1) }; // the last line counts the new jobs
    }
    step('Reading the new jobs', { pages });
    if (isMine({ kind: 'find', input })) await share?.();
    await WORK.read(_, step, {}, { kept: { pages } });
    addWork({ kind: 'links', subject: 'links', input: { auto: true } }); // beside what comes next, so that nobody waits for it
    return { warnings: pages.warnings };
  },
  /** Jobs on sites that I may not read, as links. When it fails, the list stays as it is until the next look. */
  async links() {
    await script('agent/links.mjs').catch((err) => console.error('links:', err));
  },
  /** Which of the best jobs to look at first. They did not ask for it, and without it the list is in the order of the scores, so only Claude out of reach is worth a word. */
  async shortlist() {
    await makeShortlist().catch(unlessAway);
  },
  /** The jobs I read before they told me something new. What I could not read is tried again tomorrow, so nothing waits for it, and no screen says that it stopped. */
  async again(_, step) {
    await readAgain(getCallbackRoot(), { step }).catch((err) => console.error('Some jobs were not read again:', err));
  },
  /** Every company on the three hiring systems the best startups use. Takes about an hour, and carries on where it stopped. */
  wider: (_, step) => lookWider(step),
  /** The best of what is waiting, whoever asked: a first search can find thousands. The next look reads the next best. One that Claude stopped goes on with what is left of its number. */
  async read(_, step, _input, { kept }) {
    const pages = Date.now() - Date.parse(kept?.pages?.at) < PAGES_HOLD_MS ? kept.pages : { at: new Date().toISOString() };
    step('Choosing the best new jobs', { pages });
    const left = A_LOOK - [...loadReads(getCallbackRoot()).values()].filter(({ at, to }) => at >= pages.at && !to).length; // `to`: the same job, read on another page
    if (left > 0) await script('agent/read-jobs.mjs', ['--best', String(left), '--parallel', '6'], countIn(/^(\d+)\/(\d+) /gm, (done, all) => `Read ${done} of ${all} new jobs`, step));
  },
};

export const can = Object.keys(WORK);

/** New jobs can change which one comes first. */
const FINDS_JOBS = /^(look|find|read)$/;
/** `share`: stops with the reason when what is left of their Claude plan is kept for them. Only the worker gives one, because it starts Claude Code. */
export async function doWork(item, step, { share } = {}) {
  const { kind, subject, input } = item;
  if (!WORK[kind]) throw new Error(`The agent cannot do "${kind}" yet.`);
  if (isMine(item) && !LOOKS_FIRST.test(kind)) await share?.();
  const result = await WORK[kind](subject, step, input, { ...item, share });
  try {
    if (FINDS_JOBS.test(kind) && toCompare(getCallbackRoot(), { again: !input?.auto })) addWork({ kind: 'shortlist', subject: 'all', input: { auto: true } });
    if (FINDS_JOBS.test(kind) && !input?.auto && toReadAgain(getCallbackRoot())) addWork({ kind: 'again', subject: 'all', input: { auto: true } }); // a morning does it after its applications
  } catch (err) {
    console.error('The best jobs were not compared, or not read again:', err); // what was asked for is done
  }
  return result;
}
