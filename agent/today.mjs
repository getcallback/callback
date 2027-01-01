/** What the Today screen says: the one next step, the questions, then what is new. Or, on most days, that nothing needs them. */
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { LATE_TEST, answerWords, atWords, chosen, clock, offerWait, passedWords } from '../web/src/lib/applications.mjs';
import { readyWords } from '../web/src/lib/interviews/words.mjs';
import { aboutCheck, beforeNotice } from '../web/src/lib/offers.mjs';
import { isPaused, whenBack } from '../web/src/lib/when-back.mjs';
import { worthSaying } from '../web/src/lib/work-result.mjs';
import { isDay, longDate } from '../web/src/lib/you/start.mjs';
import { closestOf, DO_TEST, FIRST, KEEP_PROMISE, lapsed, longPast, nextStep, openOffers, stillAhead, wentQuiet, WRITE as BUTTON } from './applications.mjs';
import { OLD_AFTER_DAYS } from './trust.mjs';
import { lastCopy, weeklyCopies } from './backup.mjs';
import { friendStep, shortName } from './circle.mjs';
import { OUT } from './claude.mjs';
import { sameCompany } from './companies.mjs';
import { fullWords } from './full-words.mjs';
import { exerciseNow, halfDone, listSessions } from './interview.mjs';
import { isUnsaved, readJson, writeWhole } from './kits.mjs';
import { newsOfVersion } from './newest.mjs';
import { readProfile } from './person.mjs';
import { NAUKRI_ACTIVE, naukriSince } from './profiles.mjs';
import { questionsNow, RESTS_AFTER } from './questions.mjs';
import { CLOSE_DAYS, WORTH_APPLYING } from './score.mjs';
import { leavesAnyway, settling, signedFor } from './settle.mjs';
import { permitDay, permitPace } from './sponsor.mjs';
import { daysFrom, dayWords, plus } from './timeline.mjs';
import { aboutFiles, aboutGone, aboutRows, putAside, rowsGone, rowsLeftOut } from './unread.mjs';
import { atWork, listWork } from './work.mjs';

const ON_SCREEN = 3;
/** This many days after a job was first shown here, and nobody applied, it has had its turn. It stays on Jobs. */
const JOB_STANDS = 7;
/** On an empty day, jobs that come close are shown, and none further below the line than this. */
const NEARLY = 3.7;

/** New to them: I found it in the last day. The Jobs page counts it the same way (job-row.ts). */
const isNew = (job, now) => now - Date.parse(job.foundAt) < 86_400_000;
/** Real, read, broken by none of their rules, and a little under the line for one reason. */
export const comesClose = (job) => job.view === 'weak' && job.score >= NEARLY && job.score < WORTH_APPLYING && !job.tracked && !job.stretch && !job.quality?.aside && job.trust.verdict === 'verified' && Boolean(job.read?.top_worry) && !job.read.dealbreakers?.length;
/** A short list says more with one job from each company. */
const onePerCompany = (jobs) => [...Map.groupBy(jobs, (job) => job.company).values()].map(([job]) => job);
/** What a row says under the company. With two applications there, it also says which one. */
const which = (a, about) => (a.here > 1 && about !== a.title ? `${about}, for ${a.title}` : about);
/** "?" stands for an employer that the post does not name. `day`: the day it is for, "now" when somebody waits for it and no day is set, and null when it can wait until they have time. */
const step = (kind, title, why, button, href, company = '', about = '', closing = null, day = null) => ({ kind, title: title.replace(/^\?(?=[ '])/, 'The company').replace(/ \?(?=[ .?']|$)/g, ' the company'), why, button, href, company, about, closing, day });

