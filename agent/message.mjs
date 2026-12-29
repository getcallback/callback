/** One message for the user to send. Written when they ask, or the day before it is due, and never sent from here. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localToday } from '../engine/lib/local-today.mjs';
import { toSettle, untrue } from './claims.mjs';
import { askClaude } from './claude.mjs';
import { whoHires } from './companies.mjs';
import { asksLess, bannedPhrase, employerLinks, flat, guessedPronoun, isBlank, leakedPay, nameIn, otherPay, plainPauses, problems, sharedWords, withoutGaps, within } from './grounding.mjs';
import { marketRules } from './market.mjs';
import { plainName } from './jobs.mjs';
import { currentEmployers, firstName } from './network.mjs';
import { aboutPay, asksPresentPay } from '../web/src/lib/apply/sensitive-questions.mjs';
import { toWhom } from '../web/src/lib/applications.mjs';
import { leftOpen } from '../web/src/lib/calls.mjs';
import { namesPay } from '../web/src/lib/money.mjs';
import { approvedCv, forbiddenPhrases, hidePrivatePay, keepsPay, neverSay, noticeWords, privatePay, profileSections, TEMPLATE, voice, whatTheyEarn, whyLooking } from './person.mjs';
import { knownOf, theirWords } from './told.mjs';
import { countriesOf, dayWords, invitations, workingDayBy } from './timeline.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'message.md');
const PURPOSES = Object.freeze({ reply: 'Reply to what the company wrote', follow_up: 'Follow up on an application', intro: 'Introduce themselves to someone at the company, who has never heard of them unless the engineer says so', thank_you: 'Thank an interviewer', chase: 'Ask where things stand after an interview, a test or a date they gave, in two or three warm sentences', withdraw: 'Tell the company they are out, because they took another job', more_time: 'Ask for more time to answer their offer', sooner: 'Ask whether they can decide sooner, because the engineer has an offer from another company', after_no: 'Thank the company after it said no, and leave the door open' });
/** What LinkedIn takes with an invitation from a free account. A paid one may write 300. */
const LINKEDIN_LIMIT = 200;
/** What the message may take for granted about the person `toWhom` chose. */
const KNOWN = {
  wrote: () => 'They wrote to the engineer about this job.', written: () => 'The engineer has written to them about this job before.',
  found: ({ why }) => `${why} The name comes from a search of the web. They have never been in touch and may not know the application or decide on it, so say which job it is, and ask them to pass it on if it is for somebody else.`,
};
/** Where an answer leaves room for the time they pick from those the company offers. One press on a time fills it. */
export const TIME_GAP = '[the time you pick]';
const A_DAY = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\bdeadline\b|\b(?:this|next|end of the) (?:week|month)\b|\b\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;

const MESSAGE_SCHEMA = { type: 'object', additionalProperties: false, required: ['subject', 'note', 'body'], properties: { subject: { type: ['string', 'null'] }, note: { type: ['string', 'null'], description: `Only on LinkedIn: what goes with the invitation, under ${LINKEDIN_LIMIT - 10} characters` }, body: { type: 'string' } } };

