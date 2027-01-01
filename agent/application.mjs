/** The letter and the answers, in the user's own voice. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { toWriters } from './before.mjs';
import { untrue } from './claims.mjs';
import { askClaude } from './claude.mjs';
import { sameCompany, whoHires } from './companies.mjs';
import { formQuestions, pastOf } from './form.mjs';
import { bannedPhrase, employerLinks, flat, foreignLines, historyLines, isBlank, leakedPay, plainPauses, problems, repeatedRun, tooWordy, within } from './grounding.mjs';
import { pageText } from './cv-text.mjs';
import { allKits, cvOf, openAnswers, sameQuestion, saveKit } from './kits.mjs';
import { asksFigure } from '../web/src/lib/apply/told-once.mjs';
import { choiceWithoutProof, claimsWithoutProof } from './letter.mjs';
import { marketRules } from './market.mjs';
import { firstName } from './network.mjs';
import { paidIn } from './pay-range.mjs';
import { approvedCv, forbiddenPhrases, neverSay, noticeWords, privatePay, readProfile, theirPay, underMinimum, voice } from './person.mjs';
import { tellable } from './research.mjs';
import { shape } from './schema.mjs';
import { letterWithPermit, permitTold, permitWords } from './sponsor.mjs';
import { aboutThem, didThere, theirWords, wishes } from './told.mjs';
import { AI_IS_THEIRS, isAboutAiHere, isAiDirectedField } from '../web/src/lib/apply/ai-directed-field.mjs';
import { rightToWork } from '../web/src/lib/apply/match-answers.mjs';
import { jobAsked } from '../web/src/lib/apply/past-fields.mjs';
import { aboutPay, asksAddress, asksPresentPay, sensitiveCategory } from '../web/src/lib/apply/sensitive-questions.mjs';
import { whoReads } from '../web/src/lib/apply/where-to-write.mjs';
import { readPay } from '../web/src/lib/money.mjs';
import { languageName, languageOf, papersIn } from '../web/src/lib/their-language.mjs';
import { deniedWords } from './untrue.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'application.md');
const TELLS = ['I am excited', 'passionate', 'thrilled', 'leverage', 'delve', 'proven track record', 'fast-paced', 'at the intersection of'];
const LETTER_WORDS = 240;
/** The greeting and the sign-off, which `letterHtml` puts around a letter. In any words, a short first line that ends in a comma is one, and so is one above their name. */
const GREETS = /^\s*(?:(?:dear|hi|hello|to whom)\b[^\n]{0,60}?(?:[,:!]|\n)|[^\n.?,]{2,50}[,!][ \t]*\n)/i;
const SIGNS = /\n\s*(?:(?:(?:kind(?:est)?|best|warm(?:est)?) (?:regards|wishes)|regards|best|sincerely|yours (?:sincerely|faithfully|truly)|thank you|thanks|cheers|mit freundlichen gr\p{L}+|(?:viele|beste|herzliche|freundliche) gr\p{L}+)(?!\p{L}),?|[^\n.?!:;]{2,40},(?=\s*\n))\s*(?:\n[^\n]{0,60}){0,3}\s*$/iu;
/** "[Hiring Manager]" is left to fill in, and "rows[i]" is not. */
const GAP = /(?<![\p{L}\p{N}_)\]])\[\p{L}[^\]\n]*\]/u;
/** Whether most of a text is in another language than English. */
const isAbroad = (text) => { const parts = historyLines(text); return foreignLines(parts).length > parts.length / 2; };
/** What is wrong with a letter as a letter. `before`: the one a change started from, where a greeting of theirs stays. */
const notALetter = (letter, before, post, wish) => {
  if (isBlank(letter)) return 'the letter is empty. Write it.';
  const asked = papersIn(post).letter;
  if (!/\b(?:language|translat\w*|in (?:English|German|French|Dutch|Spanish|Italian|Portuguese|Polish|Swedish|Danish|Norwegian|Finnish))\b/i.test(wish)) {
    if (asked && !before && languageOf(letter) !== asked) return `the post asks for the letter in ${languageName(asked)}. Write it in ${languageName(asked)}.`;
    if (!asked && isAbroad(letter) && !isBlank(post) && !isAbroad(post) && !isAbroad(before)) return 'the letter is in another language than the post. Write it in the language of the post.';
  }
  const around = [GREETS, SIGNS].map((part) => letter.match(part)?.[0].trim()).find((part) => part && !before.includes(part));
  return around && `the letter has "${around}". The greeting and the sign-off are added for you, so leave them out.`;
};