/** What to say about each message whose day has come: before I have written it, once I have, and in the list. */
const WRITE = {
  reply: (a) => (a.called || a.ask_letter ? [a.ask_letter ? `Ask ${a.company} for the offer in writing.` : `Confirm what you agreed with ${a.company}.`, `Your note to ${a.company} is ready.`, a.title] : [`${a.company} replied.`, `Your reply to ${a.company} is ready.`, a.title]), follow_up: (a) => [`Follow up with ${a.company}.`, `Your follow-up to ${a.company} is ready.`, a.title],
  thank_you: (a) => [`Thank ${a.company} for the interview.`, `Your thank-you to ${a.company} is ready.`, `You met on ${dayWords(a.due)}`], new_time: (a) => [`Ask ${a.company} for a new time.`, `Your note to ${a.company} is ready.`, 'They did not come to the interview'], chase: (a) => [`Ask ${a.company} for news.`, `Your note to ${a.company} is ready.`, 'Asking for news'],
  withdraw: (a) => [/^hired$/i.test(a.status) ? `Tell ${a.company} that you will not start there.` : a.stage === 'offer' && a.waits?.on !== 'them' ? `${a.company} still waits for your answer.` : `Tell ${a.company} you are no longer applying.`, `Your note to ${a.company} is ready.`, a.staying ? 'You are staying where you are' : 'You took another job'],
  sooner: (a) => [`Ask ${a.company} to answer faster.`, `Your note to ${a.company} is ready.`, 'Asking them to answer faster'],
};
const LOOKING = 'I am still looking. ';
const UNSAVED = 'What they wrote last is not saved yet. Read it first, because it can change the time.';
/** Once they have signed, while they take a break, and while I get their first application ready, only what another person is waiting for still counts. */
const STILL_COUNTS = /^(offer|wrote|test|reply|thank-you|new-time|interview|withdraw)$/;
/** Claude is away: the plan is used up, or it is signed out. While I only leave the rest of the plan to them, I still do what they ask. */
const waitsForClaude = (work) => work.some(({ status, error }) => status === 'waiting' && !isPaused(error));
/** This many notes that only ask for news are one thing to do, not a list to catch up on. */
const TOGETHER = 3;
const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const count = (n, one, many = `${one}s`) => `${NUMBERS[n] ?? n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
/** Where they change what I look for. */
const WANT = '/you#want';
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
const and = new Intl.ListFormat('en', { type: 'conjunction' });

/** What they promised this company and have not done, while somebody may still wait for it. */
const stillPromised = (a, day) => (a.promised ?? []).filter((one) => !longPast(one.by, day));
/** The notes that only ask for news, on or after their day. While the company waits for something of theirs, that goes first. */
export const newsDue = (applications, day = localToday()) => applications.filter((a) => a.due && !a.wrote && !a.owes && !FIRST.test(a.message.purpose) && !lapsed(a, day) && !stillPromised(a, day).length);

/** Who has their application on a day when nothing needs them, so the day off is a real one. The same ones as under "Waiting for them" on Applications. */
function underway(applications, day) {
  const out = applications.filter((a) => /^(applied|interview)$/.test(a.stage) && !a.yours && !wentQuiet(a, day));
  const names = [...new Set(out.map((a) => a.company))];
  const next = out.filter((a) => a.message?.on > day).sort((a, b) => a.message.on.localeCompare(b.message.on))[0];
  const turn = names.length ? `${names.length > 3 ? `${names.length} companies` : and.format(names)} ${names.length === 1 ? 'has' : 'have'} your application, and it is their turn. ` : '';
  return { turn, all: turn + (next ? `If ${next.company} does not answer, we write again on ${dayWords(next.message.on)}. ` : '') };
}

/** What to say about the people who know their work: whom to write to next, one at a time. `out`: who has their application, on a day with nothing else. */
function aboutFriend({ is, person }, out) {
  if (is === 'name') return step('friend', 'Name a few people who have seen your work.', `${out}Of the people somebody referred, 40% got an interview, and of those who applied by themselves, 3%. I write each person a short note, and you send it.`, 'Name them', '/you#people', 'People who have seen your work', 'Name two or three to write to');
  const { name, through, how, draft } = person;
  if (is === 'write') return step('friend', `Write to ${name}.`, `${out}${how ? 'They have seen your work' : `${through} gave you their name`}, and you do not need a job in mind to ask them one small thing. I write the note, and you send it.`, 'Write to them', '/you#people', name, how ? 'They have seen your work' : `${through} gave you their name`);
  return step('friend', `Your ${draft.reminder ? 'reminder' : draft.step === 'look' ? 'note' : 'answer'} to ${shortName(name)} is ready.`, `${out}Read it, and send it yourself when it sounds like you.`, 'Read it and send it', '/you#people', name, draft.reminder ? 'One short reminder' : draft.step === 'look' ? 'A note to somebody who can help' : 'Your answer to what they said');
}

/** The last day to apply is today or tomorrow. */
export const lastCall = ({ closing }) => /^Closes (today|tomorrow)$/.test(closing ?? '');

/** "7 am tomorrow", or today when it is not that late yet. */
const nextLook = (looks, now) => `${clock(looks)} ${new Date(now).toTimeString().slice(0, 5) < looks ? 'today' : 'tomorrow'}`;

/**
 * One step for each application, so no company is listed twice for the same job. One I doubt is a question, and questions.mjs asks it.
 * @param {{ applications: object[], jobs: object[], looks?: string | null, now?: number, work?: object[] }} input `applications` from applicationsNow, `jobs` with their `view`, `looks`: the hour I look for jobs each day, or null when I do not, `daily`: whether this computer can do that, `work`: my own queue, `start`: the job I said I would start with, `practising`: the id of the practice they stopped partway, by application, `unanswered`: the practices that have a question and no answer yet, `practised`: the applications they finished one for today, `stood`: the jobs that have had their week here, `friend`: what friendNow found, `held`: I can write nothing now
 */
export function today({ applications, jobs, looks = null, daily = true, now = Date.now(), work = [], start = null, practising = new Map(), unanswered = new Set(), practised = new Set(), stood = new Set(), friend = null, leaves = null, held = waitsForClaude(work) }) {
  const first = work.find((item) => item.kind === 'first');
  const underWay = (item) => /^(queued|running|waiting)$/.test(item?.status);
  const preparing = !underWay(first) ? null : first.status === 'waiting' ? step('first', 'Your first application waits for Claude.', `${first.error} I start on it by myself ${whenBack(first.error)}.`, 'See how it is going', '/start') : step('first', 'I am getting your first application ready.', 'It takes five to ten minutes, sometimes longer. Leave the computer on, and it will be here.', 'See how it is going', '/start');
  const mine = new Set(work.filter((item) => item.kind === 'prepare' && underWay(item)).map((item) => item.subject));
  const steps = [];
  const day = localToday(new Date(now));
  const tomorrow = plus(day, 1);
  const when = (on) => ({ [day]: 'today', [tomorrow]: 'tomorrow' })[on] ?? `on ${dayWords(on)}`;
  /** What somebody waits for is for today when it has no day of its own, or when that has gone. */
  const waited = (...days) => days.filter((on) => on >= day).sort()[0] ?? 'now';
  const meets = (a) => `${when(a.interview_on)}${a.interview_at ? ` at ${atWords(a.interview_at, a.interview_there)}` : ''}`;
  const at = (stage) => applications.filter((entry) => entry.stage === stage);
  const offers = at('offer').filter((entry) => !/hired/i.test(entry.status) && !entry.wrote && !entry.due && !(entry.spoken && entry.owes) && !entry.scam && !(entry.signed_with && entry.keeps) && !(longPast(entry.answer_by, day) && !(entry.interview_on >= day)));
  /** Under its day, so without it. */
  const hourOf = (a) => `Interview${a.interview_at ? ` at ${atWords(a.interview_at, a.interview_there)}` : ''}`;
  /** What was sent about an offer, once it is the company's turn. It has nothing for them to do until its last day, so it goes under what does. */
  const answered = (a) => (a.offer || a.spoken ? offerWait(a, new Date(now)) : null);
  // The day is in the title, so an offer I spoke of before is spoken of again when its day comes.
  const wants = (a) => (/^to(day|morrow)$/.test(when(a.answer_by)) && !(answered(a) && a.waits.time && when(a.answer_by) === 'tomorrow') ? `${a.company} wants your answer ${when(a.answer_by)}.` : null);
  /** The last day for their answer, unless the title says it already and no hour was named. */
  const hearBy = (a, says) => (wants(a) && !a.answer_at ? '' : ` ${says} ${answerWords(a, new Date(now))}.`);
  // At an offer a talk has no step of its own, so its day goes into the one about the offer.
  const talks = (a) => (a.stage === 'offer' && /^to(day|morrow)$/.test(when(a.interview_on)) && !(when(a.interview_on) === 'today' && a.interview_at < new Date(now).toTimeString().slice(0, 5)) ? `You talk to ${a.company} ${meets(a)}.` : null);
  const also = (a) => (wants(a) && talks(a) ? `${talks(a)} ` : '');
  // An interview today or tomorrow cannot wait. An offer can, unless I have not read it, they want the answer by then or its test is due soon.
  const hurries = (a) => !(a.offer || answered(a)) || Boolean(wants(a) || a.test?.soon);
  const offer = (a) => {
    const by = a.answer_by;
    const open = by >= day;
    const title = wants(a) ?? talks(a);
    const phone = a.offer?.phone;
    const button = a.next === DO_TEST ? nextStep({ ...a, test: null, offered: Boolean(a.offer), new_letter: Boolean(a.offer?.phone) && !a.offer.phone.asked }) : a.next; // the test has a step of its own
    const opens = talks(a) && !wants(a) ? 'They made you an offer. ' : also(a);
    if (answered(a)) return step('offer', title ?? `You are waiting for ${a.company}.`, `${opens}${answered(a)}${a.offer ? '' : ' When it comes in writing, paste it in.'}`, a.offer ? 'See the offer' : 'Paste the offer', `/applications/${a.n}#offer`, a.company, which(a, wants(a) ? 'Your answer to their offer' : open ? `They want your answer. ${a.waits.since}` : a.waits.since), null, open ? by : null);
    return step('offer', title ?? `${a.company} made you an offer.`, button === 'Paste the offer' ? `${opens}Paste it in. I will explain it in plain words and tell you what is missing.` : `${opens}${phone ? 'What they said on the phone is not in their letter yet, so ask for a new one before you say yes.' : a.offer ? 'I read it. See what is missing before you answer.' : 'I am going through it now.'}${open ? hearBy(a, 'They want to hear by') : by ? ` They wanted to hear by ${dayWords(by)}, so ask if it still stands.` : ''}`, button, `/applications/${a.n}#offer`, a.company, which(a, open ? `Your answer to their offer${a.answer_at ? `, by ${clock(a.answer_at)} their time` : ''}` : by ? `They wanted your answer by ${dayWords(by)}` : a.title), null, waited(by, talks(a) && a.interview_on));
  };
  const whenDue = ({ hours_left: hours, due }) => (hours < 0 ? due : `due ${due}`);
  /** Under its day, so without it. */
  const hourDue = (test) => whenDue({ ...test, due: test.due?.replace(/(?:today|on .+) at /, 'at ') });
  const doTest = (a) => step('test', a.test.hours_left === null ? `${a.company} sent you a test.` : `${a.company}'s test is ${whenDue(a.test)}.`, (a.wrote ? UNSAVED : a.test.hours_left < 0 ? LATE_TEST : a.test.what) ?? "Paste what they sent. I will find the deadline and plan it with you.", a.wrote ? a.next : DO_TEST, `/applications/${a.n}#${a.stage === 'offer' ? 'test' : 'next'}`, a.company, which(a, a.test.hours_left === null ? 'A test to do' : `Test ${hourDue(a.test)}`), null, waited(a.test.on));
  // A test that came after the offer stands beside it, what is due first comes first.
  const withTest = (a) => (!a.test ? [offer(a)] : a.test.later ? [offer(a), doTest(a)] : [doTest(a), offer(a)]);
  steps.push(...offers.filter(hurries).flatMap(withTest));
  const settled = applications.filter((entry) => !entry.wrote);
  const wrote = applications.filter((entry) => entry.wrote).map((a) => ({ ...(a.stranger && { asked: `stranger:${a.stranger}` }), ...step('wrote', wants(a) ?? talks(a) ?? (a.stranger ? `Somebody says no in the name of ${a.company}.` : a.called ? `You talked with ${a.company}.` : `${a.company} wrote to you.`), a.clash ? `The time they ask for overlaps with ${a.clash.company}. See it before you reply.` : a.against ? 'Something in it goes against what you told me. See it before you reply.' : a.passed ? passedWords(a.passed, new Date(now)) : a.stranger ? 'I do not know the address it came from. Tell me whether it is from them.' : `${also(a)}${a.called ? 'I have read your notes. See what I made of them, then save it.' : 'I have read it. See what it means, then save it.'}${a.answer_by >= day ? hearBy(a, 'They want your answer to the offer by') : ''}`, a.next, `/applications/${a.n}#next`, a.company, a.title, null, wants(a) || talks(a) ? day : 'now') }));
  // What they wrote since hides no test that is due by tomorrow.
  const tests = applications.filter((entry) => entry.test && (!entry.wrote || entry.test.soon) && !longPast(entry.test.on, day) && !offers.includes(entry)).sort((x, y) => (x.test.hours_left ?? Infinity) - (y.test.hours_left ?? Infinity));
  const write = (a) => {
    const [unwritten, written, about] = WRITE[a.message.purpose](a);
    // The title says already who waits for whom, and nobody waits for a thank-you, or for a note about a talk they did not come to.
    const waits = /^(thank_you|new_time)$/.test(a.message.purpose) ? null : a.stage !== 'offer' && a.waits?.on === 'you' ? a.waits.line : a.waits?.since && `${a.waits.since}.`; // before a talk nobody waits, and its day says more
    const twice = [waits, a.message.why].every((words) => words?.startsWith('They said they would write by '));
    return { ...step(a.message.purpose.replace('_', '-'), a.drafted ? written : unwritten, [!twice && waits, a.message.why].filter(Boolean).join(' '), a.drafted ? 'Read your message and send it' : [DO_TEST, KEEP_PROMISE].includes(a.next) ? BUTTON[a.message.purpose] : a.next, `/applications/${a.n}#next`, a.company, which(a, about), null, FIRST.test(a.message.purpose) ? 'now' : null), ...(!a.drafted && { unwritten: true }), ...(a.message.passed && { passed: true }), ...(a.message.asked && { asked: a.message.asked }) };
  };
  // They wait for this one, so it goes before what comes later with them. On the day itself, the interview goes first, and so does a test before a note that can wait an hour.
  const answer = (a) => step('reply', WRITE.reply(a)[a.drafted ? 1 : 0], a.clash?.say ?? a.waits?.line ?? 'They are waiting for you.', a.drafted ? (a.called || a.ask_letter ? 'Read your message and send it' : 'Read your reply and send it') : a.called || a.ask_letter ? 'Write it' : 'Reply to them', `/applications/${a.n}#next`, a.company, which(a, a.waits?.since ?? a.title), null, a.spoken ? waited(a.answer_by) : 'now');
  const theirs = (a) => (a.wrote ? null : a.owes ? answer(a) : a.due && /^(sooner|thank_you|new_time)$/.test(a.message.purpose) ? write(a) : null);
  const withAnswer = (a, first, ...rest) => (!theirs(a) ? [first, ...rest] : a.next === DO_TEST || (meeting(a) && a.interview_on === day) ? [first, theirs(a), ...rest] : [theirs(a), first, ...rest]);
  const news = newsDue(applications, day);
  const many = news.length >= TOGETHER;
  const meeting = (a) => stillAhead(a, day);
  // A test that is late can still be saved on the next day. After that an offer goes before it.
  const hasty = tests.filter((a) => a.test.soon && !a.test.later && !(a.test.hours_left < -24));
  const talk = (a) => step('interview', a.interview_on >= day ? `${a.company} interviews you ${meets(a)}.` : `You are interviewing with ${a.company}.`, a.clash?.say ?? (a.wrote ? UNSAVED : null) ?? {
    today: `${practised.has(a.n) ? 'Do the one short exercise from your practice, and read' : 'Read'} the likely questions once more, then rest. After the interview, tell me how it went and I will write your thank-you.`,
    tomorrow: [practised.has(a.n) ? 'You have practised today. Do the one short exercise from it, then rest.' : `Practise once for ${a.title}, then stop for the day. Sleep helps you pay attention.`, readyWords(a.interview_round, a.interview_on, new Date(now))].filter(Boolean).join(' '),
  }[a.interview_on < day ? 'today' : when(a.interview_on)] ?? (practising.has(a.n) ? unanswered.has(practising.get(a.n)) ? `Your practice for ${a.title} has begun. Its first question waits for your answer.` : `You stopped in the middle of a practice for ${a.title}. Your answers are saved.` : `I have the questions they are likely to ask for ${a.title}.`), ...(a.clash || a.wrote || when(a.interview_on) === 'today' || (when(a.interview_on) === 'tomorrow' && practised.has(a.n)) ? [a.wrote ? a.next : 'See the interview', `/applications/${a.n}#next`] : practising.has(a.n) ? ['Continue your practice', `/interviews/${practising.get(a.n)}`] : ['Practise', `/interviews?application=${a.n}${a.interview_round ? `&round=${a.interview_round}` : ''}`]), a.company, which(a, a.clash ? a.clash.sent ?? `Overlaps with ${a.clash.company}` : a.interview_on ? hourOf(a) : a.title), null, a.interview_on ? waited(a.interview_on) : null);
  // A test from the same company stands beside its interview, the nearest of the two first.
  const meet = (a) => (hasty.includes(a) ? [talk(a)] : !tests.includes(a) ? withAnswer(a, talk(a)) : withAnswer(a, ...(a.test.later ? [talk(a), doTest(a)] : [doTest(a), talk(a)])));
  // Mail can wait until tonight. An interview today or tomorrow cannot, also when they wrote since.
  const soon = (a) => a.interview_on <= tomorrow;
  const begins = (a) => `${a.interview_on ?? '9'} ${a.interview_at ?? ''}`;
  const meetings = applications.filter((entry) => meeting(entry) && !entry.signed_with && (!entry.wrote || soon(entry))).sort((x, y) => begins(x).localeCompare(begins(y)));
  const pressing = meetings.filter(soon);
  // An interview today has its hour. A test that is due soon has a few of them left.
  const onTheDay = pressing.filter((a) => when(a.interview_on) === 'today');
  const calls = (day) => offers.filter((a) => !hurries(a) && talks(a) && when(a.interview_on) === day).flatMap(withTest);
  steps.push(...onTheDay.flatMap(meet), ...calls('today'), ...hasty.flatMap((a) => withAnswer(a, doTest(a))), ...pressing.filter((a) => !onTheDay.includes(a)).flatMap(meet), ...calls('tomorrow'));
  // They leave a job for one that is off now. Its papers are easiest to get while they are there.
  const goodbye = leaves ? [step('signed', `Your last day at ${leaves.now.company} is ${when(leaves.last_day).replace(/^on /, '')}.`, `See to these before you go. ${leaves.papers.map(({ what }) => what).join('. ')}.`, 'See the list', `/applications/${leaves.n}#papers-old`, leaves.now.company, 'Your last day', null, leaves.last_day)] : [];
  if (leaves?.last_day <= tomorrow) steps.push(...goodbye);
  const cannotWait = steps.length;
  steps.push(...offers.filter((a) => !hurries(a) && !talks(a) && !answered(a)).flatMap(withTest), ...wrote);
  for (const a of applications.filter((entry) => meeting(entry) && entry.signed_with && (!entry.wrote || soon(entry)))) steps.push(step('interview', a.interview_on ? `${a.company} interviews you ${meets(a)}.` : `You are interviewing with ${a.company}.`, a.checking ? `${a.signed_with} still checks your background, so going keeps this one open.` : `${chosen({ company: a.signed_with, keeps: a.staying })}. If you do not go, tell them soon, so the time is free for someone else.`, a.next, `/applications/${a.n}#next`, a.company, which(a, a.interview_on ? hourOf(a) : a.title), null, a.interview_on ? waited(a.interview_on) : null));
  const alone = settled.filter((a) => !a.test && !meeting(a) && (a.owes || (a.due && FIRST.test(a.message.purpose) && !lapsed(a, day))));
  // Somebody who waits for them today comes before a talk later in the week.
  steps.push(...alone.map((a) => (a.owes ? answer(a) : write(a))), ...meetings.filter((a) => !pressing.includes(a)).flatMap(meet), ...tests.filter((a) => !hasty.includes(a) && !meetings.includes(a)).flatMap((a) => withAnswer(a, doTest(a))), ...(many ? [] : news.map(write)));
  // The note they owe goes first, because it says that this is coming. A day that is here or comes tomorrow does not wait for that note.
  for (const a of settled) {
    const promised = stillPromised(a, day);
    const by = promised.map((one) => one.by).filter(Boolean).sort()[0];
    if (!promised.length || ((a.owes || (a.due && FIRST.test(a.message.purpose))) && !(by <= tomorrow))) continue;
    steps.push(step('promise', `You promised ${a.company} something${by ? ` ${by < day ? `by ${dayWords(by)}, and that day has gone` : `by ${when(by).replace(/^on /, '')}`}` : ''}.`, promised.map(({ what }) => (/[.!?]$/.test(what) ? what : `${what}.`)).join(' '), 'See what you promised', `/applications/${a.n}#next`, a.company, which(a, by < day ? `Promised by ${dayWords(by)}` : 'Something you promised'), null, waited(by)));
  }
  if (goodbye.length && leaves.last_day > tomorrow) steps.push(...goodbye);
  // One at a time, and the next comes once this one is sent.
  const { company, title, n, person } = applications.find((entry) => entry.person) ?? {};
  if (person) steps.push(step('person', `Write to ${person.name} at ${company}.`, `${person.after ? 'The first person has not answered. ' : ''}You applied for ${title}, and a short note to the right person may get it read. ${person.written ? 'I wrote it.' : 'I write it when you ask.'}`, person.written ? 'Read your message and send it' : 'See who it is', `/applications/${n}#follow-up`, company, [`A note to ${person.name}`, person.title].filter(Boolean).join(', ')));
  // One company sees one application at a time, the best of them.
  const written = at('ready').filter((entry) => !entry.after);
  const hopes = written.filter((entry) => !entry.doubt && entry.asked?.wait);
  const send = written.filter((entry) => !entry.doubt && !entry.asked?.wait).sort((a, b) => Number(Boolean(start) && b.job_id === start) - Number(Boolean(start) && a.job_id === start));
  const closes = [];
  /** The last day to apply, when it is near enough to say. */
  const closesOn = (a) => (!a.closing || a.late ? null : { 'Closes today': day, 'Closes tomorrow': tomorrow }[a.closing] ?? jobs.find((job) => job.ids.includes(a.job_id))?.read?.closes_on ?? null);
  for (const a of send) (lastCall(a) ? closes : steps).push(step('ready', a.closing ? `The job at ${a.company} ${a.closing.replace('C', 'c')}.` : a.weak ? `Your application to ${a.company} needs a little more from you.` : `Your application to ${a.company} is ready.`, a.asked?.back ? `${a.asked.name ?? 'The one you wrote to'} answered. Send your reply before you apply for ${a.title}.` : a.weak ? `It is written, but as it is now I think they would say no. See what is missing, or send it as it is.` : `The job is ${a.title}. ${a.write_first ? `${a.write_first.known ? `You know ${a.write_first.name} there, so ask them first.` : `Write to ${a.write_first.name} there first${a.write_first.written ? ', with the note I wrote' : ''}.`} Then check what I wrote, and apply.` : 'Check what I wrote, then apply.'}${a.unanswered ? ` ${count(a.unanswered, 'question is', 'questions are')} for you.` : ''}`, a.next, `/applications/${a.n}${a.asked?.back ? '#follow-up' : a.weak ? '#cv' : ''}`, a.company, a.write_first ? `${a.title}, after a note to ${a.write_first.name}` : a.title, a.closing, closesOn(a)));
  const closest = closestOf(applications);
  // It is here because it came closest only when they did not ask for it, and only while no open job scores higher.
  const wanted = closest && work.some((item) => item.kind === 'prepare' && !item.input?.auto && item.subject === closest.job_id);
  const higher = closest && jobs.some((job) => /^(best|stretch|weak|later)$/.test(job.view) && !job.quality?.aside && job.score > closest.score);
  const [says, why] = wanted ? [`Your application to ${closest.company} is ready.`, 'You asked for it. It is no clear yes, so read what I found before you send it.']
    : higher ? [`${closest?.company} comes close.`, 'It is no clear yes, and another job scores higher by now. I wrote your application, and you decide.']
      : [`${closest?.company} comes closest so far.`, 'It is no clear yes, but no job I studied fits you better yet, so I wrote your application. You decide.'];
  if (closest) steps.push(step('ready', says, `The job is ${closest.title}. ${why}`, 'Read it and decide', `/applications/${closest.n}`, closest.company, closest.title, closest.closing, closesOn(closest)));
  // After its last day a job is gone, so one that closes today or tomorrow comes right after the interviews that cannot wait either.
  steps.splice(cannotWait, 0, ...closes.sort((a, b) => a.closing.localeCompare(b.closing)));
  for (const a of hopes) steps.push(step('asked', `You wrote to ${a.asked.name ?? `someone at ${a.company}`} ${a.asked.when}.`, `Give them until ${a.asked.until}, then apply for ${a.title}. Some companies only count a referral that comes first.`, 'See the application', `/applications/${a.n}`, a.company, a.next, a.closing));
  const all = `To ${and.format(news.map((a) => a.company))}`;
  if (many) steps.push(step('follow-ups', `${count(news.length, 'follow-up')} ${news.every((a) => a.drafted) ? 'are ready to send' : 'can go out'}.`, `${all}. None of them is urgent.`, 'Go through them', '/applications/messages', count(news.length, 'follow-up'), all));
  // Nothing about one CV stands above an offer, also when that one only waits for the company.
  const waits = offers.filter((a) => !hurries(a) && !talks(a) && answered(a)).map(offer);
  const again = at('looked').filter((entry) => entry.untrue === 'stopped').map((a) => step('looked', `${a.company} needs a new CV.`, `You told me a line on the one for ${a.title} is not true, and the new one is not written yet.`, a.next, `/applications/${a.n}`, a.company, a.title, a.closing));
  if (!waits.length) steps.push(...again);
  const good = at('looked').filter((entry) => entry.score >= WORTH_APPLYING && !entry.doubt && !entry.untrue).sort((a, b) => Number(Boolean(a.check)) - Number(Boolean(b.check)));
  const free = good.filter((entry) => !mine.has(entry.job_id));
  for (const a of free.filter((entry) => !entry.maybe || entry.written)) steps.push(a.check && !a.written ? step('looked', `${a.company} fits you, with one thing to ask first.`, a.question, 'Read what I found', `/applications/${a.n}`, a.company, a.title, a.closing, closesOn(a)) : step('looked', a.closing ? `${a.company} is worth applying to, and the job ${a.closing.replace('C', 'c')}.` : `${a.company} is worth applying to.`, { cv: `Your CV for ${a.title} is written. The letter and answers come next.`, letter: `Your letter and answers for ${a.title} are written. The CV comes next.` }[a.written] ?? `I studied ${a.title}, and I would apply. Nothing is written yet.`, 'Get my application ready', `/applications/${a.n}`, a.company, a.title, a.closing, closesOn(a)));
  if (preparing) {
    const [next, ...waiting] = [...steps.filter(({ kind }) => STILL_COUNTS.test(kind)), preparing];
    return { next, waiting, list: [], list_is: 'best', ready: 0 };
  }
  // After a long rest, a page I have not opened since says nothing about today. The next look opens it again.
  const unseen = (job) => Date.parse(job.opened ?? job.foundAt) < now - OLD_AFTER_DAYS * 86_400_000;
  const best = jobs.filter((job) => job.view === 'best' && job.score >= WORTH_APPLYING && !job.tracked && !mine.has(job.id) && !unseen(job));
  for (const a of written.filter((entry) => entry.late)) steps.push(step('late', `The job at ${a.company} may have closed.`, `${a.late_why} Open the post for ${a.title} before you spend time on it.`, a.next, `/applications/${a.n}`, a.company, a.title, a.closing));
  steps.push(...waits, ...(waits.length ? again : []));
  const fresh = onePerCompany(best.filter((job) => isNew(job, now)));
  const underWayNow = good.find((entry) => mine.has(entry.job_id));
  const stopped = work.find((item) => item.kind === 'prepare' && item.status === 'waiting' && item.subject === underWayNow?.job_id);
  if (!steps.length && underWayNow) steps.push(step('first', stopped ? `Your application to ${underWayNow.company} waits for Claude.` : `I am getting your application to ${underWayNow.company} ready.`, stopped ? `${stopped.error} I start on this by myself ${whenBack(stopped.error)}.` : underWayNow.written === 'cv' ? 'Your CV is written, and I am on the letter and answers.' : 'I am writing your CV, a letter and the answers.', 'See how it is going', `/applications/${underWayNow.n}`));
  // A good job tops the page when it is new. An older one only when nobody is getting it ready: every morning I do that myself.
  const lead = best.find((job) => isNew(job, now)) ?? (applications.length && looks ? null : best[0]);
  if (!steps.length && lead) steps.push(step('job', `${lead.company} looks right for you.`, lead.why_here ?? lead.read?.top_reason ?? lead.title, 'Read the job', `/jobs?job=${lead.id}`));
  // A new job that fits better comes before one with a real chance of a no.
  for (const a of free.filter((entry) => entry.maybe && !entry.written)) steps.push(step('looked', `${a.company} is worth a try.`, a.maybe, 'Read what I found', `/applications/${a.n}`, a.company, a.title, a.closing, closesOn(a)));
  if (!steps.length && !applications.length && first?.status === 'failed') steps.push(step('first', 'Your first application is not ready yet.', first.error, 'Try again', '/start#again'));
  if (!steps.length && !applications.length && !jobs.length) steps.push(step('find', "Time to find you some jobs.", "I go through companies' careers pages and job boards, and read the ones that fit you best.", 'Get started', '/start'));
  const out = underway(applications, day);
  // Months after the last look the list says nothing about what fits them now, and nobody looks unless they ask.
  const newest = jobs.map(({ foundAt }) => foundAt).filter(Boolean).sort().at(-1);
  if (!steps.length && !best.length && !written.length && !out.turn && !looks && !work.some((item) => /^(find|read)$/.test(item.kind) && underWay(item)) && Date.parse(newest) < now - OLD_AFTER_DAYS * 86_400_000) steps.push(step('find', 'Time to look for new jobs.', `The newest one on your list is from ${longDate(localToday(new Date(newest)))}. Many of them may have closed by now.`, 'Look for new jobs', '/jobs'));
  // Nothing good, nothing written and nothing sent: a day off would be a dead end. The closest jobs are under this on the page.
  const looking = work.some((item) => /^(find|read)$/.test(item.kind) && underWay(item)) ? LOOKING : looks ? `I look again at ${nextLook(looks, now)}. ` : '';
  const kept = onePerCompany(jobs.filter((job) => job.view === 'later' && job.score >= WORTH_APPLYING)).length;
  if (!steps.length && !best.length && !written.length && !out.turn) steps.push(kept ? step('quiet', 'No other job fits you well yet.', `${count(kept, 'good job waits', 'good jobs wait')} under Kept for later. ${looking}`.trim(), 'See what you kept', '/jobs?view=later') : step('quiet', 'Nothing fits you well yet.', `${looking}${looking === LOOKING && now - Date.parse(first?.addedAt) < CLOSE_DAYS * 86_400_000 ? 'When a job fits, or comes close, I write your application for it. ' : ''}Add a place or a kind of work, and I have more jobs to look at.`, 'See what I look for', WANT));
  // Friends come last, and not at all while a company is talking to them, unless they are new here or the note is written.
  const talking = applications.some((a) => (/^(interview|offer)$/.test(a.stage) || a.test || a.wrote || a.owes) && !wentQuiet(a, day));
  if (friend && (friend.early || friend.is === 'ready' || !talking)) steps.push(aboutFriend(friend, steps.length ? '' : out.turn));
  if (!steps.length) steps.push(looks ? step('quiet', 'Nothing needs you today.', `${out.all}I look for new jobs again at ${nextLook(looks, now)}, and I will tell you if something needs you.`, null, '/jobs')
    : daily ? step('quiet', 'Nothing needs you today.', `${out.all}I only look for new jobs when you ask. I can do it every morning instead.`, 'Let me look every morning', '/settings#morning')
    : step('quiet', 'Nothing needs you today.', `${out.all}I look for new jobs when you ask.`, 'See your jobs', '/jobs'));
  // What is written can go out while I can write nothing. Somebody who waits for them still comes first.
  const waitsForMe = ({ kind, unwritten }) => Boolean(unwritten) && !STILL_COUNTS.test(kind);
  if (held) steps.sort((a, b) => waitsForMe(a) - waitsForMe(b));
  const next = steps[0];
  // An offer to decide on is enough for one page. And three jobs they have looked past for a week make room for the next, unless one is about to close.
  const deciding = openOffers(applications, null, day).length > 0;
  const unmoved = (job) => stood.has(job.id) && !job.closing;
  const below = (job) => next.href !== `/jobs?job=${job.id}`;
  const list = (deciding ? [] : fresh.length >= 3 ? fresh : onePerCompany(best.filter((job) => !unmoved(job)))).filter(below).slice(0, ON_SCREEN).map((job) => ({ job, href: `/jobs?job=${job.id}`, todo: null }));
  // Once every good job has its application written, those are the list, best first. One that closes soon stays under its day.
  const ready = list.length ? [] : send.filter((a) => !closesOn(a)).flatMap((a) => {
    const job = jobs.find((entry) => entry.ids.includes(a.job_id));
    const href = `/applications/${a.n}`;
    return job && href !== next.href ? [{ job, href, todo: a.next }] : [];
  });
  const near = /^(quiet|friend)$/.test(next.kind) && !best.length && !ready.length ? onePerCompany(jobs.filter((job) => comesClose(job) && !unmoved(job))).slice(0, ON_SCREEN).map((job) => ({ job, href: `/jobs?job=${job.id}`, todo: null })) : [];
  return {
    next, waiting: steps.slice(1).filter((entry) => !ready.some((row) => row.href === entry.href)),
    list: ready.length ? ready.slice(0, ON_SCREEN) : near.length ? near : list, list_is: ready.length ? 'ready' : near.length ? 'near' : best.length && !best.some(below) ? 'top' : best.length && !list.length ? 'rest' : fresh.length >= 3 ? 'new' : 'best', ready: send.length + Number(Boolean(closest)),
  };
}

