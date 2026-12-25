/** The letter and the answers, in the user's own voice. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localToday } from '../engine/lib/local-today.mjs';
import { askClaude } from './claude.mjs';
import { companyKey } from './companies.mjs';
import { formQuestions } from './form.mjs';
import { bannedPhrase, borrowedNumber, employerLinks, flat, inventedLink, inventedMotive, inventedNumber, leakedPay, plainPauses, problems, repeatedRun } from './grounding.mjs';
import { allKits, sameQuestion, saveKit } from './kits.mjs';
import { claimsWithoutProof } from './letter.mjs';
import { marketRules } from './market.mjs';
import { aboutThem, forbiddenPhrases, privatePay, profileSections, readProfile, underMinimum, voice } from './person.mjs';
import { tellable } from './research.mjs';
import { shape } from './schema.mjs';
import { rightToWork } from '../web/src/lib/apply/match-answers.mjs';
import { sensitiveCategory } from '../web/src/lib/apply/sensitive-questions.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'application.md');
const TELLS = ['I am excited', 'passionate', 'thrilled', 'leverage', 'delve', 'proven track record', 'fast-paced', 'at the intersection of'];
const LETTER_WORDS = 240;
const OPEN_ANSWER = 40; // words: a shorter one, such as a notice period, is the same on every form

const ANSWERS = { type: 'array', items: shape({ question: { type: 'string' }, answer: { type: 'string' }, needs_you: { type: 'boolean' } }) };
const APPLICATION_SCHEMA = shape({ letter: { type: 'string' }, answers: ANSWERS });
const LEFT_OUT = { type: 'array', maxItems: 5, items: { type: 'string', description: 'A few words, such as "the team of 25"' }, description: 'What they asked you to say that nothing about them shows is true, so it is not in the letter or the answers. Empty when you used everything' };
const REWRITE_SCHEMA = shape({ ...APPLICATION_SCHEMA.properties, left_out: LEFT_OUT });

const listed = (questions) => questions.map((q, i) => `${i + 1}. ${q.question}${q.options.length ? ` [options: ${q.options.join(' | ')}]` : ''}${q.maxLength ? ` [${q.maxLength} letters at most]` : ''}`).join('\n');

const COUNT = '(?:\\d|one|two|three|four|five|every|all)';
/** How often they would come in: "On-site 3 days a week?" */
const ASKS_DAYS = /(?=.*\b(?:on-?site|office|in[- ]person|hybrid)\b).*\b(?:days?|per week|a week|full[- ]time)\b/is;
const GIVES_DAYS = new RegExp(`\\b${COUNT}\\b[^.\\n]{0,30}\\bdays?\\b[^.\\n]{0,40}\\boffice\\b|\\boffice\\b[^.\\n]{0,40}\\b${COUNT}\\b[^.\\n]{0,30}\\bdays?\\b`, 'i');

/**
 * @param {{ questions: object[], sources: string, own?: string, company?: string, forbidden: string[], secretPay?: number[], used?: { letters: string[], answers: string[] }, theirs?: string }} given
 *   `sources` is all the writer saw, `own` only what we know about the engineer, `theirs` what they typed.
 */
export function checkApplication(data, { questions, sources, own = sources, company = '', forbidden, secretPay = [], used = { letters: [], answers: [] }, theirs = '' }) {
  if (data.answers.length !== questions.length) return `there are ${questions.length} questions and you answered ${data.answers.length}. Answer each once, in order.`;
  const written = [data.letter, ...data.answers.map((a) => a.answer)].join('\n');
  const long = data.answers.findIndex((a, i) => questions[i].maxLength && a.answer.length > questions[i].maxLength);
  const off = data.answers.findIndex((a, i) => questions[i].options.length && a.answer && !questions[i].options.includes(a.answer));
  const words = data.letter.split(/\s+/).length;
  const asks = data.answers.findIndex((a, i) => !questions[i].options.length && /\?(?:\s|$)/.test(a.answer));
  const office = GIVES_DAYS.test(`${own}\n${theirs}`) ? -1 : data.answers.findIndex((a, i) => a.answer && !a.needs_you && ASKS_DAYS.test(questions[i].question));
  const open = data.answers.map((a) => a.answer).filter((answer) => answer.split(/\s+/).length > OPEN_ANSWER).join('\n');
  return problems(
    off >= 0 && `"${questions[off].question}" must be answered with one of: ${questions[off].options.join(', ')}.`,
    long >= 0 && `the answer to "${questions[long].question}" is ${data.answers[long].answer.length} letters. The form takes ${questions[long].maxLength} at most.`,
    asks >= 0 && `the answer to "${questions[asks].question}" asks a question. A form cannot answer back, so take it out.`,
    office >= 0 && `their notes give no number of days in an office, so only they can answer "${questions[office].question}". Set \`needs_you\` and leave the answer empty.`,
    words > LETTER_WORDS && `the letter is ${words} words. Cut it to 220 or fewer.`,
    leakedPay(written, secretPay), bannedPhrase(written, [...forbidden, ...TELLS]), inventedNumber({ 'the application': written }, sources), borrowedNumber(written, `${own} ${theirs} ${listed(questions)}`), inventedLink(written, `${own} ${theirs} ${employerLinks(sources, company)}`), inventedMotive(written, theirs),
    repeatedRun(data.letter, used.letters), repeatedRun(open, used.answers),
  );
}

