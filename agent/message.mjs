/** One message for the user to send. Written when they ask, or the day before it is due, and never sent from here. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatInZone } from '../engine/ics-interview.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { toSettle, untrue } from './claims.mjs';
import { askClaude } from './claude.mjs';
import { whoHires } from './companies.mjs';
import { asksLess, bannedPhrase, employerLinks, flat, guessedPronoun, isBlank, leakedPay, nameIn, otherPay, plainPauses, problems, sentences, sharedWords, tooWordy, withoutGaps, within } from './grounding.mjs';
import { marketRules } from './market.mjs';
import { plainName } from './jobs.mjs';
import { currentEmployers } from './network.mjs';
import { aboutPay, asksAddress, asksPresentPay } from '../web/src/lib/apply/sensitive-questions.mjs';
import { PAY_NOW, toWhom } from '../web/src/lib/applications.mjs';
import { leftOpen } from '../web/src/lib/calls.mjs';
import { namesPay } from '../web/src/lib/money.mjs';
import { afterHello, asMessage, dayIn, daysIn, greeting, languageOf, saysIn } from '../web/src/lib/their-language.mjs';
import { approvedCv, forbiddenPhrases, hidePrivatePay, keepsPay, neverSay, noticeWords, privatePay, profileSections, TEMPLATE, voice, whatTheyEarn, whyLooking } from './person.mjs';
import { didThere, knownOf, theirWords } from './told.mjs';
import { lastMonth } from './settle.mjs';
import { countriesOf, dayWords, invitations, onWeekend, workingDayBy } from './timeline.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'message.md');
const PURPOSES = Object.freeze({ reply: 'Reply to what the company wrote', follow_up: 'Follow up on an application', intro: 'Introduce themselves to someone at the company, who has never heard of them unless the engineer says so', thank_you: 'Thank an interviewer', new_time: 'Ask kindly for a new time, because nobody from the company came to the interview', chase: 'Ask where things stand after an interview, a test or a date they gave, in two or three warm sentences', withdraw: 'Tell the company they are out, because they took another job', more_time: 'Ask for more time to answer their offer', sooner: 'Ask whether they can decide sooner, because the engineer has an offer from another company', after_no: 'Thank the company after it said no, and leave the door open' });
/** What LinkedIn takes with an invitation from a free account. A paid one may write 300. */
const LINKEDIN_LIMIT = 200;
/** What the message may take for granted about the person `toWhom` chose. */
const KNOWN = {
  wrote: () => 'They wrote to the engineer about this job.', written: () => 'The engineer has written to them about this job before.',
  found: ({ why }) => `${why} The name comes from a search of the web. They have never been in touch and may not know the application or decide on it, so say which job it is, and ask them to pass it on if it is for somebody else.`,
};
/** Where an answer leaves room for the time they pick from those the company offers. One press on a time fills it. */
export const TIME_GAP = '[the time you pick]';
/** A gap that leaves them the choice: "[Keep one: Yes, that works. / No, I cannot.]" */
const YES_OR_NO = /\[[^\]]*(?<!\p{L})(?:yes|ja|oui|s[íì]|sim)(?!\p{L})[^\]]*(?<!\p{L})(?:no|nein|non|não|nee)(?!\p{L})[^\]]*\]/iu;
/** Thanks for a talk that nobody came to. */
const THANKS_FOR_TALK = /\bthank(?:s| you)(?: so much| very much)? for (?:(?:the|our|your|a) (?:\w+ )?(?:conversation|interview|talk|call|chat|meeting)|(?:taking the time|meeting|speaking|talking))\b/i;
/** They never saw what I read about in a search. "I tried it" is theirs to say. */
const TRIED_IT = /\bi(?:'ve| have)?(?: (?!would|could|might|will|can)\w+)? (?:tried (?:your|the new|it)|(?:tested|played with|used?|likes?|liked|loved?|enjoy(?:ed)?|admired?) (?:your|the new))\b/i;
/** A mark at the end of a question, and not one in an address. */
const ASKS = /\?(?=\s|$)/g;
/** A week of work that is paid, in the languages I write, and one that is a favour. */
const WEEK = /week|woche|semaine|semana|settiman/i;
const PAID = /\bpaid\b|(?<!un)(?:bezahlt|vergütet)|payé|rémunér|paga[dt][ao]\b|\bpag[ao]\b|remunerad|retribuit|(?<!on)betaald/i;
const FOR_NOTHING = /\bunpaid\b|\bfor free\b|\bwithout pay\b|\bfree of charge\b/i;
const TRIAL = /\b(?:trial|paid|unpaid) week\b|\b(?:paid|unpaid) trial\b/i;
const A_DAY = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\bdeadline\b|\b(?:this|next|end of the) (?:week|month)\b|\b\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;

const MESSAGE_SCHEMA = { type: 'object', additionalProperties: false, required: ['subject', 'note', 'body'], properties: { subject: { type: ['string', 'null'] }, note: { type: ['string', 'null'], description: `Only on LinkedIn: what goes with the invitation, under ${LINKEDIN_LIMIT - 10} characters` }, body: { type: 'string' } } };
/** An answer also says what it leaves out, so that nobody finds out when the company asks again. */
const LEFT_OUT = { type: 'array', maxItems: 6, items: { type: 'string' }, description: 'Each thing the company asks for that this reply does not answer, in a few words to the engineer that fit after "They also asked for", such as "the names of two references". Not what a gap in square brackets stands for, and not what the reply says comes later. Empty when it answers everything' };
const REPLY_SCHEMA = { ...MESSAGE_SCHEMA, required: [...MESSAGE_SCHEMA.required, 'left_out'], properties: { ...MESSAGE_SCHEMA.properties, left_out: LEFT_OUT } };

/** What to ask in the note after a call, when nobody named it on the phone. */
const STILL_OPEN = { day: 'on which day they want to talk', time: 'at which hour they want to talk', due: 'by which day they want the task back', hear: 'by when the engineer will hear from them' };
/** An offer they only spoke of. */
const IN_WRITING = 'Thank it for that, say neither yes nor no, and ask for the offer in writing, with the day by which it wants an answer. Nothing is agreed yet, so do not say that it is, in the subject too.';
/** They have its letter, and the phone changed it. Nobody has agreed to anything yet, so the email does not say so. */
const NEW_LETTER = 'The engineer has the offer of this company in a letter already, and what it said on the phone is not in that letter. Say what it said, each figure and day as in the notes, say neither yes nor no, and ask for a new letter that has all of it. Nothing is agreed yet, so do not say that it is, in the subject too.';
/** What to ask for after a call that changed an offer, in the same few sentences for every company. The figures and days come from code, so nobody has to check them. */
function newLetterNote({ title, answer_by: by, offer, on_phone: phone }, notes, channel) {
  const lines = phone.terms.map(({ what, says }) => `${what}: ${says}`);
  const body = `Thank you for the call on ${dayWords(phone.on)}. This is what I noted:\n\n${lines.join('\n')}\n\n${offer.text && by ? `Could you send me a new letter with this in it, so that I can give you my answer by ${dayWords(by)}?` : 'Could you send me a new letter with this in it, and tell me by which day you need my answer?'}`;
  return { subject: channel === 'Email' ? `${title}: a new letter after our call` : null, body: asMessage(body, { to: notes.signed, me: approvedCv()?.candidate?.name }), doubts: [], purpose: 'reply', channel, to: null, at: new Date().toISOString() };
}
/** The note after a phone call. The company has never seen the engineer's notes of it, so they are no message from it. */
function afterCall({ kind, facts = [], ...notes }, { interview_on: on, interview, hear_by, on_phone: phone }) {
  const [clash] = notes.clash?.replace(/^Your/, 'the').split('. ') ?? [];
  const agreed = !clash && notes.interview?.on && notes.interview.on === on ? `They agreed to talk on ${dayWords(on)}${interview?.at ? ` at ${interview.at}${interview.there ? ` (${interview.there})` : ''}` : ''}.` : '';
  const open = leftOpen({ ...notes, kind, hear_by: notes.hear_by ?? hear_by });
  // With the days worked out: "tomorrow" is wrong in a message that goes out a day later.
  const wants = notes.asks?.length ? `What the company asked for: ${hidePrivatePay(notes.asks.join('. '))}. Write a day with its date, and not as "tomorrow".` : '';
  return { clash, given: agreed, pay: facts.filter(({ about }) => about === 'pay').map(({ quote }) => quote).join('\n'), asks: [
    'The engineer talked with the company on the phone, and <notes_of_the_call> holds what they typed for themselves. The company has not seen it. Write the short email that puts in writing what was agreed: thanks for the call in half a sentence, the next step with its day and hour, and what each side said it will send or do. Three or four sentences, and no example of their work.',
    'What is only a thought, a doubt or a wish of theirs in the notes stays out, and so does what they earn now. Agree to nothing that the notes do not say they agreed to.', notes.signed && `They talked with ${notes.signed}, so greet that person by name.`, agreed, wants,
    clash && `One day in the notes cannot be right: ${clash}. So do not confirm that day. Name the weekday and the date, and ask which of the two they mean.`,
    phone ? NEW_LETTER : kind === 'offer' && `The company made an offer on the phone. ${IN_WRITING}`,
    open && `Nobody said ${STILL_OPEN[open]}, so ask that in one sentence.`,
  ].filter(Boolean).join(' ') };
}

/** What this company wrote before `now`, newest first. A message that reads like a scam is not from it, and neither are their notes of a call. */
export const wroteBefore = ({ replies = [] }, now = '') => replies.filter(({ text, scam, call }) => text && !scam && !call && text.trim() !== now.trim()).slice(0, 5).map(({ text }) => text.slice(0, 3000)).join('\n\n---\n\n');

/** The company wants their CV with this answer: "Send your updated CV by Friday". Not "a day when you can resume", and not "more about the project on your CV". */
const WANTS_CV = /\b(?:send|share|attach|forward|provide|e-?mail)\b(?:[ ,]+(?:(?:copy|version|pdf) of|(?!(?:on|in|from|about|of|when)\b)[\p{L}'’-]+)){0,6}?[ ,]+(?:cv|r[eé]sumé|curriculum vitae|(?<=\b(?:your|an?|the|updated|latest|current|new) )resume)(?!\p{L})/iu;

/** Papers that show what they earn, and an offer, in the languages I write. In India a company that hears no to the first often stops there. */
const PAYSLIPS = /\b(?:pay|salary|wage) ?(?:slips?|stubs?)\b|(?:gehalts|lohn)(?:abrechnung|zettel|nachweis)|(?:fiches?|bulletins?) de (?:paie|salaire)|n[óo]minas?\b|recibos? de (?:vencimento|sal[áa]rio)|contracheque|holerite|bust[ae] paga|cedolin|(?:loon|salaris)stro/i;
const AN_OFFER = /\boff(?:er|re)|angebot|\boferta|\bproposta|aanb(?:od|ieding)/i;

/** What has happened with this company, as the application has it. */
const talkOf = (on, about) => `${dayWords(on)}${about?.round_name ? `, ${about.round_name}` : ''}${about?.with?.length ? `, with ${about.with.join(' and ')}` : ''}.`;
/** The day of a talk as the company has it: 14:00 in New York is the day after in India. */
const dayThere = ({ on, interview: talk }) => (talk?.there && talk.zone && talk.starts ? formatInZone(Date.parse(talk.starts), talk.zone).date : on);
/** When it was to begin, on the clock of the company first, because the note is for them. */
function hourOf(missed) {
  const { at, there } = missed.interview ?? {};
  return !at ? '' : ` It was set for ${there ? `${there} (${at}${dayThere(missed) === missed.on ? '' : ` on ${dayWords(missed.on)}`} where the engineer is)` : at}.`;
}
/** Does it name this day, with its month? "6 pm" is not the 6th. */
function namesDay(body, day) {
  const [date, month] = [Number(day.slice(8)), new Date(`${day}T00:00`).toLocaleDateString('en-GB', { month: 'short' }).slice(0, 3)];
  const theirs = dayIn(day, languageOf(body), { weekday: undefined }).replaceAll('.', '\\.?').replace(/^(\d+)(?:er|\\\.\?)?/, '$1(?:er|\\.?[ºª°]|\\.)?'); // "1er février", "1º de fevereiro"
  return new RegExp(`(?<!\\d)(?:${theirs}|0?${date}(?:st|nd|rd|th)? (?:of )?${month})|\\b${month}[a-z]*\\.? ${date}(?!\\d)`, 'i').test(body);
}
const soFar = ({ interview_on: on, interview, met, no_show: missed, test, no_test, hear_by: by, offered, leaves, replies = [] }) => [
  ...replies.filter(({ call, kept, scam, elsewhere }) => call && kept && !scam && !elsewhere).map(({ at, facts }) => hidePrivatePay(`They talked on the phone on ${dayWords(localToday(new Date(at)))}. ${facts.map(({ says }) => says).join(' ')}`)),
  met && `The interview before: ${talkOf(met.on, met)}`, on && `Their interview: ${talkOf(on, interview)}`,
  missed?.on && !on && `Nobody from the company came to the interview they had agreed on: ${talkOf(dayThere(missed), missed.interview)}${hourOf(missed)}`,
  // I only know that nobody told me, and a talk after that day says that the company had it.
  test?.sent ? `They sent the test on ${dayWords(test.sent)}.` : no_test ? 'They decided not to do the test.' : test?.on && test.on < localToday() && ![on, met?.on].some((day) => day > test.on) && `The test was due on ${dayWords(test.on)}, and I do not know whether they sent it.`, by && `The company said it would write by ${dayWords(by)}.`,
  offered && (leaves ? 'The company made them an offer, and both have signed it.' : 'The company made them an offer.'),
].filter(Boolean).join('\n');

/** The language this company is written to in: the one of its last message, or else of the letter, or of the post. */
export const writtenIn = ({ replies = [], letter }, post = '') => languageOf(replies.find(({ text, scam, call }) => text && !scam && !call)?.text || letter || post);

/** That they are out because they stay where they work now. The same few sentences fit every company, so nobody has to write them, and none says where that is or what it pays. */
function stayingNote(job, to, channel, post) {
  const { title, offered } = job;
  const lang = writtenIn(job, post);
  const says = saysIn(lang);
  const said = says ? (offered ? `${says.thanks} ${says.keepsNo}` : `${says.keepsOut(title)}${channel === 'Email' ? ` ${says.took}` : ''}`) : offered ? 'Thank you for the offer, and for the time you gave me. I have decided to stay where I work now, so I will not accept it.' : `I have decided to stay where I work now, so I am no longer applying for the ${title} job. Thank you for the time you gave me.`;
  const mail = channel === 'Email';
  return { subject: !mail ? null : says ? says[offered ? 'offer' : 'mine'](title) : `${offered ? 'Your offer' : 'My application'} for ${title}`, body: mail ? asMessage(`${said}\n\n${says?.again ?? 'I hope we speak again one day.'}`, { to: to?.name, me: approvedCv()?.candidate?.name }, lang) : `${greeting(to?.name ?? null, lang)} ${afterHello(said, lang)}`, doubts: [], purpose: 'withdraw', stays: true, channel, to: to?.name ?? null, ...(to?.how === 'found' && { found: true }), at: new Date().toISOString() };
}

/** The gap I left for each thing they promised, as the words before and after it. Nothing for a gap that fits two promises alike. */
function gapsFor(promised, body) {
  return [...body.matchAll(/\[[^\]\n]+\]/g)].flatMap(({ 0: gap, index: at }) => {
    const [best, next] = promised.map(({ what }) => ({ what, fits: sharedWords(gap, what) })).sort((a, b) => b.fits - a.fits);
    return best?.fits && best.fits !== next?.fits ? [{ what: best.what, before: body.slice(0, at).trimEnd().slice(-24), after: body.slice(at + gap.length).match(/[\p{L}\p{N}].{0,11}/u)?.[0] ?? '' }] : [];
  });
}
/** Does something stand where such a gap was? Not when they took it out, when it is still open, or when I cannot find the place. */
export function filledIn({ before, after }, text) {
  const from = text.indexOf(before);
  const rest = from < 0 ? '' : text.slice(from + before.length);
  return /[\p{L}\p{N}]/u.test(withoutGaps(rest.slice(0, after ? Math.max(0, rest.indexOf(after)) : undefined)));
}

/** `job` is the kit, with the letter and messages this company already has. `received`: what the company wrote, when this answers it. */
/** `person`: whom the engineer chose, `false` for the hiring team, or null to let `toWhom` choose. `job.gone`: how many messages have gone out. */
/** `lately`: what the company brought out in the last months, for a question about it. `paidWeek`: they offer to work a paid week there first. */
/** `others`: what colleagues of this person have had from the engineer. `history`: what the engineer already had with this company, from `toWriters`. */
/** `job.wants`: what the company asks for in what this answers. `job.choice`: the interview as the company wrote about it: the `times` it offers, the one they `picked`, or `none` when no time works. */
/** `job.asks`: the one figure they ask this company for, from `payToAsk`. `job.applied`: the day they applied, null while they have not, and undefined when nobody told me. `job.on_phone`: what the last call changed in the letter they have, from `onPhone`. `job.ask_letter`: they said that they want them, and the offer has not come. `job.clash`: another company has them at the hour of this one's interview. */
export async function writeMessage({ job, post = '', purpose, channel, person = null, note = '', received = '', answers = [], until = '', others = '', history = '', lately = '', paidWeek = false, ask = askClaude }) {
  if (!PURPOSES[purpose]) throw new Error(`Unknown kind of message "${purpose}".`);
  if (purpose === 'reply' && !received.trim()) throw new Error('Paste what they wrote first.');
  const to = person ?? toWhom(job, purpose, job.gone);
  if (purpose === 'withdraw' && job.staying) return stayingNote(job, to, channel, post);
  const talkedWith = purpose === 'thank_you' && person === null && job.interview?.on === job.interview_on ? job.interview?.with ?? [] : [];
  const carries = purpose === 'thank_you' && job.review && job.review.on === job.interview_on ? job.review.thank_you.map((point) => `- ${point}`).join('\n') : '';
  const left = carries.match(/\[[^\]]+\]/g) ?? [];
  const more = purpose === 'more_time' && until ? `The company wants an answer to its offer${job.answer_by ? ` by ${dayWords(job.answer_by)}` : ''}. They ask for until ${dayWords(until)}.` : purpose === 'chase' && !job.interview_on && (job.no_show || invitations(job).length) ? 'The company asked to talk, and no day is set yet. That day is what the engineer asks for.' : '';
  const hand = purpose === 'sooner' ? job.in_hand : null;
  // Nobody at the company answers on a weekend or a holiday, so a day there that is one leaves them less time than it says.
  const hear = hand?.by && workingDayBy(hand.by, countriesOf(job));
  const has = hand ? `The engineer has an offer from another company${hand.by ? ` and has to answer it by ${dayWords(hand.by)}.${hear < hand.by && hear >= localToday() ? ` That day is ${onWeekend(hand.by, countriesOf(job)) ? 'on a weekend' : 'a public holiday'}, so the engineer asks to hear from the company by ${dayWords(hear)}.` : ''}` : '. Nobody said by which day they have to answer it, so name no day for it.'}` : '';
  const taken = purpose === 'reply' && Boolean(job.clash);
  const notes = purpose === 'reply' ? job.replies?.find(({ call, text }) => call && text.trim() === received.trim()) : null;
  if (notes && job.on_phone?.at === notes.at && !job.on_phone.also.length && languageOf(job.offer?.text) === 'en' && (notes.asks ?? []).every((ask) => /\b(?:answer|decision|decide|sign|reply)\b/i.test(ask))) return newLetterNote(job, notes, channel);
  const talk = notes && afterCall(notes, job);
  const { times = [], picked: chosen = null, none = false } = (purpose === 'reply' && job.choice) || {};
  const inTheirs = (time) => time && daysIn(time, languageOf(received));
  const picked = inTheirs(chosen);
  const open = times.length > 0 && !picked && !none;
  // One time, and the page has a button for it: they save it, or change the day, or are taken then. So the answer says yes to it, and to the one they saved.
  const { on, at, there, off } = (purpose === 'reply' && !talk && job.choice) || {};
  const suits = on >= localToday() && !off && !times.length && !none && !taken && (job.interview_on === on || !job.against?.length) ? `${inTheirs(`${dayWords(on)}${at ? ` at ${at}` : ''}`)}${there ? ` (${there})` : ''}` : '';
  const choice = suits ? `They talk on ${suits}, and that suits the engineer. Say yes to it plainly, and leave no gap and no choice between yes and no. Only when the company's own message names another day or hour than this, it is what the engineer proposes instead: say in one short sentence that the time they named does not work, without a reason, and ask whether this one would.\n` : !times.length ? '' : picked ? `Of the times the company offers, the engineer takes ${picked}. Say yes to that one, in these words.\n`
    : none ? 'None of the times the company offers works for the engineer. Say so in one short sentence without a reason, and ask for others, with a gap in square brackets for the times that suit them.\n'
      : `The engineer picks one of the offered times after you have written. Say yes to it with the gap ${TIME_GAP}, exactly once and in these words. It turns into words such as "${inTheirs(times[0].theirs)}", so write no day, hour or time zone beside it, and leave no other gap for the time.\n`;
  // What they have to know to get ready goes into this answer, so that nothing has to be written to the company a second time.
  const unclear = purpose === 'reply' && !talk && !none && !off && (picked || open || suits) ? (job.choice?.to_ask ?? []).slice(0, 2) : [];
  const asking = unclear.length ? `The message leaves open what the engineer has to know to get ready. Ask it in one sentence near the end, without what this conversation answers already: ${unclear.join(' ')}\n` : '';
  // A CV they promise for tomorrow is a promise that nothing here keeps, so the one that is ready goes with this answer.
  const withCv = purpose === 'reply' && Boolean(job.cv && !job.cv.untrue?.length && job.wants?.some((ask) => WANTS_CV.test(ask)));
  const before = purpose === 'reply' ? wroteBefore(job, received) : '';
  /** What the company knows of pay because it said so itself. */
  const theirs = talk ? talk.pay : received;
  const hush = purpose === 'reply' && aboutPay(received) && !aboutPay(note) && keepsPay();
  // To say no can end it, and to send them now gives away what they earn. So they come with the offer, as we advise.
  const slips = purpose === 'reply' && !talk && !(job.offered ?? job.offer) && !PAYSLIPS.test(note) && (job.wants ?? [received]).some((ask) => PAYSLIPS.test(ask));
  const against = purpose === 'reply' && job.against?.length ? `What they propose goes against what the engineer needs: ${job.against.join(' ')} Do not agree to that part. Ask for what would work instead.\n` : '';
  const form = answers.filter((a) => a.needs_you && a.answer && !asksPresentPay(a.question) && !asksAddress(a.question));
  const told = form.map((a) => a.answer).join('\n'); // the question is the company's, and proves nothing about them
  const sent = [job.applied !== null && job.letter, ...(job.messages ?? []).map((message) => message.body), ...(job.people?.found ?? []).filter((one) => one.message?.sent && (purpose !== 'intro' || one.name === person?.name)).map(({ message }) => message.body)].filter(Boolean).join('\n\n');
  const about = hidePrivatePay([whyLooking(), profileSections(['Claims To Keep Out', ...(purpose === 'reply' ? ['Your Negotiation Scripts', 'Your Location Policy'] : [])]), noticeWords(), knownOf(), didThere(job)].filter(Boolean).join('\n\n'));
  const facts = theirWords(about);
  const said = `${facts} ${note} ${against} ${told} ${sent} ${carries} ${more} ${has} ${picked ?? ''} ${suits} ${talk?.given ?? ''} ${soFar(job)} ${job.applied ? dayWords(job.applied) : ''} ${purpose === 'reply' ? job.asks?.words ?? '' : ''}`;
  const prompt = `${talk ? 'Confirm what was agreed on a phone call' : PURPOSES[purpose]}: ${job.title} at ${whoHires(job.company)}. Channel: ${channel}.${job.applied ? ` They applied on ${dayWords(job.applied)}.` : job.applied === null ? ' They have not applied yet.' : ''}\n${to?.name ? `To: ${to.name}${to.title ? `, ${to.title}` : ''}. ${to.how ? KNOWN[to.how](to) : to.notes ?? ''}` : talkedWith.length ? `To: ${talkedWith.join(' and ')}, who held the interview. Greet them by name.` : 'To: the hiring team.'}\n${purpose === 'intro' && /^https:/.test(job.url) ? `The job's page: ${job.url}\n` : ''}${note ? `The engineer adds: ${note}` : ''}\n${talk ? `${talk.asks}\n` : ''}${soFar(job)}\n${more || has ? `${more}${has}\n` : ''}${carries ? `They went over the interview afterwards. The thank-you carries:\n${carries}\n` : ''}${taken ? 'The engineer is already taken at the time of this interview.\n' : ''}${hush ? 'What the engineer earns now is private.\n' : ''}${purpose === 'reply' && !talk && job.ask_letter ? `The company says that it wants to hire the engineer, and the offer itself has not come. ${IN_WRITING} A day that its message names already is not asked for again.\n` : ''}${slips ? 'The company asks for payslips. Say in one short, friendly sentence that it gets them once there is an offer.\n' : ''}${withCv ? 'The company asked for the CV. The one for this job is ready and goes with this message as a file: say in one short sentence that it is attached, and promise it for no later day.\n' : ''}${paidWeek ? 'The engineer offers a paid week: say in one sentence that they could first do a paid week with this company, if that makes it easier to decide. It is a statement and no question, it says that the week is paid, and it gives no figure and no day.\n' : ''}${choice}${asking}${against}${purpose === 'reply' && job.asks ? `They ask this company for ${job.asks.words}. That figure stands in place of the one in the script.\n` : purpose === 'reply' && job.evaluation?.pay?.more ? `This job pays more than the script asks for (${job.evaluation.pay.more}), so what they expect is a gap for them to fill.\n` : ''}${told && `What they told this company on its form:\n${form.map((a) => `- ${a.question} ${a.answer}`).join('\n')}\n`}\n${sent ? `<already_sent>\n${sent}\n</already_sent>\n\n` : ''}${others ? `<sent_to_others_there>\n${others}\n</sent_to_others_there>\n\n` : ''}${before ? `${within('they_wrote_before', before)}\n\n` : ''}${received ? `${talk ? within('notes_of_the_call', hidePrivatePay(received.slice(0, 9000))) : within('they_wrote', received.slice(0, 9000))}\n\n` : ''}${history && `${history.trim()}\n\n`}${lately && `${within('shipped_lately', lately)}\n\n`}<post>\n${post.slice(0, 9000)}\n</post>`;
  // What the company named is no secret to it, and neither is what they earn where they ask me to say it.
  const secret = (from) => privatePay().filter((n) => talk || !leakedPay(`${before}\n${received}`, [n], from) && !(leakedPay(note, [n], from) && whatTheyEarn().includes(n)));
  const theyMeet = [...(job.choice?.with ?? []), ...(job.interview?.with ?? []), ...(job.people?.found ?? []).map(({ name }) => name)]; // "I can walk Rhea through it" names no client
  const known = {
    own: `${facts}\n${note}\n${told}`, said, given: `${facts} ${prompt}`, typed: `${note} ${carries}`, secret: secret(), company: job.company, to: [job.title, to?.name, ...theyMeet].filter(Boolean).join(' '), offer: Boolean(hand) || purpose === 'withdraw', asked: purpose !== 'withdraw' && (Boolean(job.offered ?? job.offer) || /\boffer/i.test(received)),
    // A time or a day in their email can be agreed to. A share in it ("87%") is no result of the engineer's.
    figures: `${said} ${`${before} ${received}`.replace(/\d[\d,.]*\s*(?:%|percent)/gi, '')}`, links: `${said} ${job.url ?? ''} ${employerLinks(`${post} ${before} ${received}`, job.company)}`,
  };
  const invites = channel === 'LinkedIn' && purpose === 'intro';
  const written = await ask({
    task: 'message', schema: purpose === 'reply' ? REPLY_SCHEMA : MESSAGE_SCHEMA, prompt, system: `${readFileSync(PROMPT, 'utf8')}\n\n<their_voice>\n${voice()}\n</their_voice>\n\n<engineer>\n${about}\n</engineer>${purpose === 'reply' ? `\n\n${marketRules('reply')}` : ''}${neverSay(TEMPLATE)}`,
    check: ({ subject, note: invitation, body }, attempt = 0) => problems(
      isBlank(body) && 'the message is empty. Write it.',
      tooWordy(body, purpose === 'reply' ? 260 : 200),
      invites !== Boolean(invitation) && (invites ? 'on LinkedIn, `note` holds the line that goes with the invitation.' : '`note` is only for a first message on LinkedIn, so it must be null.'),
      ['follow_up', 'new_time', 'chase', 'withdraw', 'after_no', 'more_time', 'sooner'].includes(purpose) && /\[[^\]]+\]/.test(body) && 'it has a gap in brackets, and they send this one as it stands. Write it without.',
      purpose === 'reply' && asksLess(body, job.asks, `${before}\n${theirs}`),
      talk && otherPay(body, `${theirs}\n${job.asks?.words ?? ''}`),
      (talk || aboutPay(received)) && leakedPay(body, secret(1000), 1000), // a smaller bare figure in a whole message is a day or a team
      notes && (job.on_phone ? /\b(?:we|i) (?:have )?(?:agreed|accept)/i.test(`${subject ?? ''} ${body}`) : notes.kind === 'offer' && /\bagreed?\b/i.test(subject ?? '')) && 'nothing is agreed yet. Say what they said on the phone, in the subject too.',
      talk?.clash && !body.includes('?') && 'one day in the notes cannot be right, and it does not ask about it. Ask which of the two they mean.',
      hush && /\[[^\]]*\bearn/i.test(body) && 'what they earn now is private. Leave that question out, and the gap for it too.',
      slips && !(PAYSLIPS.test(body) && AN_OFFER.test(body)) && 'they ask for payslips. Say that they get them once there is an offer, and never that the engineer will not send them.',
      taken && !/\[[^\]]+\]/.test(body) && 'they are already taken at the time of this interview. Do not say yes to it: ask for another time, with a gap in square brackets for the times that suit them.',
      ...(languageOf(body) === 'en' ? left.filter((gap) => !flat(body).includes(flat(gap))).map((gap) => `only they can say what stands in ${gap}. Leave that gap in the message, in the same words.`)
        : [left.length > (body.match(/\[[^\]]+\]/g) ?? []).length && `only they can say what stands in ${left.join(' and in ')}. Leave each as a gap in square brackets, in the language of the message.`, left.some((gap) => body.includes(gap)) && 'a gap in it is in English. Write what is missing there in the language of the message.']),
      purpose === 'thank_you' && !attempt && (job.promised ?? []).some(({ what, done }) => !done && /\blinks?\b/i.test(what)) && !/\[[^\]]+\]|https?:/.test(body) && 'they promised a link and it is not in the message. Say it in a sentence, with a gap in square brackets for the link.',
      open && body.split(TIME_GAP).length !== 2 && `it has to say yes to the time they pick with ${TIME_GAP}, exactly once.`,
      open && /pick\],? \(?(?:[A-Z][\w ]*|your|local|my) time\b/.test(body) && `${TIME_GAP} already says whose time it is, so leave the time zone beside it out.`,
      asking && !attempt && !/[?？]/.test(body) && `it does not ask what the engineer has to know to get ready: ${unclear.join(' ')}`,
      suits && YES_OR_NO.test(body) && 'it leaves a choice between yes and no, and the time suits them. Say yes to it, without a gap.',
      none && !/\[[^\]]+\]/.test(body) && 'none of the times works for them. Ask for others, with a gap in square brackets for the times that suit them.',
      purpose === 'new_time' && !namesDay(body, dayThere(job.no_show)) && `it has to name the day of the interview, ${dayWords(dayThere(job.no_show))}, because it can go out a day later.`,
      purpose === 'new_time' && THANKS_FOR_TALK.test(body) && 'nobody came, so it cannot thank them for a talk. Leave those thanks out.',
      more && !new RegExp(`\\b${Number(until.slice(8))}(?!\\d)`).test(body) && `it has to ask for until ${dayWords(until)}.`,
      more && /\b(?:an)?other (?:offer|compan|process|interview|role|job)/i.test(body) && 'it tells them about another company. Say only that the engineer wants to decide with care.',
      lately && !/\brefer/i.test(note) && (`${invitation ?? ''}\n${body}`.match(ASKS) ?? []).length > 1 && 'it asks more than one question. Keep only the one about the work, or leave what they brought out alone and only ask for a talk. That it stays between them is said as a sentence and not asked.',
      lately && !job.did_first && !TRIED_IT.test(flat(known.own)) && TRIED_IT.test(flat(`${invitation ?? ''}\n${body}`)) && `"${flat(`${invitation ?? ''}\n${body}`).match(TRIED_IT)?.[0]}" says that they know what the company brought out, and nobody told you that. State it as a fact.`,
      paidWeek && !sentences(body).some((line) => WEEK.test(line) && PAID.test(line) && !FOR_NOTHING.test(line)) && 'it does not offer the paid week. Say in one sentence that they could first do a paid week, if that makes it easier to decide.',
      purpose === 'intro' && !paidWeek && !TRIAL.test(known.own) && TRIAL.test(body) && `it offers a "${body.match(TRIAL)?.[0]}", and they did not ask for that. Leave it out.`,
      hand?.by && !new RegExp(`\\b${Number(hand.by.slice(8))}(?!\\d)`).test(body) && `it has to say that they answer their offer by ${dayWords(hand.by)}.`,
      hand && !hand.by && A_DAY.test(body) && 'it names a day, and nobody gave one. Ask when they expect to decide, and name no day and no deadline.',
      hand && (nameIn(hand.company).test(`${subject ?? ''} ${body}`) || namesPay(body)) && 'it gives away the other offer. Leave out who made it and every amount of money.',
      ...(invitation ? currentEmployers() : []).map(plainName).filter((name) => nameIn(name).test(invitation)).map((name) => `the note names ${name}, where they work now. Leave that out: the first message can say it.`),
      channel === 'LinkedIn' && !invites && purpose !== 'reply' && body.length > LINKEDIN_LIMIT && `the message is ${body.length} characters. LinkedIn allows ${LINKEDIN_LIMIT} with an invitation, and they may not be connected yet.`,
      invitation?.length > LINKEDIN_LIMIT && `the note is ${invitation.length} characters. LinkedIn allows ${LINKEDIN_LIMIT}.`,
      ...[`${subject ?? ''}\n${invitation ?? ''}\n${body}`].flatMap((all) => [bannedPhrase(all, [...forbiddenPhrases(), ...TEMPLATE]), guessedPronoun(all, `${facts} ${prompt}`), untrue(all, known)]),
    ),
  });
  // The prompt knows one gap for pay, and somebody whose last job has ended earns nothing now.
  const body = plainPauses(written.body).replaceAll(`[${PAY_NOW}`, lastMonth(approvedCv()) ? '[what you earned last' : `[${PAY_NOW}`);
  const payNow = hush && !talk && [...(job.wants ?? []), ...received.split('\n').flatMap(sentences)].some((ask) => asksPresentPay(ask.replace(PAYSLIPS, '')));
  const left_out = [...(payNow ? [PAY_NOW] : []), ...(written.left_out ?? []).filter((one) => !(hush && asksPresentPay(one))).map(plainPauses)];
  const keeps = purpose === 'thank_you' ? gapsFor((job.promised ?? []).filter(({ done }) => !done), body) : [];
  return { subject: written.subject, ...(written.note && { note: plainPauses(written.note) }), body, ...(keeps.length && { keeps }), ...(left_out.length && { left_out }), doubts: toSettle(`${written.note ?? ''}\n\n${written.body}`.replace(/\b(apply(?:ing)?) (?:for|to)\b(?:[^.?!\n]|\.(?=\w))*/gi, '$1'), known), purpose, channel, to: (to?.name ?? talkedWith.join(' and ')) || null, ...(to?.how === 'found' && { found: true }), ...((taken || none) && { moves: true }), ...(none && { none }), ...(withCv && { cv: true }), ...(hand?.by && { by: hand.by }), at: new Date().toISOString() };
}
