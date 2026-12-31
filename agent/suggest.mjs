/** An answer I suggest they give. They may say it word for word to someone who checks, so each sentence comes with the words it rests on, copied from what they gave me, and code holds it to them. */
import { endedOtherwise, problems, saysMore, saysTheyDid, standsIn } from './grounding.mjs';
import { list, shape } from './schema.mjs';
import { gapIn } from '../web/src/lib/their-language.mjs';

const text = { type: 'string' };

export const suggested = (most) => shape({
  asks_about: { enum: ['them', 'how'], description: 'them: what they did, want or think. how: how something works, or what they would do' },
  sentences: list(most, shape({
    says: { ...text, description: 'One sentence of the answer' },
    from: list(3, { ...text, description: 'Words it rests on: 3 to 25 in a row, copied exactly' }),
  }), 1),
});

/** The field that holds copied words, for `exact` in askClaude. */
export const COPIED = ['from'];
// "His reason was [the risk he saw]." says nothing until they fill it in.
const ONLY_A_GAP = /^(?:\S+\s+){1,8}(?:was|were|is|are) \[[^\]]+\]\W*$/;

/** "My reason is the range in your own post": the pay they wrote down is a reason anybody can give. */
const THEIR_PAY = /\byour (?:own )?(?:job )?(?:post|letter|offer)\b/i;
const ABOUT_THEM = /\b(?:I|me|my|we|us|our)\b/i;

/**
 * What is wrong with one sentence, or null. `given` is all they gave me. How something works and what they would do is reasoning, and needs no words of theirs.
 * `job` is what the company wrote. Its words can stand behind a sentence about the company, and never behind one about them.
 */
function wrongWith({ says, from }, { asks_about: about }, { given, question, job = '' }) {
  const theirs = ABOUT_THEM.test(says);
  const stray = from.find((quote) => !standsIn(quote, given));
  if (stray && !standsIn(stray, job)) return `"${stray}" in \`from\` is not in what they gave you.`;
  if (stray && theirs && !(THEIR_PAY.test(says) && /\d/.test(stray) && !saysTheyDid(says))) return `"${stray}" in \`from\` is the company's, and "${says}" is about them. Say what the company wants in a sentence of its own.`;
  const ended = endedOtherwise(says, given);
  if (ended) return ended;
  // What they ask the interviewer says nothing about them.
  if (!theirs && /\?\s*$/.test(says)) return null;
  const free = about === 'how' ? /\b(?:would|could|should|might|can|expect)\b/.test(says) || !theirs : !from.length && ONLY_A_GAP.test(says);
  const did = saysTheyDid(says);
  if (free && !did) return null;
  // "We talked about it" has one telling word, and with no words of theirs behind it, that one is made up.
  // With a gap in it the claim itself is theirs to fill in: "What I will miss is [what you give up], and I accept that because [your reason]."
  const least = did ? (from.length ? 2 : 1) : /\[[^\]]+\]/.test(says) ? 4 : 2;
  return saysMore(says, `${from.join(' ')} ${question}`, least) ? `"${says}" says more than ${from.length ? 'the words in its `from`' : 'they gave you, and its `from` is empty'}.` : null;
}

/** @param {{ asks_about: string, sentences: { says: string, from: string[] }[] }} answer @param {{ given: string, question: string, job?: string }} known */
export function notBacked(answer, known) {
  const wrong = problems(...answer.sentences.map((sentence) => wrongWith(sentence, answer, known)));
  return wrong && `${wrong} They would be saying something about themselves that is not known. Say only what the copied words say, or put what is missing in square brackets.`;
}

/** Words that my advice tells them to leave out, after this answer or one before it, and that the stronger answer says all the same. @param {{ sentences: { says: string }[] }} answer @param {(string | undefined)[]} advice */
export function saysLeftOut(answer, advice) {
  const said = answer.sentences.map(({ says }) => says).join(' ');
  const out = advice.flatMap((fix) => [...String(fix ?? '').matchAll(/\b(?:leave out|drop|cut|skip|avoid|do not say|instead of|without)\b((?:(?!\b(?:say|give|ask|use|begin|start|then)\b)[^.;])*)/gi)].flatMap(([, rest]) => [...rest.matchAll(/["\u201c]([^"\u201d]{3,60})["\u201d]/g)].map(([, words]) => words)));
  const again = out.find((words) => standsIn(words, said));
  return again ? `\`stronger\` says "${again}", and your advice tells them to leave that out. Say it another way.` : null;
}

/** The answer as they would say it. A sentence that still says more than they gave me is left for them. */
export function spoken(answer, known) {
  const gap = gapIn(answer.sentences.map(({ says }) => says).join(' '), 'fact');
  return answer.sentences.map((sentence) => (wrongWith(sentence, answer, known) ? gap : sentence.says.trim())).filter((says, i, all) => says && says !== all[i - 1]).join(' ');
}
