/** Lines I put on a CV that they said are not true of them. No CV may say one again, for any job. */
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { projectLines } from '../web/src/lib/cv-page/edits.mjs';
import { fullWords } from './full-words.mjs';
import { flat, historyLines, knownNumbers, newWording, numbers, plainNumber, problems, sentences, sharedWords, unlinked } from './grounding.mjs';
import { cvOf, readJson, readText, saveKit } from './kits.mjs';

/** A CV's lines about their work, as they read on the page. A summary speaks of several pieces of work, so each of its sentences is a line. */
export const plainLines = (cv) => [...sentences((cv.summary ?? '').replaceAll('**', '')), ...cv.experience.flatMap((job) => job.bullets), ...(cv.projects ?? []).flatMap((project) => projectLines(project).map((line, i) => (i ? line : `${unlinked(project.name)}: ${line}`)))].map((line) => line.replaceAll('**', ''));

// A letter says "I led" where the CV says "Led".
const bare = (sentence) => flat(fullWords(sentence)).replace(/^i /, '').replace(/[.!?]+$/, '');
/** A job by the words above its lines: a title or a company can be put right too. */
export const jobHead = ({ role, company }) => `${role}, ${company}`;
// What is asked about can be a line of two sentences. It stands there while both do.
const among = (lines, line) => {
  const [said, asked] = [lines, [line]].map((texts) => texts.flatMap((text) => sentences(unlinked(text))).map(bare));
  return asked.length > 0 && asked.every((sentence) => said.includes(sentence));
};
/** What an employer sees of it: a hidden section is not there. */
const shown = (cv) => ({ ...cv, ...Object.fromEntries(['summary', 'projects', 'skills'].filter((key) => cv.hidden?.includes(key)).map((key) => [key, undefined])) });
/** Does this CV say this line? A longer sentence that begins the same is another claim. @param {object | null} cv the CV's own file, or null when it is gone */
export const says = (cv, line) => Boolean(cv) && among([cv.candidate?.title ?? '', ...plainLines(shown(cv)), ...(shown(cv).projects ?? []).map(({ badge }) => badge ?? ''), ...cv.experience.map(jobHead), ...(shown(cv).skills ?? []).flatMap(({ items }) => [items, ...items.split('|')])], line);

/** The months as people write them in the languages I read, long and short: "march", "mär", "déc". */
const MONTHS = new Map(['en-US', 'en-GB', 'de', 'fr', 'es', 'pt', 'it', 'nl'].flatMap((lang) => ['long', 'short'].flatMap((month) => Array.from({ length: 12 }, (_, n) => [new Date(Date.UTC(2026, n)).toLocaleDateString(lang, { month, timeZone: 'UTC' }).toLowerCase().replace('.', ''), String(n + 1)]))));
/** Words without what is only their form: capitals, spaces, the kind of dash, and how a month is written. */
export const bareForm = (words) => String(words).normalize('NFC').toLowerCase().replaceAll('**', '')
  .replace(/(\p{L}+)\.?,?\s+(?:de\s+)?((?:19|20)\d\d)(?!\d)/gu, (all, word, year) => (MONTHS.has(word) ? `${MONTHS.get(word)}/${year}` : all))
  .replace(/(?<![\d./-])((?:19|20)\d\d)[-/.](\d{1,2})(?![\d./-]?\d)/g, '$2/$1')
  .replace(/(?<![\d./-])0?(\d{1,2})[-/.]((?:19|20)\d\d)(?!\d)/g, '$1/$2')
  .replace(/(\d)\s*(?:\bto\b|\bbis\b|[-\u2010-\u2015\u2212])\s*/g, '$1-').replace(/\s*[-\u2010-\u2015\u2212]+\s*/g, '-').replace(/\s+/g, ' ').replace(/[\s.]+$/, '').trim();