const FIRST_DAYS = 90;
/** Late enough that they know something, and early enough to change it. */
const PROBATION_NEAR = 30;
/** A day the law sets comes up this long before, and as long after: late is better than never. */
const LAW_NEAR = 14;
/** Today for someone who has signed: leaving the old job well, then what others wait for, then the new one. */
function signedToday(steps, { n, company, keeps, now, stage, start_on: start, resign_by: by, last_day: last, gap, plan, wait, visa, check, check_asked, pays, probation_ends: ends, papers, done }, day) {
  const counts = steps.filter((entry) => STILL_COUNTS.test(entry.kind));
  const isNews = (entry) => entry.kind === 'wrote' && entry.href === `/applications/${n}#next`;
  // What the new company wrote and they have not saved can take the job back, so it is read before they resign or tell anybody no.
  const [news, more] = [counts.filter((entry) => isNews(entry)), counts.filter((entry) => !isNews(entry))];
  const [others, passed] = [more.filter((entry) => !entry.passed), more.filter((entry) => entry.passed)];
  const about = (title, why, button = 'See what comes next', part = '', on = null) => step('signed', title, why, button, `/applications/${n}${part}`, company, title, null, on);
  const late = gap !== null && gap < 0; // their notice runs past the day the new job starts
  const first = late && beforeNotice({ company, now, pays, last_day: last, start_on: start }, dayWords);
  const settlingIn = start && daysFrom(start, day) <= FIRST_DAYS;
  const probation = ends && day <= ends && daysFrom(day, ends) <= PROBATION_NEAR;
  const near = stage === 'notice' && last ? { 0: 'today', 1: 'tomorrow' }[daysFrom(day, last)] : null;
  const missing = papers.some((paper) => paper.when === 'old' && !done.includes(paper.id)) ? ` If a paper from ${now.company} is still missing, the list is there too.` : '';
  const mine = keeps ? about(`${chosen({ company, keeps })}.`, 'I have stopped looking for jobs. Everything I have is kept.', null)
    : stage === 'resign' && late ? about(first.title, `${first.why} Your letters to both are written.`, 'Read the letters')
    : stage === 'resign' && check && !visa ? about(...Object.values(aboutCheck({ company, check_asked, wait }, dayWords)), ...(check_asked ? [] : ['Read the note', '#check']))
    : stage === 'resign' ? about(visa ? `Resign from ${now.company} once your visa is settled.` : !by ? `Resign from ${now.company} once both of you have signed.` : by > day ? `Resign from ${now.company} by ${dayWords(by)}.` : `Resign from ${now.company} today.`, `${wait} Your letter is written.`, 'Read the letter')
    : stage === 'notice' && last ? about(`Your last day at ${now.company} is ${near ?? dayWords(last)}.`, ...(near === 'today' ? ['Take your papers with you. Here is the list.', 'See the list', '#papers-old']
      : late && start <= day ? [`That is after your first day at ${company}, ${dayWords(start)}. If one of the two has changed, tell me.`, 'Change the day']
        : late ? [`That is after ${company} wants you, ${dayWords(start)}, so agree on one of the two dates now.`, 'Read the letters'] : ['I keep a list of the papers to get before you go.', 'See the list', '#papers-old']))
      : !start ? about(`You signed with ${company}.`, `Next come your first day and a plan for the first 90 days.${missing}`)
        : start > day ? about(`You start at ${company} on ${dayWords(start)}.`, `${plan ? 'Your plan for the first 90 days is ready to read.' : 'I can write you a plan for the first 90 days before then.'}${missing}`, plan ? 'See the plan' : 'See what comes next')
          : probation ? about(`Your probation at ${company} ends around ${dayWords(ends).replace(/^\S+ /, '')}.`, 'Ask your manager now how they see your first months.')
            : settlingIn ? about(start === day ? `Your first day at ${company} is today.` : `You are at ${company} now.`, plan ? 'Your plan for the first 90 days and the papers from the change are on one page.' : 'The papers from the change are on one page, and I can write you a plan for the first 90 days there.')
              : about(`You are at ${company} now.`, 'Every three months I ask what you finished, so it is there when you want a raise or a change.', null);
  const due = papers.find((paper) => paper.by && (stage === 'notice' || paper.id.startsWith('promise-')) && !done.includes(paper.id) && Math.abs(daysFrom(day, paper.by)) <= LAW_NEAR);
  const law = due ? [due.id.startsWith('promise-') ? about(`${due.what}.`, `You promised ${company} this${due.by < day ? `, and the day was ${dayWords(due.by)}` : due.by === day ? ' for today' : ` by ${dayWords(due.by)}`}.`, 'See the list', '#papers-new', due.by > day ? due.by : day) : about(`${due.what} ${due.by > day ? `by ${dayWords(due.by)}` : due.by === day ? 'today' : 'now'}.`, `${due.by < day ? `The day for it was ${dayWords(due.by)}. ` : ''}${due.why}`, 'See how', `#papers-${due.when}`, due.by > day ? due.by : day)] : [];
  // What others wait for goes first then, but not on the first day itself, and the way to their plan and papers stays under it. An offer whose day has passed is last.
  const [next, ...waiting] = [...news, ...(stage === 'start' && start !== day ? (news.length + others.length && !mine.button ? others : [...others, mine]) : [...(near ? [mine, ...law] : [...law, mine]), ...others]), ...passed];
  return { next, waiting, list: [], list_is: 'best', ready: 0 };
}

