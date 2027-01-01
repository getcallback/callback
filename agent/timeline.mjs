/**
 * Who writes next, and when. The engine's cadence sets the days; what is known about this application
 * (an interview that has been, a day they promised) says which message it is, and when to stop.
 */
import path from 'node:path';
import { analyze, parseFollowups } from '../engine/followup-cadence.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { countryCodeOf } from '../engine/providers/_country.mjs';
import { clockAt, MESSAGE_NAMES, TEST_REPLY, unsaved, YES_REPLY } from '../web/src/lib/applications.mjs';
import { dayWords as shortDay, midSentence } from '../web/src/lib/interviews/words.mjs';
import { onlyPromises } from '../web/src/lib/money.mjs';
import { readText } from './kits.mjs';

/** A thank-you later than this reads as an afterthought. */
const THANKS_WITHIN = 3;
/** Nobody has to write to one company more often than this while it stays quiet. */
const MOST_UNANSWERED = 3;
/** What the log calls the note that says they are out. */
const GOODBYE = /^Withdrawing your application$/;
/** What the log says about a note that asked them to decide sooner, and about a thank-you (`MESSAGE_NAMES` in applications.mjs of the app). */
const SOONER = /^Asking them to (?:answer faster|decide sooner)$/; // the second stands in older logs
export const THANKS = 'Your thank-you';
/** The note that goes out after a phone call. It thanks them for the call. */
const AFTER_CALL = 'Your note after the call';
/** What it says about a note that asks for more time. It answers nothing. */
const MORE_TIME = 'Asking for more time';
const ASKED_TIME = 'You asked for more time';
/** These can go out after an offer came, and none of them answers it. */
const NO_ANSWER = new Set([MORE_TIME, TEST_REPLY, THANKS, MESSAGE_NAMES.chase, MESSAGE_NAMES.follow_up, MESSAGE_NAMES.new_time, MESSAGE_NAMES.sooner]);

/** Every follow-up sent and due, by tracker row, from the engine's own calculator. It sets no days for an offer, but what went out about one counts too. */
export async function cadence(root) {
  const { entries } = analyze(root);
  const all = new Map(entries.map((entry) => [String(entry.num), entry]));
  for (const [row, followups] of Map.groupBy(parseFollowups(readText(path.join(root, 'data', 'follow-ups.md'))), ({ appNum }) => String(appNum))) if (!all.has(row)) all.set(row, { followups });
  return all;
}

