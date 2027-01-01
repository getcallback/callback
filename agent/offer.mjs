/** Read an offer with the user: what it says, what it leaves out, what to ask. It never judges. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFollowups, statusLogAppliedDates } from '../engine/followup-cadence.mjs';
import { confirmedResults } from '../engine/negotiation-roi.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { getStatedObservations, observationsPath, parseObservations } from '../engine/salary-gap.mjs';
import { openOffers } from './applications.mjs';
import { toSettle, untrue } from './claims.mjs';
import { askClaude } from './claude.mjs';
import { whoHires } from './companies.mjs';
import { leaving } from './ctc.mjs';
import { restIsSame } from '../web/src/lib/offers.mjs';
import { currencyIn, inDigits, moneyIn, partsOf, readPay, sayMoney } from '../web/src/lib/money.mjs';
import { asksPresentPay } from '../web/src/lib/apply/sensitive-questions.mjs';
import { asksFigure } from '../web/src/lib/apply/told-once.mjs';
import { asksLess, bannedPhrase, employerLinks, flat, inventedPay, inventedQuote, leakedPay, nameIn, plainPauses, problems, sentences, sharedWords, within } from './grounding.mjs';
import { readText } from './kits.mjs';
import { weekClash, weekIn } from './on-phone.mjs';
import { ruleCountry } from './leaving-rules.mjs';
import { marketRules } from './market.mjs';
import { budgetIn, payTalk, wantsAll } from './pay-range.mjs';
import { approvedCv, hidePrivatePay, houseRules, privatePay, profileSections, readProfile, theirPay, voice, wherePerson } from './person.mjs';
import { list, shape } from './schema.mjs';
import { askAboutFiling } from './sponsor.mjs';
import { dayWords, daysFrom, plus, workingDayAfter } from './timeline.mjs';
import { knownOf, theirWords } from './told.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROMPT = path.join(HERE, 'prompts', 'offer.md');
const REASON = path.join(HERE, 'prompts', 'offer-reason.md');
const VERDICTS = ['safe to sign', 'you should sign', 'do not sign', 'risky', 'red flag', 'enforceable'];

/** The note that asks for more time does this, with a day of its own. Two emails that ask for two days contradict each other. The day they start is another day, and the reply may ask to move it. */
const LATER = /\b(?:extend|extension|later|postpone|push back)\b/i;
const asksForTime = (reply) => /\bdeadline\b|\bmore time\b/i.test(reply)
  || reply.split(/(?<=[.?!])\s+|\n+/).some((sentence) => LATER.test(sentence) && /\b(?:answer|accept|decide|decision|offer)\b/i.test(sentence) && !/\b(?:start|starting|join|joining)\b/i.test(sentence));