/** Today while they take a break: what others wait for, or else one calm line. */
function onABreak(steps, { until }) {
  const calm = step('quiet', `You are taking a break until ${dayWords(until)}.`, 'I look for no jobs and ask you nothing until then. An interview, an offer or a test still shows up here.', 'Change it', '/settings#morning');
  const [next = calm, ...waiting] = steps.filter((entry) => (STILL_COUNTS.test(entry.kind) || entry.kind === 'promise') && !entry.passed);
  return { next, waiting, list: [], list_is: 'best', ready: 0 };
}

/** The job I said I would start with. */
const startsWith = (root) => readJson(path.join(root, 'data', 'first-meeting.json'))?.first?.id ?? null;
/** The applications in the order in which Today speaks of them, so both screens put the same company first. One it leaves out comes after them, in the order it had. */
export function byToday(applications, root = getCallbackRoot(), now = Date.now()) {
  const { next, waiting } = today({ applications, jobs: [], now, start: startsWith(root), held: waitsForClaude(listWork(root)) });
  const order = [next, ...waiting].map(({ href }) => href.match(/^\/(?:applications\/|interviews\?application=)(\d+)/)?.[1]);
  const at = ({ n }) => (order.includes(n) ? order.indexOf(n) : order.length);
  return applications.toSorted((a, b) => at(a) - at(b));
}

