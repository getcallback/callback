/** Nothing Callback writes has a contraction. What can only mean one thing is written out here. What can mean two ("it's closed", "they'd put") or sounds stiff in full ("let's") is named, for whoever wrote it to settle. */
const set = (words) => new Set(words.split(' '));

const SHORT = /(?<![\p{L}\p{N}_]['’]?)(\p{L}+?)(n['’]t(?:['’]ve)?|['’](?:d['’]ve|m|re|ve|ll|d|s))(?![\p{L}\p{N}]|['’]\p{L})/giu;
const ASKED = /(?<![\p{L}\p{N}_]['’]?)(\p{L}+?)n['’]t(\s+)(I|you|he|she|it|we|they|this|that|these|those|there)(?![\p{L}\p{N}]|['’]\p{L})/giu;
/** Somebody else's words, code, links, and gaps for the person to fill. */
const KEPT = /```[\s\S]*?```|`[^`\n]*`|\[[^\]\n]*\](?:\([^)\s]*\))?|https?:\/\/\S+|"[^"\n]*"|“[^”\n]*”|(?<![\p{L}\p{N}])[‘'](?!(?:n|em|til|cause|\d\ds?)(?![\p{L}\p{N}]))(?=\S)[^'’\n]*(?:['’](?=\p{L})[^'’\n]*)*['’](?![\p{L}\p{N}])/giu;
/** The text for KEPT to look through, with a star for what is opened and never closed on its line. Without it, each of thousands of loose quotes has the whole line after it read again. */
const closed = (text) => text.replace(/[^\n]+/g, (line) => {
  const [square, curly] = [line.lastIndexOf(']'), line.lastIndexOf('”')];
  const stops = [...line.matchAll(/['’](?!\p{L})(\p{N})?/gu)]; // where a single quote has to end. Before a number it cannot
  let next = 0;
  return line.replace(/[[“]|[‘'](?=\p{L})/gu, (mark, at) => {
    while (stops[next]?.index <= at) next++;
    return (mark === '[' ? at < square : mark === '“' ? at < curly : stops[next] && !stops[next][1]) ? mark : '*';
  });
});
/** How much around a short form is read: more than any sentence before it or after it needs. */
const [BEFORE, AFTER] = [200, 1000];

const PRONOUN = set('it he she that this there here what who where when how why everything something nothing anything');
const ADVERB = set('not never already just also always only really now since recently still even often ever both all first then soon almost quite long');
const VERB_IN_LY = set('apply reply supply rely comply fly multiply imply');
const NOT_PAST = set('need feed speed proceed succeed exceed embed shed bleed breed seed heed red bed shed indeed hundred wicked');
const PAST = set('been had got gotten gone become done made built written led run come given taken seen known shown grown begun chosen broken spoken driven thrown drawn flown worn hidden forgotten eaten fallen risen ridden sent spent left lost kept held told sold paid said meant met found won brought bought taught thought caught felt heard dealt stood understood slept learnt burnt laid sat hung stuck struck dug fed fled sought swept rebuilt rewritten overseen withdrawn cut put set let hit cost read shut split spread hurt quit cast bet reset');
const SAME_NOW = set('cut put set let hit cost read shut split spread hurt quit cast bet reset run come become overcome'); // "I'd cut": would, or had?
/** After "it's", these are never "is", or never "has". */
const HAS = set('been had got gotten become happened worked grown fallen risen changed improved started stopped failed expired arrived lasted helped dropped appeared');
const IS = set('based called named listed located supposed expected needed required allowed designed meant interested excited tired worried pleased used known considered');
/** A thing does these by itself, so "it's closed" can be either. */
const BY_ITSELF = set('closed opened moved gone left passed joined applied replied responded launched ended turned merged agreed asked answered settled slowed doubled broken begun run come cleared signed');
const LINK = /^(?:and|or|but|in|on|at|for|with|from|into|under|as|because|when|if|now|here|there|to|by|than)$/;
const READY = set('open remote live ready available due likely able sure worth');
const HIRING = set('hiring looking growing going trying expecting asking waiting coming getting');
const OBJECT = /^(?:an?|the|my|your|his|her|its|our|their|me|you|him|us|them|it|this|that|these|those|over|more|every|all|no|[$₹€£]?\d\S*|two|three|four|five|six|seven|eight|nine|ten)$/i;
const DETERMINER = /^(?:an?|the|my|your|his|her|its|our|their|any|every|each|some|no)$/i;
const FULL = { ca: 'can', wo: 'will', sha: 'shall' };

export const isPast = (word) => PAST.has(word) || (/ed$/.test(word) && !NOT_PAST.has(word));
/** The words that follow in the same clause, without the adverbs in front. */
function follow(after) {
  const all = (after.match(/^[^.,;:!?()\n"“”]*/)[0].match(/[\p{L}\p{N}$₹€£][\p{L}\p{N}'’.,%-]*/gu) ?? []).map((word) => word.toLowerCase());
  const at = all.findIndex((word) => !ADVERB.has(word) && !(/ly$/.test(word) && !VERB_IN_LY.has(word)));
  return at < 0 ? [] : all.slice(at);
}
const startsClause = (before) => /(?:^|[.!?,;:(\n"“])\s*$|\b(?:why|how|what|where|when|who|which)\s+$/i.test(before);
const isQuestion = (after) => /^[^.!\n]*\?/.test(after);

/** "is", "has" or null: two readings. */
function isOrHas(after, person) {
  const [next, then = ''] = follow(after);
  if (!next) return /^\s+(?:not|now|all|both|just|only|also|here|there|\p{L}+ly)/iu.test(after) ? 'is' : null;
  if (HAS.has(next)) return 'has';
  if (IS.has(next) || !isPast(next) || then === 'by') return 'is';
  if (OBJECT.test(then)) return 'has';
  return (then && !LINK.test(then)) || person || BY_ITSELF.has(next) ? null : 'is';
}
/** "had", "would" or null. */
function hadOrWould(after) {
  const [next] = follow(after);
  if (!next || SAME_NOW.has(next)) return null;
  if (/^(?:better|best|to|an?|no)$/.test(next) || isPast(next)) return 'had';
  return DETERMINER.test(next) ? null : 'would';
}
/** After a name or a thing, 's is mostly a possessive. Undefined leaves it alone. */
function afterNoun(after) {
  const [, next = '', then = ''] = after.match(/^\s+([\p{L}\p{N}-]+)(?:\s+([\p{L}\p{N}]+))?/u) ?? [];
  const word = next.toLowerCase();
  if (word === 'been' || word === 'got') return 'has';
  if (/^(?:not|an?|the)$/.test(word) || (/ing$/.test(word) && DETERMINER.test(then)) || (word === 'going' && then === 'to')) return 'is';
  if (READY.has(word) && (!then || /^(?:to|for|until|in|on|at|from|now|and|but|with|if|as)$/.test(then))) return 'is';
  return HIRING.has(word) && (!then || /^(?:for|in|on|at|now|and|but|again|this|next|to)$/.test(then)) ? null : undefined;
}

/** The words a short form stands for, null when that is not certain, and undefined when it is not one. */
function meaning(word, end, before, after) {
  const said = word.toLowerCase();
  const tail = end.toLowerCase().replaceAll('’', "'");
  if (tail.startsWith("n't")) {
    if (said === 'ai' || (startsClause(before) && isQuestion(after) && DETERMINER.test(follow(after)[0] ?? ''))) return null;
    const first = said === 'ca' ? 'cannot' : `${FULL[said] ?? said} not`;
    return tail === "n't" ? first : `${first} have`;
  }
  if (tail === "'m") return said === 'i' ? 'i am' : undefined;
  const plain = { "'re": 'are', "'ve": 'have', "'ll": 'will', "'d've": 'would have' }[tail];
  if (plain) return `${said} ${plain}`;
  if (tail === "'d") {
    if (/^(?:how|what|where|why|when)$/.test(said)) return null;
    const verb = hadOrWould(after);
    // "The team'd be glad" is one. "She OK'd it" is not.
    return PRONOUN.has(said) || /^(?:i|you|we|they)$/.test(said) ? verb && `${said} ${verb}` : verb === 'would' && !/\p{Lu}$/u.test(word) ? `${said} would` : undefined;
  }
  if (said === 'let') return null;
  if (said === 'it' && /^\s+own\b/i.test(after)) return 'its';
  const verb = PRONOUN.has(said) ? isOrHas(after, /^(?:he|she|who)$/.test(said)) : afterNoun(after);
  return verb && `${said} ${verb}`;
}

/** The full form in the capitals the short one had. */
function inCapitals(full, word, end) {
  if (/\p{Lu}/u.test(end)) return full.toUpperCase();
  return full.replace(/^\p{L}+/u, (first) => (full === 'cannot' || first.length !== word.length ? (/^\p{Lu}/u.test(word) ? first[0].toUpperCase() + first.slice(1) : first) : word));
}

/**
 * @param {(short: string) => boolean} [isName] whether these words are a name, such as "Let's Encrypt"
 * @returns {{ text: string, unsure: string[] }} the text in full words, and what in it can be read two ways
 */
export function writeOut(given, isName = () => false) {
  const unsure = [];
  const change = (text, form, work) => {
    const kept = [...closed(text).matchAll(KEPT)].map((match) => [match.index, match.index + match[0].length]);
    let next = 0;
    return text.replace(form, (short, ...rest) => {
      const at = rest.find((part) => typeof part === 'number');
      const after = text.slice(at + short.length, at + short.length + AFTER);
      const name = after.match(/^\s+\p{Lu}[\p{L}\p{N}]*/u)?.[0];
      while (kept[next]?.[1] <= at) next++;
      if (kept[next]?.[0] <= at || (name && /^\p{Lu}(?!['’]m)/u.test(short) && isName(short + name))) return short;
      return work(short, rest, text.slice(Math.max(0, at - BEFORE), at), after);
    });
  };
  const asked = change(String(given), ASKED, (short, [word, space, who], before, after) => {
    const verb = word.toLowerCase();
    const always = /^(?:do|does|did|ca|could|wo|would|sha|should|might|must)$/.test(verb) && /^(?:i|you|he|she|it|we|they)$/i.test(who);
    if (verb === 'ai' || !(always || startsClause(before) || (/\b(?:and|but|or|so)\s+$/i.test(before) && isQuestion(after)))) return short;
    return `${inCapitals(FULL[verb] ?? verb, word, '')}${space}${who} not`;
  });
  const text = change(asked, SHORT, (short, [word, end], before, after) => {
    const full = meaning(word, end, before, after);
    if (full === null) unsure.push((short + after.match(/^(?:\s+[\p{L}\p{N}'’]+){0,2}/u)[0]).replace(/\s+/g, ' '));
    return full ? inCapitals(full, word, end) : short;
  });
  return { text, unsure };
}

export const fullWords = (text) => writeOut(text).text;
