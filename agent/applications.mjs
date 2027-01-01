/** Every job in the tracker, with where it stands and the next step. Reads only. */
import path from 'node:path';
import { loadTrackerRows } from '../engine/company-history.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { extractCellUrl, parseScore } from '../engine/tracker-parse.mjs';
import { atWords, chosen, TEST_REPLY, unsaved } from '../web/src/lib/applications.mjs';
import { restIsSame } from '../web/src/lib/offers.mjs';
import { loadNameBook } from './companies.mjs';
import { offerChanges, offerFigures, ownProject } from './ctc.mjs';
import { jobId, loadPost } from './job-reads.mjs';
import { lastChanges, loadJobs, plainName } from './jobs.mjs';
import { plain } from './cv-text.mjs';
import { comesClose, LINKEDIN, loadKit, neverAnswered, readJson, readText, sameQuestion, scamFrom, seeKit, studyDoubt } from './kits.mjs';
import { ruleCountry } from './leaving-rules.mjs';
import { firstName, GIVE_THEM, loadAsks, oneOf, placeOf, placesAsked, presentJobs } from './network.mjs';
import { approvedCv, earnsNow, readProfile } from './person.mjs';
import { fitWords, WORTH_APPLYING } from './score.mjs';
import { offerVisa } from './sponsor.mjs';
import { askForPapers } from './offer-papers.mjs';
import { dates, settling } from './settle.mjs';
import { onPhone } from './on-phone.mjs';
import { openTests } from './test-task.mjs';
import { besideOffer, cadence, calledOff, countriesOf, daysFrom, dueWords, invitations, mayBeNoShow, nextMessage, offerAnswered, onlySaid, plus, saidYes, standing, standsAt, THANKS, wantsNoNotes, whoWaits } from './timeline.mjs';
import { hasClosed, OLD_AFTER_DAYS } from './trust.mjs';
import { isWork, listWork } from './work.mjs';

export const STAGES = Object.freeze(['offer', 'interview', 'applied', 'ready', 'looked', 'closed']);

export function stageOf(status, prepared) {
  switch (String(status).toLowerCase()) {
    case 'offer': case 'hired': return 'offer';
    case 'interview': case 'assessment': return 'interview';
    case 'applied': case 'responded': return 'applied';
    case 'rejected': case 'discarded': case 'skip': return 'closed';
    default: return prepared ? 'ready' : 'looked';
  }
}

/** While a company has one of theirs, or one is good enough to send, a job that only comes close is not worth a push. */
const BETTER = ({ stage, doubt, after }) => /^(applied|interview|offer)$/.test(stage) || (stage === 'ready' && !doubt && !after);
/** The one that comes closest, written although it is no clear yes, because there is nothing else to send. */
export const closestOf = (applications) => (applications.some(BETTER) ? null : applications.filter((a) => a.near && !a.after).sort((a, b) => b.score - a.score)[0] ?? null);

/** What each message is called on a button. */
export const WRITE = { reply: 'Reply to them', follow_up: 'Follow up', thank_you: 'Thank them', new_time: 'Ask for a new time', chase: 'Ask for news', withdraw: 'Tell them you are no longer applying', sooner: 'Ask them to answer faster' };

export const DO_TEST = 'Do their test';
export const KEEP_PROMISE = 'Do what you promised';

const weekday = (day) => new Date(`${day}T00:00`).toLocaleDateString('en-GB', { weekday: 'long' });

/** The one thing to do next, in the words the button and the lists use. `reading`: I am going through their offer. `spoken`: they only said that they want them, and nothing in writing has come. `ask_letter`: my note that asks for it has not gone out. `due`: the message whose day has come. `wrote`: a message I read and they have not saved. `been`: the interview is over. `after`: another one here goes first. `stops`: I ask for no note to them any more. `untrue`: a line on its CV is not true, and I am writing it again ("writing") or could not ("stopped"). `rests`: they signed elsewhere, and only a note asking for news was left. `owes`: their reply to what the company wrote has not gone out. `called`: that was a phone call, and I have their notes of it. `scam`: a message from them reads like a scam. `new_letter`: what they said on the phone is not in their letter, and nobody has asked for it in writing. `asked`: someone there who may put in a word first, or who is waiting for theirs (`back`). */
export function nextStep({ stage, status, score, skip = false, due = null, offered = true, spoken = false, ask_letter = false, reading = false, doubt = false, late = false, test = null, wrote = false, been = false, after = null, untrue = null, signed_with = null, owes = false, called = false, scam = null, asked = null, no_answer = false, keeps = false, promised = false, weak = false, stops = false, write_first = null, new_letter = false }) {
  if (wrote) return called ? 'See what I made of your notes' : 'See what they wrote';
  if (due === 'withdraw') return /hired/i.test(status) ? 'Tell them you will not start' : WRITE.withdraw;
  if (signed_with) return /^interview$/i.test(status) && !been ? 'Decide if you still go' : 'Nothing to do here';
  if (scam && /^(applied|interview|offer)$/.test(stage)) return 'On hold: this may be a scam';
  if (stage === 'offer') return /hired/i.test(status) ? (keeps ? 'You are staying' : 'Signed') : test && !test.later ? DO_TEST : offered ? (new_letter ? 'Ask for the new letter' : 'Go through the offer') : reading ? 'See the offer' : !spoken ? 'Paste the offer' : owes ? (ask_letter ? 'Ask for it in writing' : called ? 'Confirm what you agreed' : WRITE.reply) : due ? WRITE[due] : 'Wait for their answer';
  if (owes) return called ? 'Confirm what you agreed' : WRITE.reply;
  if (test && !test.later && (test.soon || !/^(thank_you|new_time)$/.test(due))) return DO_TEST;
  if (promised && (due === 'chase' || !due) && (stage !== 'interview' || been)) return KEEP_PROMISE;
  if (due) return WRITE[due];
  if (stage === 'interview') return been || /assessment/i.test(status) ? 'Wait for their answer' : 'Practise for the interview';
  if (stage === 'applied') return stops || /responded/i.test(status) ? 'Wait for their answer' : 'Wait, then follow up';
  if (no_answer) return 'They never answered';
  if (stage === 'closed') return { rejected: 'They said no', discarded: 'You closed it', skip: 'Not for you' }[status.toLowerCase()] ?? 'The job has closed';
  if (late) return "Check that it is still open";
  if (stage === 'ready' && after) return after.sent ? 'Wait for the one you sent' : after.chosen ? 'Send the one you chose first' : 'Send the better one first';
  if (stage === 'ready' && doubt && !skip && !(score !== null && score < WORTH_APPLYING)) return 'Read what I would check first';
  if (untrue) return untrue === 'writing' ? 'Wait for the new CV' : 'Write a new CV';
  if (stage === 'ready' && asked?.back) return `Reply to ${asked.name ?? 'them'} first`;
  if (stage === 'ready' && asked?.wait) return `Give ${asked.name ?? 'them'} until ${asked.until}, then apply`;
  if (stage === 'ready' && !doubt) return weak ? 'See what is missing' : write_first?.say ?? 'Check it and apply';
  return doubt || (score !== null && score < WORTH_APPLYING) ? 'Decide if you want it' : 'Get my application ready';
}

