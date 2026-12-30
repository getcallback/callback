/** Every answer they gave, wherever they gave it: the first meeting, the talk about their work, a form and a practice. Whoever wants to ask them something looks here first, so nobody has to say a thing twice. */
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { asksAddress, asksPresentPay, sensitiveCategory } from '../web/src/lib/apply/sensitive-questions.mjs';
import { namesPay } from '../web/src/lib/money.mjs';
import { inTheirWords, yearsWords } from '../web/src/lib/you/start.mjs';
import { flat, historyLines, numbers, sentences, sharedWords } from './grounding.mjs';
import { listSessions, loadStories, TO_CONFIRM, withoutUnconfirmed } from './interview.mjs';
import { allKits, readJson, readText, sameQuestion } from './kits.mjs';
import { experienceOf, hidePrivatePay, history, houseRules, noticeWords, profileSections, readProfile, whyLooking } from './person.mjs';
import { untrueLines } from './untrue.mjs';

/** The questions whose answer says something about them or their work. The others are about one job on one day. */
const ABOUT_THEM = /^(?:fact|study|line|skill|result|proof|talk)$/;
// shortcut: the newest 30 practice answers, cut to a length that holds the story, because all of this is read with every question. Pick them by the job they are about if somebody practises for months.
const PRACTISED = 30;
const LONG = 900;

/** What they said where the files about them do not have it, one answer a line. Without the pay they keep private, and without who they are, which stays on the form. `practice`: with what they said there. */
export function toldElsewhere(root = getCallbackRoot(), { practice = false, stories: kept = true } = {}) {
  const files = history(root);
  const known = flat(inFiles(root));
  // Their notice is in the profile, which says it to whoever needs it. They may have changed it since they answered.
  const { notice_period_days: days, start_from: from } = readProfile(root).cover_letter ?? {};
  const noticeKnown = Boolean(from) || /\d/.test(String(days ?? ''));
  const elsewhere = (same) => noticeKnown && same === 'notice period';
  const asked = Object.values(readJson(path.join(root, 'data', 'questions.json')) ?? {}).filter(({ q, answer }) => answer && ABOUT_THEM.test(q?.kind) && !(q.kind === 'line' && answer.value === 'no') && !elsewhere(q.to?.same) && !asksAddress(q.to?.same))
    .map(({ q, answer }) => ({ ask: [q.what, q.quote].filter(Boolean).join(' '), said: answer.words || answer.say }));
  const forms = new Map(allKits(root).flatMap((kit) => kit.answers ?? []).filter((a) => a.from_you && a.answer && sameQuestion(a.question) && !elsewhere(sameQuestion(a.question)) && !sensitiveCategory(a.question)).map((a) => [sameQuestion(a.question), { ask: a.question, said: a.answer }]));
  // One they told in an interview, in a practice or about their work, and then kept, is work they did. The ones the engine wrote from a job's report are not their words.
  const stories = !kept ? [] : loadStories(root).filter(({ source }) => /^(?:Practice:|Interview (?:at|practice)|Your work\b)/.test(source)).map((story) => ({ ask: `A story they told and kept: ${story.title}`, said: ['situation', 'task', 'action', 'result'].map((part) => story[part]).filter((part) => part && !/^yours to add/i.test(part)).join(' ') })).map(({ ask, said }) => ({ ask, said: sure(said, files) })).filter(({ said }) => said);
  const practised = !practice ? [] : listSessions(root).flatMap((session) => session.turns ?? []).filter((turn) => turn.answer && !turn.code).slice(0, PRACTISED).map((turn) => ({ ask: `In an interview practice: ${turn.question}`, said: turn.answer.slice(0, LONG) }));
  // One of a few words, such as "Yes", says something only beside its question.
  const said = new Map([...forms.values(), ...asked, ...stories, ...practised].map((one) => [flat(one.ask), one]));
  const more = [...said.values()].filter(({ ask, said }) => !asksPresentPay(ask) && (said.split(/\s+/).length < 4 || !known.includes(flat(said))));
  return hidePrivatePay(more.map(({ ask, said }) => `- ${inTheirWords([{ ask, words: said.replace(/\s+/g, ' '), on: null }])}`).join('\n'), root);
}