/** What to ask in the note after a call, when nobody named it on the phone. */
const STILL_OPEN = { day: 'on which day they want to talk', time: 'at which hour they want to talk', due: 'by which day they want the task back', hear: 'by when the engineer will hear from them' };
/** The note after a phone call. The company has never seen the engineer's notes of it, so they are no message from it. */
function afterCall({ kind, facts = [], ...notes }, { interview_on: on, interview, hear_by }) {
  const [clash] = notes.clash?.replace(/^Your/, 'the').split('. ') ?? [];
  const agreed = !clash && notes.interview?.on && notes.interview.on === on ? `They agreed to talk on ${dayWords(on)}${interview?.at ? ` at ${interview.at}` : ''}.` : '';
  const open = leftOpen({ ...notes, kind, hear_by: notes.hear_by ?? hear_by });
  // With the days worked out: "tomorrow" is wrong in a message that goes out a day later.
  const wants = notes.asks?.length ? `What the company asked for: ${hidePrivatePay(notes.asks.join('. '))}. Write a day with its date, and not as "tomorrow".` : '';
  return { clash, given: agreed, pay: facts.filter(({ about }) => about === 'pay').map(({ quote }) => quote).join('\n'), asks: [
    'The engineer talked with the company on the phone, and <notes_of_the_call> holds what they typed for themselves. The company has not seen it. Write the short email that puts in writing what was agreed: thanks for the call in half a sentence, the next step with its day and hour, and what each side said it will send or do. Three or four sentences, and no example of their work.',
    'What is only a thought, a doubt or a wish of theirs in the notes stays out, and so does what they earn now. Agree to nothing that the notes do not say they agreed to.', notes.signed && `They talked with ${notes.signed}, so greet that person by name.`, agreed, wants,
    clash && `One day in the notes cannot be right: ${clash}. So do not confirm that day. Name the weekday and the date, and ask which of the two they mean.`,
    kind === 'offer' && 'The company made an offer on the phone. Thank it for that, say neither yes nor no, and ask for the offer in writing, with the day by which it wants an answer.',
    open && `Nobody said ${STILL_OPEN[open]}, so ask that in one sentence.`,
  ].filter(Boolean).join(' ') };
}

/** What this company wrote before `now`, newest first. A message that reads like a scam is not from it, and neither are their notes of a call. */
export const wroteBefore = ({ replies = [] }, now = '') => replies.filter(({ text, scam, call }) => text && !scam && !call && text.trim() !== now.trim()).slice(0, 5).map(({ text }) => text.slice(0, 3000)).join('\n\n---\n\n');

