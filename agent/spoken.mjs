/** The languages that people speak: how well a text says they do, and how well their history does. */
import { HEADING_LANGUAGES } from '../engine/cv-lexicons.mjs';
import { sentences } from './grounding.mjs';

/** How well somebody speaks a language, from the least to the most. */
const LEVELS = [
  /\ba1\b/i,
  /\ba2\b|(?<!\p{L})(?:basi[cs]|bási|beginner|elementar|learning|grundk|anfänger|notion|débutant|scolai|(?:some|a (?:little|bit of))\b)/iu,
  /\bb1\b|(?<!\p{L})(?:intermedi|intermédi|conversation|konversation|limited|mittel)/iu,
  /\bb2\b|(?<!\p{L})(?:(?<!limited )working|professional|professionn|business|upper|good|gut|bon\b)/iu,
  /\bc1\b|(?<!\p{L})(?:fluen|fluid|flie(?:ß|ss)end|verhandlungss|full prof|proficient|advanced|avan[cçz]|fortgeschr|excellent|strong|expert|very good|sehr gut|coura(?:nt|mm)|vloeiend)/iu,
  /\bc2\b|\bnear[- ]native/i,
  /(?<!\p{L}|near[- ])(?:nativ|natif|bilingu|mother|mutterspr|matern|madrelingua|moedertaal|first language)/iu,
];
export const levelIn = (text) => LEVELS.findLastIndex((level) => level.test(text)) + 1;
const ALSO_CALLED = { Bangla: 'Bengali', Chinese: 'Mandarin', Persian: 'Farsi', Filipino: 'Tagalog', Odia: 'Oriya', Dutch: 'Flemish' };
let tongues = null;
/** Every language, with a pattern for its names: in English, in its own words, and in each language a CV can be in. */
export function allLanguages() {
  if (tongues) return tongues;
  const namesIn = (locale) => new Intl.DisplayNames(locale, { type: 'language', fallback: 'none' });
  const [english, others] = [namesIn('en'), HEADING_LANGUAGES.map(namesIn)];
  const codes = ['yue', ...Array.from({ length: 676 }, (_, i) => String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26)))].filter((code) => english.of(code));
  tongues = codes.map((code) => {
    const name = english.of(code);
    const names = [name, ALSO_CALLED[name], namesIn(code).of(code), ...others.map((other) => other.of(code))].filter(Boolean).map((one) => one.replace(/[\\()]/g, '\\$&'));
    return { name, named: new RegExp(`(?<!\\p{Script=Latin})(?:${[...new Set(names)].join('|')})(?!\\p{Script=Latin})`, 'iu') };
  });
  return tongues;
}
const NOUN = /^\s+(?!(?:and|or|as|at|with|to|on|in|is|for|since|every|daily|both|level|language|proficiency|skills?|speak\w*|spoken|written|lessons?|courses?|class\w*)\b)\p{L}/iu;
/** Whether the English name of a language stands before a thing or people from there: "German customers", and not "German every day" or "German B2". In other languages an adjective has another ending. */
export function isAdjective(text, name) {
  const at = text.toLowerCase().indexOf(name.toLowerCase());
  const after = text.slice(at + name.length);
  return at >= 0 && NOUN.test(after) && !levelIn(after.trim().split(/\s/)[0]);
}
/** How well their history says they speak a language: 0 when it gives no level, -1 when it only names people or things from there, null when it never names it. */
export function spokenLevel({ name, named }, history) {
  const isLanguage = (part) => allLanguages().some((one) => one.named.test(part));
  const upToOne = (part) => part.slice(0, Math.min(part.length, ...allLanguages().map((one) => part.search(one.named)).filter((at) => at >= 0)));
  const levels = history.filter((line) => named.test(line)).flatMap(sentences).flatMap((sentence) => sentence.split(/[;|•]/)).flatMap((group) => {
    const parts = group.split(/\/|[,،、](?![^(]*\))|\s(?:and|und|et|y|e|&)\s/i);
    return parts.flatMap((part, i) => {
      const at = part.search(named);
      if (at < 0 || /\b(?:no|not|never|without|kein\w*|nicht)\b/i.test(part.slice(0, at))) return [];
      if (isAdjective(part, name)) return [-1];
      // "German, A2", "English and German, both fluent" and "Fluent in English and German".
      const next = parts.slice(i + 1).find((other) => levelIn(other) || !isLanguage(other)) ?? '';
      return [levelIn(part) || (isLanguage(next) ? 0 : levelIn(next)) || levelIn(upToOne(parts.slice(0, i).findLast(levelIn) ?? ''))];
    });
  });
  return levels.length ? Math.max(...levels) : null;
}

/** The words that say how well. "Strong", "good" and "working" are said of a team too, so they do not count. */
const WELL = /\b(?:fluen\w+|native|mother tongue|bilingual|proficien\w+|[bc][12]|verhandlungssicher\w*|muttersprach\w*|vloeiend|couramment|bilingue)\b|flie(?:ß|ss)end/iu;
const OF_OTHERS = /\b(?:strong|good|working|professional|business|excellent|expert|advanced|upper)\b/gi;
const NOT_YET = /\b(?:not|never|no|learn\w*|study\w*|improv\w*|working (?:on|towards)|courses?|class(?:es)?|lessons?|exam|goal|aim\w*|plan\w*|hop(?:e|ing)|want|until|soon|yet|reach\w*|lerne|kurs|nicht|kein\w*)\b/i;
const THEY = /\b(?:I|my|ich|mein\w*|je|mon|ma)\b|^\W*(?:fluent|native|bilingual)\b/iu;
/**
 * A language they speak better in this sentence than in their history: "fluent German", from somebody with A2. The reason when it is wrong for sure, and true when it is theirs to say:
 * their history gives no level, or one that is next to it. @param {string[]} lines of their history
 */
export function betterSpoken(sentence, lines) {
  if (!WELL.test(sentence) || NOT_YET.test(sentence) || !THEY.test(sentence)) return false;
  const said = sentence.replace(OF_OTHERS, ' ');
  const found = allLanguages().filter(({ named }) => /^\p{Lu}/u.test(said.match(named)?.[0] ?? '')).map((one) => {
    const [claimed, own] = [spokenLevel(one, [said]), spokenLevel(one, lines)];
    if (own === null || claimed <= Math.max(own, 0) || (own === 0 && one.name === 'English')) return false; // a CV in English says little of its English
    return own < 1 || claimed - own < 2 || `it says that they speak ${one.name} better than their history does. Use the level that stands there, or name the language alone`;
  }).filter(Boolean);
  return found.find((why) => why !== true) ?? found.length > 0;
}