/** Is the next move the user's? The rest is waiting on the employer, or over. `theirs`: they answered this offer, and its last day is not today or tomorrow. */
const isYours = ({ stage, status, due, test, wrote, been, owes, scam, asked, signed_with, theirs, promised }) => wrote || promised || (signed_with ? Boolean(due) || (/^interview$/i.test(status) && !been) : Boolean(scam) || owes || (stage === 'ready' && !asked?.wait) || Boolean(due) || Boolean(test) || (/^interview$/i.test(status) && !been) || (stage === 'offer' && !/hired/i.test(status) && !theirs));

/** What a person there is waiting to read comes before a note that only asks for news. */
export const FIRST = /^(reply|thank_you|new_time|withdraw|sooner)$/;
/** A note for news this late only reads as an afterthought, so I stop bringing it up, and it is their turn again. So is a no to an offer whose day has passed. It stays with the application. */
const LAPSES_AFTER = 14;
/** The last day of a test, an offer or a promise went by so long ago that nobody waits for it any more. The same goes for it. @param {string | null | undefined} day */
export const longPast = (day, today) => Boolean(day) && daysFrom(day, today) > LAPSES_AFTER;
export const lapsed = ({ due, message }, today) => Boolean(due) && (message.passed || !FIRST.test(message.purpose)) && longPast(due, today);
/** An application that heard nothing for this long is not going to. */
export const QUIET_DAYS = 30;
/** It is their turn, and for a month nothing happened, so nobody counts on it. After a test or a talk it keeps its place on the list. */
export const wentQuiet = ({ waits }, today) => Boolean(waits?.last) && daysFrom(waits.last, today) > QUIET_DAYS;
/** Is the interview still ahead? A note that asks them to decide sooner can go out before it. While they still have to name a day, it is their turn. */
export const stillAhead = ({ status, message, interview_on: on, off = false }, today) => (/^interview$/i.test(status) || (/^assessment$/i.test(status) && on >= today)) && !off && (!message || (message.purpose === 'sooner' && !(on < today)));
/** Of a test and a talk with one company, the one whose day is nearest comes first, and on the day of the talk the talk does. */
const talkFirst = ({ on: due, hours_left: left }, day, today) => day === today || !due || due >= day || left < 0;
/** Under an interview their test still counts while there is time for it, and until they meet. Without a last day it counts for two weeks more. One that was due before the last invitation came is behind them. */
const besideTalk = ({ hoursLeft: left, deadline }, kit, today) => left > 0 || (left === null ? !(daysFrom(kit.interview_on, today) > LAPSES_AFTER) : !(kit.interview_on < today) && localToday(new Date(deadline)) >= localToday(new Date(invitations(kit)[0]?.at ?? deadline)));
/** Whose turn it is, most pressing first: their own words, a test with hours left, a talk, a reply, any test, a note. The rest can wait. Of two offers the day decides, in `runsOut`. */
const turn = ({ wrote, owes, test, stage, yours, due, message, ahead }) => (wrote ? 0 : stage === 'offer' ? (due || owes ? 3 : 6) : test?.soon && !test.later ? 1 : test && ahead ? 2 : test ? (owes ? 3 : 4) : due ? (owes || FIRST.test(message.purpose) ? 3 : 5) : stage === 'interview' && yours ? 2 : owes ? 3 : 6);

/** An offer they can lose by waiting, with their answer or with a test, comes before one with more time, and one whose day has gone, or that names none, comes last. */
const runsOut = ({ status, answer_by: by, test }, today) => (/hired/i.test(status) ? '9' : [by, test?.on].filter((day) => day >= today).sort()[0] ?? '9');