/** The company wants their CV with this answer: "Send your updated CV by Friday". Not "a day when you can resume", and not "more about the project on your CV". */
const WANTS_CV = /\b(?:send|share|attach|forward|provide|e-?mail)\b(?:[ ,]+(?:(?:copy|version|pdf) of|(?!(?:on|in|from|about|of|when)\b)[\p{L}'’-]+)){0,6}?[ ,]+(?:cv|r[eé]sumé|curriculum vitae|(?<=\b(?:your|an?|the|updated|latest|current|new) )resume)(?!\p{L})/iu;

/** What has happened with this company, as the application has it. */
const talkOf = (on, about) => `${dayWords(on)}${about?.round_name ? `, ${about.round_name}` : ''}${about?.with?.length ? `, with ${about.with.join(' and ')}` : ''}.`;
const soFar = ({ interview_on: on, interview, met, test, no_test, hear_by: by, offered, replies = [] }) => [
  ...replies.filter(({ call, kept, scam, elsewhere }) => call && kept && !scam && !elsewhere).map(({ at, facts }) => hidePrivatePay(`They talked on the phone on ${dayWords(localToday(new Date(at)))}. ${facts.map(({ says }) => says).join(' ')}`)),
  met && `The interview before: ${talkOf(met.on, met)}`, on && `Their interview: ${talkOf(on, interview)}`,
  // I only know that nobody told me, and a talk after that day says that the company had it.
  test?.sent ? `They sent the test on ${dayWords(test.sent)}.` : no_test ? 'They decided not to do the test.' : test?.on && test.on < localToday() && ![on, met?.on].some((day) => day > test.on) && `The test was due on ${dayWords(test.on)}, and I do not know whether they sent it.`, by && `The company said it would write by ${dayWords(by)}.`,
  offered && 'The company made them an offer.',
].filter(Boolean).join('\n');

/** That they are out because they stay where they work now. The same few sentences fit every company, so nobody has to write them, and none says where that is or what it pays. */
function stayingNote({ title, offered }, to, channel) {
  const greeting = firstName(to?.name) ? `Hi ${firstName(to.name)},` : 'Hello,';
  const said = offered ? 'Thank you for the offer, and for the time you gave me. I have decided to stay where I work now, so I will not accept it.' : `I have decided to stay where I work now, so I am no longer applying for the ${title} job. Thank you for the time you gave me.`;
  const mail = channel === 'Email';
  return { subject: mail ? `${offered ? 'Your offer' : 'My application'} for ${title}` : null, body: mail ? [greeting, said, 'I hope we speak again one day.', approvedCv()?.candidate?.name].filter(Boolean).join('\n\n') : `${greeting} ${said}`, doubts: [], purpose: 'withdraw', stays: true, channel, to: to?.name ?? null, ...(to?.how === 'found' && { found: true }), at: new Date().toISOString() };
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
/** `others`: what colleagues of this person have had from the engineer. `history`: what the engineer already had with this company, from `toWriters`. */
/** `job.wants`: what the company asks for in what this answers. `job.choice`: the interview as the company wrote about it: the `times` it offers, the one they `picked`, or `none` when no time works. */
/** `job.asks`: the one figure they ask this company for, from `payToAsk`. `job.applied`: the day they applied, null while they have not, and undefined when nobody told me. `job.clash`: another company has them at the hour of this one's interview. */
export async function writeMessage({ job, post = '', purpose, channel, person = null, note = '', received = '', answers = [], until = '', others = '', history = '', ask = askClaude }) {
  if (!PURPOSES[purpose]) throw new Error(`Unknown kind of message "${purpose}".`);
  if (purpose === 'reply' && !received.trim()) throw new Error('Paste what they wrote first.');
  const to = person ?? toWhom(job, purpose, job.gone);
  if (purpose === 'withdraw' && job.staying) return stayingNote(job, to, channel);
  const talkedWith = purpose === 'thank_you' && person === null && job.interview?.on === job.interview_on ? job.interview?.with ?? [] : [];
  const carries = purpose === 'thank_you' && job.review && job.review.on === job.interview_on ? job.review.thank_you.map((point) => `- ${point}`).join('\n') : '';
  const more = purpose === 'more_time' && until ? `The company wants an answer to its offer${job.answer_by ? ` by ${dayWords(job.answer_by)}` : ''}. They ask for until ${dayWords(until)}.` : purpose === 'chase' && !job.interview_on && invitations(job).length ? 'The company asked to talk, and no day is set yet. That day is what the engineer asks for.' : '';
  const hand = purpose === 'sooner' ? job.in_hand : null;
  // Nobody at the company answers on a weekend, so a day there that is one leaves them less time than it says.
  const hear = hand?.by && workingDayBy(hand.by, countriesOf(job));
  const has = hand ? `The engineer has an offer from another company${hand.by ? ` and has to answer it by ${dayWords(hand.by)}.${hear < hand.by && hear >= localToday() ? ` That day is on a weekend, so the engineer asks to hear from the company by ${dayWords(hear)}.` : ''}` : '. Nobody said by which day they have to answer it, so name no day for it.'}` : '';
  const taken = purpose === 'reply' && Boolean(job.clash);
  const { times = [], picked = null, none = false } = (purpose === 'reply' && job.choice) || {};
  const open = times.length > 0 && !picked && !none;
  const choice = !times.length ? '' : picked ? `Of the times the company offers, the engineer takes ${picked}. Say yes to that one, in these words.\n`
    : none ? 'None of the times the company offers works for the engineer. Say so in one short sentence without a reason, and ask for others, with a gap in square brackets for the times that suit them.\n'
      : `The engineer picks one of the offered times after you have written. Say yes to it with the gap ${TIME_GAP}, exactly once and in these words. It turns into words such as "${times[0].theirs}", so write no day, hour or time zone beside it, and leave no other gap for the time.\n`;
  const notes = purpose === 'reply' ? job.replies?.find(({ call, text }) => call && text.trim() === received.trim()) : null;
  const talk = notes && afterCall(notes, job);
  // A CV they promise for tomorrow is a promise that nothing here keeps, so the one that is ready goes with this answer.
  const withCv = purpose === 'reply' && Boolean(job.cv && !job.cv.untrue?.length && job.wants?.some((ask) => WANTS_CV.test(ask)));
  const before = purpose === 'reply' ? wroteBefore(job, received) : '';
  /** What the company knows of pay because it said so itself. */
  const theirs = talk ? talk.pay : received;
  const hush = purpose === 'reply' && aboutPay(received) && !aboutPay(note) && keepsPay();
  const against = purpose === 'reply' && job.against?.length ? `What they propose goes against what the engineer needs: ${job.against.join(' ')} Do not agree to that part. Ask for what would work instead.\n` : '';
  const form = answers.filter((a) => a.needs_you && a.answer && !asksPresentPay(a.question));
  const told = form.map((a) => a.answer).join('\n'); // the question is the company's, and proves nothing about them
  const sent = [job.applied !== null && job.letter, ...(job.messages ?? []).map((message) => message.body), ...(job.people?.found ?? []).filter((one) => one.message?.sent && (purpose !== 'intro' || one.name === person?.name)).map(({ message }) => message.body)].filter(Boolean).join('\n\n');
  const about = hidePrivatePay([whyLooking(), profileSections(['Claims To Keep Out', ...(purpose === 'reply' ? ['Your Negotiation Scripts', 'Your Location Policy'] : [])]), noticeWords(), knownOf()].filter(Boolean).join('\n\n'));
  const facts = theirWords(about);
  const said = `${facts} ${note} ${against} ${told} ${sent} ${carries} ${more} ${has} ${picked ?? ''} ${talk?.given ?? ''} ${soFar(job)} ${job.applied ? dayWords(job.applied) : ''} ${purpose === 'reply' ? job.asks?.words ?? '' : ''}`;
  const prompt = `${talk ? 'Confirm what was agreed on a phone call' : PURPOSES[purpose]}: ${job.title} at ${whoHires(job.company)}. Channel: ${channel}.${job.applied ? ` They applied on ${dayWords(job.applied)}.` : job.applied === null ? ' They have not applied yet.' : ''}\n${to?.name ? `To: ${to.name}${to.title ? `, ${to.title}` : ''}. ${to.how ? KNOWN[to.how](to) : to.notes ?? ''}` : talkedWith.length ? `To: ${talkedWith.join(' and ')}, who held the interview. Greet them by name.` : 'To: the hiring team.'}\n${purpose === 'intro' && /^https:/.test(job.url) ? `The job's page: ${job.url}\n` : ''}${note ? `The engineer adds: ${note}` : ''}\n${talk ? `${talk.asks}\n` : ''}${soFar(job)}\n${more || has ? `${more}${has}\n` : ''}${carries ? `They went over the interview afterwards. The thank-you carries:\n${carries}\n` : ''}${taken ? 'The engineer is already taken at the time of this interview.\n' : ''}${hush ? 'What the engineer earns now is private.\n' : ''}${withCv ? 'The company asked for the CV. The one for this job is ready and goes with this message as a file: say in one short sentence that it is attached, and promise it for no later day.\n' : ''}${choice}${against}${purpose === 'reply' && job.asks ? `They ask this company for ${job.asks.words}. That figure stands in place of the one in the script.\n` : purpose === 'reply' && job.evaluation?.pay?.more ? `This job pays more than the script asks for (${job.evaluation.pay.more}), so what they expect is a gap for them to fill.\n` : ''}${told && `What they told this company on its form:\n${form.map((a) => `- ${a.question} ${a.answer}`).join('\n')}\n`}\n${sent ? `<already_sent>\n${sent}\n</already_sent>\n\n` : ''}${others ? `<sent_to_others_there>\n${others}\n</sent_to_others_there>\n\n` : ''}${before ? `${within('they_wrote_before', before)}\n\n` : ''}${received ? `${talk ? within('notes_of_the_call', hidePrivatePay(received.slice(0, 9000))) : within('they_wrote', received.slice(0, 9000))}\n\n` : ''}${history && `${history.trim()}\n\n`}<post>\n${post.slice(0, 9000)}\n</post>`;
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
    task: 'message', schema: MESSAGE_SCHEMA, prompt, system: `${readFileSync(PROMPT, 'utf8')}\n\n<their_voice>\n${voice()}\n</their_voice>\n\n<engineer>\n${about}\n</engineer>${purpose === 'reply' ? `\n\n${marketRules('reply')}` : ''}${neverSay(TEMPLATE)}`,
    check: ({ subject, note: invitation, body }) => problems(
      isBlank(body) && 'the message is empty. Write it.',
      invites !== Boolean(invitation) && (invites ? 'on LinkedIn, `note` holds the line that goes with the invitation.' : '`note` is only for a first message on LinkedIn, so it must be null.'),
      ['follow_up', 'chase', 'withdraw', 'after_no', 'more_time', 'sooner'].includes(purpose) && /\[[^\]]+\]/.test(body) && 'it has a gap in brackets, and they send this one as it stands. Write it without.',
      purpose === 'reply' && asksLess(body, job.asks, `${before}\n${theirs}`),
      talk && otherPay(body, `${theirs}\n${job.asks?.words ?? ''}`),
      (talk || aboutPay(received)) && leakedPay(body, secret(1000), 1000), // a smaller bare figure in a whole message is a day or a team
      talk?.clash && !body.includes('?') && 'one day in the notes cannot be right, and it does not ask about it. Ask which of the two they mean.',
      hush && /\[[^\]]*\bearn/i.test(body) && 'what they earn now is private. Leave that question out, and the gap for it too.',
      taken && !/\[[^\]]+\]/.test(body) && 'they are already taken at the time of this interview. Do not say yes to it: ask for another time, with a gap in square brackets for the times that suit them.',
      ...(carries.match(/\[[^\]]+\]/g) ?? []).filter((gap) => !flat(body).includes(flat(gap))).map((gap) => `only they can say what stands in ${gap}. Leave that gap in the message, in the same words.`),
      open && body.split(TIME_GAP).length !== 2 && `it has to say yes to the time they pick with ${TIME_GAP}, exactly once.`,
      open && /pick\],? \(?(?:[A-Z][\w ]*|your|local|my) time\b/.test(body) && `${TIME_GAP} already says whose time it is, so leave the time zone beside it out.`,
      none && !/\[[^\]]+\]/.test(body) && 'none of the times works for them. Ask for others, with a gap in square brackets for the times that suit them.',
      more && !new RegExp(`\\b${Number(until.slice(8))}(?!\\d)`).test(body) && `it has to ask for until ${dayWords(until)}.`,
      more && /\b(?:an)?other (?:offer|compan|process|interview|role|job)/i.test(body) && 'it tells them about another company. Say only that the engineer wants to decide with care.',
      hand?.by && !new RegExp(`\\b${Number(hand.by.slice(8))}(?!\\d)`).test(body) && `it has to say that they answer their offer by ${dayWords(hand.by)}.`,
      hand && !hand.by && A_DAY.test(body) && 'it names a day, and nobody gave one. Ask when they expect to decide, and name no day and no deadline.',
      hand && (nameIn(hand.company).test(`${subject ?? ''} ${body}`) || namesPay(body)) && 'it gives away the other offer. Leave out who made it and every amount of money.',
      ...(invitation ? currentEmployers() : []).map(plainName).filter((name) => nameIn(name).test(invitation)).map((name) => `the note names ${name}, where they work now. Leave that out: the first message can say it.`),
      channel === 'LinkedIn' && !invites && purpose !== 'reply' && body.length > LINKEDIN_LIMIT && `the message is ${body.length} characters. LinkedIn allows ${LINKEDIN_LIMIT} with an invitation, and they may not be connected yet.`,
      invitation?.length > LINKEDIN_LIMIT && `the note is ${invitation.length} characters. LinkedIn allows ${LINKEDIN_LIMIT}.`,
      ...[`${subject ?? ''}\n${invitation ?? ''}\n${body}`].flatMap((all) => [bannedPhrase(all, [...forbiddenPhrases(), ...TEMPLATE]), guessedPronoun(all, `${facts} ${prompt}`), untrue(all, known)]),
    ),
  });
  const body = plainPauses(written.body);
  const keeps = purpose === 'thank_you' ? gapsFor((job.promised ?? []).filter(({ done }) => !done), body) : [];
  return { subject: written.subject, ...(written.note && { note: plainPauses(written.note) }), body, ...(keeps.length && { keeps }), doubts: toSettle(`${written.note ?? ''}\n\n${written.body}`.replace(/\b(apply(?:ing)?) (?:for|to)\b(?:[^.?!\n]|\.(?=\w))*/gi, '$1'), known), purpose, channel, to: (to?.name ?? talkedWith.join(' and ')) || null, ...(to?.how === 'found' && { found: true }), ...((taken || none) && { moves: true }), ...(none && { none }), ...(withCv && { cv: true }), ...(hand?.by && { by: hand.by }), at: new Date().toISOString() };
}