/** Do both say the same, in another form? "08/2020 - March 2022" and "08/2020 – 03/2022" do, so neither makes the other untrue. */
export const sameButForm = (a, b) => bareForm(a) === bareForm(b);

/** Every line they said is not true, and what is true `instead` when they told me. Their answers are the only place this is kept, so taking one back is enough. */
export const untrueLines = (root = getCallbackRoot()) => Object.values(readJson(path.join(root, 'data', 'questions.json')) ?? {})
  .filter(({ q, answer }) => q?.kind === 'line' && /^(no|fix)$/.test(answer?.value) && !(answer.words && sameButForm(q.quote, answer.words))).map(({ q, answer }) => ({ line: q.quote, instead: answer.words || null }));

export const untrueOn = (cv, root) => untrueLines(root).filter(({ line }) => says(cv, line));
/** They changed the page, the letter or an answer by hand. What was marked and still stands on one of them stays marked, and the rest is done. */
export const markAgain = (n, root = getCallbackRoot()) => saveKit(n, (kit) => {
  const cv = cvOf(kit, root);
  if (!cv) return {};
  const said = untrueOn(cv, root);
  const words = [kit.letter ?? '', ...(kit.answers ?? []).filter((a) => !a.from_you).map((a) => a.answer ?? '')];
  const kept = (kit.cv.untrue ?? []).filter(({ line }) => !said.some((one) => one.line === line) && (says(cv, line) || among(words, line)));
  return { cv: { ...kit.cv, untrue: [...said, ...kept] } };
}, root);

/** What a draft claims that they said is not true: the line itself, or new wording close to it. @param {string[]} fresh what nothing in their history says */
export const deniedClaim = (cv, fresh, root) => denied(plainLines(cv), fresh, root);
/** The same for a letter and answers. @param {string} own their history */
export const deniedWords = (text, own, root) => denied([text], newWording([text], historyLines(own)), root);
/** The lines I proposed for their CV and they left out. They are true, and not for an employer. */
const leftOut = (root = getCallbackRoot()) => Object.values(readJson(path.join(root, 'data', 'questions.json')) ?? {}).filter(({ q, answer }) => q?.kind === 'out' && answer?.value === 'no').map(({ q }) => q.to.line);
/** Does a sentence say what a line they left out says and their own CV does not: a figure beside its words, or most of its new words? */
const saysLeftOut = (sentence, line, own) => {
  const [known, said] = [knownNumbers(own), knownNumbers(sentence)];
  const shared = sharedWords(sentence, line, [own]);
  return (shared >= 2 && shared * 2 >= sharedWords(line, line, [own])) || (sharedWords(sentence, line) >= 2 && numbers(line).map(plainNumber).some((n) => !known.has(n) && said.has(n)));
};
function denied(lines, fresh, root) {
  const untrue = untrueLines(root).map(({ line }) => line);
  const again = [...untrue.filter((line) => among(lines, line)), ...fresh.filter((sentence) => !newWording([sentence], untrue, 1).length)];
  const [own, out] = [readText(path.join(root ?? getCallbackRoot(), 'cv.md')), leftOut(root)];
  const told = lines.flatMap((text) => sentences(unlinked(text))).filter((sentence) => out.some((line) => saysLeftOut(sentence, line, own)));
  const quoted = (list) => [...new Set(list)].map((line) => `"${line}"`).join(' and ');
  return problems(again.length && `they said this is not true of them: ${quoted(again)}. Take it out, and claim nothing like it.`, told.length && `they left out of their CV what this says: ${quoted(told)}. Say only what their CV says of it, or take it out.`);
}

/** The change to ask the writer for, with whatever else they asked. */
export const withoutThem = (untrue, wish) => [...untrue.map(({ line, instead }) => `They say this line is not true: "${line}". ${instead ? `This is: "${instead}". Say that instead.` : 'Take it out, and claim nothing like it.'}`), wish].filter(Boolean).join('\n') || null;