/** The offers that still stand, without the one of `except`: not signed, not turned down, not taken back, and their day has not gone. Where they work now hears a no with their resignation, so once they signed elsewhere its offer rests. */
export const openOffers = (applications, except = null, today = localToday()) => applications.filter((a) => a.n !== except && /^offer$/i.test(a.status) && !a.scam && !a.took_back && !(a.answer_by < today) && !(a.signed_with && a.keeps));

/** Is today's interview behind them? It is once they told me how it went (`told`). Without a time, not before the evening: a thank-you for a talk they have not had reads badly. One late in the evening can go on after midnight. */
const isOver = ({ interview, interview_on: day }, now = new Date()) => (interview?.told === day && Boolean(day)) || (interview?.on === day && interview?.starts ? now >= Date.parse(interview.starts) + (interview.minutes ?? 60) * 60_000 : day < localToday(now) || now.getHours() > 17);

/** The interview they have a day for has not been yet. */
export const isBooked = (kit, today = localToday()) => kit?.interview_on > today || (kit?.interview_on >= plus(today, -1) && !isOver(kit));

/** The day that a message they have not saved asked them for, once it has passed: of a talk, the last time they could pick, or a test. */
const passedIn = ({ scam, elsewhere, interview, test }, today) => {
  if (scam || elsewhere || interview?.off) return null;
  const last = interview?.times?.map(({ on }) => on).sort().at(-1);
  const on = interview?.on ?? last ?? test?.on;
  return on < today ? { on, what: interview?.on ? 'talk' : last ? 'times' : 'test' } : null;
};

/** Did they write this before the talk began? Without its hour, a message of that day counts as one from before. */
export const beforeTalk = ({ interview, interview_on: day }, at) => (interview?.on === day && interview?.starts ? Date.parse(at) < Date.parse(interview.starts) : localToday(new Date(at)) <= day);

/** Work that goes on by itself. What waits for the Claude account does too. */
const UNDER_WAY = /^(?:queued|running|waiting)$/;
const MOVING = /^(applied|responded|assessment|interview)$/i;

/** The applications with the messages whose day has come. Every screen and the morning alert use this. @param {object[]} [jobs] the job list, when it is already loaded */
export async function applicationsNow(root = getCallbackRoot(), jobs = loadJobs(root)) {
  // Without the dates the list is still worth showing.
  return loadApplications(root, { jobs, followUps: await cadence(root).catch(() => new Map()) });
}

/** Someone they wrote to gets this long before the application goes. An answer to them that has not gone out comes first for as long. After a reminder, a talk still to come, or a no, there is nothing to wait for. */
function waitsFor(draft, today) {
  const from = draft.sent ? !draft.reminder && !draft.over && draft.step !== 'talk' && draft.sent : draft.said && localToday(new Date(draft.at));
  const until = from && plus(from, GIVE_THEM);
  return today < until ? { name: firstName(draft.name), sent: draft.sent, until, back: !draft.sent } : null;
}
/** Who there to wait for, by the company's key in `loadNameBook`: someone who is waiting for an answer, or else the last one written to. */
const askedLast = (root, today) => new Map(Object.entries(loadAsks(root)).flatMap(([id, draft]) => { const who = waitsFor(draft, today); return who ? [[placeOf(id), who]] : []; }).sort(([, a], [, b]) => a.back - b.back || a.until.localeCompare(b.until)));
const askedAt = ({ name, sent, until, back }, closes, today) => (back ? { name, back, wait: false } : { name, back, when: sent === today ? 'today' : `on ${weekday(sent)}`, until: weekday(until), wait: !(closes <= until) });

/** Not weeks after they applied: by then the follow-up does this. */
const SOON_AFTER = 14;
/** Who there to write to now, after they applied: the first without a message out, once the last one had time to answer. Said for a few days and then left alone, so somebody who would rather not write keeps their quiet days. */
function personToWrite(kit, applied, today) {
  const found = kit?.people?.found ?? [];
  const next = found.find((person) => !person.message?.sent);
  const last = found.flatMap((person) => person.message?.sent ?? []).sort().at(-1);
  const from = last ? plus(last, GIVE_THEM) : applied;
  return next && from <= today && today <= plus(from, GIVE_THEM) && today < plus(applied, SOON_AFTER) ? { name: next.name, title: next.title, written: Boolean(next.message), after: Boolean(last) } : null;
}

/** They said yes to writing to someone before each application goes, when I asked after a long silence (questions.mjs). */
export const writesFirst = (root) => Object.values(readJson(path.join(root, 'data', 'questions.json')) ?? {}).some(({ q, answer }) => q?.kind === 'silence' && q.to.change === 'person' && answer?.value === 'yes');
/** Who to write to before this one goes: someone they know there, or else, once they said yes to that, the first one I found. Nobody once somebody there has a note from them. */
function writeBefore({ people } = {}, known = [], strangers = false) {
  const [person] = [...known.map((name) => ({ name, known: true })), ...(strangers ? people?.found ?? [] : [])];
  return person && !people?.found.some(({ message }) => message?.sent) ? { name: person.name, say: `${person.known ? 'Ask' : 'Write to'} ${firstName(person.name) || person.name} first`, written: Boolean(person.message), ...(person.known && { known: true }) } : null;
}