/** Only of a letter: which other papers they have not seen is theirs to say. */
const NOT_SEEN = /\bI (?:have|had|did|could)(?: not|n['’]t| never) (?:see|seen|read|get|got|been (?:shown|given))\b/i;
const MOST = 14;
const text = { type: 'string' };
const OFFER_SCHEMA = shape({
  summary: text,
  clauses: list(MOST, shape({ about: text, says: text, quote: text })),
  disagree: list(MOST, shape({ about: text, says: text, quote: text, against: { enum: ['post', 'offer'] }, other: text })),
  promised: list(MOST, shape({ promise: text, state: { enum: ['in the offer', 'different', 'missing'] }, note: text })),
  questions_for_them: list(MOST), lawyer_questions: list(MOST), reply: text,
  settle: list(MOST, shape({ what: text, why: text })),
});

const numbersIn = (text) => (String(text).match(/\d[\d.,]*/g) ?? []).map((number) => number.replace(/\D/g, '').replace(/^0+(?=\d)/, ''));
/** Whether two texts say those two things: the offer the one, and the post or the same letter the other. One inside the other is one thing. What a newer message changes does not disagree with the letter before it, and once it says what the post says, nor does that letter with the post. */
const bothSay = (offer, post) => ({ says: told, quote, against, other }) => {
  const [one, two] = [flat(quote), flat(other)];
  const holds = (text, words) => flat(text).includes(words);
  const named = numbersIn(`${quote} ${other} ${inDigits(`${quote} ${other}`)}`);
  if (!one || !two || one.includes(two) || two.includes(one) || !numbersIn(told).every((number) => named.includes(number))) return false;
  const [news, ...before] = partsOf(offer);
  if (against !== 'post') return partsOf(offer).some((part) => holds(part, one) && holds(part, two));
  const wants = numbersIn(inDigits(other));
  const settled = before.length > 0 && !holds(news, one) && (wants.length ? wants.every((number) => numbersIn(inDigits(news)).includes(number)) : sharedWords(other, news, [quote]) > 0);
  return holds(offer, one) && holds(post, two) && !settled;
};

/** `post`: the job post they applied to, as I saved it then. `stated`: the pay in it. `place`: where it says the job is. `wrote`: the company's earlier messages. `talks`: what they told me after each talk there, in their own words. `before`: its last letter, which this one takes the place of. `asks`: the one figure the reply may ask for, from `payToAsk`. `keeps`: they work there now, and the offer is for staying. */
export async function readOffer({ company, title, offer, post = '', stated = null, place = null, promised: noted = '', wrote = '', talks: told = '', before = '', asks = null, proof = [], keeps = false, ask = askClaude }) {
  const promised = noted.split('\n').filter((line) => !restIsSame(line)).join('\n');
  const talks = hidePrivatePay(told);
  const week = weekClash({ offer, post: `${place ?? ''}\n${post}`, said: `${promised}\n${wrote}` });
  // Their own range is what they can argue with least, as long as the figure asked for is not above it.
  const range = asks && !keeps ? readPay(stated) : null;
  const inRange = range?.low && range.currency === asks.currency && range.per !== 'month' && asks.low <= range.high ? range : null;
  const { cover_letter: letters, location } = readProfile();
  const notice = keeps ? null : letters?.notice_period_days ?? null;
  const free = leaving(null, notice, undefined, ruleCountry(location?.country));
  const script = hidePrivatePay(profileSections(['Your Negotiation Scripts']));
  const filing = keeps ? '' : askAboutFiling(location, `${offer}\n${wrote}`);
  const where = [place && `Their post said the job is here: ${place}.`, wherePerson().cities.length && `The engineer looks for work in: ${wherePerson().cities.join(', ')}.`].filter(Boolean).join(' ');
  const own = theirWords(hidePrivatePay(knownOf()));
  const limits = keeps ? '' : hidePrivatePay([profileSections(['Dealbreakers (hard no)', 'Your Location Policy']), houseRules()].filter(Boolean).join('\n\n'));
  /** Everything the reply may take a number from. */
  const given = [offer, before, stated, place, promised, wrote, talks, asks?.words, script, limits, ...proof, notice, free?.last_day, own].join('\n');
  // Their own figure is only a secret while the offer and the post do not name it.
  const secret = privatePay().filter((n) => !leakedPay(`${offer}\n${stated ?? ''}\n${wrote}`, [n]));
  const known = { own, said: `${own}\n${promised}\n${talks}`, figures: given, links: `${own} ${promised} ${script} ${proof.join(' ')} ${employerLinks(`${offer} ${wrote}`, company)}`, given: `${given}\n${post}`, secret, company, to: title, asked: true };
  const real = bothSay(offer, post);
  const data = await ask({
    task: 'offer', schema: OFFER_SCHEMA,
    system: `${readFileSync(PROMPT, 'utf8')}\n\n<their_voice>\n${voice()}\n</their_voice>\n\n<negotiation_script>\n${script}\n</negotiation_script>\n\n${marketRules('offer')}`,
    prompt: `${title} at ${whoHires(company)}. The engineer, who signs the reply, is ${approvedCv()?.candidate?.name ?? 'not named'}.\n\n${wrote && `${within('they_wrote_before', wrote)}\n\n`}<promised>\n${promised || 'Nothing noted.'}\n</promised>\n\n${talks && `<their_notes>\n${talks}\n</their_notes>\n\n`}${before ? `This letter takes the place of the one before it, which the engineer showed you when it came. The page compares the two by code, so say nothing about what changed or stayed, ask for no word on that, and never write that you have not seen it.\n${within('their_letter_before', before)}\n\n` : ''}${stated ? `Their post said it pays: ${stated}.\n\n` : ''}${week ? `Two statements do not add up: ${week.from} ${week.office} days a week in the office, and ${week.home_from} ${week.home} days a week at home. Nobody here knows which holds, so \`reply\` takes neither as given and names no number of days. It asks one open question: how many days a week are in the office. \`promised\`, \`disagree\` and \`settle\` leave both out, because the page shows them.\n\n` : ''}${where && `${where}\n\n`}${limits && `<their_limits>\n${limits}\n</their_limits>\n\n`}${asks ? `They ask this company for ${asks.words}. That figure stands in place of the one in the script.${inRange ? ` Their own post gives ${inRange.words}, and the figure is not above that. So when the reply asks for it, that range is the one reason it gives, in the words of the post.` : ''}\n\n` : ''}${proof.length ? `<their_proof>\n${proof.join('\n')}\n</their_proof>\n\n` : ''}${post && `${within('post', post)}\n\n`}${within('offer', offer)}${free ? `\n\nIf they resign today, their last day where they work now is ${free.last_day}. When the offer starts on that day or before it, the reply asks to move the start date. Name both dates in it and do not count the days between them, because code does that beside it. Their notice there is ${notice} days. When the offer gives them so long to answer that a start after serving it is no longer possible, the reply asks for a start at least ${notice} days after the day they sign, and names no day of its own.` : ''}${notice === 0 ? '\n\nThey have no job to leave, so say nothing about resigning or serving a notice there.' : ''}${keeps ? '\n\nThey work at this company now, and it offers this so that they stay. They never applied for it, and there is no first day, no notice and no resignation to speak of.' : ''}${letters?.start_from && !keeps ? `\n\nWhen they can start, in their own words: "${letters.start_from}". When the offer starts before that, the reply asks to move the start date.` : ''}${location?.permit_ends ? `\n\nThe last day of the work permit they have now is ${dayWords(location.permit_ends)} ${location.permit_ends.slice(0, 4)}.${filing ? '' : ' When the offer does not say by which day the company files for the next one, \`questions_for_them\` asks for that day.'}` : ''}${filing && `\n\n${filing}`}`,
    check: (d, attempt) => problems(
      inventedQuote(d.clauses.map((c) => c.quote), offer), leakedPay([...d.settle.map(({ what }) => what), ...d.questions_for_them].join('\n'), secret),
      // Every amount they read is one somebody stated. A sum of mine could be wrong, and the page has the sums that code made.
      inventedPay({ '`reply`': d.reply, '`summary`': d.summary, '`clauses`': d.clauses.map((c) => c.says).join('\n'), '`disagree`': (d.disagree ?? []).map((one) => `${one.about}\n${one.says}`).join('\n'), '`promised`': d.promised.map((p) => p.note).join('\n'), '`settle`': d.settle.map((s) => `${s.what}\n${s.why}`).join('\n'), '`questions_for_them`': d.questions_for_them.join('\n'), '`lawyer_questions`': d.lawyer_questions.join('\n') }, `${offer}\n${before}\n${post}\n${stated ?? ''}\n${promised}\n${wrote}\n${talks}\n${asks?.words ?? ''}\n${script}\n${own}`),
      untrue(d.reply, known),
      asksLess(d.reply, asks, `${offer}\n${stated ?? ''}\n${promised}\n${wrote}\n${budgetIn(talks) ?? ''}`),
      asksForTime(d.reply) && '`reply` asks for another day to answer by. Leave that day alone, in `settle` too: a note of its own asks for more time.',
      bannedPhrase([d.summary, ...d.clauses.map((c) => c.says), ...(d.disagree ?? []).map((one) => one.says)].join('\n'), VERDICTS),
      before && NOT_SEEN.test([d.summary, d.reply, ...d.clauses.map((c) => c.says), ...d.promised.map((p) => p.note), ...d.settle.map(({ why }) => why)].join('\n')) && 'it says that you have not seen the letter before this one. You have it, in <their_letter_before>. Leave that out.',
      attempt < 2 && inRange && moneyIn(d.reply).some(({ low }) => low === asks.low) && !moneyIn(d.reply).some(({ low, high }) => low === inRange.low || high === inRange.high) && `\`reply\` asks for ${asks.words} without the strongest reason: their own post says ${inRange.words}. Give that range as the reason, and no other.`,
      attempt < 2 && week && Object.values(weekIn(d.reply)).some(Boolean) && '`reply` names a number of days in the office or at home, and what they were told does not add up. Ask only how many days a week are in the office.',
      // Asked for once more. After that it is left out below, because the rest of the offer is worth reading without it.
      attempt < 2 && (d.disagree ?? []).filter((one) => !real(one)).map((one) => `\`disagree\` says that "${one.quote}" in the offer and "${one.other}" in the ${one.against} disagree. Either I do not find both there as they stand, or the one is part of the other, or \`says\` has a number that neither has, or a newer message settled it. Copy the two exactly and take each number in \`says\` from them as it is written there, or leave the entry out.`).join(' '),
    ),
  });
  const reply = plainPauses(data.reply.replace(/^\s*subject:.*\n+/i, '')); // it goes into the thread they started
  const terms = ` ${inDigits(offer)}`; // "three months" of notice stands in the offer
  const aboutWeek = (words) => Boolean(week) && Object.values(weekIn(words)).some(Boolean);
  return { ...data, ...(week && { week }), ...(data.promised && { promised: data.promised.filter(({ promise }) => !restIsSame(promise) && !aboutWeek(promise)) }), ...(data.settle && { settle: data.settle.filter(({ what }) => !aboutWeek(what)) }), disagree: (data.disagree ?? []).filter((one) => real(one) && !aboutWeek(one.quote)), reply, doubts: toSettle(reply, known).filter((one) => !(/^\d+ \p{L}+$/u.test(one) && terms.includes(` ${one}`))) };
}