/** The screen for where they are: looking, on a break, or signed. */
export function screenNow({ applications, jobs, looks = null, daily = true, now = Date.now(), stood, friend }, root = getCallbackRoot()) {
  const sessions = listSessions(root);
  const day = localToday(new Date(now));
  const leaves = applications.map((a) => ({ ...leavesAnyway(a, root, day), n: a.n })).find(({ agreed, last_day: last }) => agreed && last >= day && daysFrom(day, last) <= LAW_NEAR);
  const screen = today({ applications, jobs, looks, daily, now, stood, friend, leaves, work: listWork(root), start: startsWith(root), practising: halfDone(sessions, applications), unanswered: new Set(sessions.filter(({ turns = [] }) => !turns.some((turn) => turn.answer != null)).map(({ id }) => id)), practised: new Set(sessions.filter((s) => s.kind === 'practice' && s.ended && localToday(new Date(s.ended)) === day).map((s) => s.job?.n)) });
  const signed = signedFor(applications, root);
  const pause = pauseNow(root, day);
  return signed ? signedToday([screen.next, ...screen.waiting], { ...settling(signed.n, signed.company, root, day), n: signed.n }, day) : pause ? onABreak([screen.next, ...screen.waiting], pause) : screen;
}

const VISIT = 'today.json';
/** The break they planned, while it lasts: the day it began, and the day they are back. */
export function pauseNow(root = getCallbackRoot(), day = localToday()) {
  const pause = readJson(path.join(root, 'data', VISIT))?.pause;
  return pause && day < pause.until ? pause : null;
}
/** Begin a break, or change its last day. Without `until` it ends now, and Today says what passed meanwhile as after any other. */
export function setPause(until, root = getCallbackRoot(), day = localToday()) {
  if (until !== null && !(isDay(until) && until > day)) throw new Error('Choose a day after today.');
  if (until > plus(day, 366)) throw new Error('Choose a day within a year.');
  const file = path.join(root, 'data', VISIT);
  const from = pauseNow(root, day)?.from ?? day;
  const pause = until ? { from, until } : from < day ? { from, until: day } : undefined; // one that began today has nothing to say
  writeWhole(file, JSON.stringify({ ...readJson(file), pause }));
}
/** Away this long, and a list of what is overdue is no way to be met. */
const AWAY_DAYS = 6;