/** The day they want an answer to the offer. A message may name it before I have read the offer, or give more time afterwards. */
function answerBy(kit, offer) {
  const said = kit?.replies?.find((reply) => reply.answer_by);
  const written = offer?.figures.answer_by ?? null;
  return said && (!written || said.at > (kit.offer.at ?? '9')) ? said.answer_by : written;
}

/** What they wrote last says no, and it is not saved yet: nobody waits for an answer to their offer, and no other company hears of it. */
const tookBack = (kit) => { const last = unsaved(kit?.replies); return last?.kind === 'rejection' && !last.scam && !last.elsewhere && !last.unsure; };

/** The line of the log at which each row was put to Hired last. */
const signedOn = (root) => new Map(readText(path.join(root, 'data', 'status-log.tsv')).split('\n').map((line, i) => [...line.split('\t'), i]).filter(([, , , to]) => /^hired$/i.test(to)).map((line) => [line[0], line.at(-1)]));

/** The last day an offer waits for them once they have signed elsewhere. One that names no day waits for two weeks after the last I heard of it: from the company, from its letter, or from them. */
const waitsUntil = (kit, by, changed) => by ?? plus([changed, ...[kit?.offer?.at, kit?.replies?.[0]?.at].filter(Boolean).map((at) => localToday(new Date(at)))].sort().at(-1), LAPSES_AFTER);

/** What the job itself has against it by now, in the words of the Jobs screen. It can change after I wrote for it: they call the post fake or another company's, avoid the company, raise the least they take, or want other places. */
const againstJob = (job, least) => (job?.trust.verdict === 'fake' || job?.said === 'not_them' ? { what: `${job.trust.reasons[0].replace(/\.$/, '')}.` } : job?.avoided ? { what: 'You asked me to avoid this company.' } : job?.read?.pay_below_floor ? { what: `It pays ${job.read.pay.replace(/\.$/, '')}. That is less than ${String(least).replace(/\.$/, '')}, the lowest you told me you would take.` } : job?.elsewhere ? { what: job.elsewhere } : null);
/** They looked for themselves, so "it is real" and "it is still open" each take away the doubt they answer. */
const settledBy = (said, doubt) => (doubt && said === { employer: 'real', closed: 'open' }[doubt.about] ? null : doubt);

/** Did they send this test after the offer? The words of a message read while an offer stood suggest no other status. One from before the offer is behind them. */
const testAfterOffer = (kit) => { const last = kit?.replies?.find((reply) => reply.kept && (reply.test || reply.kind === 'offer')); return Boolean(last?.test) && !last.status; };

/** With no answer after this many days, the next one to the same company can go: most answers that come have come by then. */
const FREE_AFTER = 14;
/** Some companies limit how many applications one person may send. The one already sent leads, or else the one they chose, or else the best one written. */
function oneAtATime(list, today, keyOf) {
  for (const all of Map.groupBy(list.filter((entry) => /^(ready|applied|interview|offer)$/.test(entry.stage)), (entry) => keyOf(entry.company)).values()) {
    for (const entry of all) entry.here = all.length;
    const same = all.filter((entry) => !(/^applied$/i.test(entry.status) && !entry.heard && !entry.wrote && !entry.scam && daysFrom(entry.applied, today) >= FREE_AFTER));
    if (!same.length) continue;
    // The list is in order: furthest along, then no doubt, then best score.
    const chosen = same[0].stage === 'ready' && same.find((entry) => entry.first);
    // One of them that closes soon stands first in the list, but only the best one goes to a company.
    const lead = chosen || (same[0].stage === 'ready' ? same.toSorted((a, b) => a.doubt - b.doubt || (b.score ?? 0) - (a.score ?? 0))[0] : same[0]);
    for (const entry of same) {
      if (entry === lead || entry.stage !== 'ready' || !keyOf(entry.company)) continue; // two employers without a name are not one company
      entry.after = { n: lead.n, title: lead.title, sent: lead.stage !== 'ready', chosen: Boolean(chosen) };
      entry.next = nextStep({ ...entry, promised: entry.promised.length > 0 }); // an empty list is no promise
      entry.yours = entry.wrote;
    }
  }
  return list;
}

/**
 * Two calls at the same hour, said on both. One a company has only asked for counts too. A call with no length gets an hour, as in the calendar file.
 * @param {{ n: string, company: string, at: string, starts: string, minutes: number | null, asks: 'draft' | 'sent' | null }[]} calls `asks`: their reply asks for another time
 */
function pointOutClashes(list, calls, keyOf) {
  const over = ({ starts, minutes }) => Date.parse(starts) + (minutes ?? 60) * 60_000;
  // Of the times a company offers, the ones that are taken already.
  for (const { n, times } of list) for (const time of times ?? []) time.taken = calls.find((call) => call.n !== n && Date.parse(call.starts) < over(time) && Date.parse(time.starts) < over(call))?.company ?? null;
  /** One company asks for the same hour about two of its jobs: that is one call. Two employers without a name are not one company. */
  const oneCall = (a, b) => keyOf(a.company) && keyOf(a.company) === keyOf(b.company) && Date.parse(a.starts) === Date.parse(b.starts);
  for (const mine of calls) {
    const other = calls.find((call) => call !== mine && !oneCall(call, mine) && Date.parse(call.starts) < over(mine) && Date.parse(mine.starts) < over(call));
    if (!other) continue;
    const { n, company } = other;
    // Once the message has gone out, this is what the lists say in place of the warning.
    const sent = mine.asks === 'sent' ? 'You asked for another time' : !mine.asks && other.asks === 'sent' ? `You asked ${company} for another time` : null;
    const asked = mine.asks ? { draft: ', so your reply asks for another time.', sent: `. ${sent}.` }[mine.asks]
      : { draft: `. Your reply to ${company} asks for another time.`, sent: `. ${sent}.` }[other.asks] ?? ', so the two overlap. Ask one of them for another time.';
    list.find((entry) => entry.n === mine.n).clash = { n, company, asked: Boolean(mine.asks ?? other.asks), sent, say: `${company} is at ${atWords(other.at, other.there)} the same day${asked}` };
  }
  return list;
}

