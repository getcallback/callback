/**
 * Every answer they gave, wherever they gave it: the first meeting, the talk about their work, a form and a practice.
 * Whoever wants to ask them something looks here first, so nobody has to say a thing twice.
 */
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { sensitiveCategory } from '../web/src/lib/apply/sensitive-questions.mjs';
import { inTheirWords } from '../web/src/lib/you/start.mjs';
import { flat } from './grounding.mjs';
import { listSessions } from './interview.mjs';
import { allKits, readJson, readText, sameQuestion } from './kits.mjs';
import { hidePrivatePay, profileSections } from './person.mjs';

/** The questions whose answer says something about them or their work. The others are about one job on one day. */
const ABOUT_THEM = /^(?:fact|study|line|skill|result|proof|talk)$/;
// shortcut: the newest 30 practice answers, cut to a length that holds the story, because all of this is read with every question. Pick them by the job they are about if somebody practises for months.
const PRACTISED = 30;
const LONG = 900;

/**
 * What they said where the files about them do not have it, one answer a line. Without the pay they keep private, and without who they are, which stays on the form.
 * `practice`: with what they said there.
 */
export function toldElsewhere(root = getCallbackRoot(), { practice = false } = {}) {
  const known = flat(inFiles(root));
  const asked = Object.values(readJson(path.join(root, 'data', 'questions.json')) ?? {}).filter(({ q, answer }) => answer && ABOUT_THEM.test(q?.kind))
    .map(({ q, answer }) => ({ ask: [q.what, q.quote].filter(Boolean).join(' '), said: answer.words || answer.say }));
  const forms = new Map(allKits(root).flatMap((kit) => kit.answers ?? []).filter((a) => a.from_you && a.answer && sameQuestion(a.question) && !sensitiveCategory(a.question)).map((a) => [sameQuestion(a.question), { ask: a.question, said: a.answer }]));
  const practised = !practice ? [] : listSessions(root).flatMap((session) => session.turns ?? []).filter((turn) => turn.answer && !turn.code).slice(0, PRACTISED).map((turn) => ({ ask: `In an interview practice: ${turn.question}`, said: turn.answer.slice(0, LONG) }));
  // One of a few words, such as "Yes", says something only beside its question.
  const more = [...asked, ...forms.values(), ...practised].filter(({ said }) => said.split(/\s+/).length < 4 || !known.includes(flat(said)));
  return hidePrivatePay(more.map(({ ask, said }) => `- ${inTheirWords([{ ask, words: said.replace(/\s+/g, ' '), on: null }])}`).join('\n'), root);
}

/** The first meeting and most questions write into these two, where an answer can be changed by hand. */
const inFiles = (root) => [readText(path.join(root, 'article-digest.md')).trim(), ...profileSections(undefined, root).split('\n').filter((line) => /Said by them on/.test(line))].filter(Boolean).join('\n');

/** All of it, for whoever asks next. `practice`: false where it is proof for a CV, because in a practice they also say what they would do. */
export const everythingTold = (root = getCallbackRoot(), { practice = true } = {}) => [hidePrivatePay(inFiles(root), root), toldElsewhere(root, { practice })].filter(Boolean).join('\n');
/** The same without my questions: no fact about them comes from one. */
export const theirWords = (told) => told.replace(/^Asked: .*$/gm, '').replace(/^(\W*)Asked ".*?" (?=Said by them|")/gm, '$1');
