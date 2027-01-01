/** What a company wrote back: what it means, the status it suggests, and the days it sets. The engine's own readers find the invite, the meeting link and the conditions; Claude says what the words mean. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clearNextPin, pinLines, replaceNextPin, restorePins } from '../engine/followup-seed.mjs';
import { extractConstraints, isAIInterviewerPlatform } from '../engine/invite-match.mjs';
import { findMeetingUrl, isMeetingUrl, isValidZone, parseIcs, wallToInstant } from '../engine/ics-interview.mjs';
import { inviteEvidence } from '../engine/lib/invite-evidence.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { normalizeCandidate, parseFileInput } from '../engine/paste-reply.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { buildCalendar } from '../engine/plan-ics.mjs';
import { classifyReply, matchCandidates } from '../engine/reply-matcher.mjs';
import { loadTrackerRows } from '../engine/company-history.mjs';
import { applicationsNow, beforeTalk, isBooked } from './applications.mjs';
import { askClaude } from './claude.mjs';
import { onThisClock, placeOf, zoneOf } from './clocks.mjs';
import { sameCompany, whoHires } from './companies.mjs';
import { isSame, marksOf } from './email.mjs';
import { flat, guessedPronoun, inventedNumber, inventedQuote, plainDigits, plainPauses, problems, sharedWords, within } from './grounding.mjs';
import { planAhead, planIsOver, ROUNDS } from './interview.mjs';
import { loadPost } from './job-reads.mjs';
import { loadKit, neverAnswered, readText, saveKit } from './kits.mjs';
import { daysIn, languageOf } from '../web/src/lib/their-language.mjs';
import { filledIn, TIME_GAP, writeMessage } from './message.mjs';
import { presentJobs } from './network.mjs';
import { comeBack } from './no-answer.mjs';
import { reasonsFor } from './outcome.mjs';
import { houseRules, hidePrivatePay, profileSections, readProfile } from './person.mjs';
import { list, shape } from './schema.mjs';
import { postSigns } from './signs.mjs';
import { filesLate, permitEnds, workRights } from './sponsor.mjs';
import { setStatus } from './status.mjs';
import { daysNamed } from './on-phone.mjs';
import { addTest, dropTest } from './test-task.mjs';
import { countriesOf, dayWords, invitations, plus, standing, standsAt, workingDayAfter } from './timeline.mjs';
import { addWork, startWorker } from './work.mjs';
import { addressIn, theirNo } from '../web/src/lib/applications.mjs';
import { sensitiveCategory } from '../web/src/lib/apply/sensitive-questions.mjs';
import { MAX_CV_SOURCE_CHARS, TOO_LONG } from '../web/src/lib/cv/upload.mjs';
import { holdsOffer, inDigits, onlyPromises } from '../web/src/lib/money.mjs';
import { onThePhone } from '../web/src/lib/offers.mjs';
import { isDay } from '../web/src/lib/you/start.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'reply.md');
const CALL_PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'call.md');

/** The tracker state each kind of message leads to. A receipt changes nothing, and nothing but a no takes them back from an offer. A question after a no opens it again, and after their own goodbye it does not. */
const STATUS_AFTER = Object.freeze({ interview: 'Interview', test: 'Assessment', offer: 'Offer', rejection: 'Rejected', question: 'Responded', receipt: null, other: null });
/** A test on the way to a talk leaves the talk standing. */
const onTheWay = (kit) => (kit?.interview_on ? isBooked(kit) : Boolean(invitations(kit)[0]) && !invitations(kit)[0].interview.off);
const saidGoodbye = (kit) => Boolean(kit?.out_since) || Boolean(kit?.messages?.some(({ purpose }) => purpose === 'withdraw'));
const statusAfter = (kind, status, { interview, kit }) => (kind === 'test' && !/^(offer|hired)$/i.test(status) && !interview?.off && (interview || (/^interview$/i.test(standsAt(status, kit, localToday())) && onTheWay(kit))) ? 'Interview' : (kind !== 'rejection' && /^(offer|hired)$/i.test(status)) || (kind === 'question' && (!/^(evaluated|applied|rejected|discarded|skip)$/i.test(status) || (/^discarded$/i.test(status) && saidGoodbye(kit)))) ? null : kind === 'receipt' && /^evaluated$/i.test(status) ? 'Applied' : STATUS_AFTER[kind]); // it arrived, so it went out, also when nobody told me

