/** What helps while a recruiter is on the phone: where they stand with that company, and what to say. It all comes from their own files, so the page opens at once and no model is asked. */
import { parsePeriod } from '../engine/cv-experience-order.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { callWords } from '../web/src/lib/applications.mjs';
import { phoneWords, sayAloud, settledOnPhone } from '../web/src/lib/offers.mjs';
import { readPay } from '../web/src/lib/money.mjs';
import { asksPresentPay } from '../web/src/lib/apply/sensitive-questions.mjs';
import { dayWords, midSentence, onDay } from '../web/src/lib/interviews/words.mjs';
import { KEEP_QUIET, NO_REASON_YET } from '../web/src/lib/you/start.mjs';
import { sentences } from './grounding.mjs';
import { cvOf, seeKit } from './kits.mjs';
import { namedPay, payToAsk } from './offer.mjs';
import { payTalk, wishes } from './pay-range.mjs';
import { approvedCv, hidePrivatePay, isBreak, privatePay, profileSections, readProfile } from './person.mjs';
import { settling, signedFor } from './settle.mjs';

const ended = (words) => `${words.trim().replace(/[.,;]+$/, '')}.`;
/** The first `most` sentences of a note of theirs, as a person says them: without its signs, what stands after a line marked private, and any sentence with pay they keep to themselves. */
function aloud(note, most, root) {
  const open = note.split(/^\W*private\b/im)[0].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^[ \t]*(?:[-+>#]+|\*(?=\s))[ \t]*|[*_`]+/gm, '').trim();
  return sentences(hidePrivatePay(open, root)).slice(0, most).filter((one) => !one.includes('[private]')).join(' ').replace(/^["“]+|["”]+$/g, '');
}

/** What to say about pay: the figure they gave this company already, or else the one I would ask it for. Never the least they would take. `secret`: from `privatePay`, and `mine`: from `wishes`, read once for all of them. */
function sayPay(kit, row, root, secret, mine) {
  const talk = payTalk(kit, root, secret, mine);
  const asks = kit && payToAsk(kit, row, root, secret, talk);
  const named = kit && namedPay(kit, row, root);
  // Pay for a month is kept in the words of their form, which can go on after the figure.
  const figure = asks && (asks.words === talk.asks ? asks.words : readPay(asks.words, { home: asks.currency, own: true })?.words ?? asks.words);
  return {
    say: asks ? `I am looking for ${figure}. Does that fit your budget for this role?` : talk.sentence, figure: figure || talk.asks,
    told: Boolean(named && asks && asks.words !== talk.asks),
    now: asks ? `I would rather talk about what this role is worth. I am looking for ${figure}.` : talk.now_line ?? 'I would rather talk about what this role is worth.',
  };
}

/** When they can start, as they say it on the phone. Null when they have not told me. */
export function sayNotice({ cover_letter: letter, location } = readProfile(), root = getCallbackRoot()) {
  const [days, words] = [letter?.notice_period_days, letter?.start_from && aloud(String(letter.start_from), 1, root)];
  const from = words && ended(words);
  if (from) return from[0].toUpperCase() + from.slice(1); // their own words say more than the number
  if (days === 0) return location?.needs_visa_in?.length ? `I have no notice to serve. For a job in ${location.needs_visa_in.join(' or ')} I need a permit first.` : 'I have no notice to serve, so I can start at once.';
  return days ? `My notice period is ${days} days.` : null;
}

/** Why they are looking. `say` is a line they quoted in their notes to be used, or else only what they look for. `own` is what they told me, for their eyes: how to put that is theirs. */
export function sayWhy(root = getCallbackRoot()) {
  const [role] = readProfile(root).target_roles?.primary ?? [];
  const looks = role ? `I am looking at ${role} roles, and I would like to hear more about yours.` : 'I would like to hear more about the job first.';
  const notes = profileSections(['Your Exit Narrative'], root).replace(/^## .*$/m, '').split(/^\W*private\b/im)[0];
  if (notes.includes(NO_REASON_YET)) return { say: looks, own: null };
  const line = notes.match(/^(?:>.*\n?)+|^["“].+["”][ \t]*$/m)?.[0].replace(/^>[ \t]*/gm, '').replace(/\s*\n\s*/g, ' ');
  const quoted = line && aloud(line, Infinity, root);
  if (quoted) return { say: quoted, own: null };
  // A list holds rules for whoever writes for them, so the reason is the first line that is not in one.
  const [first = ''] = notes.split('\n').map((one) => one.trim()).filter((one) => one && !/^(?:[-+*#>|]|\d+\.)\s/.test(one));
  if (/Never bring it up/.test(first) || KEEP_QUIET.test(first)) return { say: looks, own: null };
  const told = first.replace(/^Asked "[^"]*"\s*/, '').replace(/^(?:given|said) by .+? on (?:[^:\n]{1,30}:|\S+)\s*/i, '');
  const words = told.match(/^"(.+)"(?=\s*(?:This was said|$))/)?.[1];
  return { say: looks, own: aloud(words ?? told, words ? 2 : 1, root) || null };
}

/** Everybody who reads the CV asks about time away. What it was for stands beside the sentence, because how much of that to tell is theirs. Null when there was none in the last eight years. */
export function sayBreak(experience = [], today = localToday()) {
  const [last] = experience.filter(isBreak).map((job) => ({ ...job, at: parsePeriod(job.dates) })).filter(({ at }) => at && (at.end?.year ?? Infinity) > Number(today.slice(0, 4)) - 8).sort((a, b) => b.at.start.year - a.at.start.year);
  if (!last) return null;
  const month = (at, unknown) => at.year * 12 + (at.month ?? unknown);
  const next = last.at.end?.year && experience.map((job) => ({ job, from: !isBreak(job) && parsePeriod(job.dates)?.start })).filter(({ from }) => from && month(from, 12) >= Math.max(month(last.at.end, 1), month(last.at.start, 1))).sort((a, b) => month(a.from, 12) - month(b.from, 12))[0];
  // Leave inside a job that goes on: they are back there, and look for no first job.
  const goesOn = experience.find((job) => !isBreak(job) && parsePeriod(job.dates)?.end?.year === Infinity);
  const now = !goesOn ? ', and I am looking for my next job now' : Number.isFinite(last.at.end?.year) ? `, and then I went back to ${goesOn.company}` : '';
  const when = next && [next.from.month && new Date(next.from.year, next.from.month - 1).toLocaleDateString('en-GB', { month: 'long' }), next.from.year].filter(Boolean).join(' ');
  return { dates: last.dates, say: next ? `I took a career break, and in ${when} I started at ${next.job.company}.` : `I took a career break${now}.`, own: last.company || null };
}

const TOPICS = [
  { about: /\b(?:pay|salary|budget|compensation|ctc|range)\b/i, ask: 'What is the budget for this role, the fixed part and all of it?', knows: (kit) => kit?.evaluation?.pay?.stated },
  { about: /\b(?:rounds?|interviews?|process|steps?)\b/i, ask: 'Which rounds are there, how long do they take, and who decides?', knows: (kit) => kit?.told_rounds },
  { about: /\b(?:office|remote|hybrid|days|hours)\b/i, ask: 'How many days a week are in the office, and which hours do you share?' },
  { about: /\b(?:team|first months?|work on)\b/i, ask: 'What would I work on in the first three months, and with whom?' },
  { about: /\b(?:new role|replac|why is (?:this|it) open)/i, ask: 'Is this a new role, or does it take over from somebody?' },
  { about: /\b(?:in my cv|my profile)\b/i, ask: 'What in my CV made you call?' },
];
const WHO = 'Which company is it for, and can you write to me from your address there?';
const NEXT = 'What happens next, and by which day will I hear from you?';
/** Up to five things worth asking on this call. What the study would ask this employer comes first, and nothing is asked that I know already. */
export function toAsk(kit = null) {
  const own = (kit?.evaluation?.ask_first ?? []).map((ask) => ask.match(/^[^?]+\?/)?.[0] ?? ask).slice(0, 2); // what stands after the question is a remark for them
  const rest = TOPICS.filter(({ about, knows }) => !knows?.(kit) && !own.some((ask) => about.test(ask))).map(({ ask }) => ask);
  return [...(kit ? [] : [WHO]), ...own, ...rest].slice(0, 4).concat(NEXT);
}

/** What no real recruiter asks for on a first call. The signs are the ones I read posts and messages with. */
export const FAKE = Object.freeze([
  'Money, for training, a laptop, papers or a check of who you are.',
  'A code from your phone.',
  'Papers that prove who you are, or bank details, before you have an offer.',
  'A job with no real interview, or only a chat on WhatsApp or Telegram.',
]);

/** The company called before I knew of the job: its page began with the notes of that call, so nobody told me that they applied. */
const calledFirst = ({ date }, kit) => !kit?.cv && Boolean(kit?.replies?.at(-1)?.call) && localToday(new Date(kit.replies.at(-1).at)) === date;
/** Did they send this application, as far as I know? One they closed may never have gone out. */
const wentOut = (entry, kit) => !/^(ready|looked)$/.test(entry.stage) && !entry.unsent && !calledFirst(entry, kit) && (entry.stage !== 'closed' || /^rejected$/i.test(entry.status) || entry.no_answer || Boolean(kit?.replies?.length));

/** Where they stand with this company: when they applied, who waits for whom, and what was said last. */
function stands(entry, kit, today) {
  const { stage, status, applied, next, waits, wrote } = entry;
  const { stands: about } = offerCall(entry, kit, today) ?? {};
  if (about) return about;
  const sent = stage === 'ready' ? 'Your application is written, and you have not told me that you sent it.' : stage === 'looked' ? 'You have not applied. I only studied the post.' : wentOut(entry, kit) ? `You applied ${onDay(applied)}.` : calledFirst(entry, kit) && 'I know them from their call.';
  const [last] = kit?.replies ?? [];
  const since = waits?.since && !/^You applied/.test(waits.since) ? ended(waits.since) : null;
  const now = stage === 'closed' ? ended(next) : stage === 'offer' ? (/^hired$/i.test(status) ? 'You signed with them.' : 'They made you an offer.') : null;
  const signed = /^hired$/i.test(status); // what they wrote before that is settled
  return [sent, now ?? since, last && !signed && !last.scam && ((wrote || last.kept) && last.meaning)].filter(Boolean);
}

/** What the job is and where, from my study of it, and what they were told on an earlier call. */
function jobLines({ evaluation: { role, pay } = {}, replies = [] } = {}, offer = null) {
  // With an offer there, its letter and the call after it say what counts: a pay from an older call is an old one.
  const told = offer ? (offer.phone?.also ?? []).map(ended).join(' ') : [...new Set(replies.filter(({ call, kept, scam }) => call && kept && !scam).flatMap(({ facts }) => facts.map(({ says }) => ended(says))))].join(' '); // two calls can say the same
  if (!role) return told ? [told] : [];
  return [told,[role.function, role.domain].filter(Boolean).map(ended).join(' '), [role.place && ended(role.place), pay?.stated && `The post says ${ended(pay.stated)}`].filter(Boolean).join(' ')].filter(Boolean);
}

/** The offer they have there: what it pays, what to say, what is open and by which day. A call then is about that, and no longer about who they are. Null without one, and once they have signed. */
export function offerCall({ offer, status, signed_with, answer_by: by }, kit, today = localToday()) {
  if (!kit?.offer || !offer || signed_with || !/^offer$/i.test(status)) return null;
  const { phone, figures } = offer;
  const letter = figures.fixed ? `Their letter says ${phoneWords({ fixed: figures.fixed, figures, terms: [], also: [] })}.` : 'Their letter does not say plainly what it pays.';
  const open = [...(phone?.terms.length ? ['What they said on the phone, in a new letter'] : []), ...(kit.offer.settle ?? []).map(({ what }) => what)].filter((what) => !settledOnPhone(phone)({ what }) || /^What they said/.test(what));
  return {
    stands: [letter, phone && `On the phone they said ${phoneWords(phone)}.`, by && `${by < today ? 'They wanted' : 'They want'} your answer by ${dayWords(by)}.`].filter(Boolean),
    say: sayAloud(kit.offer.reply, phone), open: open.slice(0, MOST_OPEN),
    asks: [...(kit.offer.questions_for_them ?? []).slice(0, 3), 'By which day will I have the new letter, and by which day do you need my answer?'],
  };
}
const MOST_OPEN = 4;

/** What a call is about once they have signed: with that company their first day, and with everybody else a kind no. `done`: pay, notice and why they look are no subject any more. */
function signedCall(entry, signed, root, today) {
  if (entry?.n !== signed.n) return { done: true, open: [], asks: [], say: [`Thank you for calling. I have ${signed.keeps ? 'decided to stay where I am' : 'accepted another job'}, so I am not looking at the moment.`, 'May I write to you if that changes?'] };
  const { start_on: start } = settling(signed.n, signed.company, root, today);
  return {
    done: true, open: [], asks: signed.keeps ? [] : ['What do you still need from me before I start?', 'Who do I ask for on my first day, and at what time?', 'When do I get my laptop and my accounts?'],
    say: [signed.keeps ? 'I am glad to stay, and I look forward to what comes next.' : `I have signed, and I look forward to ${start >= today ? `starting on ${dayWords(start)}` : 'working with you'}.`],
  };
}

/** All of it, for every application at once: they type while the phone is at their ear, and nothing may have to load then. @param {object[]} applications from `applicationsNow` */
export function onTheCall(applications, root = getCallbackRoot(), today = localToday()) {
  const [secret, mine] = [privatePay(root), wishes(root)];
  const signed = signedFor(applications, root);
  const taken = applications.filter(({ ahead, interview_on: on }) => ahead && on >= today).sort((a, b) => `${a.interview_on} ${a.interview_at}`.localeCompare(`${b.interview_on} ${b.interview_at}`));
  return {
    pay: sayPay(null, null, root, secret, mine), notice: sayNotice(readProfile(root), root), why: sayWhy(root), away: sayBreak(approvedCv(root)?.experience), asks: toAsk(), fake: FAKE, signed: signed && signedCall(null, signed, root, today),
    taken: taken.map(({ n, company, interview_on: on, interview_at: at }) => ({ n, company, when: midSentence(callWords(on, at)) })),
    applications: applications.map((entry) => {
      const { n, row, company, title, stage, scam } = entry;
      const kit = seeKit(n, root);
      const onOffer = signed ? signedCall(entry, signed, root, today) : offerCall(entry, kit, today);
      const opens = cvOf(kit, root)?.candidate?.title;
      const earns = wentOut(entry, kit) && kit?.answers?.find(({ question, answer, needs_you: theirs }) => theirs && answer && asksPresentPay(question))?.answer;
      return { n, company, title, stage, scam, stands: stands(entry, kit, today), offer: onOffer, job: jobLines(kit ?? {}, onOffer && entry.offer), cv: kit?.cv ? { sent: wentOut(entry, kit), opens: opens || null } : null, pay: { ...sayPay(kit, row, root, secret, mine), ...(earns && { earns }) }, asks: toAsk(kit) };
    }),
  };
}