/** What another offer pays for certain, in words they can say to a company, and never who made it. */
const pays = ({ fixed, sure, currency, stock_terms: shares }) => [
  fixed && `${sayMoney(fixed, currency)} fixed a year`, sure && sure !== fixed && `${sayMoney(sure, currency)} in a full year`, shares?.value && `shares worth ${sayMoney(shares.value.amount, shares.value.currency)}${shares.years ? ` over ${shares.years} years` : ''}`,
].filter(Boolean).join(', ');
/** The offers of other companies that still stand. A second offer from the same one is no reason to give it. */
const elsewhere = (applications, n, ...today) => { const here = applications.find((a) => a.n === n)?.company; return openOffers(applications, n, ...today).filter((a) => a.company !== here); };
/** Those another company may hear of. What they get where they work now is nobody else's business. */
const toMention = (...of) => elsewhere(...of).filter((a) => !a.keeps);
/** The other offers that still stand, for a text that may speak of them. `pays` is null while I have not read one. */
export const inHand = (applications, except = null) => toMention(applications, except).map((a) => ({ n: a.n, company: a.company, pays: (a.offer && pays(a.offer.figures)) || null }));

/** The other offer that says most when they ask this company for more: the best paid one that still stands. `better`: what in it is more than here, which is all that is worth saying. `cannot_compare`: it is in another currency, or I have not read it. Null without another offer. */
export function reasonToGive({ n, offer }, applications) {
  const here = offer?.figures;
  const more = ({ figures }, part) => (here && figures.currency === here.currency && here[part] && figures[part] > here[part] ? figures[part] : null);
  return toMention(applications, n).map(({ n: other, company, offer: held }) => ({ n: other, company, better: (held && pays({ currency: held.figures.currency, fixed: more(held, 'fixed'), sure: more(held, 'sure') })) || null, by: held ? more(held, 'fixed') ?? more(held, 'sure') ?? 0 : 0, ...(held?.figures.currency !== here?.currency && { cannot_compare: true }) }))
    .sort((a, b) => b.by - a.by).map(({ by, ...reason }) => reason)[0] ?? null;
}