const ANSWERS = { type: 'array', items: shape({ question: { type: 'string' }, answer: { type: 'string' }, needs_you: { type: 'boolean' } }) };
const APPLICATION_SCHEMA = shape({ letter: { type: 'string' }, answers: ANSWERS });
const LEFT_OUT = { type: 'array', maxItems: 5, items: { type: 'string', description: 'A few words, such as "the team of 25"' }, description: 'What they asked you to say that nothing about them shows is true, so it is not in the letter or the answers. Empty when you used everything' };
/** That they can start now, among what was left out as not shown. With no notice to serve and no permit to wait for, their own notes show it. */
const START_NOW = /\b(?:start|begin|join|available)\b.*\b(?:at once|now|immediate(?:ly)?|(?:right|straight) away|any ?time|today)\b|\bsofort/i;
const leftOutStart = ({ left_out: gone = [] }) => gone.some((what) => START_NOW.test(what)) && /can start at once\.$/.test(noticeWords()) && 'you left out that they can start at once, and their notes say it: "They have no notice to serve and can start at once." Say it in the letter, and take it out of `left_out`.';
const REWRITE_SCHEMA = shape({ ...APPLICATION_SCHEMA.properties, left_out: LEFT_OUT });

/** A writer cannot count letters, and its texts come out longer than it thinks. So a limit is also given in words, at seven letters each. `mine`: the questions I answer myself. */
const listed = (questions, mine = []) => questions.map((q, i) => `${i + 1}. ${q.question}${q.options.length ? ` [options: ${q.options.join(' | ')}]` : ''}${q.maxLength ? ` [${q.maxLength} letters at most, which is about ${Math.max(5, Math.floor(q.maxLength / 35) * 5)} words]` : ''}${mine[i] ? ' [I fill this one in myself: leave the answer empty and set `needs_you`]' : ''}`).join('\n');

/** What the form says under its questions. It stands apart from what proves anything: "200 to 400 words" is no figure of theirs. */
const underThem = (questions) => { const lines = questions.flatMap(({ under }, i) => (under ? [`${i + 1}. ${under}`] : [])); return lines.length ? `\n\n${within('small_text', lines.join('\n'))}` : ''; };

const COUNT = '(?:\\d|one|two|three|four|five|every|all)';
/** How often they would come in: "On-site 3 days a week?" */
const ASKS_DAYS = /(?=.*\b(?:on-?site|office|in[- ]person|hybrid)\b).*\b(?:days?|per week|a week|full[- ]time)\b/is;
const GIVES_DAYS = new RegExp(`\\b${COUNT}\\b[^.\\n]{0,30}\\bdays?\\b[^.\\n]{0,40}\\boffice\\b|\\boffice\\b[^.\\n]{0,40}\\b${COUNT}\\b[^.\\n]{0,30}\\bdays?\\b`, 'i');

/**
 * @param {{ questions: object[], sources: string, own?: string, company?: string, title?: string, forbidden: string[], secretPay?: number[], used?: { letters: string[], answers: string[] }, theirs?: string }} given
 *   `sources` is all the writer saw, `own` only what we know about the engineer, `theirs` what they typed.
 *   `needsSponsor`: the letter may not say so, because when to tell them is the engineer's to decide.
 */