/** What the quick word match may say of a no. When it sees an offer, a call or something to do, the two readings do not agree. */
const FITS_A_NO = /^(Rejected|Unknown|Auto-confirmation)$/;
/** A no for one role can invite them for another, and one "unfortunately" makes the quick word match call all of it a no. In the languages it knows. */
const INVITES = /\b(?:would|['’]d) (?:like|love) to (?:talk|speak|chat|meet)\b|\b(?:are|would) you (?:be )?(?:available|free|open to)\b|\b(?:can|could|shall) we (?:have|set up|arrange|schedule|talk|speak|meet)\b|\bvous (?:rencontrer|inviter|convier|proposer un (?:premier |autre )?(?:entretien|échange))|-vous disponible|邀请|安排面试|预约|приглаша/i;
const invites = (said) => { const { direct, strong } = inviteEvidence({ text: said }); return direct || strong > 0 || INVITES.test(said); };

const text = (description) => ({ type: 'string', description });
const maybe = (description) => ({ type: ['string', 'null'], description });
const orNull = (description, properties) => ({ description, anyOf: [{ type: 'null' }, shape(properties)] });
const WHEN = { date: maybe('YYYY-MM-DD'), time: maybe('HH:MM, 24 hours'), zone: maybe('IANA time zone, such as Europe/Paris, when the message names one') };

const REPLY_SCHEMA = shape({
  kind: { enum: Object.keys(STATUS_AFTER), description: 'interview: any call or meeting about the job, set, proposed, moved or taken off, and an interview they record alone or hold with an AI. test: a task or an online test to do alone. offer: they want to hire. rejection: this job is over. question: they need something from the engineer before the next step. receipt: an automatic note that changes nothing.' },
  meaning: text('What it means for the engineer, in one or two sentences. What they have to do stands in `asks`, right under this, so do not say it here'),
  quote: text('The few words that settle it, copied exactly'),
  signed: maybe('The name of the person who wrote it, as it stands under the message. Null when a team or a program signs, and when no name is there'),
  interview: orNull('The next call or meeting, also beside a test in the same message. Null when the message only speaks of one that was set before', {
    ...WHEN, date: maybe('YYYY-MM-DD, only once one time is set. Null when they offer several or ask the engineer to choose. For an interview to record alone, the last day for it'),
    off: { type: 'boolean', description: 'They take a call off that was set before, or have to move it, and name no new time yet' },
    was: maybe('YYYY-MM-DD. The day of the call they take off, when the message names it'),
    times: { ...list(8, shape({ date: text('YYYY-MM-DD'), time: text('HH:MM, 24 hours'), until: maybe('HH:MM, 24 hours. The end, when they name a stretch to choose a time in, such as "tomorrow between 3 and 5 PM". Null for one start time') })), description: 'Every start time they offer when the engineer can choose from several, in their time zone, and every stretch of one day they can choose a time in. Empty when one time is set, also one with its end such as "3:00 PM to 4:00 PM", when they name only a part of a day such as "Tuesday morning" or only days, when a stretch has no end such as "after 4 PM", and when they send a page to choose on' },
    minutes: { type: ['integer', 'null'] }, round: { enum: [...Object.keys(ROUNDS).filter((round) => round !== 'full'), null], description: `The closest kind of round, or null when the message gives no clue. ${Object.entries(ROUNDS).filter(([id]) => id !== 'full').map(([id, { name }]) => `${id}: ${name}`).join('. ')}` }, with: { type: 'array', maxItems: 5, items: text('The name of a person who will be there, as written. An AI that asks the questions is none') },
    roles: { type: 'array', maxItems: 5, items: text('The job of one person from the company who will be there, copied exactly from the message, such as "Engineering Manager". Never a name'), description: 'Who will be there by their jobs, also when the message gives no names. Empty when it does not say what they do' },
    does: { ...list(5, shape({ who: text('One name from `with`'), what: text('What the message says that this person does at the company, copied exactly, such as "Talent Partner" or "leads the data team"') })), description: 'One entry for each person in `with` whose job the message names, also under their name at its end' },
    parts: { ...list(3, text('One part in at most 8 words, written to the engineer as it stands in the middle of a sentence, such as "your last two projects" or "20 minutes of SQL on a shared screen"')), description: 'The parts of the talk in their order, when the message names two or more. Empty when it names one or none' },
    to_ask: { ...list(2, text('One short question to the company, such as "Which editor do we use?"')), description: 'What the engineer has to know to get ready for it and the message leaves open, such as which projects to bring, where they write the code, or whether they may look things up. The answer to the company asks it, so leave out what can wait for the talk, and pay. Empty when the message says enough' },
    says: { ...list(6, text('One sentence, copied exactly')), description: 'Each sentence that says what will happen in it or what to get ready for it, in their order. None about pay, and none that only gives the day or the place. Empty when the message does not say' },
  }),
  test: orNull('A task or online test to do alone, also beside a call in the same message. Questions to answer on video are an interview, and no test. Null when the message only speaks of one they sent before', { what: text('What they have to do, in one sentence'), ...WHEN, hand_in: { enum: ['link', 'file', 'video', 'online', null], description: 'What they send back, when it is said. online: nothing, because they do it on a test site, such as HackerRank or Codility' } }),
  hear_by: maybe('YYYY-MM-DD. The last day by which the company says it will write again'),
  answer_by: maybe('YYYY-MM-DD. The last day by which they want the engineer to answer an offer'),
  answer_at: maybe('HH:MM, 24 hours. The hour of that day, only when the message names one'),
  start_on: orNull('Their first day at work, when the company states it as set or moved. Null when it only asks, offers or proposes one', { date: text('YYYY-MM-DD'), quote: text('Their words for it with the day in them, copied exactly') }),
  permit_by: orNull('When they say by which day they file or apply for a visa or a permit for the engineer. Null when they name no day', { date: maybe('YYYY-MM-DD. The last day it can be: "by the end of February" is the last day of February'), quote: text('Their words for it, copied exactly') }),
  against: list(3, shape({ says: text('What in the message goes against one of <their_limits>, and which limit that is, in one short sentence to them'), quote: text('The words of the message, copied exactly') })),
  asks: { type: 'array', maxItems: 6, items: text('One thing the company needs from the engineer, starting with a verb') },
  ended: orNull('Only for a rejection: what the message says about how it ended', {
    talked: { type: 'boolean', description: 'The message says that they talked with the engineer, such as thanks for a call' },
    reason: { enum: [...reasonsFor('Rejected').filter((reason) => reason !== 'They did not say'), null], description: 'Why, only when the message says it about this engineer. Null for what every applicant is told, such as "we chose other candidates"' },
    quote: maybe('The words that give this reason, copied exactly. Null without one'),
  }),
  answer: { type: 'boolean', description: 'Whether the company is waiting for the engineer to write back' },
  scam: { type: 'boolean', description: 'Whether it asks for something only a fake employer asks for' },
});

/** Notes of a phone call say what no message does: what the company told them, and what they told it. */
const CALL_SCHEMA = shape({
  ...REPLY_SCHEMA.properties,
  when: maybe('The words of the notes that give the day and the time of the next step, copied exactly. Null when they give none'),
  facts: list(8, shape({ about: { enum: ['pay', 'rounds', 'job'], description: 'pay: what the job pays, or the budget. rounds: which interviews and tests there are, how long they take and who decides. job: the work, the team, the place and the hours' }, says: text('What the company said, in one short sentence'), quote: text('The words of the notes, copied exactly') })),
  test_comes: maybe('YYYY-MM-DD. The day on which the company said that it sends the task, when it has not sent it yet. Null when the notes name no such day'),
  told_pay: maybe('The pay the engineer says they named to the company as what they want, copied exactly. Null when the notes do not say that they named one. Never a figure they only thought, and never what they earn now'),
  declined: { type: 'boolean', description: 'The engineer told the company no on this call' },
  elsewhere: maybe('The company whose job they talked about, as written, when the notes say that it is not the job the app names. Null when it is, and when another company is only mentioned'),
});
/** A clock time in words, in the languages where "noon" has one of its own. */
const NOON = /noon|midday|midi|mittag|mediod[ií]a|mezzogiorno/i;

/** `call`: `said` is their own notes of a phone call, where a day nobody named is easy to make up. */
export function checkReply(data, said, call = false) {
  const offered = data.interview?.times ?? [];
  const days = [data.interview?.date, ...offered.map(({ date }) => date), data.interview?.was, data.test?.date, data.test_comes, data.hear_by, data.answer_by, data.permit_by?.date, data.start_on?.date].filter(Boolean);
  const times = [data.interview?.time, ...offered.flatMap(({ time, until }) => [time, until]), data.test?.time, data.answer_at].filter(Boolean);
  const zones = [data.interview?.zone, data.test?.zone].filter(Boolean);
  const [source, unsaid] = call ? ['notes', [...(data.facts ?? []).map(({ quote }) => quote), data.when, data.told_pay]] : ['message', []];
  const people = [...(data.interview?.with ?? []), ...(data.interview?.roles ?? []), ...(data.interview?.does ?? []).flatMap(({ who, what }) => [who, what]), data.signed, data.elsewhere].find((name) => name && inventedQuote([name], said));
  return problems(
    inventedQuote([data.quote, data.permit_by?.quote ?? null, data.start_on?.quote ?? null, data.ended?.quote ?? null, ...(data.against ?? []).map(({ quote }) => quote), ...(data.interview?.says ?? []), ...unsaid], said)?.replace('not in the post', `not in the ${source}`).replace(', or use null', ''),
    people && `"${people}" is not named in the ${source}.`,
    call && (data.interview?.date || data.test?.date || offered.length > 0) && !data.when && 'a day for the next step needs the words of the notes that give it, in `when`. Without them the day is null.',
    call && times.length > 0 && data.when && !/\d/.test(inDigits(plainDigits(data.when))) && !NOON.test(data.when) && 'the words in `when` give no time, so leave the time null.',
    inventedNumber({ '`parts`': (data.interview?.parts ?? []).join(', ') }, said),
    guessedPronoun([data.meaning, ...(data.asks ?? []), ...(data.against ?? []).map(({ says }) => says)].join('\n'), said),
    days.some((day) => !isDay(day)) && 'every date must be a real day, written YYYY-MM-DD, or null.',
    times.some((time) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) && 'every time must be HH:MM on a 24 hour clock, or null.',
    offered.length > 0 && data.interview.date && '`date` is null while they still offer several `times`.',
    // Node reads "BST" as Dhaka, so a short name is never good enough.
    zones.some((zone) => !(zone === 'UTC' || (zone.includes('/') && isValidZone(zone)))) && 'a time zone must be an IANA name such as Europe/Paris, or null.',
    data.ended?.reason && !data.ended.quote && '`ended.quote` must hold the words that give the reason, or `reason` is null.',
    data.kind === 'test' && !data.test && '`test` must say what they have to do.',
  );
}

/** The line of a mail with its day, as mail programs name it, and each month in those languages. */
const DAY_LINE = /^(?:date|sent|datum|gesendet|envoyé|fecha|enviad[oa](?: el| em)?|data|inviato|verzonden)\s?:/i;
const MONTH_OF = new Map(['de', 'fr', 'es', 'pt', 'it', 'nl'].flatMap((language) => { const name = new Intl.DateTimeFormat(language, { month: 'long', timeZone: 'UTC' }); return Array.from({ length: 12 }, (_, month) => [name.format(Date.UTC(2026, month, 1)).toLowerCase(), new Date(Date.UTC(2026, month, 1)).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })]); }));
/** "Gesendet: Dienstag, 29. Dezember 2026 10:12" as "Date: 29 December 2026 10:12". Between dots the day always stands first. */
const inEnglish = (line) => line.replace(/^[^:]+:\D*(\d{1,2})\.(0?[1-9]|1[0-2])\.(?=\d{4}\b)/, (all, day, month) => `Date: ${day} ${MONTHS[month - 1]} `).replace(/^[^:]+:\D*(\d{1,2})(?:\.|er)? (?:de )?(\p{L}+)(?: de)? (?=\d{4}\b)/u, (all, day, name) => (MONTH_OF.has(name.toLowerCase()) ? `Date: ${day} ${MONTH_OF.get(name.toLowerCase())} ` : all));