/** What this company has heard of their other offer, for the next version of its offer: said once it is a reason, said again it is a push. `answered`: their reply to the last version went out. */
export const heardOf = (last, answered) => (last?.lever && answered ? { n: last.lever.n, better: last.lever.better } : last?.heard);
export const hasHeard = (offer, reason) => offer?.heard?.n === reason?.n && offer?.heard?.better === reason?.better;

/** The reply with that offer as its reason, once they agreed to say so. The company behind it is not in the prompt. @returns {Promise<{ reply: string, doubts: (string | { claim: string, line: string })[] }>} */
export async function replyWithReason({ company, offer: { text: offer, reply: before }, reason, ask = askClaude }) {
  const known = `${before}\n${reason.better ?? ''}\n${offer}`;
  const own = theirWords(hidePrivatePay(knownOf()));
  const about = { own, given: `${known}\n${own}`, figures: `${known}\n${own}`, links: `${before} ${own}`, secret: privatePay().filter((n) => !leakedPay(known, [n])), company, offer: true, asked: true };
  const { reply } = await ask({
    task: 'message', schema: shape({ reply: text }), system: readFileSync(REASON, 'utf8'),
    prompt: `The reply goes to ${whoHires(company)}.\n\n<reply_now>\n${before}\n</reply_now>\n\n<better_in_the_other_offer>\n${reason.better ?? 'Nothing better.'}\n</better_in_the_other_offer>`,
    check: ({ reply: made }) => problems(
      !/\b(?:another|other|second|competing)\b[^.?!]{0,30}\boffer\b/i.test(made) && 'the reply does not say that they hold another offer.',
      nameIn(reason.company).test(made) && 'the reply names the company behind the other offer. Say "another offer".',
      inventedPay({ 'the reply': made }, known), untrue(made, about),
      asksForTime(made) && 'the reply asks for another day to answer by. Leave that day alone.',
    ),
  });
  return { reply: plainPauses(reply), doubts: toSettle(reply, about) };
}