export function checkApplication(data, { questions, sources, own = sources, company = '', title = '', forbidden, secretPay = [], used = { letters: [], answers: [] }, theirs = '', needsSponsor = false }) {
  if (data.answers.length !== questions.length) return `there are ${questions.length} questions and you answered ${data.answers.length}. Answer each once, in order.`;
  const written = [data.letter, ...data.answers.map((a) => a.answer)].join('\n\n');
  const inMyWords = [data.letter, ...data.answers.filter((_, i) => !questions[i].options.length).map((a) => a.answer)].join('\n'); // a choice is in the words of the form
  const gap = inMyWords.match(GAP)?.[0];
  const daysKnown = GIVES_DAYS.test(`${own}\n${theirs}`);
  const open = openAnswers(data).map((a) => a.answer).join('\n');
  return problems(
    ...data.answers.flatMap(({ answer, needs_you: theirsToSay }, i) => {
      const { question, options, maxLength } = questions[i];
      return [
        options.length && answer && !options.includes(answer) && `"${question}" must be answered with one of: ${options.join(', ')}.`,
        maxLength && answer.length > maxLength && `the answer to "${question}" is ${answer.length} letters. The form takes ${maxLength} at most.`,
        !options.length && /\?(?:\s|$)/.test(answer) && `the answer to "${question}" asks a question. A form cannot answer back, so take it out.`,
        !daysKnown && answer && !theirsToSay && ASKS_DAYS.test(question) && `their notes give no number of days in an office, so only they can answer "${question}". Set \`needs_you\` and leave the answer empty.`,
        aboutPay(question) && leakedPay(answer, secretPay, 0),
      ];
    }),
    gap && !theirs.includes(gap) && !/\bbrackets?\b/i.test(theirs) && `it leaves "${gap}" to fill in, and nobody fills that in. In the letter, say it without that. In an answer, set \`needs_you\` and leave the answer empty.`,
    tooWordy(data.letter, LETTER_WORDS, 'letter'),
    needsSponsor && permitTold(data.letter) && !permitTold(theirs) && `the letter speaks of a work permit or a sponsor: "${permitTold(data.letter)}". When to tell them is the engineer's to decide, so leave it out.`,
    bannedPhrase(inMyWords, [...forbidden, ...TELLS]),
    untrue(written, { own, said: `${own}\n${theirs}`, figures: `${own} ${theirs} ${listed(questions)}`, given: sources, links: `${own} ${theirs} ${employerLinks(sources, company)}`, typed: theirs, secret: secretPay, company, to: title }),
    repeatedRun(data.letter, used.letters), repeatedRun(open, used.answers), deniedWords(written, own),
  );
}

/**
 * What the engineer typed stays. Only a change they asked for, which started from the answers in `seen`, writes over it, and even then not when only they can answer, or when they typed it since.
 * After such a change a question I found on the open form stays too: the public list of questions does not have it.
 */
export function keepTyped(answers, before = [], seen = null) {
  const typed = before.filter((a) => a.from_you && a.answer);
  const asked = new Set(answers.map((a) => a.question));
  const replaced = (mine, a) => !a.needs_you && seen?.some((s) => s.question === mine.question && s.answer === mine.answer);
  return [...answers.map((a) => typed.find((mine) => mine.question === a.question && !replaced(mine, a)) ?? a), ...(seen ? before : typed).filter((mine) => !asked.has(mine.question))];
}

/** The letter and answers as they are, kept beside a rewrite they asked for. `back`: they have put these aside for the older ones. */
export const beforeRewrite = ({ letter, letter_doubts, answers }, { on = localToday(), back = false } = {}) => ({ letter, letter_doubts, answers, on, back });

/** The letter and answers from before the rewrite come back, or the new ones do. What they typed in between stays, and neither is lost. */
export const swapRewrite = (n, root) => saveKit(n, (kit) => {
  const { letter_before: before } = kit;
  if (!before) return {};
  return { letter: before.letter, letter_doubts: before.letter_doubts, answers: keepTyped(before.answers ?? [], kit.answers), letter_before: beforeRewrite(kit, { on: before.on, back: !before.back }) };
}, root);

/** What this company already has from them, so it does not get the same letter twice. Another company reads none of it, and a fact well said stays well said. */
function alreadyUsed(job) {
  const same = allKits().filter((kit) => kit.job_id !== (job.job_id ?? job.id) && kit.letter && sameCompany(kit.company, job.company)).sort((a, b) => b.at.localeCompare(a.at));
  return {
    letters: same.map((kit) => kit.letter), answers: same.flatMap(openAnswers).map((a) => a.answer),
    text: same.length ? `\n\n<already_used>\n${same.slice(0, 5).map((kit) => `For ${kit.title}:\n${kit.letter}\n${openAnswers(kit).map((a) => `${a.question}\n${a.answer}`).join('\n')}\n`).join('\n')}</already_used>` : '',
  };
}

