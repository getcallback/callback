/** What helps while a recruiter is on the phone: where they stand with that company, and what to say. It all comes from their own files, so the page opens at once and no model is asked. */
import path from 'node:path';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { callWords } from '../web/src/lib/applications.mjs';
import { asksPresentPay } from '../web/src/lib/apply/sensitive-questions.mjs';
import { dayWords, midSentence } from '../web/src/lib/interviews/words.mjs';
import { NO_REASON_YET } from '../web/src/lib/you/start.mjs';
import { loadKit, readJson } from './kits.mjs';
import { namedPay, payToAsk } from './offer.mjs';
import { payTalk } from './pay-range.mjs';
import { hidePrivatePay, privatePay, profileSections, readProfile } from './person.mjs';

const ended = (words) => `${words.trim().replace(/[.,;]+$/, '')}.`;
const onDay = (day) => midSentence(dayWords(day)).replace(/^(?!today|tomorrow|yesterday)/, 'on ');

/** What to say about pay: the figure they gave this company already, or else the one I would ask it for. Never the least they would take. `secret`: from `privatePay`, read once for all of them. */
function sayPay(kit, row, root, secret) {
  const talk = payTalk(kit, root, secret);
  const asks = kit && payToAsk(kit, row, root, secret);
  const named = kit && namedPay(kit, row, root);
  return {
    say: asks ? `I am looking for ${asks.words}. Does that fit your budget for this role?` : talk.sentence,
    told: Boolean(named && asks && asks.words !== talk.asks),
    now: asks ? `I would rather talk about what this role is worth. I am looking for ${asks.words}.` : talk.now_line ?? 'I would rather talk about what this role is worth.',
  };
}

/** When they can start, as they say it on the phone. Null when they have not told me. */
export function sayNotice({ cover_letter: letter, location } = readProfile()) {
  const [days, from] = [letter?.notice_period_days, letter?.start_from && ended(String(letter.start_from))];
  if (from) return from[0].toUpperCase() + from.slice(1); // their own words say more than the number
  if (days === 0) return location?.needs_visa_in?.length ? `I have no notice to serve. For a job in ${location.needs_visa_in.join(' or ')} I need a permit first.` : 'I have no notice to serve, so I can start at once.';
  return days ? `My notice period is ${days} days.` : null;
}

/** Why they are looking. `say` holds only what they look for, and `own` is what they told me, for their eyes: how to put it is theirs. */
export function sayWhy(root = getCallbackRoot()) {
  const [role] = readProfile(root).target_roles?.primary ?? [];
  const told = profileSections(['Your Exit Narrative'], root).replace(/^## .*$/m, '').replace(NO_REASON_YET, '');
  const quotes = [...told.matchAll(/Said by them on \S+ "([^"]+)"/g)].map(([, words]) => words);
  return { say: role ? `I am looking at ${role} roles, and I would like to hear more about yours.` : 'I would like to hear more about the job first.', own: hidePrivatePay((quotes.length ? quotes.join(' ') : told).trim(), root) || null };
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
  const own = kit?.evaluation?.ask_first?.slice(0, 2) ?? [];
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
const wentOut = (entry, kit) => !/^(ready|looked)$/.test(entry.stage) && !calledFirst(entry, kit) && (entry.stage !== 'closed' || /^rejected$/i.test(entry.status) || entry.no_answer || Boolean(kit?.replies?.length));

/** Where they stand with this company: when they applied, who waits for whom, and what was said last. */
function stands(entry, kit) {
  const { stage, status, applied, next, waits, wrote } = entry;
  const sent = stage === 'ready' ? 'Your application is written, and you have not told me that you sent it.' : stage === 'looked' ? 'You have not applied. I only studied the post.' : wentOut(entry, kit) ? `You applied ${onDay(applied)}.` : calledFirst(entry, kit) && 'I know them from their call.';
  const [last] = kit?.replies ?? [];
  const since = waits?.since && !/^You applied/.test(waits.since) ? ended(waits.since) : null;
  const now = stage === 'closed' ? ended(next) : stage === 'offer' ? (/^hired$/i.test(status) ? 'You signed with them.' : 'They made you an offer.') : null;
  return [sent, now ?? since, last && !last.scam && ((wrote || last.kept) && last.meaning)].filter(Boolean);
}

/** What the job is and where, from my study of it, and what they were told on an earlier call. */
function jobLines({ evaluation: { role, pay } = {}, replies = [] } = {}) {
  const told = [...new Set(replies.filter(({ call, kept, scam }) => call && kept && !scam).flatMap(({ facts }) => facts.map(({ says }) => ended(says))))].join(' '); // two calls can say the same
  if (!role) return told ? [told] : [];
  return [told,[role.function, role.domain].filter(Boolean).map(ended).join(' '), [role.place && ended(role.place), pay?.stated && `The post says ${ended(pay.stated)}`].filter(Boolean).join(' ')].filter(Boolean);
}

/** All of it, for every application at once: they type while the phone is at their ear, and nothing may have to load then. @param {object[]} applications from `applicationsNow` */
export function onTheCall(applications, root = getCallbackRoot(), today = localToday()) {
  const secret = privatePay(root);
  const taken = applications.filter(({ ahead, interview_on: on }) => ahead && on >= today).sort((a, b) => `${a.interview_on} ${a.interview_at}`.localeCompare(`${b.interview_on} ${b.interview_at}`));
  return {
    pay: sayPay(null, null, root, secret), notice: sayNotice(readProfile(root)), why: sayWhy(root), asks: toAsk(), fake: FAKE,
    taken: taken.map(({ n, company, interview_on: on, interview_at: at }) => ({ n, company, when: callWords(on, at) })),
    applications: applications.map((entry) => {
      const { n, row, company, title, stage, scam } = entry;
      const kit = loadKit(n, root);
      const opens = kit?.cv && readJson(path.join(root, kit.cv.json))?.candidate?.title;
      const earns = wentOut(entry, kit) && kit?.answers?.find(({ question, answer, needs_you: theirs }) => theirs && answer && asksPresentPay(question))?.answer;
      return { n, company, title, stage, scam, stands: stands(entry, kit), job: jobLines(kit ?? {}), cv: kit?.cv ? { sent: wentOut(entry, kit), opens: opens || null } : null, pay: { ...sayPay(kit, row, root, secret), ...(earns && { earns }) }, asks: toAsk(kit) };
    }),
  };
}