/** The reply they gave that reason in, while that offer still stands as it was. A reason that is gone is no longer true. */
export const withReason = (offer, reason) => (offer?.lever && reason?.n === offer.lever.n && reason.better === offer.lever.better ? offer.lever : null);

const UNDECIDED = /^(responded|assessment|interview)$/i;
/**
 * The day to ask for instead, when they have to answer this offer while another company is still deciding or another offer stands, or in the next two days, which is too short to settle anything in writing:
 * a week more, or a few days after an interview that is close behind. Null when they have no need for it.
 */
export function moreTime({ n, answer_by: by, countries }, applications, today = localToday()) {
  const others = applications.filter((a) => a.n !== n && !a.scam && UNDECIDED.test(a.status));
  const offers = elsewhere(applications, n, today);
  if (!(by >= today) || !(others.length || offers.length || daysFrom(today, by) <= 2)) return null;
  const last = others.map((a) => a.interview_on).filter((day) => day && day <= plus(by, 14)).sort().at(-1);
  const until = [plus(by, 6), last && plus(last, 2)].filter(Boolean).sort().at(-1);
  const names = (list) => [...new Set(list.map((a) => a.company))];
  return { by, until: workingDayAfter(until, countries), others: names(others), offers: names(offers) };
}

/**
 * How far an offer is under the lowest they would take, and under what the post said, for them alone. Null when it is under neither, or in another currency.
 * Their lowest is held against the same thing as the pay they want: what comes as salary, unless they gave either as a total. A post that does not say what its figure covers may mean everything.
 */
export function shortfall({ paid, whole, currency, variable = null, variable_terms: terms = null }, stated, { minimum, target_range: goal, currency: theirs } = readProfile().compensation ?? {}) {
  const salary = paid && paid + (terms?.promised ? variable ?? 0 : 0);
  const [FIXED, SALARY, ALL] = [[paid, 'The fixed pay'], [salary, 'What comes as salary'], [whole, 'Everything they pay in a year']];
  const under = (pay, unclear) => {
    const [has, what] = { fixed: FIXED, total: ALL }[pay?.covers] ?? unclear;
    return pay?.low && pay.currency === currency && has && has < pay.low ? { by: sayMoney(pay.low - has, currency), what, words: pay.words } : null;
  };
  const [least, post] = [under(theirPay(minimum, theirs), wantsAll(goal) ? ALL : SALARY), under(readPay(stated), ALL)];
  if (least) return `${least.what} is ${least.by} under the lowest you said you would take${post ? `, and under the ${post.words} in their post` : ''}.`;
  return post && `${post.what} is ${post.by} under the least their post named, which was ${post.words}.`;
}

/** How the offer stands against what they want, what the post said and what they earn now, in one sentence for them alone: pay they keep to themselves is in it. `left`: they have no job now. Null when nothing can be held against it. */
export function howItStands({ fixed, whole, currency }, { stated = null, now = null, left = false, compensation: { target_range: goal, currency: theirs } = readProfile().compensation ?? {} } = {}) {
  const post = readPay(stated);
  const earned = left ? 'you earned before' : 'you earn now';
  const against = [[theirPay(goal, theirs), wantsAll(goal), 'your goal'], [post, false, `where their post starts${post?.covers === 'unclear' ? ', if that was fixed pay' : ''}`], [theirPay(now ?? '', theirs), false, earned]];
  return [[fixed, false, 'fixed'], [whole, true, 'in all']].flatMap(([has, all, name]) => {
    const parts = !has ? [] : against.flatMap(([pay, total, what]) => {
      if (!pay?.low || pay.per === 'month' || pay.currency !== currency || all !== (total || pay.covers === 'total')) return [];
      const by = has - pay.low;
      const mine = what === earned;
      return by === 0 ? `${mine ? 'the same as' : 'right at'} ${mine ? 'what ' : ''}${what}` : `${sayMoney(Math.abs(by), currency)} ${mine ? (by > 0 ? 'more than' : 'less than') : by > 0 ? 'over' : 'under'} ${what}`;
    });
    return parts.length ? `${sayMoney(has, currency)} ${name} is ${new Intl.ListFormat('en').format(parts)}.` : [];
  }).join(' ') || null;
}