/** This page is where I say that I cannot save, so it has to open then too. */
const saveVisit = (file, seen) => { try { writeWhole(file, JSON.stringify(seen)); } catch (err) { if (!isUnsaved(err)) throw err; } };

export const daysSinceVisit = (root, day) => { const last = readJson(path.join(root, 'data', VISIT))?.last; return last ? daysFrom(last, day) : 0; };
/** Not opened for this long, they are taking a break. Only something with a day of its own is worth an alert then, and the best jobs are not compared. */
const BREAK_DAYS = 3;
export const isAway = (root) => daysSinceVisit(root, localToday()) > BREAK_DAYS;

/** The last time they were away for a while. It stays until they have read on Today what passed, and for the rest of that day (`told`). A break they planned counts from its first day, also when they looked in meanwhile (`until`: its last day). */
function lastAway(seen, day) {
  if (seen?.pause) return seen.pause.until <= day ? { ...seen.pause, to: day } : undefined;
  if (seen?.last && daysFrom(seen.last, day) > AWAY_DAYS) return { from: seen.last, to: day };
  const away = seen?.away;
  return away && (away.told ?? day) === day && daysFrom(away.to, day) <= AWAY_DAYS ? away : undefined;
}
/** They are here, on any page. The browser says so, because a page is also loaded when nobody looks. `onToday`: the page that says what passed while they were away. */
export function visited(root = getCallbackRoot(), { day = localToday(), onToday = false } = {}) {
  const file = path.join(root, 'data', VISIT);
  const seen = readJson(file);
  const away = lastAway(seen, day);
  const now = { ...seen, last: day, away: onToday && away ? { ...away, told: day } : away, pause: pauseNow(root, day) ?? undefined };
  if (JSON.stringify(now) !== JSON.stringify(seen)) saveVisit(file, now);
}

/** The day each job was first in the list on this page. */
const shownSince = (root) => readJson(path.join(root, 'data', VISIT))?.jobs ?? {};
/** Did they read on Today that this job is a good one? */
export const wasOnToday = ({ ids }, root = getCallbackRoot()) => ids.some((id) => shownSince(root)[id]);
const hadTheirWeek = (root, day) => new Set(Object.entries(shownSince(root)).filter(([, from]) => daysFrom(from, day) >= JOB_STANDS).map(([id]) => id));
function keepShown(root, day, list, jobs) {
  const since = shownSince(root);
  const [kept, added] = [Object.entries(since).filter(([id]) => jobs.some((job) => job.id === id)), list.filter(({ job, todo }) => !todo && !since[job.id]).map(({ job }) => [job.id, day])];
  if (added.length || kept.length < Object.keys(since).length) saveVisit(path.join(root, 'data', VISIT), { ...readJson(path.join(root, 'data', VISIT)), jobs: Object.fromEntries([...kept, ...added]) });
}

/** The first days after the first meeting, when friends are spoken of whatever else goes on. */
const FIRST_WEEK = 7;
/** Said on this many days without anything done about it, and then not before the second number of days has passed. Most days need nothing, and this can wait. */
const FRIEND_STANDS = 3;
const FRIEND_AGAIN = 28;
/** The step about people who know their work, or null when there is none or it has had its turn. */
function friendNow(root, day, { visit = false } = {}) {
  const step = friendStep(root, day);
  if (!step) return null;
  const file = path.join(root, 'data', VISIT);
  const seen = readJson(file);
  let from = [seen?.friend, step.acted].filter(Boolean).sort().at(-1) ?? day;
  if (daysFrom(from, day) >= FRIEND_AGAIN) from = day;
  else if (daysFrom(from, day) >= FRIEND_STANDS) return null;
  if (visit && seen?.friend !== from) saveVisit(file, { ...seen, friend: from });
  const met = readJson(path.join(root, 'data', 'first-meeting.json'))?.done;
  return { ...step, early: Boolean(met) && daysFrom(localToday(new Date(met)), day) <= FIRST_WEEK };
}

