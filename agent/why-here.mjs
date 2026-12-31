/** The sentence that says why a job stands where it does among the best ones: what it is made from, and what it may say. The list looks at it again each time it is made, so a sentence whose ground is gone is not shown any more. */
import { extractSkills } from '../engine/skill-extract.mjs';
import { cutText } from '../engine/lib/cut-text.mjs';
import { unmarked } from '../engine/posting-guard.mjs';
import { newThere, whenWords, worksOn } from '../web/src/lib/new-there.mjs';
import { DREAM_ASKED, longDate } from '../web/src/lib/you/start.mjs';
import { companyKey, whoHires } from './companies.mjs';
import { guessedPronoun, inventedNumber, nameIn, problems, sentences, sharedWords } from './grounding.mjs';
import { currentEmployers } from './network.mjs';
import { PROFILE_SECTIONS, profileSections, WHY_THEY_LEAVE } from './person.mjs';
import { saidIn } from './said-in.mjs';
import { theirWords } from './told.mjs';

/** One line on a card. */
export const LINE = 170;
/** A quote only has to be recognised, and a long one could be anything. */
const QUOTE = 120;

const NOT = /\b(?:but|not|no|never|except|without|avoid|nothing|unlike|other than|rather than|instead of)\b|n['’]t\b/i;
const CAPITAL = /^[\p{Lu}\p{N}]/u;
/** What they typed under my question about a company they dream of, piece by piece: "google, stripe or something in health" is three. With a "not" in it the pieces mean something else. */
export const dreamsOf = (root) => profileSections(['Companies They Want'], root).split('\n').filter((line) => line.startsWith(`Asked "${DREAM_ASKED}"`))
  .flatMap((line) => { const said = line.slice(line.indexOf('?"') + 2).match(/"(.*)"/)?.[1] ?? ''; return NOT.test(said) ? [] : said.split(/[,;/]|\b(?:or|and)\b/i); })
  .map((piece) => piece.trim().replace(/[.!?]+$/, '')).filter((piece) => companyKey(piece) && !/^remote$/i.test(piece));

/** Whether they named this company as one they want. A name that is also an ordinary word counts only as they would write a name, and in doubt it is none: what they said goes to Claude in any case. */
export function named(root) {
  const said = theirWords(profileSections(['Companies They Want'], root)).split(/["“”\n]/).flatMap(sentences);
  const dreams = new Set(dreamsOf(root).map(companyKey));
  return ({ company }) => dreams.has(companyKey(company)) || (/[\p{Lu}\p{N}]/u.test(company) && said.some((sentence) => [...sentence.trim().matchAll(new RegExp(nameIn(company), 'giu'))].some(({ 0: written, index }) => {
    const after = sentence.trim().slice(index + written.length);
    const isStart = index === 0 && !/\s/.test(written) && (/^remote$/i.test(written) || !/^\s*(?:[,;.!?/&)]|$|(?:or|and|would)\b)/.test(after)); // "Linear paths matter to me"
    return (CAPITAL.test(written) || written === company) && !isStart && !NOT.test(sentence.trim().slice(0, index));
  })));
}

const KINDS = { permanent: 'permanent', fixed_term: 'for a fixed time', contract: 'a contract', internship: 'an internship', part_time: 'part time' };
const HOURS = { shifts: 'shifts', on_call: 'on call', weekends: 'weekends', other_time_zone: 'the hours of another time zone' };
const short = (quote) => cutText(quote.replace(/\s+/g, ' ').trim(), QUOTE);
const dayOf = (at) => (/^\d{4}-\d{2}-\d{2}/.test(at ?? '') ? longDate(at.slice(0, 10)) : null);

const hasOf = (read) => (read?.must_have ?? []).join('; ');
/** All that is known of one job, a line for each thing. The days are dates, because the sentence is read for days. `marks`: what I gave it, which no sentence repeats. `research`: what I read about the employer. */
export function factsOf({ title, company, place, score, read, musts, known, trust, estimate, posted }, isNamed, research = null) {
  const { fit, contract, hours } = read;
  const lines = [
    `What they would do: ${read.summary}`,
    `For it: ${read.top_reason}`,
    `Against it: ${read.top_worry}`,
    read.must_have?.length && `It demands, and they have: ${read.must_have.join('; ')}`,
    read.missing?.length && `It demands, and they have not shown: ${read.missing.join('; ')}`,
    musts && `Studied closely: ${musts.proven} of the ${musts.of} things it demands are proven`,
    `Pay: ${read.pay ?? estimate ?? 'not stated'}`,
    contract && `Contract: ${KINDS[contract.kind]}${contract.months ? `, ${contract.months} months` : ''} ("${short(contract.quote)}")`,
    read.ends && `It ends ${read.ends}`,
    hours && `Hours: ${HOURS[hours.kind]} ("${short(hours.quote)}")`,
    read.close_to && `The work is on ${worksOn(read.close_to)} ("${short(read.close_to.quote)}")`,
    ...newThere(research).map(({ fact, when }) => `New there, ${dayOf(when) ?? whenWords(when)}: ${short(fact)}`),
    `Posted: ${dayOf(posted) ?? 'no date'}`,
    dayOf(read.closes_on) && `The last day to apply: ${dayOf(read.closes_on)}`,
    known.length && `They know somebody there: ${known.slice(0, 3).join(', ')}`,
    isNamed && 'They named this company as one they want',
    trust.verdict !== 'verified' && `Not sure yet: ${trust.reasons.join('. ')}`,
  ].filter(Boolean);
  const clean = (text) => unmarked('(?:jobs?|engineer)', text); // the words of a post cannot end its own part of the request
  return {
    name: clean(`${title} at ${whoHires(company)}, ${place}`), marks: `Score ${score.toFixed(1)}. The work ${fit.work}, their skills ${fit.skills}, the level ${fit.level}, the place ${fit.place}, the company ${fit.company ?? 'not rated'}.${musts ? '' : ' Judged by its post alone.'}`, lines: clean(lines.join('\n')),
    company, known, has: hasOf(read), missing: (read.missing ?? []).join('; '), isNamed,
  };
}

const PLACE = /^\W*(?:the )?(?:first(?! (?:[\w-]+ ){0,2}(?:engineer|hire)\b)|second|third|fourth|fifth|sixth|last(?! day)|number \w+|no\. ?\d+)\b|\b(?:before|after|ahead of|above|below|than|unlike|of) (?:all |any |most )?(?:of )?(?:the |these |those )?(?:others?|rest)\b|\bthe only (?:job|place|company|post|role|(?:one )(?:where|that|with|which|here|in|of))\b|\b(?:this|the|my|your) (?:short)?list\b|\bany other (?:job|one|company|post|role)\b|\b(?:look|go|start) (?:here|at this(?: one| job)?|with this(?: one| job)?) (?:first|before)\b|\b(?:this|it)(?: (?:one|job|role|post))?(?: (?:should|would|still|also|just))* (?:comes?|go(?:es)?|is|be|stands?|ranks?|belongs?) (?:(?:the )?(?:first|second|third|fourth|fifth|last)\b(?!-| (?:of all|day|(?:[\w-]+ ){0,2}(?:engineer|hire))\b)|(?:at|near) the (?:top|bottom|end)\b|on top\b(?! of))|\b(?:best|better|top|strongest|closest) (?:\w+ )?(?:(?:job|one|role|post|opening)\b|(?:of|among) (?:the|these|those|all|them|your|my)\b)/i;
const MARK = /\bscor(?:e|es|ed)\b|\b(?:mark|rating) of\b|\brated\b|\bout of (?:5|five)\b|\b(?:best|top|strongest|closest|better|perfect|ideal) (?:match|fit|choice|pick|option|bet|chance)\b|\bfits? you(?:r \w+)? (?:best|better)\b/i;
const DAY = /\b(?:today|tomorrow|yesterday|tonight|(?:this|next|last) (?:week|month|morning|evening|weekend)|(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day)|(?:days?|weeks?|hours?) (?:ago|left|old)|(?:in|within) (?:the )?(?:next |last )?(?:an?|\w+) (?:days?|weeks?|hours?)|(?:just|recently|newly|freshly) (?:posted|opened|published|listed|put up))\b/gi;
const PRIVATE = /\b(?:your (?:\w+ )?(?:manager|boss)|(?:leav(?:e|ing)|get(?:ting)? (?:away|out)|away) (?:from |of )?(?:your|where you)|laid off|fired|let go|quit|resign\w*|panic|anxi\w*|depress\w*|burn\w*[ -]?out|stress\w*|therapy|ill(?:ness)?|sick\w*|disab\w*|health|pregnan\w*|divorc\w*|child(?:ren)?|kids?|sons?|daughters?|family|husband|wife|parents?|mother|father|you (?:would|could|can) (?:take|accept|settle|live with)|pay\w* [^.;]*\bthan you\b|your (?:lowest|minimum|current|present) (?:pay|salary))\b/gi;
const KNOWS = /\byou(?:['’]ve| have| do)? (?:already |also |still |both )*(?:know|knew|met)\b(?! (?:how|that|what|why)\b)|\byou have (?:an? |old |former |good )*(?:friend|contact|colleague|connection|somebody|someone|people|person)\b|\byour (?:old |former |ex-)?(?:friend|contact|colleague|connection)s?\b|\b(?:somebody|someone|people|person|friend|colleague) (?:you know|of yours)\b|\bfrom inside\b/i;
const NAMED = /\byou(?:['’]ve| have| had)? (?:already |also |once )*(?:named|mentioned|listed|picked|singled out)\b|\b(?:named|mentioned|listed|picked) by you\b|\bby name\b/i;
const DONE = /\byou(?:['’]ve| have| had)? (?:already |also |once |just |often |long )*(?:(?!(?:need|feed|speed|exceed|succeed|proceed|asked|wanted|liked|loved|hoped|named|mentioned|listed|picked|preferred|passed|ruled|applied|refused)\b)[a-z]+ed|ran|built|led|wrote|written|made|did|done|taught|shipped|grew|won|sold|spent|set up)\b|\byour (?:[\w+#.-]+ ){0,3}(?:experience|years|background)\b|\byour (?:[\w+#.-]+ ){0,2}(?:work|project|fix|paper|thesis) (?:on|in|with|at|for)\b|\byou have (?:\w+ ){1,3}(?:years|months) of (?!experience)/i;
/** Said of the job or of a wish, and not of what they did. */
const WISHED = /\b(?:would|will|could|can|get to|want\w*|ask\w*|demand\w*|need\w*|like\w*|love\w*|said|told|prefer\w*|hop\w*)\b|['’](?:d|ll)\b/i;
const DENIED = /\b(?:not|no|none|nothing|never|without|lack\w*|missing|learn\w*|than you|new to you)\b|n['’]t\b/i;
const PARTS = /[,;:.]\s|\b(?:and|but|while|where|which|so|because|who)\b/i;
/** They stand in most of what a job demands, so they prove nothing. */
const NO_PROOF = 'years months experience';
const DEGREE = /\b(?:ph\.?d|msc|doctorate|degree)\b/i;
/** Does this part of the sentence say that they have done something that is not among what the job demands and they have, or have what they did not show? `anyWork`: also when it names no skill. */
function madeUp(part, { has, missing = '' }, anyWork) {
  const isDone = DONE.test(part);
  if (!/\byou(?:r)?\b/i.test(part) || DENIED.test(part) || (WISHED.test(part) && !isDone)) return false;
  if (anyWork && (sharedWords(part, missing, [has, NO_PROOF]) || (DEGREE.test(part) && !DEGREE.test(has)))) return true;
  const [mine, shown] = [[...extractSkills(part)], extractSkills(has)];
  if (mine.length) return mine.some((skill) => !shown.has(skill)) || (/\byears\b/i.test(part) && !/\byears\b/i.test(has));
  return anyWork && isDone && !sharedWords(part, has, [NO_PROOF]);
}
/** What it says of them that their files do not say, by its kind: somebody they know there, a company they named, work they have done. All three can change after it was written. */
function unfounded(why, { known, has, missing, isNamed }, anyWork) {
  const [, name = ''] = why.match(/\b(?:know|knew|met|friend|colleague|contact) ((?:\p{Lu}[\p{L}'’-]+ ?)+)/u) ?? [];
  const names = known.join(' ').split(' ');
  return {
    person: KNOWS.test(why) && !extractSkills(why).size && (!known.length || !name.trim().split(' ').every((part) => !part || names.includes(part.replace(/['’]s$/, '')))),
    named: NAMED.test(why) && !isNamed,
    work: why.split(PARTS).find((part) => madeUp(part, { has, missing }, anyWork))?.trim(),
  };
}
/** Whether a sentence from before still holds. A study says the same work in other words, so only a skill it did not find counts. */
export const stillHolds = (why, { known, read }, isNamed) => !Object.values(unfounded(why, { known, has: hasOf(read), isNamed }, false)).some(Boolean);
/** What decides for many people whether they can take a job at all, so it is said only when a line of the job says it. */
const DECIDES = /\b(?:permanent|remote|visa|sponsor)\w*/gi;
/** Short for what every one of these jobs is about, and the name of nobody. */
const NO_NAME = ['ai', 'genai', 'ml', 'llm', 'nlp', 'phd', 'msc', 'ceo', 'cto'];
const plainWord = (word) => word.toLowerCase().replace(/['’]s$|[.'’-]+$/g, '').replace(/(?<=\w\w)s$/, '');
const wordsIn = (text) => new Set((text.match(/[\p{L}\p{N}][\p{L}\p{N}+#.&'’-]*/gu) ?? []).flatMap((word) => [word, ...word.split(/[.&'’-]/)]).map(plainWord));

/**
 * What is wrong with the sentence of one job, in words that Claude can act on, or null. It is held to the facts of that job alone: what they told me says what they want, and never what a job gives.
 * @param {string} why @param {ReturnType<typeof factsOf>} facts @param {{ others?: string[], theirs?: ReturnType<typeof theirsOf> }} about `others`: the companies beside it
 */
export function wrongWhy(why, facts, { others = [], theirs, n = 'this job' }) {
  const about = `\`why_here\` of ${n}`;
  if (typeof why !== 'string' || !why.trim()) return `${about} is empty.`;
  const own = `${facts.name}\n${facts.lines}`;
  const isSaid = (words) => own.toLowerCase().includes(words.toLowerCase());
  const news = (pattern) => why.match(pattern)?.find((words) => !isSaid(words));
  const vocabulary = new Set([...wordsIn(`${own}\n${theirs.wishes}`), ...NO_NAME]);
  const capitals = [...why.trim().matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}+#.&'’-]*/gu)].filter(({ index }) => index > 0 && !/[.!?]\s+$/.test(why.trim().slice(0, index))).map(([word]) => word).filter((word) => !/^I(?:['’]|$)/.test(word));
  const stranger = capitals.map((word) => word.replace(/[.&'’-]+$/, '')).find((word) => !vocabulary.has(plainWord(word)) && !word.split(/[-&/]/).every((part) => !part || vocabulary.has(plainWord(part))));
  const other = [...others, ...theirs.employers].find((one) => one !== facts.company && /\p{Lu}/u.test(one) && new RegExp(nameIn(one).source, 'u').test(why) && !isSaid(one));
  const [day, mine] = [news(DAY), news(PRIVATE)];
  const unsaid = why.match(DECIDES)?.find((word) => !isSaid(word.match(/permanent|remote|visa|sponsor/i)[0]));
  const { person, named: asNamed, work } = unfounded(why, facts, true);
  return problems(
    inventedNumber({ [about]: why }, own),
    guessedPronoun(why, '') && `${about} calls somebody he or she. Use the name, or "they".`,
    (PLACE.test(why) || other) && `${about} says its place in the list, or names another company${other ? ` (${other})` : ''}. The list changes when they apply. Say only what this job is.`,
    MARK.test(why) && !isSaid(why.match(MARK)[0]) && `${about} gives a score, or calls it a good match. Say why instead.`,
    day && `${about} says "${day}", and they read it days later. Give the date, or leave it out.`,
    mine && `${about} says "${mine}", which is private. Say what the job is.`,
    unsaid && `${about} says "${unsaid}", and no line of this job does. Leave it out.`,
    person && `${about} names somebody they do not know there. Name only who stands after "They know somebody there".`,
    asNamed && `${about} says that they named the company, and they did not.`,
    work && `${about} says of them "${work}". What they have done stands only in "It demands, and they have".`,
    !other && !person && stranger && `${about} uses the name "${stranger}", which does not stand with this job.`,
    (why.length > LINE || /\n/.test(why.trim())) && `${about} is too long. One sentence of at most ${LINE} characters.`,
  );
}
/** A catch that is a sentence of its own. In "everything, but not the model" it is none, and what stands before it would be untrue alone. */
const CATCH = /^(.+?), (but (?:it|its|they|their|you|your|this|there|the|half|most)\b[^.()“”"]+)\.?$/;
/** Before the catch, these need what comes after it: "not research, but slides", "everything, but the model". */
const NEEDS_IT = /\b(?:but|no(?:t|body|ne|thing)?|never|only|all|any\w*|every\w*)\b/i;
/**
 * What speaks for a job and against it, each said once. On the job itself the catch has a line of its own, so the sentence of its place ends before it. `short`: there is room for one sentence, so that one may say both.
 * @returns {{ why: string | null, fits: string | null, worry: string | null }}
 */
export function reasonsOf({ why_here: why, read: { top_reason: fits, top_worry: worry } }, { short = false } = {}) {
  if (!why) return { why: null, fits, worry };
  if (short) return { why, fits: null, worry: saidIn(worry, why) ? null : worry };
  const [, before, caught] = why.match(CATCH) ?? [];
  const first = caught && !NEEDS_IT.test(before) && saidIn(caught, worry) ? `${before}.` : why;
  return saidIn(first, fits) || saidIn(first, worry) ? { why: null, fits, worry } : { why: first, fits: saidIn(fits, first) ? null : fits, worry: saidIn(worry, first) ? null : worry };
}
/** What of theirs a sentence is held to: the words of what they want, which it may use, and where they work now, which it may not name. */
export const theirsOf = (root) => ({ wishes: theirWords(profileSections(PROFILE_SECTIONS.filter((title) => title !== WHY_THEY_LEAVE), root)), employers: currentEmployers(root) });