/**
 * What the engineer typed stays. It is written over only by a change they asked for, which started
 * from the answers in `seen`, and even then not when only they can answer, or when they typed it since.
 */
export function keepTyped(answers, before = [], seen = null) {
  const typed = before.filter((a) => a.from_you && a.answer);
  const asked = new Set(answers.map((a) => a.question));
  const replaced = (mine, a) => !a.needs_you && seen?.some((s) => s.question === mine.question && s.answer === mine.answer);
  return [...answers.map((a) => typed.find((mine) => mine.question === a.question && !replaced(mine, a)) ?? a), ...typed.filter((mine) => !asked.has(mine.question))];
}

/** The letter and answers as they are, kept beside a rewrite they asked for. `back`: they have put these aside for the older ones. */
export const beforeRewrite = ({ letter, letter_doubts, answers }, { on = localToday(), back = false } = {}) => ({ letter, letter_doubts, answers, on, back });

/** The letter and answers from before the rewrite come back, or the new ones do. What they typed in between stays, and neither is lost. */
export const swapRewrite = (n, root) => saveKit(n, (kit) => {
  const { letter_before: before } = kit;
  if (!before) return {};
  return { letter: before.letter, letter_doubts: before.letter_doubts, answers: keepTyped(before.answers ?? [], kit.answers), letter_before: beforeRewrite(kit, { on: before.on, back: !before.back }) };
}, root);

const firstAndLast = (answer) => { const lines = answer.trim().split(/(?<=[.!?])\s+/); return `${lines[0]} [...] ${lines.at(-1)}`; };

/** What other applications already say, so this one is not the same letter again. */
function alreadyUsed(job) {
  const others = allKits().filter((kit) => kit.job_id !== (job.job_id ?? job.id) && kit.letter).sort((a, b) => b.at.localeCompare(a.at));
  const same = others.filter((kit) => companyKey(kit.company) === companyKey(job.company));
  const reason = profileSections(['Your Exit Narrative']);
  const openAnswers = (kit) => (kit.answers ?? []).filter((a) => a.answer.split(/\s+/).length > OPEN_ANSWER);
  return {
    letters: [reason, ...others.map((kit) => kit.letter)], answers: [reason, ...same.flatMap(openAnswers).map((a) => a.answer)],
    text: others.length ? `\n\n<already_used>\n${others.slice(0, 10).filter((kit) => !same.includes(kit)).map((kit) => `To ${kit.company}:\n${kit.letter}\n${openAnswers(kit).map((a) => `${a.question}\n${firstAndLast(a.answer)}`).join('\n')}\n`).join('\n')}${same.slice(0, 5).map((kit) => `\nSent to this same company, for ${kit.title}:\n${kit.letter}\n${openAnswers(kit).map((a) => `${a.question}\n${a.answer}`).join('\n')}\n`).join('')}</already_used>` : '',
  };
}

/**
 * What the letter needs of the evaluation and the research. What they may lack is left out: the notes can be wrong about that. So is a
 * fact with a number that is not the company's own, and a strength that repeats one.
 */
function forWriter({ needs = [], strengths = [] } = {}, research) {
  const facts = ['what_they_do', 'stage', 'india', 'ai_work', 'good_signs'].flatMap((part) => research?.[part] ?? []);
  const kept = facts.filter((entry) => !tellable(entry));
  const repeats = (line) => kept.some(({ fact }) => (line.match(/\d[\d,.]*\d/g) ?? []).some((n) => fact.includes(n)));
  return `<evaluation>\n${JSON.stringify({ needs: needs.filter((need) => need.proof), strengths: strengths.filter((line) => !repeats(line)) })}\n</evaluation>\n\n<research>\n${facts.filter(tellable).map(({ fact }) => `- ${fact}`).join('\n')}\n</research>`;
}

const systemWith = (about) => `${readFileSync(PROMPT, 'utf8')}\n\n<their_voice>\n${voice()}\n</their_voice>\n\n<engineer>\n${about}\n</engineer>\n\n${marketRules('form')}\n\nForbidden phrases: ${forbiddenPhrases().join('; ')}`;
/** What to put beside a question about pay when the job pays more than they planned to ask for, or the most in the post is less. Which number to give is theirs to weigh. */
const payNote = ({ pay } = {}) => {
  const { target_range: goal, currency } = readProfile().compensation ?? {};
  if (pay?.more) return `This job may pay more than the ${goal} you planned to ask for. I found ${pay.more}.`;
  return pay?.stated && goal && underMinimum(pay.stated, { minimum: goal, currency }) ? `Their post says ${pay.stated.replace(/\.$/, '')}, and you planned to ask for ${goal}. Say what you would ask for here.` : null;
};