export const plus = (day, days) => {
  const date = new Date(`${day}T12:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
/** How many days `b` is after `a`. */
export const daysFrom = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
/** Where people work from Sunday to Thursday. */
const FRIDAY_OFF = new Set(['BD', 'BH', 'DZ', 'EG', 'IL', 'IQ', 'JO', 'KW', 'LY', 'MV', 'OM', 'PS', 'QA', 'SA', 'SD', 'SY', 'YE']);
const weekendIn = (countries) => (countries?.length && countries.every((name) => FRIDAY_OFF.has(countryCodeOf(name))) ? [5, 6] : [0, 6]);
/**
 * The public holidays that have the same date every year, where people look for work most.
 * shortcut: no holiday that moves (Easter, Diwali, Lunar New Year, bank holidays on a Monday), except in the US, where the law gives a rule for each. A list of days when a missed one costs somebody more than a day.
 */
const HOLIDAYS = { IN: ['01-26', '08-15', '10-02'], US: ['06-19', '07-04', '11-11'], GB: ['12-26'], DE: ['05-01', '10-03', '12-26'], CA: ['07-01', '12-26'], AU: ['01-26', '04-25', '12-26'], SG: ['05-01', '08-09'], NL: ['04-27', '12-26'], IE: ['03-17', '12-26'] };
const EVERYWHERE = ['01-01', '12-25'];
/** The US ones by rule: in this month, the weekday that falls in the seven days from this date. The fourth Thursday of November is in the week from the 22nd. */
const US_RULES = { '01': [1, 15], '02': [1, 15], '05': [1, 25], '09': [1, 1], 10: [1, 8], 11: [4, 22] };
const isHoliday = (day, code) => {
  const fixed = (on) => [...EVERYWHERE, ...(HOLIDAYS[code] ?? [])].includes(on.slice(5));
  if (fixed(day) || code !== 'US') return fixed(day);
  const [weekday, date, [on, from] = []] = [new Date(`${day}T12:00Z`).getUTCDay(), Number(day.slice(8)), US_RULES[day.slice(5, 7)]];
  // A US holiday on a Saturday is kept on the Friday before, and one on a Sunday on the Monday after.
  return (weekday === on && date >= from && date < from + 7) || (weekday === 5 && fixed(plus(day, 1))) || (weekday === 1 && fixed(plus(day, -1)));
};
export const onWeekend = (day, countries) => weekendIn(countries).includes(new Date(`${day}T12:00Z`).getUTCDay());
/** Does nobody work there on this day: a weekend, or a holiday I know of? With several countries, only when all of them rest. A country nobody has named rests on Saturday and Sunday. @param {string} day @param {string[]} [countries] */
export const isDayOff = (day, countries) => onWeekend(day, countries) || (countries?.length ? countries : [null]).every((name) => isHoliday(day, name && countryCodeOf(name)));
/** The countries of a job, as my study found them. */
export const countriesOf = (kit) => kit?.evaluation?.where?.countries ?? [];
/** The first working day after a day they promised, in these countries. */
export const workingDayAfter = (day, countries) => {
  let after = plus(day, 1);
  while (isDayOff(after, countries)) after = plus(after, 1);
  return after;
};
/** The day itself, or the working day after when nobody works on it: LinkedIn counted 8% fewer replies than usual to notes sent on a Saturday. */
const onWorkingDay = (day, countries) => workingDayAfter(plus(day, -1), countries);
/** The day itself, or the last working day before it. */
export const workingDayBy = (day, countries) => (isDayOff(day, countries) ? workingDayBy(plus(day, -1), countries) : day);
export const dayWords = (day) => new Date(`${day}T00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

/** "in 5 hours, today at 6 pm", "on Friday at 6 pm": when a test is due, or that it is past. */
export function dueWords({ deadline, hoursLeft: hours }, now = new Date()) {
  if (hours === null) return 'with no deadline I know of';
  if (hours < 0) return 'past its deadline';
  const at = new Date(deadline);
  const left = hours < 1 ? 'within the hour, ' : hours <= 48 ? `in ${Math.floor(hours)} ${Math.floor(hours) === 1 ? 'hour' : 'hours'}, ` : '';
  const day = at.toLocaleDateString('en-CA') === now.toLocaleDateString('en-CA') ? 'today' : `on ${at.toLocaleDateString('en-GB', hours < 144 ? { weekday: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' })}`;
  return `${left}${day} at ${clockAt(at)}`;
}

const dayOf = (at) => localToday(new Date(at));
/** When they wrote it, if the message says so. If not, I only know when I was shown it. */
const wroteOn = ({ dated, at }) => dated ?? dayOf(at);

/** What they wrote about a call or a meeting, newest first. */
export const invitations = (kit) => kit?.replies?.filter((reply) => reply.kept && !reply.scam && reply.interview) ?? [];

/** The newest message that says what happens in the talk that is ahead, or else the newest about it. Null when I have read none: one about a talk they have had, or about another round, is not about this one. */
export function aboutTalk(kit, today = localToday()) {
  const ahead = kit?.interview_on >= today;
  const last = kit?.interview_on < today ? kit.interview_on : kit?.met?.on;
  const theirs = invitations(kit).filter(({ at, interview: { on, round, says } }) => says && !(on ? on <= last : dayOf(at) < last) && !(ahead && round && kit.interview?.round && round !== kit.interview.round));
  return theirs.find(({ interview }) => interview.says.length) ?? theirs[0] ?? null;
}

/** The tracker has room for one of the two. A talk on or after the day their test came is still what this is about, so the test does not push it out. */
export function standsAt(status, kit, today) {
  const test = kit?.replies?.find((reply) => reply.kept && !reply.scam && reply.test);
  return /^assessment$/i.test(status) && kit?.interview_on >= (test ? dayOf(test.at) : today) ? 'Interview' : status;
}
/** What went out after something of `at`. `logged`: how many had gone by then. Without it, or where it is too low, the day decides. @param {object[]} sent oldest first */
const sentSince = (sent, { at, logged = 0 }) => sent.slice(Math.max(logged, sent.filter(({ date }) => date < dayOf(at)).length));

/**
 * What waits between the user and one company, from everything that went back and forth, in order. Every screen gets it from here.
 * `counts`: which of the notes that went out settle something here.
 * @returns {{ sent: object[], word: object | null, heard: string | null, asked: object | null, owes: boolean, draft: object | null }} `sent`: oldest first. `word`: the last message from them that says something, and `heard` its day. `asked`: the last one that still waits for an answer, which a later one that asks nothing does not hide. `owes`: something is still to be answered. `draft`: my newest message, while it has not gone out, they have not written since and no offer of theirs has come.
 */
export function standing(kit, entry, counts = () => true) {
  const sent = [...(entry?.followups ?? [])].sort((a, b) => a.date.localeCompare(b.date) || a.num - b.num);
  const theirs = kit?.replies?.filter((reply) => reply.kept && !reply.scam && (reply.answer || !/^(receipt|other)$/.test(reply.kind))) ?? [];
  const since = (one) => sentSince(sent, one).filter(counts);
  const settled = (reply) => since(reply).length > 0 || (reply.kind === 'test' && [kit.test?.sent, kit.no_test].some((day) => day >= dayOf(reply.at)));
  const [word = null] = theirs;
  const asked = theirs.find((reply) => reply.answer && !settled(reply)) ?? null;
  const newest = kit?.messages?.[0];
  const named = newest?.purpose === 'more_time' && kit.replies?.find((reply) => reply.kept && !reply.scam && reply.answer_by); // a note for more time asks nothing new once they have named a day
  const late = (/^(reply|follow_up|chase)$/.test(newest?.purpose) && ((newest.purpose === 'reply' && asked) || word)?.at > newest.at) || named?.at > newest?.at || kit?.offer?.at > newest?.at; // an offer they pasted is no message of `word`, and it has a reply of its own
  const draft = newest && !late && !since(newest).length ? newest : null;
  return { sent, word, heard: word && wroteOn(word), asked, owes: Boolean(asked) || (!(word && settled(word)) && draft?.purpose === 'reply'), draft };
}

/** Does this reply answer their message about a test? */
export const forTest = (kit, { purpose, at, answers }) => purpose === 'reply' && Boolean(kit.replies?.find((reply) => (answers ? reply.at === answers : reply.answer && !reply.scam && reply.at <= at))?.test);
/** A test beside an offer is a thread of its own: what goes out in one settles nothing in the other. @param {boolean} test the thread of the test, or that of the offer */
export const besideOffer = (kit, entry, test) => standing({ ...kit, offer: test ? null : kit?.offer, replies: kit?.replies?.filter((reply) => Boolean(reply.test) === test), messages: kit?.messages?.filter((message) => forTest(kit, message) === test) }, entry, ({ notes }) => (notes === TEST_REPLY) === test);

/** Whether the first answer to their offer has gone out, whatever they wrote since. `from`: the offer, or what they said about it later. */
export const offerAnswered = (kit, entry, from = kit.offer) => sentSince(standing(kit, entry).sent, from).some(({ notes }) => !NO_ANSWER.has(notes));
/** The day they said yes to the offer as it is now, or null. A new version of it asks again. */
export const saidYes = (kit, entry) => sentSince(standing(kit, entry).sent, kit.offer).findLast(({ notes }) => notes === YES_REPLY)?.date ?? null;

/** They said that they want them, on the phone or in an email without a figure, and the offer itself has not come. */
export function onlySaid(kit) {
  const said = !kit?.offer && kit?.replies?.find((reply) => reply.kept && !reply.scam && reply.kind === 'offer');
  return Boolean(said) && (Boolean(said.call) || onlyPromises(said.text));
}

/**
 * Who waits for whom, and since when, in the same words on every screen. Null when nobody does, or when I cannot know.
 * @param {{ status: string, entry?: object, kit?: object | null, applied: string, owes: boolean, wrote: boolean, been: boolean, test: object | null, answer_by: string | null, today: string }} input `applied`: the day they applied. The rest is as `nextStep` has it.
 * @returns {{ on: 'you' | 'them' | null, since: string | null, line: string, last?: string } | null} `last`: the day of the last thing that happened, or the day they promised an answer by
 */
export function whoWaits({ status, entry, kit, applied, owes, wrote, been, test, answer_by: by, today }) {
  const at = status.toLowerCase();
  if (!/^(applied|responded|assessment|interview|offer)$/.test(at) || kit?.out_since) return null;
  const { sent, word, asked } = standing(kit, entry);
  const day = (date) => midSentence(shortDay(date, new Date(`${today}T12:00`)));
  const when = (date) => (/^(today|tomorrow|yesterday)$/.test(day(date)) ? day(date) : `on ${day(date)}`);
  const you = (since) => ({ on: 'you', since, line: `They are waiting for you.${since ? ` ${since}.` : ''}` });
  const how = (reply) => (reply?.call ? 'You talked' : reply?.dated ? 'They wrote' : 'You showed me their message');
  const theyWrote = (reply) => `${how(reply)} ${when(wroteOn(reply))}`;
  if (wrote) return unsaved(kit.replies).answer ? you(theyWrote(unsaved(kit.replies))) : null;
  const answered = word && sentSince(sent, word).length > 0;
  // An offer on the phone that asks for nothing comes in writing next, so that is their turn.
  if (at === 'offer' && (owes || !onlySaid(kit))) {
    const { word: about } = besideOffer(kit, entry, false);
    const theirs = kit?.offer && !(kit.offer.at <= about?.at) ? kit.offer : about;
    const on = kit?.interview_on;
    const talk = on > today || (on === today && Date.parse(kit.interview?.starts) > Date.now()) ? `You talk to them ${when(on)}` : null;
    // They have answered a note for more time once they name a day after it, and then it is the user's turn again.
    const named = kit?.replies?.find((reply) => reply.kept && !reply.scam && reply.answer_by);
    const settles = (note) => (note.notes === MORE_TIME ? !named || sentSince(sent, named).includes(note) : theirs === kit?.offer ? !NO_ANSWER.has(note.notes) : note.notes !== TEST_REPLY);
    if (!theirs || !sentSince(sent, theirs).some(settles)) return you([by ? `They ${by < today ? 'wanted' : 'want'} your answer by ${day(by)}` : word && theyWrote(word), talk].filter(Boolean).join('. ') || null);
  }
  if (owes) return you(word && theyWrote(asked ?? word));
  const task = test && kit?.replies?.find((reply) => reply.kept && !reply.scam && reply.test);
  if (test) return you(task ? `${task.call ? 'They told you about' : task.dated ? 'They sent' : 'You showed me'} the test ${when(wroteOn(task))}` : null);
  if (at === 'responded' && !word) return you(null);
  const meet = at === 'interview' ? kit?.interview_on : null;
  if (meet && !been) return { on: null, since: `You meet ${when(meet)}`, line: 'Nobody is waiting until you meet.' }; // the card under it has the day
  const mine = !word || answered ? sent.at(-1)?.date : null;
  const comes = kit?.test?.comes >= today && kit.test.comes;
  const promised = comes ? `Their test comes ${when(comes)}` : kit?.hear_by && !(mine > kit.hear_by) ? `They said they would write by ${day(kit.hear_by)}` : null;
  if (at === 'interview' && !meet && !answered && !promised && !calledOff(kit) && !testIn(kit, word)) return null; // they have not told me the day
  const missed = noShow(kit);
  // The last thing that happened. On one day, what stands later here came later.
  const [last, what] = [[applied, 'You applied'], [word && wroteOn(word), how(word)], [meet, 'You met'], [kit?.test?.sent, 'You sent the test in'], [kit?.no_test, 'You said no to the test'], [mine, { [MORE_TIME]: ASKED_TIME, [YES_REPLY]: 'You said yes' }[sent.at(-1)?.notes] ?? 'You wrote'], [missed && !sentSince(sent, missed).length && missed.on, 'They did not come']].filter(([date]) => date).sort(([a], [b]) => a.localeCompare(b)).at(-1);
  const since = promised ?? `${what} ${when(last)}`;
  return { on: 'them', since, line: `You are waiting for them. ${since}.`, last: promised && kit.hear_by > last ? kit.hear_by : last, ...(what === ASKED_TIME && { time: true }) };
}

/** They wrote last to send a test, on the way to a talk with no day yet, and it has gone in. */
const testIn = (kit, word) => word?.kind === 'test' && Boolean(kit.test?.sent) && invitations(kit).length > 0;

/** The talk that nobody from the company came to, until they write again or it has a new day. */
export const noShow = (kit) => (kit?.no_show?.on && !kit.interview_on && !(standing(kit).word?.at > kit.no_show.at) ? kit.no_show : null);
/** Can nobody have come to it? Once the talk should have begun. Not after they thanked them for it or went over it with me, nor once the company has written since, and nobody was to come to one they record. */
export function mayBeNoShow(kit, today, now = Date.now(), entry = undefined) {
  const { interview_on: day, interview, review } = kit;
  const { heard, sent } = standing(kit, entry);
  return Boolean(day) && !sent.some(({ date, notes }) => notes === THANKS && date >= day) && day <= today && review?.on !== day && !(heard > day) && !(interview?.on === day && (interview.round === 'recorded' || Date.parse(interview.starts) > now));
}

/** They took the interview off, or did not come, and have named no new day. */
export const calledOff = (kit) => Boolean(noShow(kit) || (!kit?.interview_on && kit?.replies?.find(({ interview }) => interview)?.interview.off));

/** The ways a post says that nobody should write about an application, in English and in German. */
const NO_NOTES = [
  /(?<!\b(?:we|they|who|if you|i)\s+)\b(?:do not|don['’]t|refrain from|avoid)\s+(?:directly\s+)?(?:(?:call|phone|visit)(?:ing)?(?:,|\s+or|\s+and)*\s+)*(?:contact|e-?mail|messag|writ|follow(?:ing)?[ -]up|reach(?:ing)? out|chas)\w*[^:]{0,50}?\b(?:us|hiring (?:manager|team)s?|our (?:team|office|staff|hr)|(?:about|regarding|concerning) (?:[\w']+ ){0,4}application)\b/i,
  /(?<!\b(?:we|they|who|if you|i)\s+)\b(?:do not|don['’]t) follow up\b(?! on (?!(?:your|the|an?) (?:application|status)\b))/i,
  /\bno (?:(?:phone )?calls?(?:,|\s+or|\s+and)*\s+)?(?:e-?mails?|follow[ -]?ups?|(?:status )?(?:enquir|inquir)(?:y|ies))\b[^:]{0,40}\bplease\b|\bplease,? no (?:(?:phone )?calls?(?:,|\s+or|\s+and)*\s+)?(?:e-?mails?|follow[ -]?ups?|(?:status )?(?:enquir|inquir)(?:y|ies))\b/i,
  /\bvon\s+(?:[\p{L}-]+\s+){0,3}(?:rück|nach)fragen\b.{0,80}?\b(?:abzusehen|ab)\s*$/iu,
  /\bauf\s+(?:[\p{L}-]+\s+){0,3}(?:rück|nach)fragen\b.{0,60}?\bverzichten\b|\bverzichten\b.{0,30}\bauf\s+(?:[\p{L}-]+\s+){0,3}(?:rück|nach)fragen\b/iu,
  /\bbitte keine\s+(?:[\p{L}-]+\s+){0,2}(?:rück|nach)fragen\b/iu,
  /\b(?:kontaktier|schreib)(?:e|t|en)(?:\s+sie)?\s+uns\s+(?:bitte\s+)?nicht\s*$/iu,
];
/** It is said to agencies, only about the phone or about where to send the CV, or only for some time or some people. */
const NOT_THEM = /\b(?:agenc|staffing|headhunt|third[- ]part|vendor|unsolicited|recruit(?:ment|ing) (?:firm|compan|partner|consult)|recruiters\s*[:,]|personal(?:vermittl|dienst|berat)|vermittl|agentur|dienstleist)|\b(?:telephone|telefonisch\w*|whatsapp|before|until|unless|bevor|bis)\b|\b(?:if you are|wenn sie)\b|\bby (?:mobile )?phone\b(?!,? (?:or|and)\b)|\b(?:e-?mail|send|write)\w* (?:us )?(?:your|an?|any) (?:cvs?|resum[eé]s?|applications?|documents)\b/i;
/** Does the post say plainly that they want no notes about an application? A line about agencies can stand in the sentence before. */
export const wantsNoNotes = (post) => String(post ?? '').split(/(?<![.!?])[.!?]+(?:\s|$)|\n+/).some((said, i, all) => NO_NOTES.some((way) => way.test(said.trim())) && !NOT_THEM.test(`${all[i - 1] ?? ''} ${said}`));

/**
 * The next message to send, with the day for it, or why there is none.
 * @param {{ status: string, entry?: object, kit?: object | null, offer?: { by: string | null } | null, today: string, post?: () => string | null }} input `entry` from `cadence`. `post`: the text of the post I saved, read only when a follow-up would come next. `offer`: the one in their hand that they told me to mention to this company, with the day they have to answer it.
 * @returns {{ purpose: 'follow_up' | 'thank_you' | 'new_time' | 'chase' | 'reply' | 'withdraw' | 'sooner', on: string, why: string, by?: string } | { stop: string, out?: true } | null} `out`: they took another job.
 */
export function nextMessage({ status, entry, kit, offer = null, today, post = () => null }) {
  const at = status.toLowerCase();
  const { sent, word, owes } = standing(kit, entry);
  const last = sent.at(-1)?.date ?? null;
  const there = countriesOf(kit);
  if (kit?.out_since && /^(applied|responded|assessment|interview|offer)$/.test(at)) return sent.some(({ date, notes }) => date >= kit.out_since && GOODBYE.test(notes)) ? { stop: 'You told them you are no longer applying.', out: true } : { purpose: 'withdraw', on: kit.out_since, why: 'You are no longer applying, and they may be holding a place for you.' };
  // A thank-you sent before the day they promised does not settle the promise, though the engine drops its own date for it.
  const asks = kit?.hear_by && (entry?.nextOverride ?? (last && last <= kit.hear_by ? workingDayAfter(kit.hear_by, there) : null));
  const promise = asks ? { purpose: 'chase', on: asks, why: `They said they would write by ${dayWords(kit.hear_by)}. If they have not, you can send a short note.` } : null;
  // What they owe this company goes first, and two notes never go to one company on the same day.
  const since = offer && !(offer.by < today) ? kit.sooner.on : null;
  const told = since && sent.some(({ date, notes }) => date >= since && SOONER.test(notes));
  // On a working day, unless their offer has run out by then.
  const working = last && onWorkingDay(plus(last, 1), there);
  const sooner = since && !told
    ? { purpose: 'sooner', on: !(last >= since) ? since : working < (offer.by ?? '9') ? working : plus(last, 1), ...(offer.by && { by: offer.by }), why: `${offer.by ? `You have to answer your offer by ${dayWords(offer.by)}` : 'You have an offer'}, and they can only be faster if they know.` } : null;
  const missed = /^(assessment|interview)$/.test(at) ? noShow(kit) : null;
  if (missed && !sentSince(sent, missed).length && today < plus(dayOf(missed.at), 7)) return { purpose: 'new_time', on: dayOf(missed.at), why: 'Nobody came, and that can have many reasons. If there is no word from them in your mail, ask kindly for a new time.' };
  if (at === 'applied') {
    if (sooner ?? promise) return sooner ?? promise;
    if (entry?.nextFollowupDate && wantsNoNotes(post())) return { stop: 'Their post asks people not to write to them, so wait for their answer.' };
    if (entry?.nextFollowupDate) return { purpose: 'follow_up', on: onWorkingDay(entry.nextFollowupDate, there), why: sent.length ? 'This is the second and last one. After it, stop there.' : 'If an answer comes, it mostly comes within two weeks. A short note with something new may help.' };
    return sent.length ? { stop: `You have written ${sent.length === 1 ? 'once' : sent.length === 2 ? 'twice' : `${sent.length} times`} with no answer. Stop there. Once they have been silent for a month I put it under “No answer”, and it comes back if they write.` } : null;
  }
  // What they wrote last starts the count again: a week for them to act on it, then the engine's days, and an end.
  const heard = word ? wroteOn(word) : null;
  const ask = (from, since, why, next = entry?.nextFollowupDate) => {
    const [start, notes] = heard > from ? [heard, sentSince(sent, word)] : [from, since];
    const on = notes.length ? next : plus(start, 7);
    return notes.length >= MOST_UNANSWERED ? { stop: `You have written ${notes.length} times with no answer. Now they have to write.` } : { purpose: 'chase', on: on && onWorkingDay(on, there), why };
  };
  if (at === 'responded') {
    if (owes || !word) return { purpose: 'reply', on: today, why: 'Reply to them today.' };
    return sooner ?? promise ?? ask(heard, sentSince(sent, word), 'If they do not answer, ask for news.');
  }
  const week = last && plus(last, 7);
  const askTest = () => ask(kit.test.sent, sent.filter(({ date }) => date > kit.test.sent), 'A week is long enough to read a test. Ask what they thought.', week);
  if (at === 'assessment') return sooner ?? (kit?.test?.sent ? promise ?? (entry?.nextFollowupDate ? askTest() : null) : null);
  if (at === 'interview') {
    const day = kit?.interview_on;
    if (!day && (sooner ?? promise ?? owes)) return sooner ?? promise ?? null;
    if (!day) return missed ? ask(missed.on, sentSince(sent, missed), 'They did not come to the interview, and they have named no new day. Ask for one.') : calledOff(kit) ? ask(heard, sentSince(sent, word), 'They took the interview off and named no new day. Ask for one.')
      : testIn(kit, word) ? askTest() : word && sentSince(sent, word).length ? ask(heard, sentSince(sent, word), 'They have not named a day yet. Ask for one.') : null;
    if (day > today) return sooner;
    const round = kit.interview?.on === day ? kit.interview.round : null;
    // On the day itself, an answer about the time or the place is no thank-you.
    const after = sent.filter(({ date, notes }) => date > day || (date === day && (!notes || notes === THANKS || (notes === AFTER_CALL && round === 'recruiter'))));
    const alone = round === 'recorded'; // nobody was in the room to thank
    if (!alone && !after.length && today <= plus(day, THANKS_WITHIN)) return { purpose: 'thank_you', on: day, why: today <= plus(day, 1) ? 'Send it within a day.' : 'A few days later is still fine.' };
    return sooner ?? promise ?? (kit.test?.sent > day ? askTest() : ask(day, after, 'You can ask for news after an interview.', week));
  }
  if (at === 'offer' && onlySaid(kit) && !owes) return promise ?? ask(heard, sentSince(sent, word), 'They told you that they want to hire you, and the offer has not come in writing. Ask for it.', week);
  return null;
}