/** A story without the sentences whose number nobody has confirmed. */
const sure = (story, files) => sentences(withoutUnconfirmed(story, files)).filter((sentence) => !sentence.includes(TO_CONFIRM)).join(' ');

/** The first meeting and most questions write into these two, where an answer can be changed by hand. */
const inFiles = (root) => [readText(path.join(root, 'article-digest.md')).trim(), ...profileSections(undefined, root).split('\n').filter((line) => /Said by them on/.test(line))].filter(Boolean).join('\n');

/** All of it, for whoever asks next. `practice`: false where it is proof for a CV, because in a practice they also say what they would do. */
export const everythingTold = (root = getCallbackRoot(), { practice = true } = {}) => [hidePrivatePay(inFiles(root), root), toldElsewhere(root, { practice })].filter(Boolean).join('\n');
/** What a question of mine is about, in front of the answer: the project it names, or the line of their CV whose figure it repeats. "Your forecast cut waste by 21%. Over how long?" makes "6 months" the time of the forecast. */
function aboutWhat(question, lines) {
  const line = lines.find((one) => numbers(one).some((n) => !/^(?:\d|(?:19|20)\d\d)$/.test(n) && numbers(question).includes(n)) && sharedWords(question, one, ['minutes hours days weeks months years']) >= 2);
  const name = lines.map((one) => one.match(/^- \*\*([^*:]{3,60})\*\* (?:\(|--|—)/)?.[1]).find((one) => one && ` ${flat(question).replace(/[^\p{L}\p{N} ]/gu, ' ')} `.includes(` ${flat(one)} `));
  return line || name ? `${(line ?? name).replaceAll('**', '').replace(/^\W+/, '').replace(/[\s.;:]+$/, '')}: ` : '';
}
/** The same without my questions and without what they keep out, because no fact about them comes from either. Only after a plain "Yes" is the question itself what they said, and "3" says how many years only with the question that asked for them. */
export function theirWords(told) {
  // noticeWords() has no heading of its own, and what they keep out can stand right in front of it.
  const known = told.replace(/^## Claims To Keep Out\n[\s\S]*?(?=^#{1,2} |^<|^(?:Notice period: |When they can start, |They have no notice )|(?![\s\S]))/gm, '').replace(/^(\W*|- .+?: )Asked "(How many years\b[^"\d]*)" (?:Said by them on \S+ )?"([1-9][\d.]*)\+?(?: years?)?\.?"$/gim, '$1$3 years: $2').replace(/^(?:Asked:|- Not true of them:) .*$/gm, '');
  const lines = historyLines(known).filter((line) => line.startsWith('- ') && !line.includes('Asked "'));
  return known.replace(/^(\W*|- .+?: )Asked "(.*?)" (?!"Yes\b[^"]{0,20}"$)(?=Said by them|Told on |")/gm, (_, about, question) => (/\w/.test(about) ? about : `${about}${aboutWhat(question, lines)}`));
}

/** Their history and all they told me since: what every step knows about them, and what every claim about them is checked against. A fact is good everywhere or nowhere. `stories`: false for a step that has the saved stories beside it. */
export function knownOf(root = getCallbackRoot(), { stories = true } = {}) {
  const told = toldElsewhere(root, { stories });
  const untrue = untrueLines(root).map(({ line, instead }) => `- Not true of them: "${line}"${instead ? ` What is true: "${instead}"` : ''}`).join('\n');
  return [history(root), told && `## What they told me since\n\n${told}`, untrue && `## What they said is not true of them, so do not claim it\n\n${untrue}`].filter(Boolean).join('\n\n');
}

/** What they did before they wrote to one company, in their own words, for every text to that company. It is about that employer, so what is written to another one never has it. */
export function didThere({ did_first: did } = {}, root = getCallbackRoot()) {
  if (!did) return '';
  const ask = `What came of the small thing to do first${did.what ? `: ${did.what.replaceAll('"', "'").replace(/\s+/g, ' ')}` : '?'}`;
  return hidePrivatePay(`## What they did for this company before they write to it (a first message, a follow-up or a letter there can say it, with its link)\n\n- Done by them: ${inTheirWords([{ ask, words: [did.words, did.link].filter(Boolean).join(' '), on: null }])}`, root);
}
const LONGEST_DID = 600;
/** What they typed of it, as it is kept, or an error in words for them. `what`: the thing I had proposed, because another study can propose another one. */
export function readDid({ words, link } = {}, what = null) {
  const [said, page] = [words, link].map((text) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''));
  if (!said) return { error: 'Say in a line what came out of it.' };
  if (said.length > LONGEST_DID) return { error: `Say it in ${LONGEST_DID} letters or fewer.` };
  const address = page && (/^https?:\/\//i.test(page) ? page : `https://${page}`);
  if (page && !(URL.canParse(address) && /^\S+\.\S+$/.test(page))) return { error: 'That is no web address. Copy it from your browser.' };
  return { did: { at: new Date().toISOString(), words: said, link: address || null, what } };
}

/** Home, health, a permit and pay: the reason behind a wish, and no employer's to know. */
const NOT_THEIRS_TO_KNOW = /\[private\]|\b(?:because|since|as i|so(?: that)? i|(?:he|she|her|him|his)\b|kids?|child(?:ren)?|sons?|daughters?|baby|(?:young|old|eld)est|family|husband|wife|partner|parents?|mother|father|mum|mom|dad|pick(?:ing)?[- ]?(?:up|them)|day ?care|nursery|pregnan\w*|(?:be|get|stay) (?:at )?home|health\b(?! ?(?:care|tech))|ill(?:ness)?|sick|doctors?|therapy|depress\w*|anxi\w*|disab\w*|burn\w* ?out|divorc\w*|visas?|permits?|sponsor\w*|pay|paid|pays|salary|ctc|lpa|money|earn\w*)\b/i;
/** What they want of a job, as far as an employer may hear it: the kind of work and of company, the hours, the place. "Part time if possible, my youngest is 6" is part time. It proves nothing about them, so no claim is checked against it. */
export function wishes(root = getCallbackRoot()) {
  const lines = hidePrivatePay(theirWords(profileSections(['Your Target Roles', 'Companies They Want'], root)), root).split('\n').filter((line) => /[^\s|#]/.test(line) && !/^\s*[|#]/.test(line));
  return lines.map((line) => line.replace(/^.*?(?:Said by them|Told) on \S+: /, '').replaceAll('"', '').split(/[.!?]+(?:\s+|$)|,(?!\d)\s*|;\s*|\s+(?=(?:because|since|as i|so(?: that)? i)\b)/i).filter((part) => part.trim() && !NOT_THEIRS_TO_KNOW.test(part) && !namesPay(part)).join('; ')).filter(Boolean).map((line) => `- ${line}`).join('\n');
}

/** Everything a letter or a form may say about them. */
export function aboutThem(root = getCallbackRoot()) {
  const profile = readProfile(root);
  const { candidate = {} } = profile;
  return hidePrivatePay([whyLooking(root), profileSections(['Your Negotiation Scripts', 'Your Location Policy', 'Claims To Keep Out'], root), houseRules(root), `${noticeWords(profile)} Based in ${candidate.location}. Experience: ${yearsWords(experienceOf(profile))}.${candidate.doctoral_years ? ' Never write the years of doctoral research as years of experience without saying what they were.' : ''}`, knownOf(root)].join('\n\n'), root);
}