/** Each answer as the form has it, with what in it they should check. */
async function asSaved(answers, questions, { evaluation, company }, about) {
  const saved = [];
  const note = payNote(evaluation);
  for (const [i, a] of answers.entries()) {
    const { question, options } = questions[i];
    // What they earn now is a fact, whatever this job pays.
    if (note && sensitiveCategory(question) === 'salary' && (/expect|desire/i.test(question) || !/current|present|previous|last/i.test(question))) { saved.push({ question, options, answer: '', needs_you: true, note }); continue; }
    // They told me where they may work. What they did not tell is theirs to say, whatever was written here.
    const permit = rightToWork({ label: question, options }, { profile: readProfile(), kit: { evaluation, company } });
    if (permit.about) { saved.push({ question, options, answer: permit.answer ?? '', needs_you: permit.answer === null, ...(permit.answer === null && permit.note && { note: permit.note }) }); continue; }
    const answer = options.length ? a.answer : plainPauses(a.answer);
    const doubts = answer && !options.length ? await claimsWithoutProof(answer, about) : [];
    saved.push({ ...a, answer, question, options, ...(doubts.length && { doubts }) });
  }
  return saved;
}

/**
 * Answers to what a form asks beyond what was prepared for it. The letter stays as it is.
 * @param {{ kit: object, post: string, questions: { question: string, options: string[], maxLength?: number }[] }} input
 */
export async function writeAnswers({ kit, post, questions, ask = askClaude }) {
  const about = aboutThem();
  const used = alreadyUsed(kit);
  const prompt = `Answer these questions for ${kit.title} at ${kit.company}. The letter is written already: do not write another, and do not repeat it.\n\n<questions>\n${listed(questions)}\n</questions>\n\n<letter>\n${kit.letter ?? ''}\n</letter>\n\n${forWriter(kit.evaluation, kit.research)}\n\n<post>\n${post}\n</post>`;
  const { answers } = await ask({
    task: 'answer_form', schema: shape({ answers: ANSWERS }), prompt: `${prompt}${used.text}`, retries: 2, system: systemWith(about),
    check: (data) => checkApplication({ letter: '', ...data }, { questions, sources: `${about} ${prompt}`, own: about, company: kit.company, forbidden: forbiddenPhrases(), secretPay: privatePay(), used, theirs: kit.letter }),
  });
  return asSaved(answers, questions, kit, { kit, post });
}

/** With no public form, what the post asks applicants to answer comes before what most forms ask. Only questions that really stand in the post count. */
export function questionsFor(usual, asked = [], post = '') {
  const inPost = asked.filter((question) => flat(post).includes(flat(question))).map((question) => ({ question, required: false, options: [] }));
  return [...inPost, ...usual.filter((q) => !inPost.some((own) => sameQuestion(own.question) !== null && sameQuestion(own.question) === sameQuestion(q.question)))];
}

/** @param {{ job: object, post: string, evaluation: object, research: object, wish?: string | null }} input */
export async function writeApplication({ job, post, evaluation, research, wish = null, now = null }) {
  const { real, questions: usual } = await formQuestions(job.url);
  const questions = real ? usual : questionsFor(usual, evaluation.to_answer, post);
  const about = aboutThem();
  const used = alreadyUsed(job);
  const prompt = `Write the application for ${job.title} at ${job.company}, ${job.place}.\n\n<questions>\n${listed(questions)}\n</questions>\n\n${forWriter(evaluation, research)}\n\n<post>\n${post}\n</post>${now ? `\n\n<application_now>\n${JSON.stringify(now)}\n</application_now>` : ''}${wish ? `\n\nThe engineer asked for this change: ${wish}${now ? '\nStart from <application_now>, which holds their own edits. Change only what they asked for.' : ''}` : ''}`;
  const written = await askClaude({
    task: 'write', schema: wish ? REWRITE_SCHEMA : APPLICATION_SCHEMA, prompt: now ? prompt : `${prompt}${used.text}`, retries: 3,
    system: systemWith(about),
    check: (data) => checkApplication(data, { questions, sources: `${about} ${prompt}`, own: about, company: job.company, forbidden: forbiddenPhrases(), secretPay: privatePay(), ...(now ? {} : { used }), theirs: JSON.stringify([wish, now]) }),
  });
  const known = { kit: { ...job, research }, post, said: wish ?? '' };
  const letter = plainPauses(written.letter);
  return { letter, letter_doubts: await claimsWithoutProof(letter, known), real_questions: real, answers: await asSaved(written.answers, questions, { evaluation, company: job.company }, known), ...(wish && { left_out: written.left_out }) };
}
