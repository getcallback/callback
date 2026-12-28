/** Lines I put on a CV that they said are not true of them. No CV may say one again, for any job. */
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { fullWords } from './full-words.mjs';
import { flat, historyLines, newWording, sentences, unlinked } from './grounding.mjs';
import { readJson, saveKit } from './kits.mjs';

/** A CV's lines about their work, as they read on the page. A summary speaks of several pieces of work, so each of its sentences is a line. */
export const plainLines = (cv) => [...sentences((cv.summary ?? '').replaceAll('**', '')), ...cv.experience.flatMap((job) => job.bullets), ...(cv.projects ?? []).map((project) => `${project.name}: ${project.description}`)].map((line) => line.replaceAll('**', ''));

// A letter says "I led" where the CV says "Led".
const bare = (sentence) => flat(fullWords(sentence)).replace(/^i /, '').replace(/[.!?]+$/, '');
/** A job by the words above its lines: a title or a company can be put right too. */
export const jobHead = ({ role, company }) => `${role}, ${company}`;
const among = (lines, line) => lines.flatMap((text) => sentences(unlinked(text))).some((sentence) => bare(sentence) === bare(unlinked(line)));
/** Does this CV say this line? A longer sentence that begins the same is another claim. @param {object | null} cv the CV's own file, or null when it is gone */
export const says = (cv, line) => Boolean(cv) && among([...plainLines(cv), ...cv.experience.map(jobHead), ...(cv.skills ?? []).flatMap(({ items }) => [items, ...items.split('|')])], line);

/** Every line they said is not true, and what is true `instead` when they told me. Their answers are the only place this is kept, so taking one back is enough. */
export const untrueLines = (root = getCallbackRoot()) => Object.values(readJson(path.join(root, 'data', 'questions.json')) ?? {})
  .filter(({ q, answer }) => q?.kind === 'line' && /^(no|fix)$/.test(answer?.value)).map(({ q, answer }) => ({ line: q.quote, instead: answer.words || null }));

export const untrueOn = (cv, root) => untrueLines(root).filter(({ line }) => says(cv, line));
/** They changed the page, the letter or an answer by hand. What was marked and still stands on one of them stays marked, and the rest is done. */
export const markAgain = (n, root = getCallbackRoot()) => saveKit(n, (kit) => {
  const cv = kit.cv?.json && readJson(path.join(root, kit.cv.json));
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
function denied(lines, fresh, root) {
  const untrue = untrueLines(root).map(({ line }) => line);
  const again = [...untrue.filter((line) => among(lines, line)), ...fresh.filter((sentence) => !newWording([sentence], untrue, 1).length)];
  return again.length ? `they said this is not true of them: ${[...new Set(again)].map((line) => `"${line}"`).join(' and ')}. Take it out, and claim nothing like it.` : null;
}

/** The change to ask the writer for, with whatever else they asked. */
export const withoutThem = (untrue, wish) => [...untrue.map(({ line, instead }) => `They say this line is not true: "${line}". ${instead ? `This is: "${instead}". Say that instead.` : 'Take it out, and claim nothing like it.'}`), wish].filter(Boolean).join('\n') || null;