/** What I could not read of theirs stands here for this many days from the first one it was shown on. */
const UNREAD_STANDS = 7;
function unreadNow(applications, root, day, { visit = false } = {}) {
  const file = path.join(root, 'data', VISIT);
  const [rows, files, gone] = [rowsLeftOut(root), putAside(applications, root), rowsGone(root)];
  const since = readJson(file)?.unread ?? {};
  const from = Object.fromEntries([...rows, ...gone, ...files].map(({ key }) => [key, since[key] ?? day]));
  if (visit && JSON.stringify(from) !== JSON.stringify(since)) saveVisit(file, { ...readJson(file), unread: from });
  const [newRows, newFiles, newGone] = [rows, files, gone].map((all) => all.filter(({ key }) => daysFrom(from[key], day) < UNREAD_STANDS));
  return [...aboutRows(newRows), ...aboutGone(newGone), ...aboutFiles(newFiles, newFiles.length ? lastCopy(root) : null)];
}

/** "Not today" to the short exercise holds for a day. Said again and again, it holds twice as long each time, until they practise once more. */
export function notToday(root = getCallbackRoot(), day = localToday()) {
  const file = path.join(root, 'data', VISIT);
  const seen = readJson(file);
  const { on, times = 0 } = seen?.exercise ?? {};
  const since = on && listSessions(root).some((s) => s.kind === 'practice' && s.ended && localToday(new Date(s.ended)) >= on);
  if (on !== day) writeWhole(file, JSON.stringify({ ...seen, exercise: { on: day, times: since ? 1 : times + 1 } }));
}
/** On a day when nothing is urgent, one short exercise. What another person waits for goes first, and so does whatever holds me up. */
function exerciseToday(screen, applications, root, day) {
  const { on, times } = readJson(path.join(root, 'data', VISIT))?.exercise ?? {};
  const rests = on && daysFrom(on, day) < 2 ** (times - 1);
  return rests || [screen.next, ...screen.waiting].some(({ kind }) => STILL_COUNTS.test(kind)) ? null : exerciseNow(applications, root, day);
}

const COPY_RESTS = 30;
/** The copy that I make each week did not work, and nor did they make one since. Said on one day, and not again for a month. */
export function copyDue(root, day, { visit = false, last = lastCopy(root), failed = weeklyCopies(root).failed } = {}) {
  if (!failed || last > failed.at) return null;
  const file = path.join(root, 'data', VISIT);
  const seen = readJson(file);
  if (seen?.copy && seen.copy !== day && daysFrom(seen.copy, day) < COPY_RESTS) return null;
  if (visit && seen?.copy !== day) saveVisit(file, { ...seen, copy: day });
  return { title: "This week's copy of your files did not work.", why: `${failed.why} ${last ? `The last whole copy is ${daysFrom(localToday(new Date(last)), day)} days old.` : 'There is no whole copy yet.'}` };
}

const NAUKRI_RESTS = 30;
/** For somebody with a profile on Naukri: a line on a quiet day, once, and not again for a month. */
export function naukriDue(root, day, { visit = false } = {}) {
  const file = path.join(root, 'data', VISIT);
  const seen = readJson(file);
  const since = naukriSince(root);
  if (!since || [since, seen?.naukri].some((on) => on && on !== day && daysFrom(on, day) < NAUKRI_RESTS) || since === day) return null;
  if (visit && seen?.naukri !== day) saveVisit(file, { ...seen, naukri: day });
  return NAUKRI_ACTIVE;
}

/** When I last looked for new jobs, from what a morning wrote down. One that could not look keeps the time of the one before, and older ones only have `at`. */
export const lookedAt = (last) => (last?.looked_at === undefined ? last?.at : last.looked_at) ?? null;

/** The dates that went by since `since`, in order: what was due from them, and the interviews. To one on the day of that visit they may well have gone. */
function datesPassed({ since, day, applications, jobs }) {
  return applications.filter((a) => !a.scam).flatMap((a) => [
    [/^offer$/i.test(a.status) && a.waits?.on !== 'them' && a.answer_by, `your answer to the offer from ${a.company}`],
    [/^interview$/i.test(a.status) && a.interview_on > since && a.interview_on, `your interview with ${a.company}`],
    [a.test?.on, `the test from ${a.company}`],
    [a.stage === 'ready' && a.late && jobs.find((job) => job.ids.includes(a.job_id))?.read?.closes_on, `the closing date at ${a.company}`],
  ]).filter(([on]) => on && on >= since && on < day).sort(([a], [b]) => a.localeCompare(b)).map(([on, what]) => `${what} on ${dayWords(on)}`);
}

/** Everything that changed since `since`, in a few calm sentences: what they missed, what is new, what I got ready. `back`: the day they came back. `looked`: when I last looked for new jobs. `until`: the last day of a break they had planned. */
export function whileAway({ since, day = localToday(), back = day, until = null, applications, jobs, looked = null, resting = [] }) {
  const after = (at) => Boolean(at) && localToday(new Date(at)) > since;
  const good = jobs.filter((job) => /^(best|applied)$/.test(job.view) && after(job.foundAt)).length;
  const ready = applications.filter((a) => a.stage === 'ready' && !a.doubt && a.date > since).length;
  const drafts = applications.filter((a) => a.drafted).length;
  const gone = applications.filter((a) => a.stage === 'closed' && /^evaluated$/i.test(a.status)).filter((a) => jobs.some((job) => job.ids.includes(a.job_id) && after(job.opened))).map((a) => a.company);
  const passed = datesPassed({ since, day, applications, jobs });
  const owed = [...new Set(applications.filter((a) => a.owes).map((a) => a.company))];
  const missed = passed.length || gone.length || owed.length || applications.some((a) => a.wrote || lapsed(a, day));
  return {
    title: `${until ? `You took a break of ${plural(daysFrom(since, until), 'day')}` : `You were away for ${plural(daysFrom(since, back), 'day')}`}.${missed ? '' : ' Nothing is lost.'}`,
    lines: [
      passed.length && `${passed.length === 1 ? 'One date' : 'These dates'} passed: ${and.format(passed)}. What you can still do is below, and the rest is on Applications.`,
      owed.length && `${and.format(owed)} still ${owed.length === 1 ? 'waits' : 'wait'} for your reply.`,
      gone.length && `${and.format(gone)} closed before you sent ${gone.length === 1 ? 'yours' : 'them'}. What I wrote is kept.`,
      `${good ? `I found ${plural(good, 'new job')} worth your time` : after(looked) ? 'I found nothing new worth your time' : `I have not looked for new jobs since ${until ? 'it began' : 'you were last here'}`}${ready ? `, ${good ? 'and' : 'but'} got ${ready === good ? (ready === 1 ? 'it' : 'them all') : ready} ready to send` : ''}.`,
      drafts && `${count(drafts, 'message is', 'messages are')} written and waiting for you. None went out.`,
      resting.length && `I stopped asking ${resting.length === 1 ? 'one question' : `${plural(resting.length, 'question')}`}, and continued without the answer.`,
    ].filter(Boolean),
  };
}

/** The ones that moved to "No answer" by themselves and that I have not told them of. Said on the day of one visit, so Undo is still there when they come back to the page. */
function putAsideSince(root, day, applications) {
  const file = path.join(root, 'data', VISIT);
  const seen = readJson(file);
  const from = (seen?.aside?.day === day ? seen.aside.from : seen?.aside?.to) ?? '';
  const those = applications.filter((a) => a.put_aside > from);
  if (!those.length) return null;
  const to = those.map((a) => a.put_aside).sort().at(-1);
  if (seen?.aside?.day !== day || seen.aside.to !== to) saveVisit(file, { ...seen, aside: { day, from, to } });
  const names = [...new Set(those.map((a) => a.company))];
  return {
    numbers: those.map((a) => a.n), title: `I moved ${names.length > 3 ? `${those.length} applications` : and.format(names)} to “No answer”.`,
    why: `A month went by without a word. Many companies never answer, so it says little about you. If ${names.length === 1 ? 'they write' : 'one of them writes'}, paste it here and it comes back.`,
  };
}