/** What the letter needs of the evaluation and the research. Left out: what they may lack, because the notes can be wrong about that, a fact with a number that is not the company's own, and a strength that repeats one. */
function forWriter({ needs = [], strengths = [] } = {}, research) {
  const facts = ['what_they_do', 'stage', 'india', 'ai_work', 'good_signs'].flatMap((part) => research?.[part] ?? []);
  const kept = facts.filter((entry) => !tellable(entry));
  const repeats = (line) => kept.some(({ fact }) => (line.match(/\d[\d,.]*\d/g) ?? []).some((n) => fact.includes(n)));
  return `<evaluation>\n${JSON.stringify({ needs: needs.filter((need) => need.proof), strengths: strengths.filter((line) => !repeats(line)) })}\n</evaluation>\n\n<research>\n${facts.filter(tellable).map(({ fact }) => `- ${fact}`).join('\n')}\n</research>`;
}

/** The page that goes out with it, so the two add to each other. */
const withPage = (page) => (page ? `\n\n<cv_that_goes_with_it>\n${page}\n</cv_that_goes_with_it>` : '');
/** `letter`: false when only answers are asked for, so the part about the letter is left out. */
const systemWith = (about, letter = true) => `${letter ? readFileSync(PROMPT, 'utf8') : readFileSync(PROMPT, 'utf8').replace(/## The letter\n[\s\S]*?(?=## The answers)/, '')}\n\n<their_voice>\n${voice()}\n</their_voice>\n\n<engineer>\n${about}\n</engineer>\n\n<what_they_want>\n${wishes()}\n</what_they_want>\n\n${marketRules('form')}${neverSay(TELLS)}`;
/** What to put beside a question about pay when the job pays more than they planned to ask for, the most in the post is less, or it pays in other money. Which number to give is theirs to weigh. */
const payNote = (evaluation) => {
  const { target_range: goal, currency } = readProfile().compensation ?? {};
  const pay = evaluation?.pay;
  if (pay?.more) return `This job may pay more than the ${goal} you planned to ask for. I found: ${pay.more}.`;
  const says = pay?.stated && `Their post says ${pay.stated.replace(/\.$/, '')}, and you`;
  if (says && goal && underMinimum(pay.stated, { minimum: goal, currency })) return `${says} planned to ask for ${goal}. Say what you would ask for here.`;
  const [there, wanted] = [readPay(pay?.stated, { home: paidIn(evaluation) })?.currency ?? paidIn(evaluation), theirPay(goal, currency)?.currency];
  return there && wanted && there !== wanted ? `${says || 'This job pays in other money, and you'} told me ${goal}. Say what you would ask for here, in their money.` : null;
};

/** What I answer or leave to them myself, whatever the writer says: what is about AI in this application, pay when this job pays other than they planned, and where they may work. Null for a question that is the writer's. */
function mine({ question, options, under }, { evaluation, company, said = '' }) {
  const field = { label: question, options, under };
  if (isAboutAiHere(field) || isAiDirectedField(field)) return { answer: '', needs_you: true, note: AI_IS_THEIRS };
  if (asksAddress(question)) return { answer: '', needs_you: true }; // from their profile, or from them
  const note = payNote(evaluation);
  // What they earn now is theirs to give, and whatever this job pays has nothing to do with it.
  const now = asksPresentPay(question);
  if (now || (note && sensitiveCategory(question) === 'salary')) return { answer: '', needs_you: true, ...(note && (!now || /expect|desire/i.test(question)) && { note }) };
  // So is how often they would come in, until they told me.
  if (ASKS_DAYS.test(question) && !GIVES_DAYS.test(`${theirWords(aboutThem())}\n${said}`)) return { answer: '', needs_you: true };
  // Where they work is a name on a form, and Claude makes a paragraph of it.
  const job = !options?.length && jobAsked(question, pastOf(approvedCv() ?? {}, readProfile()).jobs);
  if (job) return { answer: job, needs_you: false };
  // They told me where they may work. What they did not tell is theirs to say, whatever was written here.
  const permit = rightToWork({ label: question, options }, { profile: readProfile(), kit: { evaluation, company } });
  return permit.about ? { answer: permit.answer ?? '', needs_you: permit.answer === null, ...(permit.answer === null && permit.note && { note: permit.note }) } : null;
}
/** A draft without what it wrote where the answer is mine: nothing there goes out, so nothing there is checked. */
const withoutMine = (data, own) => ({ ...data, answers: data.answers.map((a, i) => (own[i] ? { ...a, answer: '', needs_you: true } : a)) });

