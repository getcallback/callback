/**
 * Every question for the person, in one queue: what only they know, and the few choices that are theirs.
 * The rules are in docs/DESIGN.md, "What I do alone, and what I ask". What was asked, and what they said on which day,
 * is in data/questions.json. The answer itself goes where the rest of the app already looks for it.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { localToday } from '../engine/lib/local-today.mjs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { getCallbackRoot, getProfilePath } from '../engine/path-resolver.mjs';
import { doubtsOnce, theirNo, unsaved } from '../web/src/lib/applications.mjs';
import { answeredBefore } from '../web/src/lib/apply/match-answers.mjs';
import { sensitiveCategory } from '../web/src/lib/apply/sensitive-questions.mjs';
import { noticeAnswer } from '../web/src/lib/apply/told-once.mjs';
import { tooLong } from '../web/src/lib/cv/upload.mjs';
import { asMeant } from '../web/src/lib/as-meant.mjs';
import { noPay } from '../web/src/lib/you/asked-pay.mjs';
import { changeHistory, unreadable } from '../web/src/lib/you/history.mjs';
import { changeNote, noSuchDay, readNotes, setField, setLine, startFields, startWhen } from '../web/src/lib/you/notes.mjs';
import { changeSearch, readSearch, shown as asTitle } from '../web/src/lib/you/search.mjs';
import { inTheirWords, isDay, longDate, NO_REASON_YET, RIGHTS, tidyLink } from '../web/src/lib/you/start.mjs';
import { newestFirst } from '../engine/cv-experience-order.mjs';
import { extractSkills } from '../engine/skill-extract.mjs';
import { knownSkillsText } from '../engine/upskill.mjs';
import { FIRST, loadApplications, openOffers, writesFirst } from './applications.mjs';
import { searchSettings } from './boards.mjs';
import { leaveNote, shortName, waitingFriends } from './circle.mjs';
import { allResearch, avoidCompany, companyNamed, loadCompanies, loadNameBook, stopAvoiding } from './companies.mjs';
import { clock } from '../web/src/lib/applications.mjs';
import { lastDay } from '../web/src/lib/interviews/words.mjs';
import { NEW_LEADER, newThere, whenWords } from '../web/src/lib/new-there.mjs';
import { addEmployers, moreEmployers } from './employers.mjs';
import { datedJob, endedIn, goesOn, isDates, jobsOf, plain } from './cv-text.mjs';
import { gmail } from './gmail.mjs';
import { afterEdit, countGaps, hasFigure, thinLines, TOPICS, withDates } from './grow.mjs';
import { reasonsToPass } from './corrections.mjs';
import { flat, historyLines, sharedWords } from './grounding.mjs';
import { habitsFound, limitsFound, passPatterns, plain as plainRule, teach, waysOf } from './habits.mjs';
import { asOneStep, allKits, isUnsaved, LINKEDIN, loadKit, readJson, readText, sameQuestion, saveKit, scamFrom, seeKit, takes, writeWhole } from './kits.mjs';
import { lastChanges } from './jobs.mjs';
import { markThese, stillOld, writeMarked } from './more-on-cvs.mjs';
import { reasonsFor, stageReached } from './outcome.mjs';
import { install, lastLook, schedule, uninstall } from './morning.mjs';
import { backToSent, firstName, oneOf, personKey, placesAsked, waitingAsks } from './network.mjs';
import { loadPitch, WORTH_SENDING } from './pitch.mjs';
import { approvedCv, history, houseRules, isBreak, noNotice, ownVoice, profileSections, readProfile, theirPay, voice, withMore } from './person.mjs';
import { parseFromHeader } from '../engine/reply-matcher.mjs';
import { keptAs, markScam, moveTest, saveNo, setInterview, undoReply } from './reply.mjs';
import { dropTest } from './test-task.mjs';
import { WORTH_APPLYING } from './score.mjs';
import { unsaid } from './unsaid.mjs';
import { fromStudies, jobNow, lastMonth, leavesAnyway, notOnCv, saveSettle, settling, signedFor } from './settle.mjs';
import { afterAJob, answerVisa, endsSooner, permitAtHome, permitToAsk, visaFor } from './sponsor.mjs';
import { setStatus } from './status.mjs';
import { silentStretch } from './stuck.mjs';
import { calledOff, daysFrom, dayWords, invitations, plus, workingDayAfter } from './timeline.mjs';
import { says } from './untrue.mjs';
import { uncheckedWanted, wantedCompanies } from './wanted.mjs';
import { lookingFor, missedTitle, newNames, newSkips, skippedOver } from './wishes.mjs';
import { everythingTold, knownOf, theirWords } from './told.mjs';
import { addWork, isWork, listWork } from './work.mjs';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?:uary|ruary|ch|il|e|y|ust|t|tember|ober|ember)?\\b';
/** A day they cannot make, or one of several: "28-30 December", "the 29th or 30th of December". */
const NOT_ONE_DAY = new RegExp(`\\b(?:not|cannot|except|unable|unavailable|unless|instead of)\\b|n[\u2019']t\\b|\\d(?:st|nd|rd|th)?\\s*(?:[-\u2013,/]|to|and|or)\\s*(?:the )?\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTH}|${MONTH} \\d{1,2}(?:st|nd|rd|th)?\\s*(?:[-\u2013/]|to|and|or)\\s*(?:the )?\\d`, 'i');
const NAMED = new RegExp(`\\b(?:(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}|${MONTH} (\\d{1,2})(?:st|nd|rd|th)?)(?![\\w])`, 'gi');
/** The one day to come that these words name ("Tuesday 29 December"), or null when they name none, or more than one. */
export function dayNamed(text, today = localToday()) {
  if (NOT_ONE_DAY.test(text)) return null;
  const year = Number(today.slice(0, 4));
  const days = [...text.matchAll(NAMED)].map(([, before, month, first, after]) => {
    const inYear = (in_) => `${in_}-${String(MONTHS.indexOf((month ?? first).toLowerCase()) + 1).padStart(2, '0')}-${(before ?? after).padStart(2, '0')}`;
    return inYear(year) < today ? inYear(year + 1) : inYear(year);
  }).filter(isDay);
  return new Set(days).size === 1 ? days[0] : null;
}

/** More than this at once is a form, not a question. */
const MOST = 3;
/** After this many days without an answer, I stop asking and carry on. */
export const RESTS_AFTER = 7;
/** The star is asked for on one day only, as it says. */
const restsAfter = (id) => (id === 'star' ? 1 : RESTS_AFTER);
/** What only makes the next CV better is asked this seldom, all of it together, or it turns into a quiz. */
const BETTER_EVERY = 7;
const BETTER = /^(skill|result|ten|voice|unsaid)$/;
/** Two scores this near say the same thing, so which goes first is a matter of taste. */
const CLOSE = 0.3;
/** With fewer good jobs than this, a limit of theirs may be costing them more than they know. */
const FEW = 3;
/** What the first meeting left open can wait this many days, so nobody is asked again the moment they have finished. */
const SETTLED_IN = 3;
/** After this many days of search they know more about what they want than on the first one. */
const SEARCHED = 14;
/** One "not now" to the talk about their work holds for this many days. */
const NOT_NOW = 60;
/** After this many days without a good new job, I ask whether to look wider. */
const QUIET = 5;
/** This many more companies at once: each one makes the morning longer. */
const MORE = 40;
/** Somebody who took over a team this many days ago or less is still new in it. */
const LEADS_NEWLY = 60;
/** Titles are counted over this many days. */
const LATELY = 14;
/** What my CVs keep to once they said yes to a new start for them. */
const START = 'On a CV, the first line under the newest job is the one with the strongest result and its number.';
/** A no hurts. Nobody has to explain it to me, or hears what to change, before this many days have gone by. */
const LET_IT_BE = 2;
/** A day this near makes a question urgent. */
const SOON = 3;

/** What is still worth asking once they have signed and the search rests. */
const WHILE_RESTING = /^(fact|settle|others|won)$/;
/** How often I ask what they finished at the job they got. */
const EVERY_QUARTER = 91;
/** Where a star is given. They press it there themselves: I never do it for them. */
const STAR = 'https://github.com/getcallback/callback';

const stateFile = (root) => path.join(root, 'data', 'questions.json');
const load = (root) => readJson(stateFile(root)) ?? {};
/** Read and written in one go: the page and the morning can both be here. */
function change(root, edit) {
  return asOneStep(stateFile(root), () => {
    const state = load(root);
    const before = JSON.stringify(state);
    const result = edit(state);
    if (JSON.stringify(state) !== before) writeWhole(stateFile(root), JSON.stringify(state, null, 1));
    return result;
  });
}
/** The same for a page that only shows them. It has to open when nothing can be saved, because it is where I say so. */
function whileShowing(root, edit) {
  try { return change(root, edit); } catch (err) { if (!isUnsaved(err)) throw err; return edit(load(root)); }
}

export { load as loadAsked, change as changeAsked };
/** Still to be asked in the talk about their work (talk.mjs). `turn` is its place there. */
export const isOpen = ({ turn, answer, passed, known }) => Boolean(turn) && !answer && !passed && !known;

const and = new Intl.ListFormat('en', { type: 'conjunction' });
const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const word = (n) => NUMBERS[n] ?? String(n);
const few = (names, most = 2) => and.format([...new Set(names)].length > most ? [...[...new Set(names)].slice(0, most), `${[...new Set(names)].length - most} more`] : [...new Set(names)]);
/** C, C++ and C# are three skills, and two long lines can start alike. */
export const slug = (text) => {
  const name = String(text).toLowerCase().replaceAll('+', ' plus ').replaceAll('#', ' sharp ').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  return name.length > 80 ? `${name.slice(0, 71)}-${createHash('sha256').update(name).digest('hex').slice(0, 8)}` : name;
};
const lower = (text) => (/^\p{Lu}\p{Ll}/u.test(text) ? text[0].toLowerCase() + text.slice(1) : text);
const yes = (say = 'Yes', more = {}) => ({ value: 'yes', say, ...more });
const no = (say = 'No', more = {}) => ({ value: 'no', say, ...more });

const voiceFile = (root) => path.join(root, 'voice-dna.md');
const YOU_FILES = { profile: getProfilePath, notes: (root) => path.join(root, 'modes', '_profile.md'), brief: (root) => path.join(root, 'modes', '_brief.md') };
const readYou = (root) => Object.fromEntries(Object.entries(YOU_FILES).map(([name, file]) => [name, readText(file(root))]));
/** Change what the You page shows, in every file that repeats it. */
function changeYou(root, edit) {
  const before = readYou(root);
  const after = { ...before, ...edit(before) };
  for (const [name, file] of Object.entries(YOU_FILES)) if (after[name] !== before[name]) writeWhole(file(root), after[name]);
}
/** `said`: their own words for it, when they gave them on a form. */
function setProfile(root, section, fields, said) {
  const before = readText(getProfilePath(root));
  changeYou(root, ({ profile }) => ({ profile: Object.entries(fields).reduce((text, [name, value]) => setField(text, section, name, value), profile) }));
  formsFollow(before, root, said);
}
const setRules = (root, edit) => changeYou(root, (files) => changeNote(files, 'rules', edit(readNotes(files.profile, files.notes).rules)).files);

const NOTICE = 'notice period'; // as sameQuestion() calls it
/** Offers they signed while they still have a job to leave. */
const leaving = (applications, root) => applications.filter((a) => /^hired$/i.test(a.status) && !a.signed_with).map(({ n, company }) => ({ n, ...settling(n, company, root) })).filter((s) => s.now);

/** They resigned for a job that is off now. When they can start, and what the CV says, goes by whether they still leave. */
const leavingAnyway = (applications, root) => applications.map((a) => ({ n: a.n, company: a.company, s: leavesAnyway(a, root) })).filter(({ s }) => s).slice(0, 1).flatMap(({ n, company, s: { now, last_day: last, resigned_on: resigned, agreed } }) => {
  const q = { now: true, by: null, company, href: `/applications/${n}` };
  if (last < localToday()) return [{ ...q, id: `settle:${n}-ended`, to: { n, key: 'ended', day: last, job: now, notice: 0 }, what: `Your CV says that you still work at ${now.company}. When was your last day there?`, why: agreed ? `You told me that it would be ${dayWords(last)}.` : `You resigned on ${dayWords(resigned)}, and by your notice it was ${dayWords(last)}.`,
    choices: [yes(dayWords(last)), no('I still work there')], words: { label: 'Another day', type: 'date' }, otherwise: 'Your next CV says that you still work there.', done: { no: 'I leave it as it is.', other: 'Your CV says it now, and on forms you have no notice to serve.' } }];
  return [{ ...q, id: `settle:${n}-leaving`, to: { n, key: 'leaving', day: last }, what: `Are you still leaving ${now.company}?`, why: `You resigned on ${dayWords(resigned)} for the job at ${company}, and that one is off. ${agreed ? 'Your last day is' : 'By your notice your last day is'} ${dayWords(last)}.`,
    choices: [yes('Yes, on that day'), { value: 'stay', say: 'No, I can stay' }], words: { label: 'Yes, on another day', type: 'date' }, otherwise: 'Forms still say your whole notice.',
    done: { stay: 'Your notice counts as it did before you resigned.', other: 'Forms and letters say now from which day you can start. In the last two weeks I remind you of the papers to take with you.' } }];
});

/** The search has started again, and the CV that every other one starts from does not have the job they signed for here. */
const lookingAgain = (applications, root) => applications.filter((a) => /^hired$/i.test(a.status) && seeKit(a.n, root)?.settle?.looking).flatMap(({ n, company }) => {
  const since = notOnCv({ n, company }, root);
  return since ? [{
    id: `settle:${n}-cv`, now: true, by: null, company, href: '/you/work', to: { n, key: 'cv' }, what: `You have worked at ${company} since ${since}, and your CV does not say so. Shall we add it before I write the next one?`,
    why: 'Employers check the last job first. Tell me what you did there, and I write the lines.', choices: [yes('Add it', { href: '/you/work' }), no('Not now')],
    otherwise: `Your next CV leaves out ${company}.`, done: { no: 'You can add it under Your work on any day.' },
  }] : [];
});

/** 0 days is an answer too. */
const noticeKnown = (root) => /\d/.test(String(readProfile(root).cover_letter?.notice_period_days ?? ''));

