/**
 * An answer I suggest they give. They may say it word for word to someone who checks, so each sentence comes with the
 * words it rests on, copied from what they gave me, and code holds it to them.
 */
import { problems, saysMore, saysTheyDid, standsIn } from './grounding.mjs';
import { list, shape } from './schema.mjs';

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
const GAP = '[say this part in your own words]';
// "His reason was [the risk he saw]." says nothing until they fill it in.
const ONLY_A_GAP = /^(?:\S+\s+){1,8}(?:was|were|is|are) \[[^\]]+\]\W*$/;

/** What is wrong with one sentence, or null. `given` is all they gave me. How something works and what they would do is reasoning, and needs no words of theirs. */
function wrongWith({ says, from }, { asks_about: about }, { given, question }) {
  const stray = from.find((quote) => !standsIn(quote, given));
  if (stray) return `"${stray}" in \`from\` is not in what they gave you.`;
  const free = about === 'how' ? /\b(?:would|could|should|might|can|expect)\b/.test(says) || !/\b(?:I|me|my|we|us|our)\b/i.test(says) : !from.length && ONLY_A_GAP.test(says);
  const did = saysTheyDid(says);
  if (free && !did) return null;
  // "We talked about it" has one telling word, and with no words of theirs behind it, that one is made up.
  // With a gap in it the claim itself is theirs to fill in: "What I will miss is [what you give up], and I accept that because [your reason]."
  const least = did ? (from.length ? 2 : 1) : /\[[^\]]+\]/.test(says) ? 4 : 2;
  return saysMore(says, `${from.join(' ')} ${question}`, least) ? `"${says}" says more than ${from.length ? 'the words in its `from`' : 'they gave you, and its `from` is empty'}.` : null;
}

/** @param {{ asks_about: string, sentences: { says: string, from: string[] }[] }} answer @param {{ given: string, question: string }} known */
export function notBacked(answer, known) {
  const wrong = problems(...answer.sentences.map((sentence) => wrongWith(sentence, answer, known)));
  return wrong && `${wrong} They would be saying something about themselves that is not known. Say only what the copied words say, or put what is missing in square brackets.`;
}

/** The answer as they would say it. A sentence that still says more than they gave me is left for them. */
export const spoken = (answer, known) => answer.sentences.map((sentence) => (wrongWith(sentence, answer, known) ? GAP : sentence.says.trim())).filter((says, i, all) => says && says !== all[i - 1]).join(' ');