/** The check of each try. On the last one an answer that still cannot pass is left to them, so that it takes neither the letter nor the other answers with it. */
const checkEach = (own, given, last) => (data, attempt) => {
  const wrong = checkApplication(withoutMine(data, own), given);
  if (!wrong || !(attempt >= last) || data.answers.length !== given.questions.length) return wrong;
  withoutMine(data, own).answers.forEach((a, i) => {
    if (checkApplication({ letter: '', answers: [a] }, { ...given, questions: [given.questions[i]] })) Object.assign(data.answers[i], { answer: '', needs_you: true, note: 'What I wrote here did not pass my own checks, so this one is yours to answer.' });
  });
  return checkApplication(withoutMine(data, own), given);
};

/** Each answer as the form has it, with what in it they should check. */
async function asSaved(answers, questions, { evaluation, company, said }, about) {
  const saved = [];
  const facts = `${theirWords(aboutThem())}\n${about.said ?? ''}`;
  for (const [i, a] of answers.entries()) {
    const { question, options } = questions[i];
    const own = mine(questions[i], { evaluation, company, said });
    if (own) { saved.push({ question, options, ...own }); continue; }
    const answer = options.length ? a.answer : plainPauses(a.answer);
    const claims = answer && !options.length ? await claimsWithoutProof(answer, about) : [];
    const doubts = answer && !claims.length ? choiceWithoutProof(questions[i], answer, facts) : claims;
    saved.push({ ...a, answer, needs_you: a.needs_you || !answer.trim(), question, options, ...(doubts.length && { doubts }) });
  }
  return saved;
}

/**
 * Answers to what a form asks beyond what was prepared for it. The letter stays as it is.
 * @param {{ kit: object, post: string, questions: { question: string, options: string[], maxLength?: number }[] }} input
 */
export async function writeAnswers({ kit, post, questions, ask = askClaude }) {
  const page = pageText(cvOf(kit));
  const about = [aboutThem(), didThere(kit)].filter(Boolean).join('\n\n');
  const facts = theirWords(about);
  const used = alreadyUsed(kit);
  const own = questions.map((question) => mine(question, kit));
  // The long material first, and what to do with it last.
  const given = `<post>\n${post}\n</post>\n\n${forWriter(kit.evaluation, kit.research)}${withPage(page)}\n\n<letter>\n${kit.letter ?? ''}\n</letter>`;
  const task = `Answer these questions for ${kit.title} at ${whoHires(kit.company)}. The letter is written already and stays as it is.\n\n<questions>\n${listed(questions, own)}\n</questions>`;
  const { answers } = await ask({
    task: 'answer_form', schema: shape({ answers: ANSWERS }), prompt: `${given}${used.text}\n\n${task}${underThem(questions)}`, retries: 2, system: systemWith(about, false),
    check: (data, attempt) => checkEach(own, { questions, sources: `${facts} ${wishes()} ${given} ${task}`, own: facts, company: kit.company, title: kit.title, forbidden: forbiddenPhrases(), secretPay: privatePay(), used, theirs: kit.letter }, 2)({ letter: '', ...data }, attempt),
  });
  return asSaved(answers, questions, kit, { kit, post });
}

/** Asks for the pay they want, in whatever words. What they earn now, the least they would take and shares are other questions. */
const asksWish = (question) => asksFigure(question) || (sensitiveCategory(question) === 'salary' && !asksPresentPay(question) && !/\b(?:equity|stock|shares|bonus|minimum|lowest|least)\b/i.test(question));