const PRIVATE = /^(address|demographic|legal|consent|salary)$/;
/** Asks for a story, which takes thought and room. It waits on the application's own page. */
const STORY = /\b(?:tell us|describe|walk (?:us|me)|explain|share (?:an?|your)|an example|(?:hard|proud|bigg|great)est|how did you|why (?:do|are|did) you)\b/i;
/** Something only they can answer, and safe to give again. Who they are, what they earn and what they agree to stay on the form. */
const isFact = (q) => q.needs_you && sameQuestion(q.question) !== null && !PRIVATE.test(sensitiveCategory(q.question)) && !/\bnationality\b/i.test(q.question) && !(STORY.test(q.question) && !q.options?.length);
function factQuestion({ same, question, options, company }) {
  const notice = same === NOTICE;
  const asked = question.trim().replace(/[\s*.]+$/, '');
  // What a form gets from someone who has left is that they have no notice, and not why.
  const picks = (options?.length ? options : notice ? ['I can start now', '30 days', '60 days', '90 days'] : []).map((say) => ({ value: say, say }));
  if (notice && !options?.length) picks.unshift({ value: 'None', say: 'I have already left' });
  return {
    id: `fact:${slug(same)}`, company, what: notice ? 'Do you have a notice period?' : asked.endsWith('?') ? asked : `${company} asks for “${asked}”. What should I put?`,
    choices: picks, words: options?.length ? null : { label: notice ? 'Another length, or the day you can start' : 'Your answer', type: 'text' },
    otherwise: 'I leave it blank, and you fill it in on the form.', done: 'I put it on every form that asks.', to: { same },
  };
}
/** Change the answer to one question on every form that has not gone out. */
function onForms(root, same, edit) {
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
function onCvs(root, line, edit) {
  for (const { n, cv } of allKits(root)) if (cv?.json && says(readJson(path.join(root, cv.json)), line)) saveKit(n, ({ cv: now = cv }) => ({ cv: { ...now, ...edit(now) } }), root);
}

const NOT_SENT = /^(ready|looked)$/;
/** Is there an application on its way at this company? */
const underWay = (applications) => oneOf(applications.filter(({ stage }) => /^(?:ready|looked|applied|interview)$/.test(stage)).map(({ company }) => company));
/** Change what the CV of one application still has to say, or to leave out, and have it written again. One that was sent stays as it was. `write`: false when only the page offers to write it again. */
function ontoCv(root, n, edit, write = true) {
  const { stage, job_id, company } = loadApplications(root).find((a) => a.n === String(Number(n))) ?? {};
  if (!NOT_SENT.test(stage) || !loadKit(n, root)?.cv) return;
  const { cv } = saveKit(n, (kit) => ({ cv: { ...kit.cv, told: edit(kit.cv.told ?? []) } }), root);
  // The writer looks for more before it stops, and a request that waits must keep what it asks for.
  const under = listWork(root).filter(isWork('cv', job_id)).some((item) => /^(queued|running|waiting)$/.test(item.status));
  if (write && cv.told.some((said) => !said.done) && job_id && !under) addWork({ kind: 'cv', subject: job_id, label: `${company}: CV`, input: { told: true } }, root);
}

const withoutFact = (told, fact) => told.flatMap((other) => (other.fact !== fact ? other : other.done ? { ...other, done: undefined, gone: true } : []));
/** Does this answer show a skill the job asks for, so that its CV could say it? A no shows nothing. */
function forItsCv({ needs = [], keywords = [] } = {}, ask, words) {
  const asked = extractSkills([...needs.map(({ need }) => need), ...keywords].join('\n'));
  return !/^\W*(?:no|not|never|none)\b/i.test(words) && [...extractSkills(`${ask}\n${words}`)].some((skill) => asked.has(skill));
}

/** Facts they told me, beside the CV and read with it by everything that writes for them. */
const digest = (root) => path.join(root, 'article-digest.md');
const TOLD = 'What they told their agent';
const addFact = (root, line) => writeWhole(digest(root), setLine(readText(digest(root)) || '# More about them\n', TOLD, line, line));
function reword(root, from, to) {
  changeYou(root, ({ notes, brief }) => ({ notes: notes.replaceAll(from, () => to), brief: brief.replaceAll(from, () => to) }));
  const facts = readText(digest(root));
  if (facts.includes(from)) writeWhole(digest(root), facts.replaceAll(from, () => to));
}
const KEEP_OUT = 'Claims To Keep Out';
const dropLine = (text, line) => text.split('\n').filter((other) => other !== line).join('\n');

const WHY = 'Your Exit Narrative';
const LEVEL = 'Your Natural Level & Company-Stage Calibration';
const LEAVE_OUT = 'Leave it out';
/** All they wrote was a figure, and these notes are read by whoever writes to employers. */
export const NO_PAY_HERE = 'What you earn or would take stays out of my notes. Say it without the figure, such as “for better pay”.';
const WHY_TALK = 'A line that says what changed is easier to believe. Your CV does not say it everywhere, and only you know it.';
/** They said "not now" to the talk, and not long ago. */
const refused = (state) => Object.values(state).some(({ q, answer }) => q?.kind === 'ten' && answer && daysFrom(localToday(new Date(answer.at)), localToday()) < NOT_NOW);
/** The first meeting ended so few days ago that nothing which can wait is asked. */
const justMet = (root) => {
  const met = readJson(path.join(root, 'data', 'first-meeting.json'));
  return Boolean(met) && !(met.done && daysFrom(localToday(new Date(met.done)), localToday()) >= SETTLED_IN);
};
/** The first meeting, once they have had a few days with me. */
const metDaysAgo = (root) => (justMet(root) ? null : readJson(path.join(root, 'data', 'first-meeting.json')));

/** Why they leave, whenever I do not know it and an interviewer will ask: they have a job, or had one until lately. A meeting of an older version may hold this question already. */
function whyLeave(root) {
  if (justMet(root) || metDaysAgo(root)?.intro?.questions?.some(({ kind }) => kind === 'leaving')) return [];
  const [profile, cv, notes] = [readProfile(root), approvedCv(root), profileSections([WHY], root)];
  if (profile.narrative?.exit_story || (notes.trim() && !notes.includes(NO_REASON_YET))) return [];
  const job = noNotice(profile) ? null : jobNow(cv);
  return job || (noNotice(profile) && cv?.experience?.length && !fromStudies(cv)) ? [{ kind: 'leaving', id: 'why:leaving', ask: job ? `What should your next job have that the one at ${job.company} does not?` : '', options: ['More to learn', 'More responsibility', 'Another kind of work', 'A steadier company'] }] : [];
}

/** What the study of a job would have to know about them, and their history does not say. */
function studyAsks({ n, stage, late, found, signed_with: signed, job_id: job, company }, root) {
  const asked = /^(ready|looked)$/.test(stage) && !late && !found && !signed && seeKit(n, root)?.evaluation?.ask_you;
  // When they can start I know from the first meeting, and the study may still ask.
  const ask = asked && !noticeAnswer({ label: asked.replace(/ (?:full[- ]time )?(?:in|at|from) (?:the|our|their) .*$/i, ''), type: 'text' }, readProfile(root), localToday())?.value && asked;
  return ask ? [{
    kind: 'study', id: `study:${slug(ask)}`, company, href: `/applications/${n}`, what: ask, why: `It can change what I think of the job at ${company}, and only you know.`,
    choices: [], words: { label: 'Your answer', type: 'text' }, otherwise: 'I judge it by what your CV says.', done: 'I keep it with your history, and I am weighing this job again with it.', to: { ask, job, company },
  }] : [];
}

/** About one line of their CV. `open`: what it leaves out. */
const resultQuestion = (line, open) => ({
  id: `result:${slug(line)}`, by: null, company: '', href: '/you', quote: line, ...{
    changed: { what: 'What changed because of this?', why: 'It is on your CV. Employers remember results. Tell me what got better. A number helps, but you do not need one.' },
    measured: { what: 'How was this measured?', why: 'It is on your CV, and an interviewer will ask. With your answer, the line says it before they ask.' },
  }[open],
  choices: [yes(open === 'changed' ? 'Here is what changed' : 'Here is how', { words: { label: open === 'changed' ? 'What got better, and for whom? Only what you know.' : 'On how many cases, and compared with what? Only what you know.' } }), { value: 'none', say: 'I have no number' }],
  otherwise: 'The line stays as it is.', done: { yes: 'I use it in your next CVs and letters, and when we practise.', none: 'That is fine. I never make one up, and I will not ask about this line again.' }, to: { line },
});

/** One line of a job that does not say what they did. An answer changes that line, and nothing is on it before they press. */
const lineQuestion = ({ line, was, sign, ways }) => ({
  id: `unsaid:${slug(line)}`, kind: 'unsaid', by: null, company: '', href: '/you', quote: line, what: 'What did you do here?', why: 'The line on your CV does not say it.',
  choices: [...ways.map(({ value, say, line: now }) => ({ value, say, makes: plain(now.slice(sign.length)) })), { value: 'leave', say: 'Leave it as it is' }], words: { label: 'Say it in your own words', type: 'text', start: was.slice(sign.length) },
  otherwise: 'The line stays as it is.', done: { leave: 'It stays as it is.', other: 'Your CV says it now.' }, to: { was, sign, ways: Object.fromEntries(ways.map(({ value, line: now }) => [value, now])) },
});
/** The questions about these lines, the newest job first. @param {string} cv @param {string} [told] */
export const linesUnsaid = (cv, told) => unsaid(cv, told).map(lineQuestion);
/** The line as their answer has it, or null when it stays. */
export const lineSaid = ({ to: { sign, ways } }, { value }) => (value === 'leave' ? null : ways[value] ?? `${sign}${value}`);
/** All of them are one question, with an answer for each. */
export const asOne = (lines) => ({
  id: 'unsaid', kind: 'unsaid', by: null, company: '', href: '/you', what: lines.length === 1 ? 'This line does not say what you did.' : `These ${lines.length} lines do not say what you did.`,
  why: 'Employers look for that first. I never write that you built something unless you say so.', choices: [], words: null, otherwise: lines.length === 1 ? 'It stays as it is.' : 'They stay as they are.', lines,
});

/**
 * What each kind of question is: where it comes from, what an answer does, and how to take it back.
 * `from` gives plain questions: `what` I ask, `why`, the `choices` (`best`: the one I would pick, never on a fact), `otherwise` (what I do without an answer) and
 * `to`, which is what the answer needs to know. `now`: it holds up something that is ready. `by`: the day it is too late.
 */
const MORE_TIME = /\b(?:deadline|exten(?:d|sion)\w*|(?:more|extra|additional) (?:time|days?|weeks?)|longer|until|due|take your time|no (?:rush|hurry))\b/i;
/** What the tracker says next to one they closed here. */
const LET_GO = 'Let go after a doubt';
const NOT_SENT_ON = 'Let go after its form was open';
/** A form can be left for a while and gone back to, so I do not ask the moment its window closes. */
const ASKED_AFTER_MS = 2 * 60 * 60_000;
const KINDS = {
  /** What a form asks and only they know. Asked once for every form that asks it. */
  fact: {
    weight: 80,
    from({ applications, ready, closes, root }) {
      const open = ready.filter((a) => !a.doubt && !a.late).flatMap((a) => (seeKit(a.n, root)?.answers ?? []).filter((q) => isFact(q) && !q.answer && !LINKEDIN.test(sameQuestion(q.question))).map((q) => ({ ...q, a })));
      const asked = [...Map.groupBy(open, (q) => sameQuestion(q.question)).entries()].map(([same, all]) => {
        const names = all.map(({ a }) => a.company);
        return { ...factQuestion({ same, question: all[0].question, options: all[0].options, company: names[0] }), now: true, by: closes(all[0].a), href: `/applications/${all[0].a.n}`, why: `${few(names)} ${new Set(names).size === 1 ? 'asks' : 'ask'} on the form, and only you know.` };
      });
      // A signed offer needs the same fact, to say when to resign. It is one question, whoever asks.
      const signed = leaving(applications, root).find((s) => !s.notice_days && !noticeKnown(root));
      if (!signed || asked.some(({ to }) => to.same === NOTICE)) return asked;
      return [...asked, { ...factQuestion({ same: NOTICE, question: '', options: null, company: signed.company }), now: true, by: null, href: `/applications/${signed.n}`, why: `It sets the day you have to resign from ${signed.now.company}.`, otherwise: 'I cannot work out your last day.', done: 'I have worked out your dates with it, and I put it on every form that asks.' }];
    },
    keep({ same }, { value }, root) {
      onForms(root, same, (q) => (!q.answer && takes(q, value) ? { ...q, answer: value, from_you: true } : q));
      return { value, ...keepNotice(root, same, value) };
    },
    back({ same }, { value, before }, root) {
      onForms(root, same, (q) => (q.answer === value ? { ...q, answer: '', from_you: undefined, from_last: undefined } : q));
      if (before !== undefined) setProfile(root, 'cover_letter', typeof before === 'object' ? before : { notice_period_days: before }); // an older answer kept only the days
    },
  },
  /** A job with no dates stops every CV. */
  dates: {
    weight: 95,
    from({ root }) {
      const cv = readJson(path.join(root, 'data', 'cv-approved.json'));
      return (cv ? withDates(cv, readText(path.join(root, 'cv.md'))).experience : []).filter((job) => job.role && !job.dates).map(({ company, role }) => ({
        id: `dates:${slug(`${role} ${company}`)}`, now: true, by: null, company, href: '/you', what: `When were you at ${company}?`, why: `It is about your job as ${role}. Employers look for the dates first, so I cannot finish a CV without them. The years are enough.`,
        choices: [], words: { label: 'From when to when, such as “Jul 2020 - Jul 2022”', type: 'text' }, otherwise: 'I cannot write a CV for you.', done: { other: 'It is on your CV now.' }, to: { company, role },
      }));
    },
    async keep(job, { value }, root) {
      const dates = value.trim();
      if (!isDates(dates)) throw new Error('I cannot read dates in that. Write it like “Jul 2020 - Jul 2022”.');
      if (noSuchDay(dates)) throw new Error(noSuchDay(dates));
      await setDates(root, job, dates);
      return { dates };
    },
    back: (job, { dates }, root) => setDates(root, job, '', dates),
  },
  /** They have left, and their CV says that they still work there. Until I know the month, every new CV says so too, so this cannot wait. */
  left: {
    weight: 93,
    from({ root }) {
      const profile = readProfile(root);
      const left = noNotice(profile) && profile.cover_letter.left_company;
      if (!left) return [];
      const jobs = newestFirst(readJson(path.join(root, 'data', 'cv-approved.json'))?.experience ?? [], ({ dates }) => dates).filter((one) => !isBreak(one));
      const job = left === true ? jobs[0] : jobs.find(({ company, dates }) => oneOf([left])(company) && goesOn(dates));
      const own = job && goesOn(job.dates) && jobsOf(readText(path.join(root, 'cv.md'))).find(({ company, role, dates }) => company === job.company && role === job.role && goesOn(dates));
      return own ? [{
        id: `left:${slug(`${own.role} ${own.company}`)}`, now: true, by: null, company: own.company, href: '/you', what: `Your CV says that you still work at ${own.company}. What was your last month there?`,
        why: 'You told me that you have left, and employers check these dates.', choices: [{ value: 'left', say: 'Skip the month' }, { value: 'still', say: 'I still work there' }], words: { label: 'The month, such as October 2026', type: 'text' },
        otherwise: 'The dates on your CV go on saying that you work there.', done: { still: 'Your CV stays as it is.', left: 'The dates on your CV go on saying that you work there. You can still give me the month under You.', other: 'It is on your CV now, and on every new one. The ones you have not sent are printed again.' }, to: { company: own.company, role: own.role, was: own.dates },
      }] : [];
    },
    async keep({ was, ...job }, { value }, root) {
      const { left_company = '' } = readProfile(root).cover_letter ?? {};
      const month = !/^(?:left|still)$/.test(value);
      const dates = month ? endedIn(was, value) : null;
      if (month && !dates) throw new Error('Write the month and the year, such as October 2026. It cannot be before you began there, or still to come.');
      setProfile(root, 'cover_letter', { left_company: value !== 'still' && job.company });
      if (dates) await setDates(root, job, dates, was);
      return { dates, left_company };
    },
    async back({ was, ...job }, { dates, left_company }, root) {
      setProfile(root, 'cover_letter', { left_company });
      if (dates) await setDates(root, job, was, dates);
    },
  },
  /** Most forms ask for it, and I leave it out of what a form asks them, because I fill it in from what I know. */
  linkedin: {
    weight: 50,
    from: ({ ready, root }) => (!ready.length || readProfile(root).candidate?.linkedin ? [] : [{
      id: 'linkedin', now: true, by: null, company: '', href: '/you', what: 'What is the link to your LinkedIn profile?', why: 'Most forms ask for it, and it is not on your CV.',
      choices: [no('I have none')], words: { label: 'The link to it', type: 'text' }, otherwise: 'That box stays empty on forms.', done: { no: 'I leave that box empty.', other: 'I fill it in on forms, and I am putting it on the CVs you have not sent.' }, to: {},
    }]),
    async keep(_, { value }, root) {
      if (value === 'no') return {};
      if (!/linkedin\.com\/\S|^@?[\w-]+$/i.test(value)) throw new Error('That is not a LinkedIn link. It looks like linkedin.com/in/your-name.');
      const set = tidyLink(value, 'linkedin');
      await setLinkedIn(root, set);
      return { set };
    },
    // A link they have changed under You since is theirs, and stays. An older answer kept only that there was one.
    back: (_, { set }, root) => (set === true || (set && set === readProfile(root).candidate?.linkedin) ? setLinkedIn(root, '') : undefined),
  },
  /** What decides whether a job is worth their time, for one I wrote up and for one I would skip as it stands. It is asked on the page of that job too. */
  study: {
    weight: 72,
    from: ({ applications, closes, root }) => applications.filter((a) => !a.after).flatMap((a) => studyAsks(a, root).map((q) => ({ ...q, now: a.stage === 'ready', by: closes(a) }))),
    keep({ ask, job, company }, { value }, root) {
      const line = `- ${inTheirWords([{ ask, words: value, on: localToday() }])}`;
      addFact(root, line);
      const { n } = loadApplications(root).find((a) => a.job_id === job) ?? {};
      if (n && forItsCv(loadKit(n, root)?.evaluation, ask, value)) ontoCv(root, n, (told) => [...told, { about: ask, words: value, fact: line }], false);
      addWork({ kind: 'evaluate', subject: job, label: `${company}: what I think of it` }, root);
      return { line };
    },
    back({ job, company }, { line }, root) {
      writeWhole(digest(root), dropLine(readText(digest(root)), line));
      const { n } = loadApplications(root).find((a) => a.job_id === job) ?? {};
      if (n) ontoCv(root, n, (told) => withoutFact(told, line));
      addWork({ kind: 'evaluate', subject: job, label: `${company}: what I think of it` }, root);
    },
  },
  /** A line I put on a CV in new words, that nothing in their history says outright. */
  line: {
    weight: 90,
    // The other lines on a CV I am writing again are asked too, so one rewrite can settle them all.
    from: ({ applications, ready, closes, root }) => [...Map.groupBy([...ready, ...applications.filter((a) => a.untrue && !a.after)].filter((a) => !a.doubt).flatMap((a) => doubtsOnce(seeKit(a.n, root)?.cv?.new_wording ?? []).map((line) => ({ a, line }))), ({ line }) => line)].map(([line, on]) => ({
      id: `line:${slug(line)}`, now: true, by: closes(on[0].a), company: on[0].a.company, href: `/applications/${on[0].a.n}/cv`, quote: line.replace(/\s+(?=[,.;:])/g, ''),
      what: 'Is this true of you?', why: `I put it on your ${on.length > 1 ? 'CVs' : 'CV'} for ${few(on.map(({ a }) => a.company))} in new words, and your history does not say it clearly.`,
      choices: [yes('Yes, it is true'), { value: 'fix', say: 'Not quite', words: { label: 'What is true?' } }, no('No, take it out')], otherwise: 'It stays there, and you can change it before you send it.',
      done: { yes: 'I keep it with your history, so I will not ask again.', fix: 'I keep that with your history, and I am putting it right in every CV and letter you have not sent.', no: 'I am taking it out of every CV and letter you have not sent.' }, to: { line },
    })),
    keep({ line }, { value, words }, root) {
      const fact = { yes: `- ${line}`, fix: `- ${words}` }[value] ?? null;
      if (fact) addFact(root, fact);
      // A line and one sentence of it are asked about once, so the answer is for both.
      onCvs(root, line, (cv) => ({ new_wording: (cv.new_wording ?? []).filter((other) => other !== line && doubtsOnce([line, other]).includes(other)), ...(value !== 'yes' && { untrue: [...(cv.untrue ?? []), { line, instead: words || null }] }) }));
      // A CV being written now is checked against what they said before it is saved, so only the rest are asked for.
      writeMarked(root, allKits(root).filter(({ cv }) => cv?.untrue?.some((one) => one.line === line)).map(({ n }) => String(Number(n))));
      return { fact };
    },
    back({ line }, { fact }, root) {
      // A CV written without the line since then has nothing left to ask about.
      onCvs(root, line, (cv) => ({ new_wording: [line, ...(cv.new_wording ?? []).filter((other) => other !== line)], untrue: (cv.untrue ?? []).filter((other) => other.line !== line) }));
      if (fact) writeWhole(digest(root), dropLine(readText(digest(root)), fact));
    },
  },
  /** A line I proposed for their CV and they left out, through `leaveOut`. It is true, so it stays in their history, and no employer reads it. */
  out: {
    weight: 0,
    from: () => [],
    keep({ line }, { value }, root) {
      if (value !== 'no') return {};
      const rule = `- True, and they left it out, so it stays off every CV, letter and form: "${line}" Say only what their CV says of it.`;
      changeYou(root, ({ notes }) => ({ notes: setLine(notes, KEEP_OUT, rule, rule) }));
      return { rule };
    },
    back: (_, { rule }, root) => changeYou(root, ({ notes }) => ({ notes: dropLine(notes, rule) })),
  },
  /** A no in the folder where they save emails, from an address that I do not know. Anybody can write the name of a company above an email. */
  stranger: {
    weight: 80,
    from: ({ applications, root }) => applications.filter((a) => a.wrote && !a.scam).flatMap((a) => {
      const reply = unsaved(seeKit(a.n, root)?.replies);
      if (!reply?.unsure) return [];
      const { name, email } = parseFromHeader(reply.from);
      return [{
        id: `stranger:${reply.at}`, now: true, by: null, company: a.company, href: `/applications/${a.n}#next`, link: 'Read it',
        what: `${name ? `“${name.slice(0, 60)}”` : 'Somebody'} says no from an address I do not know${email ? `: ${email}` : ''}.`, why: `It is about ${a.title} at ${a.company}.`,
        choices: [yes('It is a no'), no('Not from them')], otherwise: 'Your application stays as it is.', done: { yes: 'It is with the closed ones now.', no: 'It goes on as before, and I leave that email out.' }, to: { n: a.n, at: reply.at, status: a.status },
      }];
    }),
    async keep({ n, at, status }, { value }, root) {
      if (value === 'no') markScam(n, at, { posed: true }, root);
      else if (!await saveNo(n, at, status, root)) throw new Error('That did not save. Try again.');
      return { value };
    },
    back: ({ n, at }, { value }, root) => (value === 'no' ? keptAs(n, at, { scam: false, posed: undefined, kept: null }, root) : undoReply(n, at, root)),
  },
  /** Their form was filled in and in front of them, and I saw no page that said it went in. Unsaved, it would never be followed up, and I would tell them to send it once more. */
  sent: {
    weight: 78,
    from: ({ applications, root }) => applications.filter(({ status }) => /^evaluated$/i.test(status)).flatMap((a) => {
      const { at, closed } = seeKit(a.n, root)?.form ?? {};
      if (!at) return [];
      const day = localToday(new Date(at));
      if (day === localToday() && !(Date.now() - Date.parse(closed) >= ASKED_AFTER_MS)) return [];
      return [{
        id: `sent:${a.n}-${at}`, now: true, by: null, company: a.company, href: `/applications/${a.n}`, link: 'See the application', what: `Did you send your application to ${a.company}?`,
        why: `You had the form open ${day === localToday() ? 'today' : `on ${dayWords(day)}`}, for ${a.title}. I saw no page that said it went in.`,
        choices: [yes('Yes, I sent it'), no('Not yet'), { value: 'skip', say: 'I do not want this one' }], otherwise: 'It stays with the ones ready to send.',
        done: { yes: `It is saved as sent on ${dayWords(day)}.`, no: 'I ask again only once you have opened the form again.', skip: 'It is with the closed ones now.' }, to: { n: a.n, day },
      }];
    }),
    async keep({ n, day }, { value }, root) {
      if (value === 'yes') await setStatus(root, '--report', n, 'Applied', '--on', day, '--expect-status', 'Evaluated');
      if (value === 'skip') await setStatus(root, '--report', n, 'SKIP', '--expect-status', 'Evaluated', '--note', NOT_SENT_ON);
      return { value };
    },
    async back({ n }, { value }, root) {
      if (value === 'yes') await setStatus(root, '--report', n, '--undo');
      if (value === 'skip') await setStatus(root, '--report', n, '--undo', '--drop-note', NOT_SENT_ON);
    },
  },
  /** I prepared or studied it, and something speaks against it. Theirs to weigh. */
  doubt: {
    weight: 70,
    from: ({ applications, closes, root }) => applications.filter((a) => (a.scam ? !a.wrote : a.doubt && !a.late && !a.after && (a.stage === 'ready' || (a.stage === 'looked' && a.found && a.score >= WORTH_APPLYING)))).flatMap((a) => {
      const kit = seeKit(a.n, root) ?? {};
      const { evaluation } = kit;
      if (a.scam) return [{
        id: `scam:${scamFrom(kit).at}`, now: true, by: null, company: a.company, href: `/applications/${a.n}#messages`, link: 'Read their message',
        what: `Shall I close ${a.title} at ${a.company}?`, why: a.scam,
        choices: [{ value: 'skip', say: 'Close it', best: true }, { value: 'posed', say: `It is not from ${a.company}` }, { value: 'send', say: 'It is real, you read it wrong' }], otherwise: 'It stays on hold, and I write nothing to them.',
        done: { send: 'It goes on as before.', posed: 'It goes on as before, and I leave that message out.', skip: 'It is with the closed ones now.' }, to: { n: a.n, sent: !/^(ready|looked)$/.test(a.stage), scam: scamFrom(kit).at },
      }];
      const ready = a.stage === 'ready';
      // One thing I could not find out, such as the pay, stays on its page, unless the job closes in a day or two: then they would miss it there.
      const open = !a.found && evaluation?.decision !== 'Skip' && a.score >= WORTH_APPLYING;
      if (open && !(ready && a.closing)) return [];
      return [{
        id: `doubt:${a.n}`, now: ready, by: closes(a), company: a.company, href: `/applications/${a.n}`, link: 'Read what I found',
        what: `Do you still want ${a.title} at ${a.company}?`, why: a.found ?? (open ? `${a.closing}, and one thing is still open: ${a.question ?? evaluation?.verdict ?? 'its page says what.'}` : `I would skip this one. ${evaluation?.verdict?.replace(/^Skip (?:it|this(?: one)?)\.\s*/, '') ?? ''}`.trim()),
        choices: [{ value: 'skip', say: 'Not for me', best: !open }, { value: 'send', say: ready ? 'Keep it, I will send it' : 'Get it ready', best: open }], otherwise: 'It stays unsent, and I close it when the job closes.',
        done: { send: ready ? 'It is with the ones ready to send.' : 'I am getting it ready now.', skip: 'It is with the closed ones now.' }, to: { n: a.n, job: a.job_id, company: a.company, ready },
      }];
    }),
    async keep({ n, job, company, ready, sent, scam }, { value }, root) {
      if (value === 'skip') await setStatus(root, '--report', n, sent ? 'Discarded' : 'SKIP', '--note', LET_GO);
      else if (scam) markScam(n, scam, value === 'posed' ? { posed: true } : { scam: false }, root);
      else {
        if (!ready) addWork({ kind: 'prepare', subject: job, label: `${company}: application`, input: {} }, root); // first, as it may be busy
        saveKit(n, { decided: 'send' }, root);
      }
      return { value };
    },
    async back({ n, scam }, { value }, root) {
      if (value === 'skip') await setStatus(root, '--report', n, '--undo', '--drop-note', LET_GO);
      else if (scam) markScam(n, scam, { scam: true, posed: undefined }, root);
      else saveKit(n, { decided: undefined }, root);
    },
  },
  /** Only they were told the day. */
  when: {
    weight: 100,
    from: ({ applications, root }) => applications.filter((a) => /^interview$/i.test(a.status) && !a.interview_on && !a.wrote && !a.scam && !calledOff(seeKit(a.n, root)) && !seeKit(a.n, root)?.replies?.[0]?.interview?.none).map((a) => [a, dayNamed(seeKit(a.n, root)?.messages?.find((m) => m.purpose === 'reply' && a.sent.length > (m.logged ?? 0))?.body ?? ''), invitations(seeKit(a.n, root)).length])
      // Once they have written what times suit them, the day is for the company to name.
      .filter(([a, day]) => day || a.waits?.on !== 'them').map(([a, day, round]) => ({
      id: `when:${a.n}${round > 1 ? `-${round}` : ''}`, now: true, by: null, company: a.company, href: `/applications/${a.n}`, what: `What day do you meet ${a.company}?`, why: `${day ? `Your last reply names ${lastDay(day)}. ` : ''}I plan your practice and your thank-you around it.`,
      choices: [], words: { label: 'The day', type: 'date', value: day ?? '' }, otherwise: 'I cannot tell you when to practise or when to thank them.', done: 'Your thank-you will be ready after it.', to: { n: a.n },
    })),
    keep({ n }, { value }, root) {
      const { interview_on = null, interview = null, met = null } = loadKit(n, root) ?? {};
      setInterview(n, { date: value }, root);
      return { interview_on, interview, met };
    },
    back: ({ n }, before, root) => saveKit(n, before, root),
  },
  /** They wrote again about a test that is still open, and the message sounds like more time. A new day for a test they know is easy to miss in it. */
  longer: {
    weight: 99,
    from: ({ applications, root }) => applications.filter((a) => a.test && !a.wrote && !a.scam).flatMap((a) => {
      const { test, replies = [] } = seeKit(a.n, root) ?? {};
      const since = replies.slice(0, Math.max(0, replies.findIndex((reply) => reply.kept && reply.test))).find((reply) => reply.kept && !reply.scam && !reply.test && MORE_TIME.test(`${reply.meaning} ${reply.quote}`));
      return test && since && !(test.moved >= since.at) ? [{
        id: `longer:${a.n}-${slug(since.at)}`, now: true, by: null, company: a.company, href: `/applications/${a.n}`, what: `Did ${a.company} give you more time for the test?`, why: `They wrote “${since.quote.replace(/[\s.]+$/, '')}”. ${test.on ? `I have it as due on ${dayWords(test.on)}.` : 'I have no day for it.'}`,
        choices: [no('No, nothing changes')], words: { label: 'Yes, until this day', type: 'date' }, otherwise: test.on ? 'I go by the day I have.' : 'I cannot tell you when it is due.', done: { no: 'I go by what I had.', other: 'I go by that day from now on.' }, to: { n: a.n },
      }] : [];
    }),
    async keep({ n }, { value }, root) {
      if (!isDay(value)) return {};
      const { test } = loadKit(n, root);
      await moveTest(n, { date: value }, root);
      return { test };
    },
    back({ n }, { test }, root) {
      if (!test) return;
      dropTest(n, root);
      saveKit(n, { test }, root);
    },
  },
  /** Someone they wrote to, some days ago. What came back is in their own messages, which I never read. */
  asked: {
    weight: 58,
    from({ applications, root }) {
      const waiting = waitingAsks(root);
      const keyOf = waiting.length ? loadNameBook(root) : null;
      return waiting.flatMap(({ id, name, company, step, sent, reminder }) => {
        const there = applications.filter((a) => keyOf(a.company) === keyOf(company));
        if (there.length && there.every((a) => a.stage === 'closed')) return [];
        const [who, talk] = [firstName(name) ?? name, step === 'talk'];
        const open = there.find((a) => /^(ready|looked|applied)$/.test(a.stage));
        return [{
          id: `asked:${slug(id)}-${sent}`, now: there.some((a) => a.stage === 'ready'), by: null, company, href: open ? `/applications/${open.n}#follow-up` : `/companies?company=${encodeURIComponent(company)}`,
          what: talk ? `Have you talked with ${who} at ${company}?` : `Did ${who} at ${company} answer?`, why: `You ${reminder ? 'reminded them' : 'wrote to them'} on ${dayWords(sent)}. I cannot see your messages, so only you know.`,
          choices: [yes(talk ? 'Yes, we talked' : 'Yes', { words: { label: 'What did they say? One line is enough.', type: 'text' } }), ...(talk ? [{ value: 'planned', say: 'It is planned' }] : []), no(reminder ? 'No, nothing' : talk ? 'They have not answered' : 'Not yet')],
          otherwise: 'I write nothing more to them.',
          done: { yes: 'I am writing your next message to them. You send it.', planned: 'When you have talked, tell me what they said, next to their name.', no: reminder ? 'Then we stop there. One reminder is enough.' : 'I am writing one short reminder. You send it, and after that we stop.' }, to: { id, name, company, n: open?.n ?? null, reminder: Boolean(reminder) },
        }];
      });
    },
    keep({ name, company, n, reminder }, { value, words }, root) {
      if (value === 'yes' || (value === 'no' && !reminder)) addWork({ kind: 'ask', subject: `${name}, ${company}`, label: `${company}: write to ${name}`, input: { company, name, n, ...(value === 'yes' ? { said: words } : { remind: true }) } }, root);
      return { value };
    },
    back: ({ id }, _, root) => backToSent(id, root),
  },
  /** The same for somebody who knows their work, after a note with no job in it. */
  friend: {
    weight: 40,
    from: ({ root }) => waitingFriends(root).map(({ name, draft: { sent, reminder } }) => ({
      id: `friend:${slug(personKey(name))}-${sent}`, by: null, company: '', href: '/you#people', what: `Did ${shortName(name)} answer your note?`, why: `You ${reminder ? 'reminded them' : 'wrote to them'} on ${dayWords(sent)}. I cannot see your messages, so only you know.`,
      choices: [yes('Yes', { words: { label: 'What did they say? One line is enough.', type: 'text' } }), no(reminder ? 'No, nothing' : 'Not yet')], otherwise: 'I write nothing more to them.',
      done: { yes: 'I am writing your answer to them. You send it.', no: reminder ? 'Then we stop there. One reminder is enough.' : 'I am writing one short reminder. You send it, and after that we stop.' }, to: { name, reminder },
    })),
    keep({ name, reminder }, { value, words }, root) {
      if (value === 'yes' || !reminder) addWork({ kind: 'ask', subject: name, label: `A note to ${name}`, input: { name, ...(value === 'yes' ? { said: words } : { remind: true }) } }, root);
      return { value };
    },
    back: ({ name }, _, root) => leaveNote(name, root),
  },
  /** Where they may work, and where an employer would have to sponsor them. */
  visa: {
    weight: 60,
    from({ jobs, root }) {
      const { location } = readProfile(root);
      const visa = visaFor(jobs, location);
      if (!visa || visa.needs) return [];
      return [{
        id: `visa:${visa.country}`, by: null, company: '', href: '/jobs', what: `Do you need a work permit in ${visa.where}?`, why: 'A job that fits you is there, and forms ask.',
        choices: RIGHTS.map(({ id, name }) => ({ value: id, say: name })), otherwise: 'I keep showing you jobs there.', done: { free: 'I will not ask again.', open: 'I will not ask again.', other: 'Every job there now says so, with what I know about the company.' }, to: { country: visa.name },
      }];
    },
    async keep({ country }, { value }, root) {
      const { location } = readProfile(root);
      const { authorized_in = [], needs_visa_in = [], needs_sponsorship = false, open_permit_in } = location ?? {};
      setProfile(root, 'location', answerVisa(location, country, value));
      await printAgain(root);
      return { authorized_in, needs_visa_in, needs_sponsorship, ...((open_permit_in || value === 'open') && { open_permit_in: open_permit_in ?? [] }) };
    },
    back: (_, before, root) => { setProfile(root, 'location', before); return printAgain(root); },
  },
  /** Whether the permit where they live ends soon. Those days may be few, so this does not wait like the rest that the first meeting left open. */
  permit: {
    weight: 70,
    from({ root }) {
      const [profile, cv] = [readProfile(root), approvedCv(root)];
      const home = permitToAsk(profile.location);
      const month = fromStudies(cv) ? null : lastMonth(cv);
      const over = !fromStudies(cv) && (noNotice(profile) || (cv && !jobNow(cv)));
      const sooner = endsSooner(profile.location, month);
      const at = permitAtHome(profile.location);
      // Half a year later it has long been told, or it is too late for this to help.
      const tell = at && over && (!month || daysFrom(`${month}-01`, localToday()) < 184) ? afterAJob(at)?.tell : null;
      const told = tell ? [{
        id: `permit-told:${slug(at.name)}-${month}`, by: null, company: '', href: tell.href, link: tell.link, what: tell.what, why: `${tell.why} An immigration lawyer can check it for you.`,
        choices: [{ value: 'yes', say: 'Yes, it knows' }, { value: 'skip', say: 'Skip this' }], otherwise: 'I ask again here.', done: { yes: 'Good. I will not ask again.', skip: 'I will not ask again.' }, to: {},
      }] : [];
      if (sooner) return [{
        id: `permit:${slug(sooner.name)}-${month}`, by: null, company: '', href: sooner.href, link: sooner.link, what: `What is your last day in ${sooner.where}, now that your job has ended?`,
        why: `You gave me ${longDate(sooner.on)} before. ${sooner.why} An immigration lawyer can check it for you.`, choices: [...(sooner.on >= localToday() ? [no(`Still ${longDate(sooner.on)}`)] : []), { value: 'skip', say: 'Skip this' }], words: { label: 'It is this day', type: 'date' },
        otherwise: `I go by ${longDate(sooner.on)}.`, done: { no: 'I go by that day.', skip: 'I will not ask again. You can change the day under You.', other: 'Today says what has to happen by then.' }, to: {},
      }];
      const ended = home && over ? afterAJob(home) : null;
      return [...told, ...(home ? [{
        id: `permit:${slug(home.name)}`, by: null, company: '', href: ended?.href ?? '/you#visa', link: ended?.link, what: home.can ? `Does your work permit in ${home.where} end on a set day?` : `Do you have a permit in ${home.where} now that ends on a set day?`,
        why: ended ? `${ended.why} An immigration lawyer can check it for you.` : 'If it does, I can tell you in time what has to happen before that day.', choices: [no(), { value: 'skip', say: 'Skip this' }], words: { label: 'Yes, on this day', type: 'date' },
        otherwise: 'I cannot remind you of that day.', done: { no: 'I will not ask again.', skip: 'I will not ask again. You can add the day under You.', other: 'From half a year before it, Today says what has to happen by then.' }, to: {},
      }] : [])];
    },
    keep(_, { value }, root) {
      if (!isDay(value)) return {};
      const { permit_ends = null } = readProfile(root).location;
      setProfile(root, 'location', { permit_ends: value });
      return { permit_ends };
    },
    back: (_, before, root) => setProfile(root, 'location', before),
  },
  /** The days of moving from one job to the next that no paper of theirs says. */
  settle: {
    weight: 75,
    from: ({ applications, root }) => [...lookingAgain(applications, root), ...(signedFor(applications, root) ? [] : leavingAnyway(applications, root)), ...leaving(applications, root).flatMap(({ n, company, now, stage, start_on: start, notice_days: notice, resign_by: by, last_day: last, resigned_on: resigned, wait }) => {
      const ask = (key, more) => [{ id: `settle:${n}-${key}`, now: true, by: null, company, href: `/applications/${n}`, to: { n, key, day: last }, ...more }];
      const date = (label) => ({ label, type: 'date' });
      // Both jobs are on the CV by now, and the old one has no end there yet.
      if (start <= localToday() && !notOnCv({ n, company }, root)) {
        const notice = loadKit(n, root).offer?.package?.notice?.days ?? null;
        return ask('ended', { what: `Your CV says that you still work at ${now.company}. When was your last day there?`, why: `You started at ${company} on ${dayWords(start)}.`, choices: [...(resigned && last ? [yes(dayWords(last))] : []), no('I still work there')], words: date(resigned && last ? 'Another day' : 'Your last day'),
          otherwise: 'Your next CV says that you work at both.', done: { no: 'I leave both as they are.', other: `Your CV says it now. ${notice === null ? 'I ask for your new notice when a form wants it.' : `Your notice is now the ${notice} days in your offer from ${company}.`}` }, to: { n, key: 'ended', day: last, job: now, notice } });
      }
      if (!start) return ask('start_on', { what: `When do you start at ${company}?`, why: 'The offer does not say, and it decides when to resign.', choices: [], words: date('Your first day'), otherwise: 'I cannot tell you the day to resign by.', done: 'I have worked out your dates from it.' });
      // Also when their notice runs past the start: they may have resigned in time and not told me.
      if (stage === 'resign' && notice && (!by || by <= localToday())) return ask('resigned_on', { what: `Have you resigned from ${now.company}?`, why: `Your notice has to end before you start at ${company}. ${wait}`, choices: [{ value: 'today', say: 'Yes, today' }, no('Not yet')], words: date('Yes, on another day'), otherwise: 'Your letter stays ready to send.', done: { no: 'Your letter is ready on the page of this job.', other: 'I count your notice from that day.' } });
      if (stage === 'notice' && last && !loadKit(n, root)?.settle?.last_day) return ask('last_day', { what: `Is ${dayWords(last)} your last day at ${now.company}?`, why: 'I counted it from your notice. They may have agreed another day.', choices: [yes('Yes, that day')], words: date('Another day'), otherwise: `I go by ${dayWords(last)}.`, done: 'Your dates follow it.' });
      return [];
    })],
    keep({ n, key, day, job, notice }, { value }, root) {
      const set = value === 'no' ? null : value === 'today' ? localToday() : value === 'yes' ? day : value;
      if (key === 'ended') return set ? endJob(root, job, set, notice) : {};
      if (key === 'leaving') {
        const { resigned_on = null, last_day = null } = loadKit(n, root).settle;
        saveSettle(n, value === 'stay' ? { resigned_on: null } : { last_day: set }, root);
        return { settle: { resigned_on, last_day }, ...(value !== 'stay' && keepNotice(root, NOTICE, `From ${longDate(workingDayAfter(set))}`)) };
      }
      const was = loadKit(n, root)?.settle?.[key] ?? null;
      if (set) saveSettle(n, { [key]: set }, root);
      return { set, was };
    },
    async back({ n, key, job }, { set, was, dates, before, settle }, root) {
      if (settle) {
        saveSettle(n, settle, root);
        if (before) setProfile(root, 'cover_letter', before);
      }
      if (key === 'ended' && dates) {
        await setDates(root, job, job.dates, dates);
        setProfile(root, 'cover_letter', before);
      }
      if (set) saveSettle(n, { [key]: was }, root);
    },
  },
  /** An offer has a day on it, until they say yes to it. The other companies can only hurry if somebody tells them, and whether to is theirs to say. */
  sooner: {
    weight: 72,
    from({ applications, root }) {
      const today = localToday();
      const waits = (a) => (a.due && FIRST.test(a.message.purpose)) || a.sent.some(({ date }) => date === today);
      return openOffers(applications).filter((a) => !a.keeps && !a.agreed).slice(0, 1).flatMap((offer) => {
        const open = applications.filter((a) => /^(applied|responded|assessment|interview)$/i.test(a.status) && a.company !== offer.company && !a.scam && !(a.off && seeKit(a.n, root)?.no_show) && !a.message?.stop && seeKit(a.n, root)?.sooner?.offer !== offer.n);
        const talking = open.filter((a) => !/^applied$/i.test(a.status));
        // One that waits for their reply or for a test that is late, or whose message is not read yet, is not the slow one.
        const everyone = open.filter((a) => !a.owes && !a.wrote && !(a.test?.hours_left < 0)).map((a) => ({ n: a.n, company: a.company, later: Boolean(waits(a)) }));
        // A company that has not said a word has nothing to hurry, so I name it only when they look for it.
        const all = talking.length ? everyone.filter(({ n }) => talking.some((a) => a.n === n)) : everyone;
        const later = all.filter((a) => a.later).map((a) => a.company);
        const names = [...new Set([...all, ...everyone].map((a) => a.company))];
        const done = 'They are on Today once they are written. You send them.';
        return all.length ? [{
          id: `sooner:${offer.n}`, now: true, by: offer.answer_by, company: offer.company, href: `/applications/${offer.n}`, what: `Shall I ask ${few(all.map((a) => a.company), 3)} to answer faster?`,
          why: `${offer.answer_by ? `${offer.company} wants your answer by ${lastDay(offer.answer_by)}. Each note says that you have an offer, and that day` : 'Each note says that you have an offer'}. It never says who made it or what it pays.`,
          choices: [yes('Yes, write it for me to send', { best: true }), no('No, do not write'), ...(names.length > 1 ? [{ value: 'some', say: 'Choose who to ask', words: { label: 'Who shall I ask?', pick: names.map((name) => ({ name, on: all.some((a) => a.company === name) })) } }] : [])], otherwise: 'I write nothing, and they answer when they are ready.', done: { some: `${done} If one of them waits for something else from you, that goes first.`, yes: `${done}${later.length ? ` The one to ${few(later, 3)} comes on another day, because one note a day to a company is enough.` : ''}`, no: 'I write to none of them about it.' },
          to: { offer: offer.n, all, everyone },
        }] : [];
      });
    },
    keep({ offer, all, everyone }, { value, words }, root) {
      if (value === 'no') return {};
      const asked = value === 'some' ? everyone.filter(({ company }) => `, ${words}, `.includes(`, ${company}, `)) : all;
      for (const { n, company, later } of asked) {
        saveKit(n, { sooner: { offer, on: localToday() } }, root);
        // One that is waiting for something else from them gets this another day, and it is written that morning.
        if (!later) addWork({ kind: 'message', subject: n, label: `${company}: message`, input: { purpose: 'sooner', channel: 'Email', auto: true } }, root);
      }
      return { yes: true, asked: asked.map(({ n }) => n) };
    },
    back({ all }, { yes: said, asked = all.map(({ n }) => n) }, root) {
      if (said) for (const n of asked) saveKit(n, { sooner: undefined }, root);
    },
  },
  /** Companies still talking to someone who has signed elsewhere. */
  others: {
    weight: 70,
    from({ applications, root }) {
      const signed = signedFor(applications, root);
      // Until they have saved what the new company wrote, and it has checked their past, nobody hears a no.
      const open = signed && !signed.wrote && !settling(signed.n, signed.company, root).check ? applications.filter((a) => /^(responded|assessment|interview|offer)$/i.test(a.status) && !a.keeps && !(a.agreed && !a.signed_with) && !seeKit(a.n, root)?.out_since) : [];
      const [first] = open.filter((a) => a.answer_by >= localToday()).sort((a, b) => a.answer_by.localeCompare(b.answer_by));
      return open.length ? [{
        id: `others:${signed.n}`, now: true, by: first?.answer_by ?? null, company: signed.company, href: '/applications', what: `Shall I write to ${few(open.map((a) => a.company), 3)} that you ${signed.keeps ? 'are staying where you are' : 'took another job'}?`,
        why: `${first ? `${first.company} wants your answer by ${lastDay(first.answer_by)}. ` : ''}They still expect you, and after a kind note you can write to them again one day. ${signed.keeps ? `Wait until what you agreed with ${signed.company} is in writing.` : 'If a signature, a background check or a visa is still open, wait for that first.'}`, choices: [yes('Yes, write it for me to send', { best: true }), no('No, I will tell them')],
        otherwise: 'I write nothing, and they go on expecting you.', done: { yes: 'It is on Today once it is written. You send it.', no: 'I leave it to you.' }, to: { all: open.map(({ n, company }) => ({ n, company })) },
      }] : [];
    },
    keep({ all }, { value }, root) {
      if (value !== 'yes') return {};
      for (const { n, company } of all) {
        saveKit(n, { out_since: localToday() }, root);
        addWork({ kind: 'message', subject: n, label: `${company}: message`, input: { purpose: 'withdraw', channel: 'Email', auto: true } }, root);
      }
      return { yes: true };
    },
    back({ all }, { yes: said }, root) {
      if (said) for (const { n } of all) saveKit(n, { out_since: undefined }, root);
    },
  },
  /** What they get done at the job they signed for, noted while they still remember the numbers. */
  won: {
    weight: 20,
    from({ applications, root }) {
      const signed = signedFor(applications, root);
      const start = signed && settling(signed.n, signed.company, root).start_on;
      const quarter = start ? Math.floor(daysFrom(start, localToday()) / EVERY_QUARTER) : 0;
      return quarter < 1 ? [] : [{
        id: `won:${signed.n}-${quarter}`, by: null, company: signed.company, href: '/you', what: `What did you finish at ${signed.company} in the last three months?`, why: 'You will want it, with its numbers, the day you ask for a raise or look for the next job.',
        choices: [no('Nothing to note yet')], words: { label: 'In a sentence, with a number if there is one', type: 'text' }, otherwise: 'I note nothing, and ask again in three months.',
        done: { no: 'I ask again in three months.', other: 'It is with your history now, and I use it whenever I write for you.' }, to: { company: signed.company },
      }];
    },
    keep({ company }, { value }, root) {
      if (value === 'no') return {};
      const line = `- At ${company}, noted on ${localToday()}: ${value}`;
      addFact(root, line);
      return { line };
    },
    back(_, { line }, root) {
      if (line) writeWhole(digest(root), dropLine(readText(digest(root)), line));
    },
  },
  /** Applying at a client of their employer can reach their manager. */
  client: {
    weight: 65,
    from({ jobs, ready, root }) {
      if (!readText(path.join(root, 'data', 'companies.json')).includes('"maybe"')) return [];
      const good = new Set(jobs.filter((job) => job.view === 'best').map((job) => job.id));
      const name = (company) => ready.some((a) => a.company === company.name) || company.jobs.some((id) => good.has(id));
      return loadCompanies(jobs, root).filter((company) => company.client === 'maybe' && name(company)).map((company) => ({
        id: `client:${company.key}`, now: ready.some((a) => a.company === company.name), by: null, company: company.name, href: `/companies?company=${encodeURIComponent(company.name)}`,
        what: `If you have a job now, does your employer work for ${company.name}?`, why: 'If so, someone there may know your manager.', choices: [yes('Yes, they are a client'), no()],
        otherwise: 'I will not write to them, and I tell you to be careful.', done: { yes: 'I will not write to them, and I warn you before you apply.', no: 'I will treat them like any other company.' }, to: { name: company.name },
      }));
    },
    keep: ({ name }, { value }, root) => setClient(name, value === 'yes', root),
    back: ({ name }, before, root) => setClient(name, before, root),
  },
  /** The same switch as in Settings. It adds a task to their computer, so it is theirs to say. */
  morning: {
    weight: 55,
    // Once an application is out they know what I do for them, so this waits for no other question.
    from: ({ applications, root }) => (!schedule(root).can || !readJson(path.join(root, 'data', 'first-meeting.json'))?.done || schedule(root).installed ? [] : [{
      id: 'morning', now: applications.some(({ stage }) => /^(?:applied|interview|offer)$/.test(stage)), by: null, company: '', href: '/settings#morning', what: 'Shall I look for new jobs every morning?', why: 'Then new jobs are ready when you get up, and I tell you when something matters. It adds a task to this computer, so you decide.',
      choices: [yes('Yes, every morning', { best: true }), no('Only when I ask')], otherwise: 'I look only when you ask.', done: { yes: `Every day at ${clock(schedule(root).time)}, if this computer is on. You can turn it off in Settings.`, no: 'You can turn it on in Settings.' }, to: {},
    }]),
    keep: (_, { value }, root) => (value === 'yes' ? install(root).then(() => ({ on: true })) : {}),
    back: (_, { on }, root) => (on ? uninstall(root) : undefined),
  },
  /** An answer from a company can need theirs the same day. They connect it at Claude themselves, so the yes is the way there. */
  gmail: {
    weight: 54,
    from: ({ applications, root }) => (gmail(root).on || !applications.some(({ stage }) => /^(?:applied|interview|offer)$/.test(stage)) ? [] : [{
      id: 'gmail', now: true, by: null, company: '', href: '/settings#gmail', what: 'Shall I look for answers in your Gmail?', why: 'Then I see it when a company writes, and put your reply into your drafts. I search only for companies where you applied or have an application ready, and I send nothing.',
      choices: [yes('Connect my Gmail', { href: '/settings#gmail' }), no('No, thank you')], otherwise: 'I see an answer only when you give it to me.', done: { no: 'With another mail program, you can save emails in a folder for me. Both are in Settings, under Email.' }, to: {},
    }]),
    keep: () => ({}),
  },
  /** Why they would move, or a gap on their CV. The first job needed neither, and an interviewer will ask. */
  why: {
    weight: 25,
    from: ({ root }) => [...(metDaysAgo(root)?.intro?.questions ?? []).filter((q) => /^(leaving|gap)$/.test(q.kind) && !(q.kind === 'leaving' && readProfile(root).narrative?.exit_story)), ...whyLeave(root)].map((q) => {
      // What would make them leave is no question for someone who has left. They get the one an employer will ask.
      const left = q.kind === 'leaving' && noNotice(readProfile(root));
      const [ask, options] = left ? ['What should I say when an employer asks why you are looking for a job?', ['My job was cut', 'My contract ended', 'I decided to leave']] : [q.ask, q.options];
      const theirs = left || q.kind === 'gap';
      return {
        id: q.id ?? `why:${slug(q.ask)}`, by: null, company: '', href: '/you', what: ask, why: theirs ? 'An interviewer may ask, and you choose what we say about it.' : 'Interviewers ask this, and only you know.', choices: [...options, ...(theirs ? [LEAVE_OUT] : [])].map((say) => ({ value: say, say })),
        words: { label: 'In your own words', type: 'text' }, otherwise: 'I give no reason, and never make one up.', done: theirs ? { [LEAVE_OUT]: 'I do not bring it up.', other: 'I use it when a form or an interviewer asks. It is not on your CV.' } : 'I use it in letters and when we practise.', to: { ask, leaving: q.kind === 'leaving' },
      };
    }),
    keep({ ask, leaving }, { value: told }, root) {
      const value = told === LEAVE_OUT ? told : noPay(told, readProfile(root).location?.country ?? '');
      if (!value) throw new Error(NO_PAY_HERE);
      const line = `${inTheirWords([{ ask, words: value, on: localToday() }])} ${value === LEAVE_OUT ? 'Never bring it up. When a form asks, the answer is theirs to give.' : 'This was said to their agent. To an employer, say it kindly and in a sentence.'}`;
      const first = leaving && readText(YOU_FILES.notes(root)).includes(NO_REASON_YET);
      changeYou(root, ({ notes }) => ({ notes: setLine(notes, WHY, first ? NO_REASON_YET : line, line) }));
      if (leaving && value !== LEAVE_OUT) setProfile(root, 'narrative', { exit_story: value });
      return { line, first };
    },
    back({ leaving }, { line, first }, root) {
      changeYou(root, ({ notes }) => ({ notes: first ? setLine(notes, WHY, line, NO_REASON_YET) : dropLine(notes, line) }));
      if (leaving) setProfile(root, 'narrative', { exit_story: '' });
    },
  },
  /** Two weeks in, once: what the search has taught them. It goes to the notes that every new job is read with. */
  lately: {
    weight: 42,
    from({ jobs, root }) {
      const began = readJson(path.join(root, 'data', 'first-meeting.json'))?.done ?? jobs.map((job) => job.foundAt).filter(Boolean).sort()[0];
      return !began || daysFrom(localToday(new Date(began)), localToday()) < SEARCHED ? [] : [{
        id: 'lately', by: null, company: '', href: '/you', what: 'What have you learned about the job you want since we met?', why: 'You know more now than on the first day, and I read every new job with it.',
        choices: [], words: { label: 'In your own words', type: 'text' }, otherwise: 'I go by what you told me before.', done: 'I read new jobs with this in mind.', to: {},
      }];
    },
    keep(_, { value }, root) {
      // Not "Said by them", which is what a claim on their CV is checked against: a job they would take is none they had.
      const said = noPay(value, readProfile(root).location?.country ?? '');
      if (!said) throw new Error(NO_PAY_HERE);
      const line = `What they have learned about the job they want since we met, in their words on ${localToday()}: "${said}"`;
      changeYou(root, ({ notes }) => ({ notes: setLine(notes, LEVEL, line, line) }));
      return { line };
    },
    back: (_, { line }, root) => { if (line) changeYou(root, ({ notes }) => ({ notes: dropLine(notes, line) })); },
  },
  /** What jobs ask for and their CV does not show. They may have done it and never written it down. */
  skill: {
    weight: 30,
    from: ({ jobs, root }) => countGaps(jobs.filter((job) => /^(best|stretch)$/.test(job.view)), knownSkillsText(theirWords(knownOf(root)), readText(getProfilePath(root)))).gaps.map(({ skill, jobs: asking }) => {
      const name = skill in TOPICS ? lower(skill) : skill;
      const words = { label: 'Where, and what for? One line is enough.', type: 'text' };
      return {
        id: `skill:${slug(skill)}`, by: null, company: '', href: '/you#learn', what: `Does the work you have done include ${name}?`, why: `${few(asking.map((job) => job.company))} ask for it, and your CV does not show it.`,
        choices: [yes('Yes', { words }), no('No, none')], otherwise: 'I leave it out.', done: { yes: 'I use it in your next CVs and letters.', no: 'I never claim it. It is among the things to learn, under You.' }, to: { name },
      };
    }),
    keep({ name }, { value, words }, root) {
      const line = value === 'yes' ? `- ${name[0].toUpperCase()}${name.slice(1)}: ${words}` : `- ${name[0].toUpperCase()}${name.slice(1)}: they told me they have not done this. Never claim it.`;
      if (value === 'yes') addFact(root, line);
      else changeYou(root, ({ notes }) => ({ notes: setLine(notes, KEEP_OUT, line, line) }));
      return { line };
    },
    back(_, { line }, root) {
      writeWhole(digest(root), dropLine(readText(digest(root)), line));
      changeYou(root, ({ notes }) => ({ notes: dropLine(notes, line) }));
    },
  },
  /** A line of their CV that does not say what came of the work. */
  result: {
    weight: 31,
    from({ root, bareLines }) {
      // What the talk asks about, or has asked about, is not asked here as well.
      const inTalk = new Set(Object.values(load(root)).filter(({ turn }) => turn).map(({ q }) => flat(q.quote ?? '')));
      return bareLines().filter(({ line }) => !inTalk.has(flat(line))).map(({ line, open }) => resultQuestion(line, open));
    },
    keep({ line }, { value, words }, root) {
      if (value !== 'yes') return {};
      const fact = `- ${withMore(line, words)}`;
      addFact(root, fact);
      return { fact };
    },
    back(_, { fact }, root) {
      if (fact) writeWhole(digest(root), dropLine(readText(digest(root)), fact));
    },
  },
  /** Before `result`: what came of a line is worth asking once it says what they did. */
  unsaid: {
    weight: 62,
    from: ({ root, told }) => linesUnsaid(readText(path.join(root, 'cv.md')), told()),
    async keep(to, answer, root) {
      const line = lineSaid({ to }, answer);
      if (line && !await changeLine(root, to.was, line)) throw new Error('That line is not in your history any more. Open Your work to see what it says now.');
      return { line };
    },
    back: ({ was }, { line }, root) => line && changeLine(root, line, was),
  },
  /** What the post asks for or a reader doubts, and only they can settle. I never ask: they say it beside the gap, through `tellOnCv`. */
  proof: {
    weight: 0,
    from: () => [],
    keep({ n, about, start }, { value }, root) {
      if (!start && value.split(' ').length < 4) throw new Error('Say it in one whole sentence, so that it makes sense on its own.');
      const said = { about, words: value, fact: `- ${withMore(start, value)}` };
      addFact(root, said.fact);
      ontoCv(root, n, (told) => [...told, said]);
      return { said };
    },
    back({ n }, { said }, root) {
      writeWhole(digest(root), dropLine(readText(digest(root)), said.fact));
      ontoCv(root, n, (told) => withoutFact(told, said.fact));
    },
  },
  /** A line they put right on their own CV and said is true, through `putRight`. It stands in their history in place of the old one. */
  right: {
    weight: 0,
    from: () => [],
    async keep({ start, was, now }, { value }, root) {
      // As it is on the page, with its bold words, until they change it here.
      const onPage = now.replaceAll('**', '') === value;
      const line = `${start}${onPage ? now : value}`;
      if (!await changeLine(root, `${start}${was}`, line, onPage)) throw new Error('That line is not in your history any more. Open Your work to see what it says now.');
      return { line };
    },
    // What they have changed in that line since is theirs, and stays.
    back: ({ start, was }, { line }, root) => changeLine(root, line, `${start}${was}`),
  },
  /** What they said in their own words when we met. It stands in their files word for word, so changing it is changing it there. */
  met: {
    weight: 0,
    from: () => [],
    keep({ gone }, { value }, root) {
      reword(root, gone, value);
      return { said: value };
    },
    // Only between its quotes: a short one such as "Remote" stands in other lines too, and those are not this answer.
    back: ({ gone }, { said }, root) => reword(root, `"${said}"`, `"${gone}"`),
  },
  /** What I ask in the talk about their work. They answer it there (talk.mjs), and it is kept here, where it can be changed. */
  talk: {
    weight: 0,
    from: () => [],
    keep({ ask, line: about }, { value }, root) {
      if (value === 'none') return {};
      const said = inTheirWords([{ ask, words: value, on: localToday() }]);
      const line = `- ${about ? withMore(about, said) : said}`;
      addFact(root, line);
      return { line };
    },
    back(_, { line }, root) {
      if (line) writeWhole(digest(root), dropLine(readText(digest(root)), line));
    },
  },
  /** The talk itself, offered while it would change something: their CV has work with no result on it, or we stopped partway. */
  ten: {
    weight: 34,
    from({ root, bareLines }) {
      const state = load(root);
      if (justMet(root) || refused(state)) return [];
      const all = Object.values(state);
      const nos = all.filter(({ q, answer }) => q?.kind === 'ten' && answer);
      const [left, begun] = [all.filter(isOpen).length, all.some(({ turn, answer }) => turn && answer)];
      const thin = !all.some(({ turn }) => turn) && bareLines().length > 0;
      return !left && !thin ? [] : [{
        id: `ten:${nos.length}${begun ? '-more' : ''}`, by: null, company: '', href: '/you/talk', ...(begun
          ? { what: `Shall we finish our talk about your work? ${left === 1 ? 'One question is' : `${word(left)[0].toUpperCase()}${word(left).slice(1)} questions are`} left.`, why: 'What you told me so far is saved.' }
          : { what: 'Do you have ten minutes to talk about your work?', why: WHY_TALK }),
        choices: [{ value: 'yes', say: begun ? 'Go on' : 'Start', href: '/you/talk', best: true }, no('Not now')],
        otherwise: 'I write from what your CV says.', done: 'You can start it under You whenever you like.', to: {},
      }];
    },
    keep: () => ({}),
    back: () => {},
  },
  /** Two jobs at one company fit about equally, and which goes first is theirs to say. */
  which: {
    weight: 60,
    from: ({ applications, closes }) => applications.filter((a) => a.stage === 'ready' && !a.after && !a.doubt).flatMap((lead) => {
      const list = [lead, ...applications.filter((a) => a.after?.n === lead.n && !a.doubt && lead.score - a.score <= CLOSE)];
      return list.length < 2 || new Set(list.map((a) => a.title)).size < list.length ? [] : [{
        id: `which:${slug(lead.company)}`, by: closes(lead), company: lead.company, href: `/applications/${lead.n}`, what: `Which job at ${lead.company} should go first?`,
        why: 'They fit you about equally, and some companies limit how many you may send.', choices: list.map((a, i) => ({ value: a.n, say: a.title, best: i === 0 })),
        otherwise: `I put ${lead.title} first.`, done: 'It goes first. The other waits for a no, or two weeks.', to: { all: list.map((a) => a.n) },
      }];
    }),
    keep: ({ all }, { value }, root) => { for (const n of all) saveKit(n, { first: n === value || undefined }, root); },
    back: ({ all }, _, root) => { for (const n of all) saveKit(n, { first: undefined }, root); },
  },
  /** Somebody new leads a team at a company they want. Once for each company, with the one thing to do about it: the open job that fits, or else the job to propose. */
  leader: {
    weight: 35, // it stays news for weeks, so what only they can say goes first
    from({ applications, jobs, root }) {
      const news = [...allResearch(root).values()].flatMap((research) => newThere(research, LEADS_NEWLY).filter(({ kind, who }) => kind === 'leader' && who).slice(0, 1).map((one) => ({ ...one, company: research.company })));
      if (!news.length || applications.some(({ stage }) => stage === 'offer')) return [];
      const [wanted, isUnderWay] = [wantedCompanies(jobs, root), underWay(applications)];
      return news.flatMap(({ company: name, who, when }) => {
        const company = companyNamed(wanted, name);
        const pitch = company && loadPitch(company.name, root);
        const here = jobs.filter(({ id }) => company?.jobs.includes(id));
        const job = here.find(({ view, tracked }) => view === 'best' && !tracked);
        const mayPropose = pitch ? pitch.conviction >= WORTH_SENDING : !here.some(({ view }) => /^(?:best|applied)$/.test(view)); // as their page offers it
        if (!company || isUnderWay(company.name) || (!job && !mayPropose)) return [];
        const page = `/companies?company=${encodeURIComponent(company.name)}`;
        return [{
          id: `leader:${slug(company.key)}`, by: null, company: company.name, href: page, ...(job && { link: 'See what I found' }), what: `${who.name} has been ${who.role} at ${company.name} since ${whenWords(when)}. ${job ? 'Shall we look at the job they have open?' : 'Shall we propose a job to them?'}`, why: NEW_LEADER,
          choices: [yes(job ? 'See the job' : pitch ? 'Read the proposal' : 'Propose a job', { href: job ? `/jobs?job=${job.id}` : page, told: true, best: true }), no('Not now')],
          otherwise: `It stays on the page about ${company.name}.`, done: 'I will not bring it up again.', to: {},
        }];
      });
    },
    keep: () => ({}),
    back: () => {},
  },
  /** An employer they named whose jobs I do not check. Without a word from me they would think that it has none. */
  dream: {
    weight: 45,
    from({ applications, jobs, root }) {
      const theirs = applications.some(({ stage }) => stage === 'offer') ? [] : uncheckedWanted(root);
      if (!theirs.length) return [];
      const [wanted, isUnderWay, isOnList] = [wantedCompanies(jobs, root), underWay(applications), oneOf((searchSettings(root).tracked_companies ?? []).map((entry) => entry?.name ?? ''))];
      return theirs.filter(({ name }) => companyNamed(wanted, name) && !isUnderWay(name) && !isOnList(name)).map(({ name, careers, reason, shut }) => {
        const page = `/companies?company=${encodeURIComponent(name)}`;
        return {
          id: `dream:${slug(name)}`, by: null, company: name, href: page, what: shut ? `I cannot check the jobs at ${name}. Will you look there yourself?` : `Shall I look for jobs at ${name}?`, why: `You would like to work there. ${reason}`,
          choices: [shut ? yes('Open their jobs page', { href: careers, told: true, best: true }) : yes('Look for their jobs', { href: page, told: true, best: true }), no('Not now')],
          otherwise: `I tell you about a job at ${name} only when I find it somewhere else.`, done: { yes: shut ? 'When a job there fits you, copy its link and give it to me. I do the rest.' : 'I will not bring it up again.', no: 'I will not bring it up again.' }, to: {},
        };
      });
    },
    keep: () => ({}),
    back: () => {},
  },
  /** Too little fits, and one of their own limits is why. Only they can say whether it still holds. */
  limit: {
    weight: 38,
    from({ jobs }) {
      if (jobs.filter((job) => job.view === 'best' && !job.tracked).length >= FEW) return [];
      const hidden = Map.groupBy(jobs.filter((job) => job.ruled && !job.avoided && !job.let_go && job.score >= WORTH_APPLYING && job.trust.verdict === 'verified'), (job) => job.ruled);
      return [...hidden].filter(([, those]) => those.length >= FEW).map(([rule, those]) => ({
        id: `limit:${slug(rule)}`, by: null, company: '', href: '/jobs?view=passed', what: 'Few good jobs fit you right now. Is this limit still right?', quote: rule,
        why: `It hides ${word(those.length)} I would have shown you, such as ${few(those.map((job) => `${job.title} at ${job.company}`), 1)}.`,
        choices: [no('Keep it'), yes('Show me those jobs')], otherwise: 'The limit stays.', done: { yes: 'That limit is gone. The jobs it hid are on your list now, if nothing else is against them.', no: 'It stays, and I will not bring it up again.' }, to: { rule },
      }));
    },
    keep({ rule }, { value }, root) {
      if (value === 'yes') setRules(root, (rules) => rules.filter((other) => plainRule(other) !== plainRule(rule)));
      return { yes: value === 'yes' };
    },
    back({ rule }, { yes: said }, root) {
      if (said) setRules(root, (rules) => [...rules, rule]);
    },
  },
  /** Someone who set up with an earlier version has only the names it knew. Once, and all of them at a time. */
  names: {
    weight: 39,
    from({ root }) {
      if (justMet(root) || metDaysAgo(root)?.names) return [];
      const portals = searchSettings(root);
      const { words, such } = newNames(portals, root);
      return words.length && such.length ? [{
        id: 'names', by: null, company: '', href: '/settings#where', what: `I know more names for your kind of work now, such as ${and.format(such.map((name) => `“${name}”`))}. Shall I look for those too?`,
        why: `Employers post the same work under many names. Your search has ${readSearch(portals).titles.length} of them, and I would add ${words.length}.`,
        choices: [yes('Look for those too', { best: true }), no('Keep looking as now')], otherwise: 'I keep looking as I do now.',
        done: { yes: 'I look for them from the next search on. A job still has to score 4.0.', no: 'Nothing changes. You can add titles in Settings.' }, to: { words },
      }] : [];
    },
    async keep({ words }, { value }, root) {
      const portals = searchSettings(root);
      const added = value === 'yes' ? newNames(portals, root).words.filter((name) => words.includes(name)) : []; // without one they added themselves since I asked
      const [unskipped, skips] = [skippedOver(portals, added), newSkips(portals, added, root)];
      if (added.length) await changeTitles(root, (titles) => [...titles, ...added], { byHand: false, block: (skipped) => [...skipped.filter((word) => !unskipped.includes(word)), ...skips] });
      return { added, unskipped, skips };
    },
    async back(_, { added, unskipped, skips = [] }, root) {
      if (added.length) await changeTitles(root, (titles) => titles.filter((title) => !added.map(asTitle).includes(title)), { byHand: false, block: (skipped) => [...skipped.filter((word) => !skips.includes(word)), ...unskipped] });
    },
  },
  /** Days without one good new job. Looking wider is theirs to decide, and a job still has to score as high. */
  wider: {
    weight: 36,
    from({ jobs, applications, ready, root }) {
      const [day, look] = [localToday(), lastLook(root)];
      const quietFrom = plus(day, -QUIET);
      const dayOf = (at) => localToday(new Date(at));
      const good = jobs.filter((job) => /^(best|applied)$/.test(job.view) || (job.let_go && job.score >= WORTH_APPLYING));
      const began = readJson(path.join(root, 'data', 'first-meeting.json'))?.done ?? jobs.map((job) => job.foundAt).sort()[0];
      if (!look || daysFrom(dayOf(look.at), day) > 2 || !began || dayOf(began) > quietFrom || good.some((job) => dayOf(job.foundAt) > quietFrom)) return [];
      if (ready.length || jobs.some((job) => job.view === 'best' && !job.tracked) || applications.some((a) => /^(interview|offer)$/.test(a.stage))) return [];
      const portals = searchSettings(root);
      const want = { ...lookingFor(portals, root), limit: MORE };
      const [more, title] = [moreEmployers(want, portals, root), skippedTitle(portals, root)];
      const known = [title && `In the last two weeks I skipped ${title.posts} posts in your places for “${title.name}”, because your search does not have it.`, more && `I also know ${more} more companies that hire where you would work.`].filter(Boolean);
      return known.length ? [{
        id: 'wider', by: null, company: '', href: '/settings#where', what: 'Shall I search for more?', why: `I have found no new job with 4.0 or more for ${word(QUIET)} days. ${known.join(' ')}`,
        choices: [...(title ? [{ value: 'title', say: `Look for “${title.name}” too` }] : []), ...(more ? [{ value: 'companies', say: `Check ${more} more ${more === 1 ? 'company' : 'companies'}` }] : []), no('Keep looking as now')],
        otherwise: 'I keep looking as I do now.', done: { title: 'I look for it from the next search on. A job still has to score 4.0.', companies: 'I check them from the next search on. A job still has to score 4.0.', no: 'Nothing changes. You can add companies and titles in Settings.' }, to: { title: title?.word ?? null, want },
      }] : [];
    },
    async keep({ title, want }, { value }, root) {
      if (value === 'companies') return { added: [...new Set((await addEmployers(want, { root })).added.map(({ name }) => name))] };
      if (value === 'title') await changeTitles(root, (titles) => [...titles, title]);
      return { title: value === 'title' };
    },
    async back({ title }, { added, title: said }, root) {
      if (added) await (await import('./watching.mjs')).stopWatching(added, root);
      if (said) await changeTitles(root, (titles) => titles.filter((other) => other !== title));
    },
  },
  /** Many applications and almost no call. One thing to change, from what is in their own files, and once for each stretch of silence. */
  silence: {
    weight: 45,
    from({ applications, root }) {
      const day = localToday();
      if (openOffers(applications).length || meetsSoon(applications, day)) return [];
      const changed = lastChanges(root);
      if (applications.some((a) => /^rejected$/i.test(a.status) && daysFrom(changed.get(a.row), day) < LET_IT_BE)) return [];
      // The next stretch starts the day I last asked. One they still have to answer is about the stretch before it.
      const before = Object.values(load(root)).filter((entry) => entry.q?.kind === 'silence' && (entry.answer || daysFrom(entry.shown, day) >= RESTS_AFTER)).sort((a, b) => a.shown.localeCompare(b.shown));
      const last = before.at(-1);
      const silent = silentStretch(applications, root, last?.shown);
      const idea = silent && [newStart, otherTitle, someoneFirst].map((find) => find(silent, root)).find((found) => found && found.to.change !== last?.q.to.change);
      if (!idea) return [];
      const { say, ...rest } = idea;
      return [{
        id: `silence:${before.length + 1}`, by: null, company: '', href: '/you#working', ...rest, why: `${silent.some((a) => a.reached) ? 'One' : 'None'} of your last ${silent.length} applications led to a call or a test so far. That happens to many people. ${rest.why}`,
        choices: [yes(say, { best: true }), no('Keep it as it is')], otherwise: 'Nothing changes.', done: { yes: rest.done, no: `Nothing changes. I ask about this again only after ${silent.length} more go the same way.` },
      }];
    },
    async keep({ change, title }, { value, say }, root) {
      if (value !== 'yes') return {};
      if (change === 'start' && !await teach(root, { op: 'add', text: START }, { quote: say, said: say })) throw new Error('I could not save that. Try again in a moment.');
      if (change === 'title') await changeTitles(root, (titles) => [...titles, title]);
      return { yes: true }; // for a person to write to, the answer itself is what counts (writesFirst)
    },
    async back({ change, title }, { yes: said }, root) {
      if (said && change === 'start') await teach(root, { op: 'remove', oldLine: `- ${START}` }, { quote: START, said: 'Take that back' });
      if (said && change === 'title') await changeTitles(root, (titles) => titles.filter((other) => other !== title));
    },
  },
  /** The same kind of job, passed on again and again. */
  rule: {
    weight: 40,
    from: ({ jobs, root }) => [...limitsFound(root).filter(({ rule }) => !readNotes(readText(getProfilePath(root)), readText(YOU_FILES.notes(root))).rules.some((other) => plainRule(other) === plainRule(rule))).map(({ said, rule, jobs: those }) => ({
      id: `rule:${slug(rule)}`, by: null, company: '', href: '/jobs?view=passed', what: `You have said no to ${word(those.length)} jobs ${said}. Stop showing such jobs?`, why: `You told me why for ${few(those)}.`, quote: rule,
      choices: [yes('Yes, stop showing them', { best: true }), no('No, keep them')], otherwise: 'Nothing changes.', learned: true, done: { yes: 'I check every new post against it. It is one of your limits, under You.', no: 'I will not bring it up again.' }, to: { rule, company: null },
    })), ...passPatterns(jobs, new Set(reasonsToPass(root).flatMap(({ job }) => job.ids))).map(({ id, said, rule, company, passed, hides }) => ({
      id: `rule:${slug(id)}`, by: null, company: company ?? '', href: '/jobs?view=passed', what: `You have said no to ${word(passed.length)} jobs ${said}. Stop showing them?`,
      why: hides.length ? `Yes takes ${few(hides.map((job) => `${job.title} at ${job.company}`))} off your list.` : `Such as ${few(passed.map((job) => job.company))}. Nothing on your list now has it.`,
      choices: [yes('Yes, stop showing them', { best: true }), no('No, keep them')], otherwise: 'Nothing changes.', learned: true,
      done: { yes: company ? 'I skip them from now on. They are among your Companies to avoid, under You.' : 'I leave them out from now on. It is one of your limits, under You.', no: 'I will not bring it up again.' }, to: { rule, company: company ?? null },
    }))],
    async keep({ rule, company }, { value }, root) {
      if (value !== 'yes') return {};
      if (company) await avoidCompany(company, root);
      else setRules(root, (rules) => [...rules.filter((other) => other !== rule), rule]);
      return { yes: true };
    },
    async back({ rule, company }, { yes: said }, root) {
      if (!said) return;
      if (company) await stopAvoiding(company, root);
      else setRules(root, (rules) => rules.filter((other) => other !== rule));
    },
  },
  /** The same change to my words, again and again. */
  habit: {
    weight: 35,
    from: ({ root }) => habitsFound(root).map(({ seen, rule, examples }) => {
      const [{ company, before, after }] = examples;
      return {
        id: `habit:${slug(rule)}`, by: null, company: '', href: '/you', what: `${seen.trim().replace(/[.!?]*$/, '.')} Shall I do that from now on?`,
        why: `For ${company} you ${!before.trim() ? `added “${after}”` : after.trim() ? `changed “${before}” to “${after}”` : `took out “${before}”`}.`.replace(/([.!?]”)\.$/, '$1'), quote: rule,
        choices: [yes('Yes, write it that way', { best: true }), no('No, only there')], otherwise: 'I keep writing as I do.', learned: true, done: { yes: 'Every letter, answer and message follows it.', no: 'I will not bring it up again.' }, to: { rule, quote: after.trim() || seen },
      };
    }),
    async keep({ rule, quote }, { value, say }, root) {
      if (value === 'yes' && !await teach(root, { op: 'add', text: rule }, { quote, said: say })) throw new Error('I could not save that, because your rules changed in the meantime. Answer it again.');
      return { yes: value === 'yes' };
    },
    async back({ rule, quote }, { yes: said }, root) {
      if (said) await teach(root, { op: 'remove', oldLine: `- ${rule}` }, { quote, said: 'Take that back' });
    },
  },
  /** How they write, from a text of their own. `hear` counts before anything is saved, so the text itself is never kept. */
  voice: {
    weight: 37,
    from: ({ applications, root }) => (!justMet(root) && !ownVoice(root) && applications.some((a) => /^(ready|applied|interview|offer)$/.test(a.stage)) ? [{
      id: 'voice', by: null, company: '', href: '/you', what: 'Shall I learn how you write, from an email or a post you wrote yourself?', why: 'Then your letters sound like you. I keep how you write, such as how long your sentences are, and not the text.',
      choices: [{ value: 'text', say: 'Yes, from a text of mine', best: true, words: { label: 'Your email or post' } }, no('Skip this')], otherwise: 'I write plainly, in a style that is not your own.',
      done: { text: 'I write like this from now on. I did not keep your text.', no: 'I will not ask again.' }, to: {},
    }] : []),
    hear: (text) => (text.trim() ? waysOf(text).join(' ') : ''),
    keep(_, { words }, root) {
      if (!words) return {};
      const text = `# How I write\n\nCounted in a text of mine on ${longDate(localToday())}. ${words}\n`;
      writeWhole(voiceFile(root), [ownVoice(root).trimEnd(), text].filter(Boolean).join('\n\n'));
      return { text };
    },
    // What they have changed in that file since is theirs, and stays.
    back(_, { text }, root) {
      if (text) writeWhole(voiceFile(root), ownVoice(root).replace(text, ''));
    },
  },
  /** Only they were in the room. A no without a round behind it is not worth a question. */
  ended: {
    weight: 10,
    from: ({ applications, root }) => applications.filter((a) => a.status === 'Rejected' && (a.met || a.interview_on)).filter((a) => {
      const kit = seeKit(a.n, root);
      const no = theirNo(kit);
      const met = a.met || a.interview_on <= localToday(no ? new Date(no.at) : new Date()); // a no can come before the day they would have met
      return met && !kit?.offer && !kit?.outcome && !no?.ended?.reason && !(no && daysFrom(localToday(new Date(no.at)), localToday()) < LET_IT_BE);
    }).map((a) => ({
      id: `ended:${a.n}`, by: null, company: a.company, href: `/applications/${a.n}`, link: 'It was something else', what: `Do you know why ${a.company} said no?`, why: 'You met them. If we can practise it, we will.',
      choices: ["They did not say", 'How a round went', 'A skill I lack', 'Someone else fitted better'].filter((reason) => reasonsFor('Rejected').includes(reason)).map((value) => ({ value, say: value })),
      otherwise: 'I leave the reason blank.', done: 'We work on that when you practise.', to: { n: a.n, company: a.company },
    })),
    keep({ n, company }, { value }, root) {
      saveKit(n, { outcome: { reason: value, stage: stageReached(loadKit(n, root)), said: null, at: new Date().toISOString() } }, root);
      addWork({ kind: 'outcome', subject: n, label: `${company}: save how it ended` }, root);
    },
    back: ({ n }, _, root) => saveKit(n, { outcome: undefined }, root),
  },
  /** The one thing I ask for myself, and never on a day that has nothing else for them. Either answer ends it. */
  star: {
    weight: 1,
    from: ({ applications, quiet }) => (!quiet && applications.some((a) => /^(applied|interview|offer)$/.test(a.stage) && daysFrom(a.applied, localToday()) >= 1) ? [{
      id: 'star', by: null, company: '', href: STAR, what: 'Would you star Callback on GitHub?', why: 'A star is how the next person looking for work finds Callback. You press it yourself.',
      choices: [yes('Open the page on GitHub', { href: STAR, best: true }), no('No thanks')], otherwise: 'I do not ask again.', done: { yes: 'The Star button is at the top of that page. Thank you.', no: 'I will not ask again.' }, to: {},
    }] : []),
    keep: () => ({}),
    back: () => {},
  },
};

/** Half of those CVs or more start their newest job without a number, while a line under it has one. */
function newStart(silent, root) {
  const jobs = silent.map(({ n }) => seeKit(n, root)?.cv?.json).filter(Boolean).map((json) => readJson(path.join(root, json))?.experience?.find((job) => job.bullets?.length)?.bullets ?? []);
  const lower = jobs.filter(([first, ...rest]) => first && !hasFigure(first) && rest.some(hasFigure));
  return lower.length * 2 < silent.length || houseRules(root).includes(START) ? null : {
    what: 'Shall your CV start with a result from now on?', quote: lower[0].find(hasFigure), why: `On ${word(lower.length)} of those CVs, the first line under your newest job has no number, and this one stands further down.`,
    say: 'Start with a result', done: 'Every CV I write from now on starts your newest job with its strongest result.', to: { change: 'start' },
  };
}
/** The title my search passed over most often lately. One they said no to together with others is not offered again alone. */
function skippedTitle(portals, root) {
  const { q, answer } = load(root).names ?? {};
  return missedTitle(portals, root, plus(localToday(), -LATELY), answer?.value === 'no' ? q.to.words : []);
}
/** Posts my search passes over. Once I have asked whether to look wider, they have had their say on it. */
function otherTitle(_, root) {
  const title = load(root).wider ? null : skippedTitle(searchSettings(root), root);
  return title && {
    what: `Shall I also look for “${title.name}”?`, why: `In the last two weeks I skipped ${title.posts} posts in your places with that title, because your search does not have it.`,
    say: `Look for “${title.name}” too`, done: 'I look for it from the next search on. A job still has to score 4.0.', to: { change: 'title', title: title.word },
  };
}
/** Few of them had a note to a person beside the form. */
function someoneFirst(silent, root) {
  const [keyOf, asked] = [loadNameBook(root), placesAsked(root)];
  const wrote = silent.filter(({ n, company }) => asked.has(keyOf(company)) || seeKit(n, root)?.people?.found?.some((person) => person.message?.sent)).length;
  return wrote * 4 > silent.length || writesFirst(root) ? null : {
    what: 'Shall we write to someone there before you apply?', why: `I know of ${wrote ? `a note from you to a person for ${word(wrote)}` : 'no note from you to a person for any'} of them. A short one to the right person may help.`,
    say: 'Write to someone first', done: 'When an application is ready and I have found someone there, I name them before you apply.', to: { change: 'person' },
  };
}

/** Change the titles my search looks for, as Settings does. */
const changeTitles = async (root, edit, { block, ...how } = {}) => (await import('./watching.mjs')).changeList(root, (text) => {
  const doc = loadYaml(text);
  return changeSearch(text, { titles: edit(readSearch(doc).titles), ...(block && { block: block(doc.title_filter?.negative ?? []) }) }, how);
});

/** The button gives a form "None", and only here does it say why. */
const noticeSaid = (said) => (said === 'None' ? 'I have already left' : said);
/** The one saved answer: the resign-by day, the letters and the offer all go by it. Returns the one before it. */
function keepNotice(root, same, said) {
  const when = same === NOTICE ? startWhen(said) : null;
  if (when === null) return {};
  const { notice_period_days = '', start_from = '', left_company = '' } = readProfile(root).cover_letter ?? {};
  setProfile(root, 'cover_letter', startFields(noticeSaid(said), notice_period_days), said);
  return { before: { notice_period_days, start_from, left_company } };
}
/** Their history, unless it holds letters I could not read: those would be lost for good. */
const writeHistory = (file, text) => { if (!unreadable(text)) writeWhole(file, text); };
/** In the profile, in their history and on every CV that has not gone out, as the You page changes it. */
async function setLinkedIn(root, link) {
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
async function setDates(root, job, dates, was = '') {
  const [cv, approved] = [path.join(root, 'cv.md'), path.join(root, 'data', 'cv-approved.json')];
  writeHistory(cv, datedJob(readText(cv), job, dates, was));
  const json = readJson(approved);
  writeWhole(approved, JSON.stringify({ ...json, experience: json.experience.map((other) => (other.company === job.company && other.role === job.role && ((other.dates ?? '') === was || (goesOn(was) && goesOn(other.dates))) ? { ...other, dates } : other)) }, null, 1));
  await printAgain(root);
}
/** The job they left ends on the CV, written like its start, and its notice is no longer theirs to give. */
async function endJob(root, job, day, notice) {
  const from = job.dates.replace(/^\W*since\s+/i, '').split(/\s*[-–—]\s*/)[0];
  const month = /\p{L}{4,}/u.test(from) ? 'long' : /\p{L}/u.test(from) ? 'short' : undefined;
  const dates = `${from} - ${new Date(`${day}T00:00`).toLocaleDateString('en-US', { month, year: 'numeric' })}`;
  const { notice_period_days = '', start_from = '' } = readProfile(root).cover_letter ?? {};
  await setDates(root, job, dates, job.dates);
  setProfile(root, 'cover_letter', { notice_period_days: notice ?? '', start_from: '' });
  return { dates, before: { notice_period_days, start_from } };
}
/** One line of their history, in other words. The CV that every other one starts from follows, and one that is not sent goes on no form with the old words. False when the line is not there. `shown`: a screen lists what I am not sure of. */
async function changeLine(root, from, to, shown = false) {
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
function setClient(name, client, root) {
  const file = path.join(root, 'data', 'companies.json');
  const list = readJson(file) ?? [];
  const entry = list.find((company) => company.name === name);
  const before = entry.client;
  entry.client = client;
  writeWhole(file, JSON.stringify(list, null, 1));
  return before;
}

/** They are interviewed on this day or the next one. One that is over keeps its day. */
const meetsSoon = (applications, day) => applications.some((a) => !/^(?:hired|rejected|discarded|skip)$/i.test(a.status) && (a.interview_on === day || a.interview_on === plus(day, 1)));
/** Every question there is a reason to ask now, answered before or not. `quiet` is a day with nothing else for them. `held`: I wait for Claude, so no talk can begin. */
export function openQuestions({ applications, jobs, quiet = false, held = false }, root = getCallbackRoot(), day = localToday()) {
  const rests = signedFor(applications, root) !== null;
  const ready = rests ? [] : applications.filter((a) => a.stage === 'ready' && !a.after);
  const closes = (a) => jobs.find((job) => job.ids.includes(a.job_id))?.read?.closes_on ?? null;
  // Those two days are for the interview, and Today says to rest. The next CV can wait.
  const waits = (kind) => (BETTER.test(kind) && meetsSoon(applications, day)) || (kind === 'ten' && held);
  let bare;
  let all;
  /** What they told me, which is in every application. Three kinds of question look at it. */
  const told = () => (all ??= everythingTold(root));
  /** The lines of their CV without a result. Two kinds of question start from them. */
  const bareLines = () => (bare ??= thinLines(readText(path.join(root, 'cv.md')), told()));
  return Object.entries(KINDS).filter(([kind]) => (!rests || WHILE_RESTING.test(kind)) && !waits(kind)).flatMap(([kind, { from, weight }]) => from({ applications, ready, jobs, closes, root, quiet, told, bareLines }).map((q) => ({ kind, weight, now: false, words: null, ...q })));
}

const rested = (entry, day) => !entry.answer && !entry.gone && !entry.turn && daysFrom(entry.shown, day) >= restsAfter(entry.q?.id);

/** The ones to show today, most pressing first: what was asked already, anything that cannot wait, and at most one more. Of the doubts, one a day, the best job's, unless a job is about to close. */
export function choose(open, state, day) {
  const soon = (q) => Boolean(q.by) && daysFrom(day, q.by) <= SOON;
  const waiting = open.filter((q) => !state[q.id]?.answer);
  const asked = waiting.filter((q) => state[q.id] && daysFrom(state[q.id].shown, day) < restsAfter(q.id));
  const fresh = waiting.filter((q) => !state[q.id]);
  const order = (a, b) => soon(b) - soon(a) || b.now - a.now || b.weight - a.weight;
  const newToday = Object.values(state).some((entry) => entry.shown === day && !entry.now);
  // The talk itself is no reason to wait a week before I offer to finish it. And a line that does not say what they did makes every CV weak, so it waits for no other kind.
  const betterLately = (q) => Object.values(state).some((entry) => BETTER.test(entry.q?.kind) && daysFrom(entry.shown, day) < BETTER_EVERY && !(q.kind === 'ten' && entry.turn) && (q.kind !== 'unsaid' || entry.q.kind === 'unsaid'));
  const doubt = Object.values(state).some((entry) => entry.q?.kind === 'doubt' && entry.shown === day) ? null : fresh.find((q) => q.kind === 'doubt' && q.now);
  const urgent = (q) => soon(q) || (q.kind === 'doubt' ? q === doubt : q.now);
  const [next] = newToday ? [] : fresh.filter((q) => !urgent(q) && !(q.kind === 'doubt' && q.now) && !(BETTER.test(q.kind) && betterLately(q))).sort(order);
  const all = [...asked, ...fresh.filter(urgent), ...(next ? [next] : [])].sort(order);
  const lines = [...asked, ...(next?.kind === 'unsaid' ? fresh : [])].filter(({ kind }) => kind === 'unsaid');
  const at = all.findIndex(({ kind }) => kind === 'unsaid');
  return all.flatMap((q, i) => (q.kind !== 'unsaid' ? [q] : i === at ? [asOne(lines)] : [])).slice(0, MOST);
}

/** What the screen needs: everything but where the answer goes. */
const plainQuestion = ({ to, weight, now, by, ...q }) => ({ ...q, ...(q.learned && { rule: to.rule }) });

/**
 * The questions for Today. Showing one is what starts its week, and `resting` are those whose week is over.
 * One whose reason has gone is marked, not forgotten: if the reason comes back, the question is not new to them.
 */
export function questionsNow(input, root = getCallbackRoot(), day = localToday()) {
  const open = openQuestions(input, root, day);
  return whileShowing(root, (state) => {
    for (const [id, entry] of Object.entries(state)) if (!entry.answer) entry.gone = !open.some((q) => q.id === id);
    const waiting = choose(open, state, day).map((q) => {
      for (const one of q.lines ?? [q]) state[one.id] = { ...state[one.id], q: one, now: one.now, shown: state[one.id]?.shown ?? day };
      return { ...plainQuestion(q), ...(q.lines && { lines: q.lines.map(plainQuestion) }) };
    });
    return { waiting, resting: Object.values(state).filter((entry) => rested(entry, day)).map((entry) => ({ ...shown(entry), shown: entry.shown })) };
  });
}

/** What I put on one unsent CV in new words and they have not answered for yet, to be answered beside that CV, also while something else about the job is in doubt. @returns {{ line: string, id: string }[]} */
export function linesToAsk(application, root = getCallbackRoot(), day = localToday()) {
  const open = KINDS.line.from({ applications: [], ready: NOT_SENT.test(application.stage) && !application.after ? [{ ...application, doubt: false }] : [], closes: () => null, root });
  return open.length ? whileShowing(root, (state) => open.filter((q) => !state[q.id]?.answer).map((q) => {
    state[q.id] = { q: { kind: 'line', weight: KINDS.line.weight, words: null, ...q }, now: true, shown: day, ...state[q.id] };
    return { line: q.to.line, id: q.id };
  })) : [];
}

/** The first of these that they have not answered, as a page shows it, or null. */
const firstOpen = (asked, root, day) => (asked.length ? whileShowing(root, (state) => {
  const q = asked.find(({ id }) => !state[id]?.answer);
  if (!q) return null;
  state[q.id] = { now: true, shown: day, ...state[q.id], q };
  return plainQuestion(q);
}) : null);

/** The question the study of one job has for them, for that job's own page. Null when there is none, or they have answered it. */
export const studyQuestion = (application, root = getCallbackRoot(), day = localToday()) => firstOpen(studyAsks(application, root), root, day);

/** The one question for the page of an application. A job that has ended goes first, for as long as this CV can still go out with the wrong date. */
export const applicationQuestion = (application, root = getCallbackRoot(), day = localToday()) => firstOpen([
  ...(NOT_SENT.test(application.stage) && !application.after ? KINDS.left.from({ root }).map((q) => ({ kind: 'left', weight: KINDS.left.weight, ...q })) : []), ...studyAsks(application, root),
], root, day);

/** The screen shows curly quotes, and a form's own option may have straight ones. */
const straight = (text) => String(text).replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

const notTooLong = (words) => { const long = tooLong(words); if (long) throw new Error(long); };

/** What they pressed or wrote, as it is kept. */
export function answerTo(q, { value, words = '' }) {
  notTooLong(words);
  const said = KINDS[q.kind].hear?.(String(words)) ?? String(words).replace(/\s+/g, ' ').trim();
  const choice = q.choices.find((other) => straight(other.value) === straight(value));
  const typed = !choice && q.words && said;
  if (typed && q.words.type === 'date' && !isDay(said)) throw new Error('Give the day.');
  if (typed && q.to.same === NOTICE && noSuchDay(said)) throw new Error(noSuchDay(said));
  if (!typed && (!choice || (choice.words && !said))) throw new Error(q.words || choice?.words ? 'Write something first.' : 'Pick one of the answers.');
  return { value: typed ? said : choice.value, say: !typed ? choice.say : q.words.type === 'date' ? dayWords(said) : said, words: choice?.words ? said : '', at: new Date().toISOString() };
}

/** Keep an answer, and put it to use. Giving another one first takes the old one back. */
export async function answerQuestion(id, given, root = getCallbackRoot()) {
  const entry = load(root)[id];
  if (!entry) throw new Error('That question is no longer open.');
  const { q } = entry;
  const answer = answerTo(q, given);
  // Used first, then kept: if Callback stops in between, the question is open and is asked again. The other way round, an answer would stand that nothing goes by.
  const use = async (now) => {
    const undo = await KINDS[q.kind].keep(q.to, now, root);
    change(root, (state) => { state[id] = { ...state[id], q, answer: now, undo: undo ?? {} }; });
  };
  await takeBack(id, root);
  try {
    await use(answer);
  } catch (err) {
    if (entry.answer) await use(entry.answer).catch((again) => console.error(id, again)); // the one they gave before holds again. If that fails too, the question is open.
    throw err;
  }
  return shown(load(root)[id]);
}

/** Take an answer back, with what it changed. The question is open again. */
export async function takeBack(id, root = getCallbackRoot()) {
  const { q, answer, undo } = load(root)[id] ?? {};
  if (!answer) return false;
  await KINDS[q.kind].back(q.to, undo, root);
  change(root, (state) => { state[id] = { ...state[id], answer: null, undo: null }; });
  return true;
}

/** Changed where it stands: on the job it is about, in its own place under You, or in Settings. */
const ON_THE_JOB = /^(sent|doubt|stranger|when|asked|friend|ended|which|settle|sooner|others|visa|permit|morning|ten|leader|dream)$/;
/** Is what they said yes to still in force? They can also change a limit or a way of writing by hand. */
const holds = ({ kind, to }, root) => (kind === 'habit' ? voice(root).includes(to.rule) : to.company ? readText(path.join(root, 'data', 'blacklist.md')).split('\n').some((line) => line.startsWith('|') && line.includes(to.company)) : readNotes(readText(getProfilePath(root)), readText(YOU_FILES.notes(root))).rules.includes(to.rule));

/** Their notice and their link stand further up on that page too. Once changed there, what they told me before holds no more. */
function inForce({ q, answer }, root) {
  const { cover_letter: letter, candidate } = readProfile(root);
  if (q.kind === 'linkedin') return (candidate?.linkedin || '') === (answer.value === 'no' ? '' : tidyLink(answer.value, 'linkedin'));
  if (q.to?.same !== NOTICE || startWhen(answer.value) === null) return true;
  const { notice_period_days, start_from } = startFields(noticeSaid(answer.value), letter?.notice_period_days);
  return (letter?.notice_period_days ?? '') === notice_period_days && (letter?.start_from ?? '') === start_from;
}

/** With what they wrote in the box, so that they can change a word of it without writing all of it again. */
export const shown = ({ q, answer }) => ({ ...plainQuestion(q), ...(q.words && answer?.value === answer?.say && answer && { words: { ...q.words, value: answer.value } }), answer: answer && { ...answer, done: typeof q.done === 'string' ? q.done : q.done[answer.value] ?? q.done.other ?? '' } });

/** What they told me and what I learned from what they do, newest first, and what I stopped asking. */
export function told(root = getCallbackRoot(), day = localToday()) {
  const entries = Object.values(load(root)).filter(({ q, answer }) => !ON_THE_JOB.test(q.kind) && !(q.learned && answer?.value === 'yes' && !holds(q, root)));
  const answered = entries.filter((entry) => entry.answer && inForce(entry, root)).sort((a, b) => b.answer.at.localeCompare(a.answer.at)).map(shown);
  return {
    learned: answered.filter((q) => q.learned && q.answer.value === 'yes'), answers: answered.filter((q) => !q.learned || q.answer.value !== 'yes'),
    unanswered: entries.filter((entry) => rested(entry, day)).map(shown),
  };
}

/** They answered on the form itself. It is kept like any other answer, so it has a day and can be changed under You. */
export function toldOnForm({ question, options = [], company, answer }, root = getCallbackRoot(), day = localToday()) {
  if (!answer || !isFact({ question, needs_you: true })) return;
  const q = { kind: 'fact', ...factQuestion({ same: sameQuestion(question), question, options, company }), why: `You put it on the form for ${company}.` };
  const kept = keepNotice(root, q.to.same, answer);
  // The form saves while they type, so what was there before the first save is what comes back.
  change(root, (state) => { const undo = { ...kept, ...state[q.id]?.undo, value: answer }; state[q.id] = { shown: day, now: true, ...state[q.id], q, answer: { value: answer, say: answer, words: '', at: new Date().toISOString() }, undo }; });
}

/** What they said when we met, which is in their files already. From here on it is an answer like any other, to change or take back. @param {{ ask: string, words: string }[]} said */
export const keepMeeting = (said, root = getCallbackRoot(), day = localToday()) => change(root, (state) => {
  const at = new Date().toISOString();
  for (const [i, { ask, words }] of said.entries()) {
    const again = said.slice(0, i).filter((one) => one.ask === ask).length; // two answers to one question are two things they said
    const nth = again ? ` ${again + 1}` : '';
    const q = {
      kind: 'met', id: `met:${slug(ask + nth)}`, by: null, company: '', href: '/you', what: ask, why: 'I asked when we met.', choices: [], words: { label: 'Your answer', type: 'text' },
      otherwise: 'I go by the rest of what you told me.', done: 'I go by this now.', to: { gone: `[taken back${nth}: ${ask}]` },
    };
    state[q.id] ??= { shown: day, q, answer: { value: words, say: words, words: '', at }, undo: { said: words } };
  }
});

/** The lines that did not say what they did, which I showed them when we met. I asked, so Today does not ask again: one without an answer waits under You. @param {{ q: object, answer: object | null, undo: object | null }[]} lines */
export const keepLines = (lines, root = getCallbackRoot(), day = localToday()) => change(root, (state) => {
  for (const { q, answer, undo } of lines) state[q.id] ??= { shown: answer ? day : plus(day, -RESTS_AFTER), q, answer, undo };
});

/** The lines I proposed and they took the tick from. Each is a no like any other, to change or take back under You. @param {string[]} lines as I proposed them */
export async function leaveOut(lines, root = getCallbackRoot(), day = localToday()) {
  for (const proposed of lines) {
    const line = proposed.replaceAll('**', '').replace(/^[-*•]\s+/gm, '').replace(/\s+/g, ' ').trim();
    const q = {
      kind: 'out', id: `out:${slug(line)}`, by: null, company: '', href: '/you', quote: line, what: 'May an employer read this?', why: 'I proposed it for your CV, and you left it out.', choices: [yes('Yes, use it'), no('No, leave it out')], words: null,
      otherwise: 'I leave it out.', done: { yes: 'I use it where a job asks for it.', no: 'It stays in your history, and I leave it out of every CV, letter and form I write.' }, to: { line },
    };
    change(root, (state) => { state[q.id] = { shown: day, ...state[q.id], q }; });
    await answerQuestion(q.id, { value: 'no' }, root);
  }
}

/** "I have done this", said beside a need or a doubt about one CV. It is kept like any other answer, and that CV is written again with it. */
export async function tellOnCv({ n, need = null, doubt = null, words }, root = getCallbackRoot(), day = localToday()) {
  notTooLong(words); // before anything is changed
  const { stage } = loadApplications(root).find((a) => a.n === String(Number(n))) ?? {};
  const { cv, company } = loadKit(n, root) ?? {};
  if (!NOT_SENT.test(stage) || !cv) throw new Error('This application is no longer waiting to be sent, so its CV stays as it is.');
  const ask = need && cv.asks.find((entry) => !entry.line && straight(entry.need) === straight(need));
  const found = doubt && cv.review?.doubts.find((entry) => entry.needs_fact && straight(entry.doubt) === straight(doubt));
  if (!ask && !found) throw new Error('This CV has changed since you opened the page. Look at the new one first.');
  // What the employer wrote is not a fact about them, so of a need only the one skill it names goes before their words.
  const skills = ask ? [...extractSkills(ask.need)] : [];
  const settled = found?.quote && !cv.new_wording?.some((line) => flat(line).includes(flat(found.quote)));
  const about = ask ? ask.need : found.doubt;
  const q = {
    kind: 'proof', id: `proof:${Number(n)}-${slug(about)}`, company, href: `/applications/${Number(n)}#cv`, what: ask ? 'What have you done with this?' : 'What answers this doubt?', quote: about, why: `You told me beside your CV for ${company}.`,
    choices: [], words: { label: 'What you did, where, and what changed because of it', type: 'text' }, otherwise: 'I leave it out.', done: 'It is in your history now, and I use it whenever I write for you.', to: { n: Number(n), about, start: skills.length === 1 ? skills[0] : settled ? found.quote : null },
  };
  // They may have said they had not done it, the day I asked.
  for (const skill of skills) if ((skill === q.to.start || extractSkills(words).has(skill)) && load(root)[`skill:${slug(skill)}`]?.answer?.value === 'no') await takeBack(`skill:${slug(skill)}`, root);
  change(root, (state) => { state[q.id] = { shown: day, ...state[q.id], q }; });
  return answerQuestion(q.id, { value: 'typed', words }, root);
}

/** A fact they add beside a line of a CV that is open. It is kept as what I would have asked about that line, so they can change it or take it back there. */
export async function tellOfLine({ line, of, words }, root = getCallbackRoot(), day = localToday()) {
  notTooLong(words);
  const q = { kind: 'result', ...resultQuestion(theirLine(line, root) ?? of, 'changed') };
  const { value, words: before } = load(root)[q.id]?.answer ?? {};
  change(root, (state) => { state[q.id] = { shown: day, ...state[q.id], q }; });
  const [had, said] = [value === 'yes' ? before : '', words.trim()];
  return answerQuestion(q.id, { value: 'yes', words: had.includes(said) ? had : [had, said].filter(Boolean).join(' ') }, root); // a second try sends the same words again
}
/** The line of theirs that one on a CV is about, or undefined. The one on the page may be a line that nothing proves, and a fact written behind it would put it into their history. */
function theirLine(line, root) {
  const { experience = [] } = approvedCv(root) ?? {};
  const own = [...historyLines(history(root)).filter((one) => /^[-*]\s/.test(one)), ...experience.flatMap((job) => job.bullets)].map((one) => one.replace(/^[-*]\s+/, '').replaceAll('**', ''));
  const [near] = own.map((text) => ({ text, score: flat(text) === flat(line) ? Infinity : sharedWords(line, text) })).sort((a, b) => b.score - a.score);
  return near?.score >= 3 ? near.text : undefined;
}

/** They put a line right on their own CV, and say that it is true. `start`: the sign before it in their history. A line put right twice is one answer. */
export async function putRight({ start, was, now }, root = getCallbackRoot(), day = localToday()) {
  const state = load(root);
  const again = Object.values(state).find(({ q, answer, undo }) => q?.kind === 'right' && answer && undo.line === `${start}${was}`);
  const first = again?.q.to.was ?? was;
  const q = {
    kind: 'right', id: again?.q.id ?? `right:${slug(first)}`, company: '', href: '/you/cv', what: `Your CV said “${first.replaceAll('**', '')}”. What is true?`, why: 'You put it right on your CV.',
    choices: [], words: { label: 'What is true?', type: 'text' }, otherwise: 'It stays as it is.', done: 'It is in your history now, and I use it whenever I write for you.', to: { start, was: first, now },
  };
  if (again) await takeBack(q.id, root);
  if (now === first) return;
  change(root, (all) => { all[q.id] = { shown: day, ...all[q.id], q }; });
  return answerQuestion(q.id, { value: 'typed', words: now.replaceAll('**', '') }, root);
}