/** The day at the top of a mail: a "Date:" line, or a first line that says no more than when. Only a month in letters is clear, because 05/01 is two days. */
export function writtenOn(said, today = localToday()) {
  const lines = said.split('\n', 8).map((line) => line.trim());
  const named = lines.find((one) => DAY_LINE.test(one));
  const line = named ? inEnglish(named) : (/^on\b.*\bwrote:$/i.test(lines[0]) || lines[0].length < 40 ? lines[0] : '');
  const day = line.match(/^(?:(?:date|sent):|on\b)?\s*(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?((?:\d{1,2} [a-z]{3,9}|[a-z]{3,9} \d{1,2}),? \d{4})(?:,?(?: at)? (\d{1,2}:\d\d(?::\d\d)?(?: ?[ap]m)?(?: [+-]\d{4})?))?/i);
  const at = day && Date.parse(day.slice(1).filter(Boolean).join(' '));
  return at && localToday(new Date(at)) <= today ? localToday(new Date(at)) : null;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "Tuesday 6 January" when the 6th is a Wednesday: one of the two is wrong, and only they can say which. */
export function dayClash(day, said) {
  if (!day) return null;
  const [y, m, d] = day.split('-').map(Number);
  const right = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const date = String.raw`(?:0?${d}(?:st|nd|rd|th)?\s+(?:of\s+)?${MONTHS[m - 1]}|${MONTHS[m - 1]}[a-z]*\.?\s+0?${d}(?:st|nd|rd|th)?\b)`;
  const named = String(said).toLowerCase().match(new RegExp(String.raw`\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?,?\s+(?:the\s+)?${date}`))?.[1];
  if (!named || WEEKDAYS[right].startsWith(named)) return null;
  const [theirs, ours] = [WEEKDAYS.find((name) => name.startsWith(named)), WEEKDAYS[right]].map((name) => name[0].toUpperCase() + name.slice(1));
  return `They wrote ${theirs}, but that date is a ${ours}. Ask which one they mean.`;
}

/** Words around a day that ask for it or propose it. */
const ASKED = /\?|\b(?:whether|if (?:that|this|it|you (?:can|could|agree|accept|are))|(?:could|can|would|are|were) you|we(?:'d| would) like|we (?:could|propose|suggest))\b/;
/** Is this first day settled in their own words? The day stands in them, and the sentence neither asks nor proposes, whatever I read into it. */
function settledIn({ date, quote }, said) {
  const [all, words] = [flat(said), flat(quote)];
  const from = all.indexOf(words);
  const sentence = all.slice(0, from).split(/[.!?]\s/).at(-1) + words + all.slice(from + words.length).match(/^[^.!?]*[.!?]?/)[0];
  return new RegExp(`(?<!\\d)0?${Number(date.slice(8))}(?!\\d)`).test(words) && !ASKED.test(sentence);
}

/**
 * The day they want an answer by, from notes of a call. "By Friday" on a Thursday can be tomorrow or a week later, and a day before the one in the letter takes time away from them, so those are asked for and never guessed.
 * @param {string | null} day as I read it @param {string | null} letter the last day in the offer they have
 * @returns {{ answer_by: string | null, answer_days?: string[] }} `answer_days`: the likely ones to choose from, when it is not clear
 */
export function answerDay(day, said, letter, today) {
  if (!day) return { answer_by: null };
  const name = WEEKDAYS[new Date(`${day}T12:00Z`).getUTCDay()];
  const named = daysNamed(said, today).includes(day) || (/\b(?:today|tonight|tomorrow)\b/i.test(said) && day <= plus(today, 1));
  const weekday = new RegExp(`\\b${name.slice(0, 3)}(?:${name.slice(3)}|\\b)`, 'i').test(said);
  const plain = named || (weekday && day > plus(today, 1) && day <= plus(today, 7) && !new RegExp(`\\bnext ${name.slice(0, 3)}`, 'i').test(said));
  if (plain && !(day < letter)) return { answer_by: day };
  if (!plain && !weekday && !/\b(?:weeks?|months?|days?)\b/i.test(said)) return { answer_by: null }; // nobody said a day at all
  const first = Array.from({ length: 7 }, (_, i) => plus(today, i + 1)).find((one) => new Date(`${one}T12:00Z`).getUTCDay() === WEEKDAYS.indexOf(name));
  return { answer_by: null, answer_days: [...new Set([...(named || !weekday ? [day] : [first, plus(first, 7)]), ...(letter >= today ? [letter] : [])])].sort() };
}
/** My words on it, without a date that nobody named. */
const undated = (text, day) => { const [name, ...date] = dayWords(day).split(' '); return text.replace(new RegExp(`(?:\\b${name},? )?(?:the )?(?<!\\d)(?:${date[0]}(?:st|nd|rd|th)? (?:of )?${date[1]}|${date[1]} ${date[0]}(?!\\d))(?:,? \\d{4})?`, 'gi'), name); };

/** One moment on the clock of this computer. Without a zone, that is the clock it was said on. A day without a time stays a day. */
export function momentOf({ date, time, zone }, lastMinute = false) {
  if (!date) return { on: null, at: null, starts: null, there: null };
  if (!time && !lastMinute) return { on: date, at: null, starts: null, there: null };
  const [[y, mo, d], [h, mi]] = [date.split('-').map(Number), (time ?? '23:59').split(':').map(Number)];
  const said = zoneOf(zone);
  return onThisClock({ at: time ?? null, starts: new Date(wallToInstant({ y, mo, d, h, mi, s: 0 }, said)).toISOString(), zone: said, there: null });
}

/** "Between 3 and 5 PM" as the starts to pick from: each half hour that leaves room for the talk, and fewer when that would be more than eight buttons. */
function startsIn(times, minutes) {
  const clock = (at) => { const [h, m] = at.split(':').map(Number); return h * 60 + m; };
  const every = (step) => times.flatMap(({ date, time, until }) => Array.from({ length: until ? Math.max(1, Math.floor((clock(until) - (minutes ?? 30) - clock(time)) / step) + 1) : 1 }, (_, i) => clock(time) + i * step)
    .map((at) => ({ date, time: `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}` })));
  return [30, 60, 120, 240].map(every).find((starts) => starts.length <= 8) ?? every(1440);
}
/** The times they offer that are still ahead, each in the user's own time and in the company's words. */
const offeredTimes = ({ times = [], zone = null, minutes = null } = {}, today) => startsIn(times, minutes).map((time) => ({ ...momentOf({ ...time, zone }), theirs: `${dayWords(time.date)} at ${time.time}${zoneOf(zone) !== zoneOf() ? ` ${placeOf(zone)} time` : ''}` })).filter(({ on }) => on >= today);

/** The time they picked, in the language of this answer. */
const timeIn = ({ body }, picked) => daysIn(picked, languageOf(body));
/** Put the time they picked where the answer leaves room for it. */
const withTime = (message, picked) => (picked && message.purpose === 'reply' ? { ...message, body: message.body.replaceAll(TIME_GAP, timeIn(message, picked)) } : message);
/** An answer beside what they chose while I wrote it, with `choice` the interview as they left it and `before` as I read it: the time they picked goes in. Null when it says that no time works and one may, or the other way round, and when it says yes to a time that they changed since. */
export const asChosen = (message, choice, before = choice) => (Boolean(choice?.none) === Boolean(message.none) && (choice?.picked || !before?.on || (choice?.on === before.on && choice?.at === before.at)) ? withTime(message, choice?.picked) : null);

const LAST_TRY = 2; // askClaude asks three times
/** Costs that a real employer writes about too, so on these Claude has the last word. */
const ORDINARY = /\b(?:bonus|relocation|travel|flights?|hotel|accommodation|medical|notice|settlement|if (?:you (?:leave|resign|quit)|(?:any|some)(?:one|body) asks))\b/i;

const WARNINGS = {
  'no-ai': 'They say not to use AI during it.', recorded: 'It will be recorded.', 'no-recording': 'They ask you not to record it.', 'camera-required': 'Your camera has to be on.',
  'test-link': 'Try the link before the day.', 'id-required': 'Have your photo ID with you.', panel: 'More than one person will be there.',
};

/** An invite file says the time better than any sentence about it. */
function fromInvite(said, zone = null) {
  const event = said.includes('BEGIN:VCALENDAR') ? parseIcs(said.slice(said.indexOf('BEGIN:VCALENDAR'))).event : null;
  if (!event?.start?.utc || event.cancelled) return null;
  const named = event.start.tzid ?? zone;
  return { ...onThisClock({ at: event.display.start.time, starts: event.start.utc, zone: zoneOf(isValidZone(named) ? named : null) }), minutes: event.durationMinutes, link: event.meetingUrl ?? findMeetingUrl(said.replace(/BEGIN:VCALENDAR[\s\S]*?(?:END:VCALENDAR|$)/g, ' ')) }; // the file of an invite has addresses that are no room, such as the one of its time zone
}

/** @param {{ company: string, title: string, status: string, received: string, call?: boolean, wrong?: string, real?: boolean, kit?: object | null, today?: string, ask?: typeof askClaude }} input `call`: it is no message, but their own notes of a phone call. `wrong`: what I got wrong when I read it before, in their words. `real`: they say it is no scam, and they decide. `kit`: the test and the talk I know of already */
export async function readReply({ company, title, status, received, call = false, wrong = '', real = false, kit = null, today = localToday(), ask = askClaude }) {
  const said = received.trim();
  const letter = normalizeCandidate(parseFileInput(said));
  const { type, evidence } = classifyReply(letter);
  const { location } = readProfile();
  const limits = hidePrivatePay([profileSections(['Dealbreakers (hard no)', 'Your Location Policy']), houseRules(), workRights(location)].filter(Boolean).join('\n\n'));
  const weekday = new Date(`${today}T12:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
  const money = real ? null : postSigns(said, { company }).find(({ kind }) => kind === 'money')?.quote;
  const owed = money && !ORDINARY.test(money);
  const data = await ask({
    task: 'message', schema: call ? CALL_SCHEMA : REPLY_SCHEMA, system: `${readFileSync(PROMPT, 'utf8')}${call ? `\n\n${readFileSync(CALL_PROMPT, 'utf8')}` : ''}`,
    prompt: `Today is ${weekday} ${today}. The engineer is in ${zoneOf()}. ${kit?.keeps ? `They work at ${whoHires(company)} now, so what it offers is for staying` : `They applied for ${title} at ${whoHires(company)}`}. The app has it down as "${status}".${kit?.interview_on >= today ? ` An interview is set for ${kit.interview_on}.` : ''}${kit?.test ? ` They ${kit.test.sent ? 'sent in' : 'have'} this test already: ${kit.test.what}` : ''}${evidence.length ? ` A quick word match reads it as "${type}", from: ${evidence.join('; ')}. Trust the ${call ? 'notes' : 'message'} over that.` : ''}${wrong.trim() ? ` You read ${call ? 'these notes' : 'this message'} before and got it wrong. The engineer says: "${wrong.trim().slice(0, 400)}"` : ''}\n\n${within(call ? 'notes_of_the_call' : 'they_wrote', said)}\n\n<their_limits>\n${limits}\n</their_limits>`,
    check: (made, attempt = 0) => problems(checkReply(made, said, call), money && !made.scam && attempt < (owed ? LAST_TRY : 1)
      && `the ${call ? 'company' : 'message'} asks for money: "${money}". People who pretend to hire do that, so \`scam\` is true, and \`meaning\` opens with that warning. Keep it false only for a cost that real employers name too, such as their own travel or a bonus to pay back.`),
  });
  // A message can talk Claude out of the warning, and it cannot talk these words away.
  if (owed && !data.scam) Object.assign(data, { scam: true, quote: money, meaning: 'They ask you for money, and that is how job scams work. Pay nothing.' });
  const scam = data.scam === true && !real; // nothing it asks for is a next step
  // A recruiter called about a job at another company. Its day, its pay and its rounds would stand on this one.
  const elsewhere = call && !scam && data.elsewhere && !sameCompany(data.elsewhere, company) ? data.elsewhere : null;
  if (elsewhere) Object.assign(data, {
    ...Object.fromEntries(['interview', 'test', 'hear_by', 'answer_by', 'start_on', 'permit_by', 'ended', 'told_pay', 'signed'].map((part) => [part, null])), kind: 'other', facts: [], asks: [], against: [], declined: false,
    meaning: `You talked about a job at ${elsewhere}, so I changed nothing here. Your notes can go there as they are, and the job gets its own page.`,
  });
  // "By Friday" is a day only when it can be no other one.
  const known = kit?.offer?.package?.answer_by ?? null;
  const { answer_by, answer_days } = call && !scam ? answerDay(data.answer_by, said, known, today) : { answer_by: data.answer_by };
  if (data.answer_by && !answer_by) Object.assign(data, { meaning: undated(data.meaning, data.answer_by), asks: data.asks.map((ask) => undated(ask, data.answer_by)), answer_by: null });
  const against = scam ? [] : [filesLate(data.permit_by?.date, permitEnds(location)), ...(data.against ?? []).map(({ says }) => plainPauses(says))].filter(Boolean);
  // One message can hold both. What it only mentions, and I know already, is not set again.
  const task = data.test && momentOf(data.test, true);
  const [both, had] = [data.kind === 'interview' && task && !(task.on < today), kit?.test];
  const meets = data.kind === 'interview' || (data.kind === 'test' && Boolean(data.interview && (data.interview.date || data.interview.off || data.interview.times?.length)));
  const interview = meets && !scam ? { ...momentOf(data.interview ?? {}), off: data.interview?.off === true, times: offeredTimes(data.interview ?? {}, today), was: data.interview?.was ?? null, minutes: data.interview?.minutes ?? null, link: findMeetingUrl(said), ...fromInvite(said, data.interview?.zone), round: data.interview?.round ?? null, round_name: namedParts(data.interview?.parts) ?? ROUNDS[data.interview?.round]?.name ?? null, with: data.interview?.with ?? [], ...rolesIn(data.interview), ...(data.interview?.to_ask?.length && { to_ask: data.interview.to_ask.slice(0, 2).map(plainPauses) }), says: (data.interview?.says ?? []).filter((line) => hidePrivatePay(line) === line), notes: [isAIInterviewerPlatform(said) && 'The interviewer is a program, not a person.', ...extractConstraints(said).filter((key) => key !== 'panel' || data.interview?.with.length > 1).map((key) => WARNINGS[key])].filter(Boolean) } : null;
  const test = (data.kind === 'test' || (both && (!had || (task.on ? task.on !== had.on : had.sent)))) && !scam ? { what: data.test.what, hand_in: data.test.hand_in, ...task, ...(call && data.test_comes > today && { comes: data.test_comes }) } : null;
  // Only the company they signed with moves their first day, and only they put it down.
  const start = !scam && !kit?.keeps && /^hired$/i.test(status) && data.start_on?.date >= today && data.start_on.date !== (kit?.settle?.start_on ?? kit?.offer?.package?.start_on) && settledIn(data.start_on, said) ? { on: data.start_on.date, quote: data.start_on.quote } : null;
  const clear = data.kind === 'rejection' && FITS_A_NO.test(type) && !scam && (call || !data.answer) && !data.asks.length && !data.hear_by && !data.interview && !data.test && !invites(said);
  // Their first word of an offer that has not come: a short answer thanks them, and asks for it in writing.
  const comes = data.kind === 'offer' && !kit?.offer && onlyPromises(said) && !kit?.replies?.some((reply) => reply.kept && reply.kind === 'offer' && !reply.scam);
  // They said no themselves. What the company told them about the job is worth keeping all the same.
  const declined = call && data.declined === true && !scam;
  const next = scam || elsewhere ? null : declined ? 'Discarded' : statusAfter(call && /^(other|receipt)$/.test(data.kind) ? 'question' : data.kind, status, { interview, kit }); // whoever calls has answered them
  return {
    ...(call && { call, ...(declined && { declined }), ...(elsewhere && { elsewhere }), facts: scam ? [] : data.facts.map((fact) => ({ ...fact, says: plainPauses(fact.says) })), ...(data.told_pay && !scam && { told_pay: data.told_pay }) }),
    ...(clear && { clear }), ...(data.kind === 'rejection' && (call || data.ended) && { ended: { reason: null, quote: null, ...data.ended, ...(call && { talked: true }) } }), at: new Date().toISOString(), dated: writtenOn(said, today), text: said, from: letter.from || null, signed: data.signed ?? null, kind: data.kind, scam, status: next, meaning: plainPauses(data.meaning), quote: data.quote,
    interview, test, ...(start && { start_on: start }), hear_by: scam ? null : data.hear_by ?? test?.comes ?? null, answer_by: scam ? null : data.answer_by ?? null, ...(answer_days && { answer_days }), ...(!scam && data.answer_by && data.answer_at && { answer_at: data.answer_at }), asks: scam ? [] : data.asks.map(plainPauses), against, answer: (call ? !declined && !elsewhere && data.kind !== 'rejection' : data.answer || comes) && !scam, clash: scam ? null : [data.interview?.date, data.test?.date, start?.on, ...(data.interview?.times ?? []).map(({ date }) => date)].map((day) => dayClash(day, said)).find(Boolean)?.replace(/^They wrote/, call ? 'Your notes say' : 'They wrote') ?? null, kept: null,
  };
}

/** Is this what I wrote to the reading at `at`? What I wrote after I read the next one answers that. @param {object[]} [replies] newest first */
const answersTo = (at, replies = []) => { const next = replies.findLast((entry) => entry.at > at)?.at; return (message) => message.purpose === 'reply' && message.at >= at && !(message.at >= next); };
/** Without the reading at `at`, and without the answer I wrote to it. */
const without = ({ replies = [], messages = [] }, at) => ({ replies: replies.filter((entry) => entry.at !== at), messages: at ? messages.filter((message) => !answersTo(at, replies)(message)) : messages });

/**
 * Read what they wrote and keep it, so the page can show it at once. Then draft the answer, when they wait for one.
 * @param {{ text: string, call?: boolean, wrong?: string, instead?: string, real?: boolean }} input `instead`: the reading this one replaces. `call`: `text` is their notes of a phone call. What to write after it waits until they have saved what was agreed. `auto`: it comes from the folder where they save emails, so nobody has looked at it. `sure`: its sender is surely the company. `mail`: where it is in their Gmail
 * @param {() => Promise<object | null>} [figure] the pay to ask for, when I have not looked it up yet: only a reply that has to name it waits for that
 * @returns {Promise<{ no: true } | undefined>} `no`: it was a clear no that nobody has seen, and it is saved
 */
export async function answerReply(n, kit, step, { text: received, call = false, wrong, instead, real, auto = false, sure = !auto, mail = kit.replies?.find(({ at }) => at === instead)?.mail }, ask = askClaude, figure) {
  if (!received?.trim()) throw new Error(call ? 'Write down what they said first.' : 'Paste what they wrote first.');
  if (received.trim().length > MAX_CV_SOURCE_CHARS) throw new Error(TOO_LONG);
  if (real) markScam(n, instead, { scam: false }); // their word holds, even when I cannot read it again now
  step(call ? 'Reading your notes' : 'Reading what they wrote');
  const here = async () => (await applicationsNow()).find((entry) => entry.n === String(Number(n)));
  // I was stopped after I read it: what I read is on the page already, and only the answer is missing.
  const [last] = kit.replies ?? [];
  const answered = kit.messages?.some((message) => message.purpose === 'reply' && message.at >= last?.at);
  const again = last?.answer && !answered && last.text === received.trim() && last.at !== instead && !wrong && !real ? last : null;
  if (!again && !wrong && !real && kit.replies?.some(({ at, text: before = '' }) => at !== instead && (before === received.trim() || (!call && isSame(marksOf(before), marksOf(received)))))) throw new Error(`You gave me ${call ? 'these notes' : 'this message'} before. What I made of it is still on this page.`);
  if (neverAnswered((await here()).status, kit)) await comeBack(String(Number(n)));
  const { status, sent, applied } = await here();
  const reply = again ?? await readReply({ company: kit.company, title: kit.title, status, received, call, wrong, real, kit, ask });
  // The name of the company is easy to write above an email, so a no from an address I do not know waits for their word.
  if (reply.kind === 'rejection' && !reply.scam && !sure) reply.unsure = true;
  if (!again) saveKit(n, (now) => { const { replies, messages } = without(now, instead); return { company: kit.company, title: kit.title, job_id: kit.job_id, replies: [{ ...reply, ...(mail && { mail }), logged: sent.length }, ...replies.filter(({ text: before }) => before !== reply.text)], messages }; });
  if (reply.unsure) return;
  // A company says no only to somebody who applied, so it counts also when they never told me. One that came by itself can be about an earlier application, so that one waits for their word.
  const went = /^(applied|responded|assessment|interview)$/i.test(status) || (/^evaluated$/i.test(status) && !auto);
  if (reply.clear && !wrong && !real && !(reply.dated < applied) && went) return await saveNo(n, reply.at, status) && auto ? { no: true } : undefined;
  if (reply.call) return;
  /** They want them, and the offer itself has not come, so there is nothing to read and something to ask for. */
  const ask_letter = reply.kind === 'offer' && !reply.scam && !kit.offer && onlyPromises(reply.text);
  if (reply.kind === 'offer' && !reply.scam && !ask_letter) {
    // What to write back comes with reading the offer. A new version of one that I have read waits until they saved this message: agent/follows.mjs.
    if (!kit.offer && holdsOffer(reply.text)) addWork({ kind: 'offer', subject: String(Number(n)), label: `${kit.company}: read the offer`, input: { offer: reply.text, promised: onThePhone(kit) } });
    return;
  }
  if (!reply.answer) return;
  const asks = figure && reply.asks?.some((one) => sensitiveCategory(one) === 'salary') ? await figure() : kit.asks;
  step('Writing your reply');
  const { clash } = await here();
  const asRead = (now) => now?.replies?.find((entry) => entry.at === reply.at)?.interview;
  const choice = asRead(loadKit(n));
  const message = await writeMessage({ job: { ...kit, ...without(kit, instead), asks, clash, ask_letter, against: reply.against, wants: reply.asks, choice }, post: loadPost(kit.job_id) ?? '', answers: kit.answers, purpose: 'reply', channel: 'Email', received: reply.text, ask });
  // They may have picked a time while I wrote. When none works for them, the answer that says so is on its way.
  saveKit(n, (now) => { const fits = asChosen(message, asRead(now), choice); return fits ? { messages: [{ ...fits, logged: sent.length }, ...(now.messages ?? [])] } : {}; });
}

const rowOf = (n, root) => loadTrackerRows(root).rows.find((entry) => Number(entry.report?.match(/\[(\d+)\]/)?.[1]) === Number(n));
const followUps = (root) => path.join(root, 'data', 'follow-ups.md');
/** They said they would write by this day, so asking for news waits until it has passed. */
const waitFor = (row, day, root, kit) => replaceNextPin(Number(row.num), { date: workingDayAfter(day, countriesOf(kit)), why: `they said they would write by ${day}`, followupsPath: followUps(root) });

/** Where they meet. Another link, such as one under their name, does not take the place of the room they gave. */
const roomOf = (now, before) => (isMeetingUrl(before.link) && !isMeetingUrl(now.link) ? before.link : now.link ?? before.link);

/** "Your last two projects, then 20 minutes of Python": a talk with two parts is more than the round I know it as. */
function namedParts(parts = []) {
  const name = parts.map((part) => plainPauses(part).trim().replace(/[.,;]+$/, '')).filter(Boolean).join(', then ');
  return parts.length > 1 && name.length <= 120 ? name[0].toUpperCase() + name.slice(1) : null;
}
/** What the people who will be there do at the company: for the practice without a name, because that is all it needs, and for the page beside each name. */
function rolesIn(interview) {
  const { roles = [], with: names = [], does = [] } = interview ?? {};
  const parts = names.flatMap((name) => name.split(/\s+/)); // a first name alone is a name too
  const jobs = roles.map((role) => role.replace(/\s+/g, ' ').trim()).filter((role) => role && role.length < 80 && !role.split(/[\s,()]+/).some((word) => parts.includes(word)));
  const each = does.filter(({ who }, i) => names.includes(who) && does.findIndex((one) => one.who === who) === i);
  return { ...(jobs.length && { roles: [...new Set(jobs)] }), ...(each.length && { does: each }) };
}
/** The same people do the same jobs, also in a message that no longer says so. */
const sameRoles = (now, before) => (now.with.every((name) => before.with.some((full) => full === name || full.startsWith(`${name} `))) ? { ...(!now.roles && before.roles && { roles: before.roles }), ...(!now.does && before.does && { does: before.does }) } : {});

const LEADS = /\b(?:leads?|leading|heads?|runs?|manages?)\b/i;
/** The people I found at a company, once it has written who is who. Its message is newer than a page about its team, so what it says of somebody stands, and a line of mine that gives the same work to another person goes. */
export function asTheyWrote(people, kit) {
  const does = invitations(kit).flatMap(({ interview }) => interview.does ?? []);
  return people.map((person) => {
    const theirs = does.find(({ who }) => flat(who) === flat(person.name));
    if (theirs) return { ...person, type: '', title: theirs.what, notes: '' };
    const line = `${person.title}. ${person.notes ?? ''}`;
    return does.some(({ what }) => LEADS.test(what) && LEADS.test(line) && sharedWords(what, line) > 1) ? { ...person, type: '', notes: '' } : person;
  });
}

/** A call that moves keeps what I knew about it, until the new message says otherwise. After an earlier one, or for another kind of round, it is a new call. */
function carriedOver(before, now) {
  if (!(before?.on >= localToday()) || (before.round && now.round && before.round !== now.round)) return now;
  return { ...now, ...(now.on === before.on && !now.at && { at: before.at, starts: before.starts, zone: before.zone, there: before.there }), minutes: now.minutes ?? before.minutes, link: roomOf(now, before), round: now.round ?? before.round, round_name: now.round_name && now.round_name !== ROUNDS[now.round]?.name ? now.round_name : before.round_name ?? now.round_name, with: now.with.length ? now.with.map((name) => before.with.find((full) => full.startsWith(`${name} `)) ?? name) : before.with, ...sameRoles(now, before), notes: now.notes.length ? now.notes : before.notes };
}

/** The talk they had, once the next one takes its place: its day, its kind and who was there stay known. One that a no took away was none. */
function heldBefore(kit) {
  const { interview_on: on, interview } = kit;
  const no = theirNo(kit);
  if (no && beforeTalk(kit, no.at)) return {};
  return { met: { on, ...(interview?.on === on ? { round: interview.round, round_name: interview.round_name, with: interview.with } : { round: null, round_name: null, with: [] }) } };
}

/** Nobody came to the last talk, so a new day is for the same round with the same people, unless they say otherwise. */
const sameRound = (kit, now) => { const was = !kit?.interview_on && kit?.no_show?.interview; return was && !now.round ? { ...now, round: was.round, round_name: was.round_name, with: now.with.length ? now.with : was.with, ...sameRoles(now, was) } : now; };

/** Save what a message set: the interview, the test and the day to write again. `none`: none of the times they offer works, or the one they set has passed without a talk. `start`: the first day at work it names is theirs from now on. `hear_by`: the day by which they hear from the company, when only the person knew it. `answer_by`: the day they chose from `answer_days`. The status is saved apart, through the tracker's own route. */
export async function keepReply(n, at, { date = null, time = null, none = false, start = false, hear_by: promised = null, answer_by: wanted = null } = {}, root = getCallbackRoot()) {
  const kit = loadKit(n, root);
  const read = kit?.replies?.find((entry) => entry.at === at);
  if (!read) throw new Error('That message is no longer here. Paste it again.');
  // The day as they left it on the screen, which may not be the one I read.
  const part = read.interview ? 'interview' : 'test';
  const picked = date && read.interview?.times?.find((one) => one.on === date && one.at === time);
  const set = none ? { none, on: null, at: null, starts: null } : picked ? { on: picked.on, at: picked.at, starts: picked.starts, zone: picked.zone, there: picked.there ?? null, picked: picked.theirs } : date && !(date === read[part]?.on && time === read[part]?.at) ? onThisClock({ ...momentOf({ date, time }, part === 'test'), ...(read[part]?.zone && { zone: read[part].zone }) }) : null; // another hour stands on the company's clock too, because the answer proposes it
  const reply = { ...read, ...(set?.on && !picked && { clash: null }), ...(read[part] && set && { [part]: { ...read[part], ...set } }), ...(promised && { hear_by: promised }), ...(read.answer_days && { answer_days: undefined, answer_by: wanted }) };
  // The answer I wrote says yes to what they wrote. With another time, or none, the page asks me for a new one.
  const anew = none || Boolean(set?.on && !picked && read.interview?.on && read.answer && !read.call);
  // What they were told about the rounds is what the practice goes by, unless they wrote it down themselves.
  const rounds = !kit.told_rounds && !read.scam && read.facts?.filter(({ about }) => about === 'rounds').map(({ says }) => says).join('\n');
  const row = rowOf(n, root);
  const pins = row ? pinLines(readText(followUps(root)), Number(row.num)) : [];
  if (reply.hear_by && reply.kind !== 'rejection' && row) await waitFor(row, reply.hear_by, root, kit);
  else if (kit.hear_by && row && reply.status) await clearNextPin(Number(row.num), { followupsPath: followUps(root) });
  if (reply.test) await addTest(n, reply.test, root);
  const { on, off, was, link } = reply.interview ?? {};
  const ahead = isBooked(kit);
  const next = reply.interview && !off && !ahead && on !== kit.interview_on;
  // What stood before, for Undo.
  const { interview_on = null, interview = null, met = null, hear_by = null, test = null, no_test = null, no_show } = kit;
  const stood = { interview_on, interview, met, hear_by, test, no_test, no_show, pins, read: { interview: read.interview, test: read.test, hear_by: read.hear_by, clash: read.clash, ...(read.answer_days && { answer_by: null, answer_days: read.answer_days }) }, ...(rounds && { told_rounds: '' }), ...(start && { start_on: kit.settle?.start_on ?? null }), ...(anew && { messages: (kit.messages ?? []).filter(answersTo(at, kit.replies)) }) };
  const saved = saveKit(n, (now) => ({
    replies: now.replies.map((entry) => (entry.at === at ? { ...reply, kept: new Date().toISOString(), by_itself: undefined, stood } : entry.stood ? { ...entry, stood: undefined } : entry)),
    ...(next && kit.interview_on && heldBefore(kit)),
    ...(picked && now.messages && { messages: now.messages.map((message) => (answersTo(at, now.replies)(message) ? withTime(message, picked.theirs) : message)) }),
    ...(anew && now.messages && { messages: now.messages.filter((message) => !answersTo(at, now.replies)(message)) }),
    ...(on ? { no_show: undefined, interview_on: on, interview: carriedOver(next ? null : kit.interview, sameRound(kit, reply.interview)) } : next || (off && ahead && (!was || was === kit.interview_on)) ? { interview_on: null, interview: null } : link && ahead && kit.interview ? { interview: { ...kit.interview, link: roomOf(reply.interview, kit.interview) } } : {}),
    ...(rounds && { told_rounds: rounds }),
    ...(start && read.start_on && { settle: { ...now.settle, start_on: read.start_on.on } }),
    ...(reply.hear_by || reply.status ? { hear_by: reply.hear_by } : {}), // a receipt leaves an earlier promise standing
  }), root);
  if (on) planIt(n, root);
  return saved;
}

/** With a day to plan for, the practice plans itself. The day is saved whatever comes of that, and opening the interview tries it too. */
function planIt(n, root) {
  try { planAhead(n, root); } catch (err) { console.error('The practice was not planned:', err); }
}

/** They have until another day for the test, and its plan stays. Without a time that is the whole day. */
export async function moveTest(n, { date, time = null }, root = getCallbackRoot()) {
  const { test } = loadKit(n, root) ?? {};
  if (!test || test.sent) throw new Error('There is no test here that you still have to send in.');
  await addTest(n, { ...test, ...momentOf({ date, time }, true) }, root);
  return saveKit(n, (kit) => ({ test: { ...kit.test, plan: test.plan ?? null, moved: new Date().toISOString() } }), root);
}

/** "Undo" right after a message was saved: the talk, the test and the promise stand where they stood, and the page asks what the message is. */
async function unkeep(n, kit, { at, stood, test, hear_by, interview }, root) {
  const row = rowOf(n, root);
  const { read, messages, pins = [], start_on, ...before } = stood;
  if (row && (stood.hear_by || hear_by)) {
    await clearNextPin(Number(row.num), { followupsPath: followUps(root) });
    if (pins.length) await restorePins(Number(row.num), { pins, before: pins }, { followupsPath: followUps(root) });
  }
  if (test) dropTest(n, root);
  const gap = (message) => (interview?.picked && answersTo(at, kit.replies)(message) ? { ...message, body: message.body.replaceAll(timeIn(message, interview.picked), TIME_GAP) } : message);
  return saveKit(n, (now) => ({
    ...before, ...(start_on !== undefined && { settle: { ...now.settle, start_on } }), replies: now.replies.map((entry) => (entry.at === at ? { ...entry, ...read, kept: null, stood: undefined } : entry)),
    ...(now.messages && { messages: messages ? [...messages, ...now.messages.filter((message) => !message.none)].sort((a, b) => b.at.localeCompare(a.at)) : now.messages.map(gap) }),
  }), root);
}

/** The promises after another look at the interview of that day. One they have kept stays kept, and takes away the new line that says the same in other words. */
function stillToDo(before, found, on) {
  const kept = before.filter((one) => one.on !== on || one.done);
  const left = [...found];
  for (const { what } of kept.filter((one) => one.on === on)) {
    const alike = left.map((one) => (one.what === what ? Infinity : sharedWords(one.what, what)));
    if (Math.max(...alike) > 1) left.splice(alike.indexOf(Math.max(...alike)), 1);
  }
  return [...kept, ...left.map((one) => ({ ...one, on, done: null }))];
}

/**
 * Keep what going over a real interview showed: the day they promised to write by, what the thank-you should carry, the pay they named, and what the person promised them. True when I write the thank-you now: there is none yet, or the one from before the interview still has a gap where the talk belongs.
 * @param {{ on: string, hear_by: string | null, thank_you: string[], pay?: string | null, promised?: { what: string, by: string | null }[] }} read `on`: the day of the interview
 */
export async function keepReview(n, { on, hear_by, thank_you, pay, budget, promised = [] }, root = getCallbackRoot()) {
  const kit = loadKit(n, root);
  // What they said in an earlier talk stands until they name another figure.
  const before = kit?.review?.on < on ? kit.review : null;
  const [said, pays] = [pay ?? before?.pay, budget ?? before?.budget];
  const review = { on, thank_you, ...(said && { pay: said }), ...(pays && { budget: pays }) };
  const row = rowOf(n, root);
  if (!row) return false;
  // It stands until they have kept it, also once the next interview is set.
  if (promised.length || kit?.promised) saveKit(n, (now) => ({ promised: stillToDo(now.promised ?? [], promised, on) }), root);
  if (!/^interview$/i.test(standsAt(row.status, kit, localToday())) || kit?.interview_on > on || kit?.met?.on === on) {
    if (kit && !(kit.review?.on > on)) saveKit(n, { review }, root); // they are past it, so its promise and its thank-you are too
    return false;
  }
  if (hear_by) await waitFor(row, hear_by, root, kit);
  saveKit(n, { review, ...(hear_by && { hear_by }) }, root);
  if (kit?.interview_on === on) tookPlace(n, on, root);
  const entry = (await applicationsNow(root)).find((one) => one.n === String(Number(n)));
  const [draft] = kit?.messages ?? [];
  if (!thank_you.length || entry?.message?.purpose !== 'thank_you' || (entry.drafted && !/\[[^\]]+\]/.test(draft.body))) return false;
  addWork({ kind: 'message', subject: entry.n, label: `${entry.company}: message`, input: { purpose: 'thank_you', channel: entry.drafted ? draft.channel : 'Email', auto: true } }, root);
  return true;
}

/** They kept a promise, or say that they have not after all. */
export const keptPromise = (n, what, done, root = getCallbackRoot()) => saveKit(n, ({ promised = [] }) => ({ promised: promised.map((one) => (one.what === what ? { ...one, done: done ? localToday() : null, with: undefined } : one)) }), root);

/** A message went out, and the log has it as `line`. What they promised is kept when it stands in that message. `at`: which message, or null when they take it back. */
export function wentOut(n, line, at, root = getCallbackRoot()) {
  const kit = loadKit(n, root);
  if (!kit?.promised) return;
  const message = kit.messages?.find((one) => one.at === at);
  const carries = ({ what, done }) => !done && message?.keeps?.some((gap) => gap.what === what && filledIn(gap, message.body));
  saveKit(n, ({ promised }) => ({ promised: promised.map((one) => (carries(one) ? { ...one, done: localToday(), with: line } : !at && one.with === line ? { ...one, done: null, with: undefined } : one)) }), root);
}

/** The day of an interview, set or moved by hand. What I know about the call itself stays. A day still to come, after one they had, is the next one. */
export function setInterview(n, { date, time = null }, root = getCallbackRoot()) {
  const kit = loadKit(n, root);
  const next = kit?.interview_on && !isBooked(kit) && date > kit.interview_on && date >= localToday();
  const before = next ? null : kit?.interview;
  const saved = saveKit(n, { ...(next && heldBefore(kit)), ...(date && { no_show: undefined }), interview_on: date, interview: date ? sameRound(kit, { minutes: null, link: null, round: null, round_name: null, with: [], notes: [], ...before, ...momentOf({ date, time }), told_at: new Date().toISOString() }) : null }, root);
  planIt(n, root);
  return saved;
}

/** They told me how this talk went, so it is over, also before the day I had for it and when I had none. Its people and its round stay for the thank-you. */
export function tookPlace(n, date, root = getCallbackRoot()) {
  const kit = loadKit(n, root);
  if (kit?.interview_on ? !isBooked(kit) && kit.interview_on !== date : kit?.met?.on >= date || !/^interview$/i.test(rowOf(n, root)?.status)) return;
  if (kit?.interview_on !== date) setInterview(n, { date }, root);
  saveKit(n, ({ interview }) => ({ interview: { ...interview, told: date } }), root);
  planIsOver(n, date, root);
}

/** Nobody from the company came to the interview. Its round waits for a day again, and a note that asks for one takes the place of the thank-you. */
export async function noShowAt(n, root = getCallbackRoot(), start = startWorker) {
  const entry = (await applicationsNow(root)).find((one) => one.n === String(Number(n)));
  if (!entry?.may_be_no_show) throw new Error('You can say this while I still ask you to thank them or to ask for news. Load the page again to see where it stands now.');
  const isThanks = ({ at, purpose }) => at === entry.draft && purpose === 'thank_you';
  // Pressed twice at one moment, the second finds the day gone.
  saveKit(n, ({ interview_on: on, interview = null, messages = [] }) => (!on ? {} : { interview_on: null, interview: null, no_show: { on, interview, at: new Date().toISOString(), logged: entry.sent.length, thanks: messages.filter(isThanks) }, messages: messages.filter((message) => !isThanks(message)) }), root);
  addWork({ kind: 'message', subject: entry.n, label: `${entry.company}: message`, input: { purpose: 'new_time', channel: 'Email', auto: true } }, root);
  start(root);
}

/** "Undo": they came after all. A note that asked for a new time and went out stays, because the company has it. */
export async function undoNoShow(n, root = getCallbackRoot()) {
  const { sent = [] } = (await applicationsNow(root)).find((one) => one.n === String(Number(n))) ?? {};
  const isDraft = (message) => message.purpose === 'new_time' && Boolean(standing({ messages: [message] }, { followups: sent }).draft);
  return saveKit(n, (kit) => (kit.interview_on || !kit.no_show?.on ? {} : { interview_on: kit.no_show.on, interview: kit.no_show.interview, no_show: undefined, messages: [...kit.no_show.thanks, ...(kit.messages ?? []).filter((message) => !isDraft(message))] }), root);
}

/** What they say about a message I took for a scam, or that came from an address I do not know. @param {{ scam?: boolean, posed?: boolean }} said `posed`: somebody else wrote it in the company's name */
export const markScam = (n, at, said, root = getCallbackRoot()) => saveKit(n, ({ replies = [] }) => ({ replies: replies.map((entry) => (entry.at === at ? { ...entry, ...said, ...(said.posed && { scam: true }), kept: entry.kept ?? new Date().toISOString() } : entry)) }), root);

export const keptAs = (n, at, how, root) => saveKit(n, ({ replies = [] }) => ({ replies: replies.map((entry) => (entry.at === at ? { ...entry, ...how } : entry)) }), root);

/** A clear no leaves nothing to decide, so it is saved as it comes. When that fails, the page asks, as it does for any message. @returns {Promise<boolean>} whether it is saved */
export async function saveNo(n, at, status, root = getCallbackRoot()) {
  try {
    await setStatus(root, '--report', String(Number(n)), 'Rejected', '--expect-status', status);
  } catch (err) {
    console.error('A clear no', n, err);
    return false;
  }
  keptAs(n, at, { kept: new Date().toISOString(), by_itself: true }, root);
  return true;
}

/** Beside a no that I read and that waits for them, they changed where it stands by hand. Rejected says yes to it, and taking that back opens it again. `row`: its number in the tracker. */
export function settleNo(row, rejected, root = getCallbackRoot()) {
  const n = loadTrackerRows(root).rows.find(({ num }) => Number(num) === Number(row))?.report?.match(/\[(\d+)\]/)?.[1];
  const newest = n && loadKit(n, root)?.replies?.[0];
  if (!newest || newest.kind !== 'rejection' || newest.scam || newest.elsewhere) return;
  if (rejected && !newest.kept) keptAs(n, newest.at, { kept: new Date().toISOString(), by_itself: true }, root);
  if (!rejected && newest.by_itself) keptAs(n, newest.at, { kept: null, by_itself: undefined }, root);
}

/** "Undo" after a message was saved, by them or, for a clear no, by me: it stands where it stood, and the page asks what the message is. */
export async function undoReply(n, at, root = getCallbackRoot()) {
  const kit = loadKit(n, root);
  const reply = kit?.replies?.find((entry) => entry.at === at && (entry.by_itself || entry.stood));
  if (reply?.stood) return unkeep(n, kit, reply, root);
  if (!reply) throw new Error('That message is no longer here. Paste it again.');
  await setStatus(root, '--report', String(Number(n)), '--undo', '--expect-status', 'Rejected').catch((err) => {
    console.error('Undo a no', n, err);
    throw new Error('I could not take it back. Change it where it says “They said no”, at the top of this page.');
  });
  keptAs(n, at, { kept: null, by_itself: undefined }, root);
}

export const dropReply = (n, at, root = getCallbackRoot()) => saveKit(n, (kit) => without(kit, at), root);

/** The interview as a calendar file, or null while it has no time. The same id each time, so a moved interview moves. The calendar says the hour itself, on the clock of whatever shows it, so here only the other clock is named. */
export function interviewCalendar(kit) {
  const { interview, company, title } = kit ?? {};
  if (!interview?.starts) return null;
  const startMs = Date.parse(interview.starts);
  return buildCalendar([{
    uid: `callback-interview-${kit.n}@callback`, startMs, endMs: startMs + (interview.minutes ?? 60) * 60_000, summary: `Interview: ${company}, ${title}`,
    description: [interview.there, interview.link, interview.with.length && `With ${interview.with.join(', ')}`, ...interview.notes].filter(Boolean).join('\n'),
  }]);
}

/** The job they have now, when a message no application matches comes from there: the company stands in the address, or in a short line where the message is signed. A stranger who praises their work names it too, in a sentence. */
export function fromWhereTheyWork(received, root = getCallbackRoot()) {
  const { from } = normalizeCandidate(parseFileInput(received));
  const end = received.trim().split('\n').filter((line) => line.trim()).slice(-3).filter((line) => line.length < 60).join('\n');
  const job = presentJobs(root).find(({ company }) => matchCandidates([{ from, subject: '', body_snippet: end }], [{ num: '1', company, role: '', status: 'Applied', notes: '', url: '' }]).some((match) => match.application_num));
  return job ? { company: job.company, title: job.role } : null;
}

// shortcut: companies named after an everyday word of such messages. One that is missing here is found too often, never too rarely.
const WORDS = /^(?:Apple|Best|Block|Bolt|Box|Chime|Circle|Clear|Common|Compass|Current|Delta|Discord|Figure|Flow|Front|Gap|Harness|Indeed|Level|Linear|Match|Meta|Modal|Monday|Next|Notion|Open|Oracle|Post|Ramp|Range|Remote|Render|Scale|Segment|Sense|Shell|Simple|Slack|Slice|Snap|Square|Stripe|Target|Together|Unity|Visa|Wise|Workday|Zoom)$/;
/** "We have an open role" is not from Open: a name that stands in the message only as an everyday word, and in no address there. */
export function onlyAWord(company, received) {
  if (!WORDS.test(company)) return false;
  const [word, end] = [company.toLowerCase(), '(?![\\p{L}\\p{N}])'];
  return new RegExp(`(?<![\\p{L}\\p{N}])${word}${end}`, 'u').test(received)
    && !new RegExp(`(?<![\\p{L}\\p{N}])(?:${company}|${company.toUpperCase()})${end}|[@./]${word}|${word}\\.[a-z]|\\b(?:from|at|join|team|appl\\w+ to) ${word}${end}`, 'u').test(received);
}

/** Which application a message is about, by its sender, company and role. More than one when it cannot tell. One they sent comes before one the tracker has as not sent, which may be behind. When it names no company, an address that wrote before says which. */
export function whoWrote(received, applications) {
  const letter = normalizeCandidate(parseFileInput(received));
  const among = (list) => matchCandidates([letter], list.filter(({ company }) => !onlyAWord(company, received)).map((entry) => ({ num: entry.n, company: entry.company, role: entry.title, status: entry.status, date: entry.date, notes: '', url: entry.url }))).filter((match) => match.application_num);
  const sent = among(applications.filter((entry) => entry.stage !== 'looked'));
  const found = sent.length ? sent : among(applications);
  const from = addressIn(letter.from);
  if (!found.length && from) return applications.filter((entry) => loadKit(entry.n)?.replies?.some((reply) => addressIn(reply.from) === from)).map((entry) => entry.n);
  const best = found.filter((match) => match.confidence === 'high');
  return [...new Set((best.length ? best : found).map((match) => String(match.application_num)))];
}