/** With no public form, what the post asks applicants to answer comes before what most forms ask. Only questions that really stand in the post count. */
export function questionsFor(usual, asked = [], post = '') {
  const inPost = asked.filter((question) => flat(post).includes(flat(question))).map((question) => ({ question, required: false, options: [] }));
  return [...inPost, ...usual.filter((q) => !inPost.some((own) => (asksWish(own.question) && asksWish(q.question)) || (sameQuestion(own.question) !== null && sameQuestion(own.question) === sameQuestion(q.question))))];
}

/** @param {{ job: object, post: string, evaluation: object, research: object, did_first?: object, page?: string, wish?: string | null }} input `page`: the words of the CV that goes with it. */
export async function writeApplication({ job, post, evaluation, research, did_first, page = '', wish = null, now: live = null, ask = askClaude }) {
  const now = live && { ...live, answers: live.answers?.filter((a) => !asksPresentPay(a.question) && !asksAddress(a.question)) };
  const { real, no_letter: noLetter, questions: usual } = await formQuestions(job.url);
  const questions = real ? usual : questionsFor(usual, evaluation.to_answer, post);
  const about = [aboutThem(), didThere({ did_first })].filter(Boolean).join('\n\n');
  const facts = theirWords(about);
  const used = alreadyUsed(job);
  const said = JSON.stringify([wish, now]);
  const own = questions.map((question) => mine(question, { evaluation, company: job.company, said }));
  const permit = () => permitWords(evaluation.where, readProfile().location);
  const given = `<post>\n${post}\n</post>\n\n${forWriter(evaluation, research)}${withPage(page)}${toWriters(job.company, getCallbackRoot(), { n: job.n ? String(Number(job.n)) : null, ids: job.ids ?? [job.id ?? job.job_id] })}`;
  const task = `${now ? `<application_now>\n${JSON.stringify(now)}\n</application_now>\n\n` : ''}Write the application for ${job.title} at ${whoHires(job.company)}, ${job.place}.\n\n<questions>\n${listed(questions, own)}\n</questions>${noLetter ? '\n\nThis form has no place for a letter, so the employer reads only the answers.' : ''}${!noLetter && papersIn(post).letter ? `\n\nThe post asks for the letter in ${languageName(papersIn(post).letter)}.` : ''}${wish ? `\n\nThe engineer asked for this change: ${wish}${now ? '\nStart from <application_now>, which holds their own edits. Change only what they asked for.' : ''}` : ''}`;
  const checks = checkEach(own, { questions, sources: `${facts} ${wishes()} ${given} ${task}`, own: facts, company: job.company, title: job.title, forbidden: forbiddenPhrases(), secretPay: privatePay(), ...(now ? {} : { used }), theirs: said, needsSponsor: Boolean(permit().note) && !permitTold((evaluation.to_answer ?? []).join('\n')) }, 3);
  const written = await ask({
    task: 'write', schema: wish ? REWRITE_SCHEMA : APPLICATION_SCHEMA, prompt: `${given}${now ? '' : used.text}\n\n${task}${underThem(questions)}`, retries: 3,
    system: systemWith(about),
    check: (data, attempt) => problems(!noLetter && notALetter(data.letter, now?.letter ?? '', post, wish ?? ''), attempt < 3 && leftOutStart(data), checks(data, attempt)),
  });
  const known = { kit: { ...job, research, evaluation, did_first }, post, said: wish ?? '' };
  const letter = plainPauses(written.letter);
  // A letter that is only changed keeps what it says of this, or that it says nothing.
  const { line } = permit();
  const whole = now ? letter : letterWithPermit(letter, line);
  return { letter: whole, letter_to: firstName(whoReads(post, job.company)), ...(!now && { letter_permit: line }), letter_doubts: await claimsWithoutProof(letter, known), real_questions: real, ...(real && { letter_unasked: Boolean(noLetter) }), answers: await asSaved(written.answers, questions, { evaluation, company: job.company, said }, known), ...(wish && { left_out: written.left_out }) };
}