export function loadApplications(root = getCallbackRoot(), { followUps = new Map(), today = localToday(), jobs = loadJobs(root, { now: new Date(`${today}T12:00`) }) } = {}) {
  const jobOf = new Map(jobs.flatMap((job) => job.ids.map((id) => [id, job])));
  const tests = openTests(root);
  const { cover_letter: letters, location, compensation } = readProfile(root);
  const mine = letters?.notice_period_days ?? null;
  const projects = (approvedCv(root)?.projects ?? []).map(({ name }) => plain(name)).filter(Boolean);
  const reportOf = (row) => row.report?.match(/\[(\d+)\]/)?.[1] ?? null;
  const { rows } = loadTrackerRows(root);
  const [wroteTo, keyOf, asks, strangers] = [askedLast(root, today), loadNameBook(root), placesAsked(root), writesFirst(root)];
  /** At a client of their employer a note can reach their manager. */
  const clients = new Set(strangers ? (readJson(path.join(root, 'data', 'companies.json')) ?? []).filter(({ client }) => client).map(({ name }) => keyOf(name)) : []);
  // Of two jobs they signed for, the newest is the one they take.
  const signings = rows.filter((row) => /^hired$/i.test(row.status) && !(reportOf(row) && seeKit(reportOf(row), root)?.settle?.looking));
  const line = signings.length > 1 ? signedOn(root) : new Map();
  const [signed] = signings.sort((a, b) => (line.get(String(b.num)) ?? -1) - (line.get(String(a.num)) ?? -1));
  const staying = Boolean(signed && reportOf(signed) && seeKit(reportOf(signed), root)?.keeps);
  const choice = signed && chosen({ company: plainName(signed.company), keeps: staying });
  // As long as that company still checks their past, the job can fall through, so nobody else hears a no yet.
  const checking = Boolean(signed && reportOf(signed)) && settling(reportOf(signed), plainName(signed.company), root, today).check === true;
  const changed = signed ? lastChanges(root) : new Map();
  const calls = [];
  // They told me that they have no LinkedIn, so an empty box for it is their answer.
  const noLinkedIn = readJson(path.join(root, 'data', 'questions.json'))?.linkedin?.answer?.value === 'no';
  const isLeft = (a) => a.needs_you && !a.answer && !(noLinkedIn && LINKEDIN.test(sameQuestion(a.question)));
  /** What they have where they work now, to hold its offer against. */
  const haveNow = (kit) => ({ role: presentJobs(root).find((job) => oneOf([kit.company])(job.company))?.role ?? null, pay: earnsNow(root) });
  /** They have resigned for one of these jobs and have not begun there, so nothing is said of resigning any more. */
  let left;
  const gone = () => (left ??= rows.filter((row) => /^(hired|rejected|discarded)$/i.test(row.status) && reportOf(row)).map((row) => seeKit(reportOf(row), root)).filter((kit) => kit?.settle?.resigned_on && !kit.keeps).flatMap(({ settle: { resigned_on, last_day, start_on }, offer }) => {
    const last = dates({ country: ruleCountry(location?.country), today, days: mine, resigned: resigned_on, agreed: last_day }).last_day;
    return last && (last >= today || (start_on ?? offer?.package?.start_on) > today) ? [{ resigned_on, last_day: last }] : [];
  }))[0] ?? null;
  const read = (kit) => {
    if (!kit?.offer) return null;
    const figures = (offer) => offerFigures(offer, { today, ...(!kit.keeps && { mine, gone: gone() }), country: ruleCountry(location?.country), projects });
    const phone = onPhone(kit.offer, kit.replies, figures);
    return { ...(kit.keeps && { now: haveNow(kit) }), ...(phone && { phone }), figures: figures(kit.offer), not_written: kit.offer.promised.filter((p) => p.state !== 'in the offer' && !restIsSame(p.promise)).map((p) => p.promise), changes: kit.offer_before ? offerChanges(kit.offer_before, kit.offer) : null, points: [...(kit.keeps ? [] : offerVisa(location, kit.offer, today)), ownProject(kit.offer, projects), askForPapers(kit.offer)].filter(Boolean) };
  };
  /** The offer they told me to mention to this company, while they still have it to decide on. */
  const inHand = (kit) => {
    const row = kit?.sooner && rows.find((other) => /^offer$/i.test(other.status) && String(Number(reportOf(other))) === kit.sooner.offer);
    const theirs = row && loadKit(kit.sooner.offer, root);
    return row && !scamFrom(theirs) && !tookBack(theirs) && !(theirs?.offer && saidYes(theirs, followUps.get(String(row.num)))) ? { company: plainName(row.company), by: answerBy(theirs, read(theirs)) } : null;
  };
  return pointOutClashes(oneAtATime(rows.map((row) => {
    const report = reportOf(row);
    const n = report ? String(Number.parseInt(report, 10)) : null;
    const seen = report ? seeKit(report, root) : null;
    // A goodbye is for somebody who signed. When that is off, or they look again, this company counts as it did before.
    const kit = seen && !signed && (seen.out_since || seen.messages?.some(({ purpose }) => purpose === 'withdraw')) ? { ...seen, out_since: undefined, messages: seen.messages?.filter(({ purpose }) => purpose !== 'withdraw') } : seen;
    const url = extractCellUrl(row.url) || kit?.url || '';
    const score = parseScore(row.score) || null; // "N/A" is no score, and never a bad one
    const wrong = kit?.cv?.untrue?.length > 0; // it is not ready until a CV without that line is saved
    const asked = stageOf(row.status, Boolean(kit?.cv && kit.letter != null && !wrong));
    // Once it went out, an open question only counts when I know that their form asked it.
    const guessed = !/^(ready|looked)$/.test(asked) && !kit?.real_questions && !kit?.form_read;
    const unanswered = guessed ? 0 : kit?.answers?.filter(isLeft).length ?? 0;
    // The job as the list shows it, so one that is still open somewhere else is open here too.
    const job = /^(ready|looked)$/.test(asked) && url ? jobOf.get(jobId(url)) : null;
    const stage = job?.trust.verdict === 'closed' ? 'closed' : asked;
    const past = hasClosed(job?.read?.closes_on, today);
    // After a long rest, a page I have not opened since says nothing about today.
    const unseen = Boolean(job) && daysFrom(localToday(new Date(job.opened ?? job.foundAt)), today) > OLD_AFTER_DAYS;
    const late = stage !== 'closed' && job?.said !== 'open' && (past || unseen);
    const entry = followUps.get(String(row.num));
    const bait = stage !== 'closed' && !/^hired$/i.test(row.status) ? scamFrom(kit) : null;
    const scam = bait && `${bait.call ? 'Their call sounds' : 'A message from them reads'} like a job scam. Pay nothing and send no papers.`;
    const hand = inHand(kit);
    const at = standsAt(row.status, kit, today);
    const offer = read(kit);
    if (offer?.phone) offer.phone.asked = offerAnswered(kit, entry, offer.phone);
    // Once they have said yes, no day runs any more.
    const agreed = offer ? saidYes(kit, entry) : null;
    // A yes from after they signed is for a better offer, so nobody there hears a no.
    const better = /^offer$/i.test(row.status) && agreed > changed.get(String(signed?.num));
    const signed_with = signed && row !== signed && !better && stage !== 'closed' && (!/^hired$/i.test(row.status) || signings.includes(row)) ? plainName(signed.company) : null; // a goodbye is all that is left to do
    // A company that made them an offer hears a no from them, also when they never said who writes it. Where they work now hears it with their resignation.
    const unread = unsaved(kit?.replies);
    // An invitation from anybody else needs no yes any more. The goodbye comes first, and what they wrote stands folded under it.
    const aside = Boolean(signed_with && unread) && !checking && !kit.keeps && /^(interview|test|question|receipt|other)$/.test(unread.kind) && !unread.scam && !unread.elsewhere && !unread.unsure;
    const no = signed_with && (/^(offer|hired)$/i.test(row.status) || aside) && !kit?.out_since && !kit?.keeps ? { purpose: 'withdraw', on: today, why: `${choice}. Once ${staying ? 'what you agreed there is in writing' : 'no background check or visa is open there any more'}, ${/^hired$/i.test(row.status) ? `read what your contract with ${plainName(row.company)} says about leaving before the first day, and tell them` : 'tell them no'}.`, ...(/^(responded|assessment|interview|offer)$/i.test(row.status) && { asked: 'others' }) } : null;
    const took_back = tookBack(kit);
    const answer_by = agreed || took_back || /^hired$/i.test(row.status) ? null : answerBy(kit, offer);
    const asks_for = scam ? { stop: scam } : no ?? nextMessage({ status: at, entry, kit, offer: hand, today, post: () => (url ? loadPost(jobId(url), root) : null) });
    const until = signed_with && /^offer$/i.test(row.status) ? waitsUntil(kit, answer_by, changed.get(String(row.num)) ?? row.date) : null;
    // Nobody holds a place for them after that day, so what they have to do themselves goes before this no.
    const wanted = until < today && asks_for?.purpose === 'withdraw' ? { ...asks_for, on: kit?.out_since > until ? kit.out_since : until, passed: true } : asks_for;
    const rests = Boolean(signed_with) && (wanted ? Boolean(wanted.purpose) && wanted.purpose !== 'withdraw' : /^(applied|responded|assessment)$/i.test(at));
    const planned = rests ? { stop: `${choice}, so there is nothing to ask them for. If they write to you, paste it here.`, out: true } : wanted;
    const meets = planned?.purpose === 'thank_you' && planned.on === kit.interview_on && isBooked(kit, today);
    const message = meets ? null : planned;
    const no_answer = neverAnswered(row.status, kit);
    const off = calledOff(kit);
    const ahead = stillAhead({ status: at, message, interview_on: kit?.interview_on, off }, today);
    const been = /^interview$/i.test(at) && !ahead; // there is something else to write only once it has been
    const open = tests.get(n);
    const asked_for = /^assessment$/i.test(row.status) || (/^offer$/i.test(row.status) && Boolean(open) && testAfterOffer(kit)) || (/^interview$/i.test(row.status) && Boolean(open && kit?.test) && besideTalk(open, kit, today));
    // One they only spoke of on the phone is no test to do. It is one once they send it.
    const test = asked_for && !kit?.test?.comes && !kit?.test?.sent && !kit?.no_test && !kit?.out_since && !scam && !signed_with ? { what: kit?.test?.what ?? open?.subject ?? null, due: open && dueWords(open), hours_left: open?.hoursLeft ?? null, on: open?.hoursLeft == null ? null : localToday(new Date(open.deadline)), soon: Boolean(open?.warn || open?.overdue) } : null;
    if (test) test.later = ahead && Boolean(kit.interview_on) && talkFirst(test, kit.interview_on, today);
    const due = message?.on <= today && !(test && message.purpose === 'chase') ? message.on : null; // they wait for the test, so nobody asks them for news
    const wrote = Boolean(unread) && !aside;
    const newest = kit?.messages?.[0];
    const all = standing(kit, entry);
    const { sent, heard } = all;
    // A test that came after the offer has its own place, so what is owed here is owed to the offer.
    const ofOffer = stage === 'offer' ? besideOffer(kit, entry, false) : null;
    const { word, asked: request, draft, owes: waiting } = ofOffer ?? all;
    // An answer from before an interview has nothing left to settle once it is over, whatever comes after it.
    const about = request ?? word ?? draft;
    const reading = stage === 'offer' && !offer && listWork(root).filter(isWork('offer', n)).some((item) => UNDER_WAY.test(item.status));
    const spoken = /^offer$/i.test(row.status) && onlySaid(kit) && !reading;
    const owes = waiting && !scam && !signed_with && !kit.out_since && (spoken || (MOVING.test(row.status) && !(!isBooked(kit, today) && beforeTalk(kit, about.at)) && !(kit.met && (about.interview?.on === kit.met.on || localToday(new Date(about.kept ?? about.at)) < kit.met.on)) && !(about.at < kit.no_show?.at)));
    const called = Boolean((unread ?? (owes && about))?.call);
    const ask_letter = spoken && owes && about?.kind === 'offer';
    const wants = owes ? { purpose: 'reply' } : planned;
    const promised = MOVING.test(row.status) && !signed_with && !scam && !kit?.out_since ? (kit?.promised ?? []).filter(({ done }) => !done) : [];
    const drafted = Boolean(draft) && draft.purpose === wants?.purpose && draft.by === wants.by; // a note that names a day they no longer have is written again
    const answer_at = (answer_by && kit?.replies?.find((reply) => reply.answer_by === answer_by)?.answer_at) || null;
    const applied = entry?.appliedDate ?? row.date;
    const waits = scam || rests ? null : whoWaits({ status: at, entry, kit, applied, owes, wrote, been, test, answer_by, today });
    // Tomorrow counts too, unless they have asked for more time: Today says then that the company wants the answer.
    const theirs = (Boolean(offer) || spoken) && waits?.on === 'them' && answer_by !== today && !(answer_by === plus(today, 1) && !waits.time);
    // The day that comes first goes first. An offer they have answered has nothing left for them before its last day.
    if (test && stage === 'offer') test.later = answer_by >= today && !(test.on <= answer_by) && !(offer && answer_by !== today && offerAnswered(kit, entry));
    const call = unread?.interview?.starts ? unread.interview : /^(interview|offer)$/i.test(at) && kit?.interview?.on === kit?.interview_on ? kit?.interview : null;
    if (call?.starts && call.on >= today && !scam && !kit.out_since) calls.push({ ...call, n, company: plainName(row.company), asks: !newest?.moves || newest.at < (kit.replies?.[0]?.at ?? '') ? null : draft ? 'draft' : 'sent' });
    // The study said to wait, or to skip it. The next step must not say apply, unless they read it and want the job anyway.
    const said = kit?.decided ? 'Apply' : kit?.evaluation?.decision;
    const found = !/^(ready|looked)$/.test(stage) ? null : scam ? { what: scam } : kit?.decided ? null : againstJob(job, compensation?.minimum) ?? settledBy(job?.said, studyDoubt(kit));
    const untrue = wrong && stage === 'looked' ? (listWork(root).filter(isWork('cv', jobId(url))).some((item) => UNDER_WAY.test(item.status)) ? 'writing' : 'stopped') : null;
    const skip = said === 'Skip' && !found;
    // It scores well and I only see a real chance of a no. That is said, and it holds nothing up.
    const try_it = said === 'Consider' && score >= WORTH_APPLYING;
    const doubt = late || Boolean(found) || (stage === 'ready' ? Boolean(said) && said !== 'Apply' && !try_it : stage === 'looked' && said === 'Skip');
    // A good match with one open question: they hear the question before they spend an evening on it.
    const check = stage === 'looked' && !doubt && score >= WORTH_APPLYING && Boolean(said) && said !== 'Apply' && !try_it && Boolean(kit.evaluation.ask_first?.[0]);
    const who = /^(ready|looked)$/.test(stage) ? wroteTo.get(keyOf(plainName(row.company))) : null;
    const weak = stage === 'ready' && kit?.cv?.review?.advance === 'no'; // I read the CV as they would, and they would say no
    const hope = who ? askedAt(who, job?.read?.closes_on, today) : null;
    // Not when it closes before they may answer.
    const first = stage === 'ready' && !doubt && !weak && !asks.has(keyOf(plainName(row.company))) && !(job?.read?.closes_on <= plus(today, GIVE_THEM)) ? writeBefore(kit, job?.known, strangers && !clients.has(keyOf(plainName(row.company))) && !wantsNoNotes(url && loadPost(jobId(url), root))) : null;
    return {
      n, row: String(row.num), report_link: row.report, job_id: url ? jobId(url) : null, url, company: plainName(row.company), title: row.role, date: row.date, applied, dated: Boolean(entry?.appliedDate), unsent: entry?.appDateSource === 'evaluation-date-fallback' && !/^applied$/i.test(row.status), status: row.status, score, words: score === null ? null : fitWords(score),
      stage, next: nextStep({ stage, status: at, score, skip, due: due && message.purpose, offered: Boolean(kit?.offer), spoken, ask_letter, reading, doubt, late, test, wrote, been, untrue, signed_with, owes: owes && (kit.interview_on !== today || been), called, scam, asked: hope, no_answer, keeps: Boolean(kit?.keeps), promised: promised.length > 0, weak, write_first: first, stops: Boolean(message?.stop), new_letter: Boolean(offer?.phone) && !offer.phone.asked && !agreed }), weak, doubt, near: stage === 'ready' && doubt && !late && !found && comesClose(kit), skip, late, untrue, written: kit?.cv ? 'cv' : kit?.letter ? 'letter' : null, yours: isYours({ stage, status: at, due: lapsed({ due, message }, today) ? null : due, test: longPast(test?.on, today) ? null : test, wrote, been, owes, scam, asked: hope, signed_with, theirs: theirs || (longPast(answer_by, today) && !(kit.interview_on >= today)), promised: promised.some(({ by }) => !longPast(by, today)) }), promised, check, maybe: stage === 'looked' && !doubt && try_it ? kit.evaluation.verdict : null, signed_with, staying: Boolean(signed_with) && staying, ...(signed_with && checking && { checking }), keeps: Boolean(kit?.keeps), due, message, test, wrote, ...(aside && { aside }), passed: unread ? passedIn(unread, today) : null, ...(called && { called }), owes, scam, asked: hope, sent: sent.map(({ num, date, notes }) => ({ num, date, ...(notes === TEST_REPLY && { test: true }), ...(notes === THANKS && { thanks: true }) })), waits, meets, may_be_no_show: /^interview$/i.test(at) && !scam && !signed_with && !kit?.out_since && mayBeNoShow(kit ?? {}, today, Date.now(), entry) && (kit.interview_on >= plus(today, -1) || /^(?:thank_you|chase)$/.test(asks_for?.purpose)), draft: draft?.at ?? null, test_reply: (ofOffer && test && besideOffer(kit, entry, true).draft?.at) || null, drafted, unanswered, question: kit?.evaluation?.ask_first?.[0] ?? null, found: found?.what ?? null, here: 1, after: null, rescored: job?.rescored ?? null, late_why: !late ? null : past ? 'Its closing date has passed, though the page was still up.' : 'I have not opened its page for more than two months.', closing: stage === 'closed' ? null : late ? past ? 'Its closing date has passed' : 'It may have closed' : job?.closing ?? null, off, ahead, met: kit?.met ? { on: kit.met.on, round: kit.met.round } : null, interview_on: kit?.interview_on ?? null, ...(kit?.interview && kit.interview.on === kit.interview_on ? { interview_at: kit.interview.at, interview_there: kit.interview.there ?? null, interview_round: kit.interview.round } : { interview_at: null, interview_there: null, interview_round: null }), clash: null, first: Boolean(kit?.first), has_cv: Boolean(kit?.cv),
      person: /^applied$/i.test(row.status) && !kit?.replies?.length && !rests && !message?.stop ? personToWrite(kit, applied, today) : null,
      // An offer is held against the post I saved, and what is over has no post to watch.
      post_now: /^(applied|interview)$/.test(stage) && (kit?.post_now?.closed || kit?.post_now?.changes?.length) ? kit.post_now : null,
      no_answer, put_aside: no_answer && kit.outcome.by_itself ? kit.outcome.at : null,
      write_first: first,
      offer: offer && { ...offer, answered: offerAnswered(kit, entry), asked: Boolean(ofOffer?.asked) }, spoken, ask_letter, stranger: unread?.unsure ? unread.at : null, reading, countries: countriesOf(kit), heard, agreed, answer_by, answer_at, in_hand: hand, took_back, against: Boolean(unread?.against?.length), times: !scam && unread?.interview?.times?.length ? unread.interview.times.filter((time) => !(Date.parse(time.starts) <= Date.now())).map((time) => ({ ...time, minutes: unread.interview.minutes })) : null,
    };
  }).filter((entry) => entry.n).sort((a, b) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage) || turn(a) - turn(b) || runsOut(a, today).localeCompare(runsOut(b, today)) || String(a.interview_on ?? '9').localeCompare(String(b.interview_on ?? '9')) || a.late - b.late || Boolean(b.closing) - Boolean(a.closing) || a.doubt - b.doubt || (b.score ?? 0) - (a.score ?? 0)), today, keyOf), calls, keyOf);
}