/** A sentence of a message that says what they want to be paid, in the languages I write. */
const WANTS = /\b(?:expect\w*|desired|looking for|asking for)\b|gehalts(?:vorstellung|wunsch|erwartung)|pr[ée]tentions?|attentes?|expectativa|pretensi[oó]n|pretens(?:ão|ões)|aspiraci[oó]n|aspettativ|pretes[ae]|salaris(?:wens|verwachting|indicatie)/i;
/** The pay a message of theirs asks for. Not from a sentence with two amounts in it: one of them is the company's, or what they earn now. */
const wantedIn = (body) => { const one = sentences(body.replaceAll('\n', '\n\n')).findLast((said) => WANTS.test(said) && !asksPresentPay(said) && moneyIn(said).filter(({ bare }) => !bare).length === 1); return one && readPay(one, { own: true })?.words; };

/** The pay they already named to this company, the last word first: in an interview, on the phone, in a message that went out, in the form, or in the engine's own notes for this row of the tracker. */
function namedPays(kit, row, root) {
  const noted = getStatedObservations(parseObservations(readText(observationsPath(root))), row).at(-1);
  const { question, answer } = kit?.answers?.find((a) => asksFigure(a.question) && /ctc|salary|compensation|\bpay\b/i.test(a.question) && /\d/.test(a.answer)) ?? {};
  // A number box names its currency in the question: "Expected salary (USD)".
  const home = question && currencyIn(question);
  const words = !answer && noted && `${noted.amount} ${noted.currency === 'UNKNOWN' ? '' : noted.currency ?? ''}`.trim();
  const written = answer ? readPay(answer, { home, own: true })?.words ?? answer : words && (readPay(words, { own: true })?.words ?? words);
  const formOn = (answer ? statusLogAppliedDates(readText(path.join(root, 'data', 'status-log.tsv'))).get(Number(row)) : noted?.date) ?? '';
  const calls = (kit?.replies ?? []).filter(({ call, kept, scam, told_pay: pay }) => call && kept && !scam && pay).map(({ at, told_pay: pay }) => ({ at, pay }));
  const gone = kit?.messages?.length ? parseFollowups(readText(path.join(root, 'data', 'follow-ups.md'))).filter(({ appNum }) => appNum === Number(row)).length : 0;
  const sent = (kit?.messages ?? []).filter(({ logged = 0 }) => logged < gone).map(({ at, body }) => ({ at, pay: wantedIn(body) }));
  // On one day: the form, then what they said or wrote, then the interview, which I hear of last.
  const told = [...[...calls, ...sent].map(({ at, pay }) => ({ on: `${localToday(new Date(at))} 1 ${at}`, pay })), { on: `${formOn} 0`, pay: written }, { on: `${kit?.review?.on} 2`, pay: kit?.review?.pay }];
  return told.filter(({ pay }) => pay).sort((a, b) => b.on.localeCompare(a.on)).map(({ pay }) => pay);
}
export const namedPay = (kit, row, root = getCallbackRoot()) => namedPays(kit, row, root)[0] ?? null;

/** The one figure that every letter and every practice for this company asks for: what they named to it, or else what I told them to ask for, or null. Never one of their private figures. `low` is for a year. */
export function payToAsk(kit, row, root = getCallbackRoot(), secret = privatePay(root), talk = payTalk(kit, root, secret)) {
  for (const words of [...namedPays(kit, row, root), talk.on && talk.asks]) {
    const pay = words && theirPay(words, talk.currency);
    if (pay && !leakedPay(words, secret, 0)) return { words: pay.per === 'year' && words !== talk.asks ? `${sayMoney(pay.low, pay.currency, pay.high)}${pay.covers === 'fixed' ? ' fixed' : ''}` : words, low: pay.low, currency: pay.currency };
  }
  return null;
}

/** Work of theirs that backs asking for more: results the CV confirms, by the engine's own check, then their proof for what the job needs most. */
export function backing(kit, root = getCallbackRoot()) {
  const results = confirmedResults(readText(path.join(root, 'interview-prep', 'story-bank.md')), readText(path.join(root, 'cv.md')));
  const proofs = (kit?.evaluation?.needs ?? []).filter((need) => need.importance === 'must' && need.match === 'strong' && need.proof).map((need) => need.proof);
  return [...new Set([...results, ...proofs])].filter(Boolean).slice(0, 3);
}