/** A morning may come late, and after this long one was missed. */
const SILENT_MS = 36 * 3_600_000;
/** What is holding me up, what still works, and when I go on. Null when nothing is. `on`: when I was told to look every morning. `written` and `listed`: there is something of mine to read, and there are jobs. On the first day there is neither. */
export function stuck({ work, last, looks, on = null, written = false, listed = false, now = Date.now() }) {
  const [first, ...others] = [...Map.groupBy(work.filter((item) => item.status === 'waiting'), (item) => item.error)].map(([why, items]) => ({ why, wait: worthSaying(items).length })); // what Activity shows too
  const waits = (n) => count(n, 'thing waits', 'things wait');
  if (first && isPaused(first.why)) {
    const [, title, goesOn] = first.why.match(/^(.+?\.) (.+)$/);
    return { title, why: `${goesOn} ${first.wait ? `${waits(first.wait)} until then. ` : ''}What you ask me for does not wait.${others.map(({ why }) => ` ${why}`).join('')}` };
  }
  if (first) return {
    title: first.why,
    why: `${/used up/.test(first.why) ? 'You pay nothing more. ' : ''}${first.wait ? `${waits(first.wait)} for it, and I continue` : 'I continue'} by myself ${whenBack(first.why)}. ${others.map(({ why, wait }) => `${why} ${wait ? `${waits(wait)} for that. ` : ''}`).join('')}${written ? 'Everything I have written so far is here to read and send.' : ''}`.trim(),
  };
  const since = last && work.some((item) => /^(morning|find)$/.test(item.kind) && item.status === 'done' && item.endedAt > last.at); // I went on by myself
  const problem = last && !since && now - Date.parse(last.at) < 86_400_000 && last.problems.find((line) => line.startsWith('Finding and reading jobs: '));
  const again = `${looks ? `I try again at ${nextLook(looks, now)}.` : ''} ${listed ? 'Everything already on your list is here.' : ''}`;
  const searches = work.filter((item) => /^(morning|find|look)$/.test(item.kind));
  const silent = !problem && on && !searches.some((item) => /^(queued|running)$/.test(item.status)) && [on, lookedAt(last), ...searches.filter(({ status }) => status === 'done').map((item) => item.endedAt)].filter(Boolean).sort().at(-1);
  if (silent && now - Date.parse(silent) > SILENT_MS) return { title: `I have not looked for new jobs since ${dayWords(localToday(new Date(silent)))}.`, why: again.trim() };
  if (!problem) return null;
  return { title: 'I could not look for new jobs this morning.', why: `${fullWords(problem).includes(OUT) ? 'Claude was signed out then.' : problem.slice('Finding and reading jobs: '.length)} ${again}`.replace(/\s+/g, ' ').trim() };
}

/** "Only looking", and not "only looking for a remote job". */
const ONLY_LOOKS = /\b(?:only|just) looking\b(?! (?:for|at|to|into)\b)/i;
/** One company that talks to them is all they have, and good jobs wait while nothing goes out for a week: what to say about it, and the job to show for it. Null at any other time. */
function onlyOneTalk(applications, jobs, { next, waiting, list }, day) {
  const talking = applications.filter((a) => (/^(?:interview|offer)$/.test(a.stage) || a.test || a.wrote || a.owes) && !wentQuiet(a, day));
  if (!talking.length || talking.some((a) => a.stage !== 'interview' || !sameCompany(a.company, talking[0].company))) return null;
  // One that is only ready has a day too, and one they said no to was sent.
  if (applications.some((a) => (/^(?:applied|interview|offer)$/.test(a.stage) || /^rejected$/i.test(a.status)) && a.applied > plus(day, -7))) return null;
  const ready = [next, ...waiting].find(({ kind }) => kind === 'ready')?.company ?? list.find(({ todo }) => todo)?.job.company;
  const good = (one) => one.view === 'best' && one.score >= WORTH_APPLYING && !one.tracked;
  const job = ready ? null : list.find((row) => good(row.job))?.job ?? jobs.find(good);
  if (!ready && !job) return null;
  const said = next.company === (ready ?? job.company) || (job && next.href === `/jobs?job=${job.id}`);
  return { job, says: `Only ${talking[0].company} is talking to you now. Have two or three talks at the same time, so that you can compare.${said ? '' : ` The next to ${ready ? 'send' : 'apply to'} is ${ready ?? job.company}.`}` };
}

/**
 * All of Today. The morning run, the page and the tests ask here, so they cannot disagree. `visit`: it goes on the screen, so what is said once has been said.
 * @param {{ applications: object[], jobs: object[], schedule?: { installed: boolean, time: string, last: object | null, on?: string | null } | null }} input
 */
export function todayNow({ applications, jobs, schedule = null }, root = getCallbackRoot(), { visit = false, now = Date.now() } = {}) {
  const day = localToday(new Date(now));
  const looks = schedule?.installed ? schedule.time : null;
  const signed = signedFor(applications, root);
  const pause = signed ? null : pauseNow(root, day);
  const screen = screenNow({ applications, jobs, looks, daily: schedule?.can ?? true, now, stood: hadTheirWeek(root, day), friend: signed || pause ? null : friendNow(root, day, { visit }) }, root);
  const { from: since, to: back, until } = lastAway(readJson(path.join(root, 'data', VISIT)), day) ?? {};
  const onTop = jobs.find(({ id }) => screen.next.href === `/jobs?job=${id}`);
  if (visit) keepShown(root, day, [...screen.list, ...(onTop ? [{ job: onTop }] : [])], jobs);
  const aside = visit && !pause ? putAsideSince(root, day, applications) : null;
  const permit = permitDay(readProfile(root).location, { today: day, company: signed?.company });
  const pace = permitPace(permit?.offer, { today: day, good: onePerCompany(jobs.filter((job) => job.view === 'best' && job.visa)).length, sent: applications.filter((a) => /^(applied|interview|offer)$/.test(a.stage) && a.applied > plus(day, -7)).length });
  const work = listWork(root);
  const { waiting: questions, resting } = pause ? { waiting: [], resting: [] } : questionsNow({ applications, jobs, quiet: /^(quiet|friend)$/.test(screen.next.kind), held: waitsForClaude(work) }, root, day);
  // What a question settles with one press is no step as well. Only the first one is on the screen, the others wait behind it.
  const asks = new Set(questions.slice(0, 1).flatMap(({ kind, id }) => [kind, id]));
  const [next = step('quiet', '', '', null, '/'), ...waiting] = [screen.next, ...screen.waiting].filter(({ asked }) => !asks.has(asked));
  Object.assign(screen, { next, waiting });
  // Behind on the applications that keep their permit, with good jobs on this page, is no day that needs nothing.
  if (screen.next.kind === 'quiet' && !pause && pace?.behind && screen.list.length) Object.assign(screen.next, { kind: 'job', title: 'Choose one job to apply to today.', why: 'Your permit has a last day, so the good ones should go out soon.', button: 'See your jobs' });
  // When nothing fits them, that and the way out of it stay on top. The question has its own place under it.
  else if (screen.next.kind === 'quiet' && questions.length && screen.next.href !== WANT) Object.assign(screen.next, { title: `${count(questions.length, 'question')} for you. Nothing else needs you today.`, why: 'I continue without the answer if you would rather not say.', button: null });
  const one = signed || pause || since || pace || ONLY_LOOKS.test(readProfile(root).narrative?.exit_story ?? '') ? null : onlyOneTalk(applications, jobs, screen, day);
  // The job it names stands under it, also after a week in which they looked past it.
  if (one?.job && !screen.list.some(({ job }) => job.id === one.job.id)) Object.assign(screen, { list: [{ job: one.job, href: `/jobs?job=${one.job.id}`, todo: null }], list_is: 'best' });
  const newer = aside || pause ? null : newsOfVersion(root);
  const unread = unreadNow(applications, root, day, { visit });
  const copy = aside || pause || unread.some(({ button }) => button) ? null : copyDue(root, day, { visit }); // the note about a damaged file asks for a copy already
  const written = applications.some((a) => a.written || a.drafted);
  const held = signed || pause ? null : stuck({ work, last: schedule?.last ?? null, looks, on: since || atWork('morning', root) ? null : schedule?.on, written, listed: jobs.length > 0, now });
  return {
    ...screen, exercise: signed || pause || held || since || questions.length ? null : exerciseToday(screen, applications, root, day), questions, signed: signed && { n: signed.n, company: signed.company, keeps: signed.keeps }, pause, permit: permit && { ...permit, pace: pause ? null : pace }, away: since && !signed ? whileAway({ since, day, back, until, applications, jobs, looked: lookedAt(schedule?.last), resting: resting.filter((q) => daysFrom(q.shown, since) < RESTS_AFTER) }) : null,
    unread, stuck: held, written, pace: one?.says ?? null,
    // One line at a time: what can be said on any other day waits for the next one.
    aside, newer, copy, naukri: signed || pause || since || aside || newer || copy || questions.length || screen.next.kind !== 'quiet' ? null : naukriDue(root, day, { visit }),
  };
}
