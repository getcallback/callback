/**
 * Checks that what a model wrote is backed by what it was given. Each returns a sentence the
 * model can act on, or null.
 */
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { extractSkills } from '../engine/skill-extract.mjs';
import { inDigits } from '../web/src/lib/you/start.mjs';
import { fullWords, isPast, writeOut } from './full-words.mjs';
import { loadKnown, ownPage } from './trust.mjs';
import { moneyIn } from '../web/src/lib/money.mjs';

export const flat = (text) => String(text).toLowerCase().replace(/[‘’‛′`]/g, "'").replace(/[“”]/g, '"').replace(/[‐-―−]/g, '-').replace(/[*_#•·]/g, ' ').replace(/\s+/g, ' ').trim();

export function inventedQuote(quotes, source) {
  const haystack = flat(source);
  const bad = quotes.find((quote) => quote && !haystack.includes(flat(quote)));
  return bad ? `the quote "${bad}" is not in the post. Copy the words exactly, or use null.` : null;
}

const numbers = (text) => String(text).match(/\d[\d,.]*\d|\d/g) ?? [];
const plainNumber = (n) => n.replaceAll(',', '').replace(/^0+(?=\d)/, '');
/** "Three days" in a source backs a 3. */
const knownNumbers = (source) => new Set([...numbers(source), ...numbers(inDigits(source))].map(plainNumber));
// An hour can be right in another time zone, and no rule here can tell.
const CLOCK = /\b\d{1,2}:\d{2}(?:\s?[ap]m)?\b|\b\d{1,2}\s?[ap]m\b/gi;
const claimed = (text) => numbers(String(text).replace(CLOCK, ' '));

/** Every amount a text can mean, however it writes them. */
const amountsIn = (text) => new Set([text, inDigits(text)].flatMap((form) => moneyIn(form)).flatMap(({ could }) => could));
const backed = ({ low, high }, known) => [low, high].every((n) => known.has(Math.round(n)));
/** The numbers in a text that its source does not have. An amount is compared as an amount: "₹62,00,000" is in "62 lakh", and "₹62 crore" is not. */
function unbacked(text, numbered, amounts) {
  const sums = moneyIn(text).filter((one) => !one.bare);
  const wrong = sums.filter((one) => one.unit && !backed(one, amounts));
  const rest = sums.reduceRight((left, one) => (wrong.includes(one) || backed(one, amounts) ? left.slice(0, one.at) + left.slice(one.at).replace(one.said, ' ') : left), String(text));
  return [...wrong.map(({ said }) => said), ...claimed(rest).filter((n) => !numbered.has(plainNumber(n)))];
}

/** Whole numbers only: a source that says 2017 does not back a 7. @param {Record<string, string>} fields */
export function inventedNumber(fields, source) {
  const [known, amounts] = [knownNumbers(source), amountsIn(source)];
  const bad = Object.entries(fields).flatMap(([field, text]) => unbacked(text, known, amounts).map((n) => `${field} uses the number ${n}`));
  return bad.length ? `${[...new Set(bad)].join(', and ')}, which is in none of the sources you were given. Use a number from them, or none.` : null;
}

/** The same for money alone, in words where another number may be a count of its own. @param {Record<string, string | null>} fields */
export function inventedPay(fields, source) {
  const amounts = amountsIn(source);
  const bad = Object.entries(fields).flatMap(([field, text]) => moneyIn(text ?? '').filter((one) => one.currency && !backed(one, amounts)).map((one) => `${field} says ${one.said}`));
  return bad.length ? `${[...new Set(bad)].join(', and ')}, which is not in what you were given. Copy an amount as it stands there, with its unit, and do no sums of your own.` : null;
}

/** A name as it stands in a sentence. */
export const nameIn = (name) => new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu');

/** With https or without it. "Node.js/Express" is no address, so a bare one needs an ending that sites have. */
const ADDRESS = /https?:\/\/[^\s)"'<>\]]+|(?<![@\w./-])(?:[a-z\d-]+\.)+(?:com|org|net|dev|ai|app|me|in|co|edu|page|site|xyz|tech|info|eu|uk|de|fr|github\.io)\b(?:\/[^\s)"'<>\]]*)?/gi;
const bareLink = (link) => link.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[.,;:!?/]+$/, '');
const addresses = (text, page) => (String(text).match(ADDRESS) ?? []).filter((link) => bareLink(link).includes('/') === page || (page && /^https?:/i.test(link)));

export function inventedLink(text, source) {
  const known = String(source).toLowerCase();
  const bad = addresses(text, true).find((link) => !known.includes(bareLink(link)));
  return bad ? `the link ${bad} is in none of the sources. Use only links they contain.` : null;
}

/** The links in what the web gave us that are on this employer's own pages. A post can name any address it likes. */
export const employerLinks = (text, company, known = loadKnown(getCallbackRoot())) => (String(text).match(/https?:\/\/[^\s)"'<>\]]+/g) ?? []).filter((link) => ownPage(link, company, known).own).join(' ');

// "US" is a country, "us" is the engineer and their team.
const aboutThem = (sentence) => /\b(?:I|[Mm]e|[Mm]y|[Mm]ine|[Ww]e|[Oo]ur|us)\b/.test(sentence) || /^\W*(?:built|led|cut|ran|made|wrote|grew|won|took|brought|\w{3,}ed)\b/i.test(sentence);
export const sentences = (text) => String(text).split(/(?<=[.!?])\s+|\n+/).filter(Boolean);

/** A post can hold a number that reads like a result ("cut costs by 87%"). One said of the person has to be in what we know about them. */
export function borrowedNumber(text, own) {
  const [theirs, amounts] = [knownNumbers(own), amountsIn(own)];
  for (const sentence of sentences(text)) {
    const bad = aboutThem(sentence) && unbacked(sentence, theirs, amounts)[0];
    if (bad) return `"${sentence}" speaks of the engineer and uses the number ${bad}, which their own notes do not have. If it is about the company, say it in a sentence about the company only. If it is about the engineer, take it out.`;
  }
  return null;
}

export function bannedPhrase(text, phrases) {
  const written = flat(fullWords(text));
  const bad = phrases.map((phrase) => ({ phrase, at: written.indexOf(flat(fullWords(phrase))) })).filter(({ at }) => at >= 0);
  if (!bad.length) return null;
  return bad.map(({ phrase, at }) => `"${phrase}" must never appear, and you wrote "${written.slice(Math.max(0, at - 30), at + 40)}".`).join(' ') + ' Remove each one and anything that depends on it.';
}

const words = (text) => flat(text).match(/[\p{L}\p{N}]+(?:[.'%][\p{L}\p{N}]+)*/gu) ?? [];
const runsOf = (text, size) => { const all = words(fullWords(text)); return all.slice(size - 1).map((_, i) => all.slice(i, i + size).join(' ')); };

/** Eight words in a row that already stand in one of the texts in `used`. */
export function repeatedRun(text, used, size = 8) {
  const before = new Set(used.flatMap((other) => runsOf(other, size)));
  const found = [];
  let last = -2;
  runsOf(text, size).forEach((run, i) => {
    if (!before.has(run)) return;
    if (i === last + 1) found.push(`${found.pop()} ${run.split(' ').at(-1)}`);
    else found.push(run);
    last = i;
  });
  return found.length ? `these words are already in something else they sent: ${found.map((run) => `"${run}"`).join(', ')}. Say each in new words, or say something else.` : null;
}

const NEVER_SAID = [
  /\bI(?:'ve| have)?(?: \w+)? (?:read|saw|noticed|came across|come across|watched|followed|been following|listened to) (?:your|about|that|how|the)\b(?! (?:job|role|opening|position)\b)/i,
  /\b(?:after )?(?:reading|seeing|watching|following) (?:your|about your)\b/i,
  /\b(?:caught|got|grabbed|held) my (?:eye|attention)\b|\b(?:stood out to|struck|drew|pulled|stuck with|stayed with) me\b/i,
  /\bwhy (?:I am|I) (?:writing|applying|wrote|applied)\b|\b(?:writing|applying) because of\b|\b(?:made|makes) me (?:want|apply|write)\b/i,
  /\b(?:post|paper|essay|blog|article|talk)\b[^.!?]{0,60}\bis (?:why|what|the reason)\b/i,
];

/** The research step found the employer's posts and papers. The person may never have seen them. @param {string} theirs what the person typed or wrote themselves */
export function inventedMotive(text, theirs = '') {
  const [said, told] = [text, theirs].map((all) => flat(fullWords(all)));
  const bad = NEVER_SAID.map((claim) => said.match(claim)?.[0]).find((claim) => claim && !told.includes(claim));
  return bad ? `"${bad}" says they read or felt something nobody told you about. State the fact about the company on its own.` : null;
}

const HE_OR_SHE = /\b(?:[Hh]e|[Ss]he|[Hh]im|[Hh]is|[Hh]ers?)(?:self)?\b/;
/** A first name does not say "he" or "she", and a wrong guess is in an email the engineer sends. */
export function guessedPronoun(text, given) {
  const [said] = String(text).match(HE_OR_SHE) ?? [];
  return said && !HE_OR_SHE.test(given) ? `"${said}" is a guess from a name. Use the name, or "they".` : null;
}

const SHARED = /\bjoint(?:ly)?\b|\bco-(?!pilot)\w+|\btogether with\b|\bwith (?:[\w-]+ ){0,4}(?:colleagues?|engineers?|scientists?|researchers?|students?|university|lab|institute)\b/i;
// What the history says, and what a line made from it has to say too.
const CREDITS = [[SHARED, SHARED], [/\b(?:[Cc]ontest|[Hh]ackathon|[Cc]ompetition|Challenge)\b/, /contest|hackathon|competition|challenge/i]];
const telling = (text) => new Set(words(text).filter((word) => word.length > 3));

/** A line that takes sole credit for shared work, or shows contest work as a result of the job. @param {string[]} history its lines */
export function droppedCredit(lines, history) {
  const known = history.map((line) => ({ line, has: telling(line) }));
  for (const line of lines) {
    const mine = [...telling(line)];
    const share = ({ has }) => mine.filter((word) => has.has(word)).length / Math.max(1, mine.length);
    const from = known.reduce((best, one) => (share(one) > share(best) ? one : best), { line: '', has: new Set() });
    const credit = share(from) >= 0.5 && CREDITS.map(([shared, said]) => !said.test(line) && from.line.match(shared)?.[0]).find(Boolean);
    if (credit) return `"${line}" leaves out "${credit}", which its line in their history says. Put it back: "${from.line.replace(/^[-*]\s+/, '')}"`;
  }
  return null;
}

export const unlinked = (text) => String(text).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');

/** The lines and paragraphs of a history, each in one piece however it was wrapped. */
export const historyLines = (text) => String(text).split(/\n\s*\n|\n(?=\s*(?:[-*#>|]|\d+[.)]\s))/).map((line) => line.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);

/** A project, an award or a certificate is theirs when a line of their history begins with its name. A tool named inside a line is not. @param {string[]} own */
export function foreignName(names, own) {
  const starts = own.map((line) => flat(unlinked(line.replace(/^(?:[\s#>*-]|\d+[.)]\s)+/, ''))));
  const bad = names.find((name) => { const said = flat(unlinked(name)); return !starts.some((line) => said && line.startsWith(said) && !/^[\p{L}\p{N}]/u.test(line.slice(said.length))); });
  return bad === undefined ? null : `"${unlinked(bad)}" is not a project, award or certificate in their history. Use one of theirs, under the name it has there.`;
}

const TOKEN = /[\p{L}\p{N}]+(?:[.'%][\p{L}\p{N}]+)*/gu;
const MONTH = /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/;
/** "February" is the "Feb" of their CV. */
const isKnown = (known, word) => [word, word.replace(/'?s$/, ''), `${word}s`].some((form) => known.has(form)) || (MONTH.test(word) && [...known].some((other) => MONTH.test(other) && other.slice(0, 3) === word.slice(0, 3)));

/** A headline gives ordinary words a capital too. Only a tool, or a name the post has, keeps its own. */
export function namesOnly(headline, post) {
  const asked = new Set(newNames(post, ''));
  return headline.replace(/(?<![\p{L}\d])\p{Lu}\p{Ll}+(?![\p{L}\d])/gu, (word) => (asked.has(word) || extractSkills(word).size ? word : word.toLowerCase()));
}

/** What everyone who builds software is called, whatever their CV calls it. */
const TRADE = /^(?:engineer|developer|programmer)s?$/;

/** Tools, employers and degrees are written with capitals. These are the ones a text has and their history does not. */
export function newNames(line, own) {
  const known = new Set(words(own.replace(/[-/]/g, ' ')));
  const named = unlinked(line).replace(/\*\*/g, '').replace(/[-/]/g, ' ').split(/(?<=[.:!?;|]["'”’]?)\s+/).flatMap((part) => (part.match(TOKEN) ?? [])
    .filter((word, i) => (i ? /^\p{L}/u.test(word) && /\p{Lu}/u.test(word) : /^\p{L}.*\p{Lu}/u.test(word))));  // the first word of a sentence has a capital anyway
  return [...new Set(named.filter((word) => !TRADE.test(flat(word)) && !isKnown(known, flat(word))))];
}

/** One their history never names was made up, or came from the post. "PostgreSQL" is their "Postgres". */
export function unknownName(lines, own) {
  const theirs = extractSkills(own);
  const bad = [...new Set(lines.flatMap((line) => newNames(line, own)))].filter((word) => ![...extractSkills(word)].some((skill) => theirs.has(skill)));
  return bad.length ? `their history never names ${bad.map((word) => `"${word}"`).join(', ')}. Use the history's own names, or leave it out.` : null;
}

const straight = (text) => String(text).replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
const PASSAGE = /(?<![\p{L}\d])(["'])(?=\S)((?:\S+\s+){3,}?\S+?)\1(?![\p{L}\d])/gu;
const I_AM = /^I(?:['’]\w+)?$/;

/** What stands in square brackets is for them to fill in, so it claims nothing. */
export const withoutGaps = (text) => String(text).replace(/\[[^\]\n]*\]/g, '[]');

/**
 * What a rule cannot settle in words about to go out under their name, for them to check: a tool, a name, a number in
 * words, an hour or a site that what we know of them does not have, and a passage in quotes that nobody gave us.
 * @param {string} own what we know of them @param {string | null} [given] what the web and the post say. Without it every sentence is about them.
 */
export function toCheck(draft, own, given = null) {
  const text = withoutGaps(draft);
  const all = `${own}\n${given ?? ''}`;
  const [numbered, skills, seen] = [knownNumbers(own), extractSkills(own), flat(all)];
  const told = (given === null ? [text] : sentences(text).filter(aboutThem)).flatMap((sentence) => [
    ...[...extractSkills(sentence)].filter((skill) => !skills.has(skill)),
    ...newNames(sentence, all).filter((word) => !I_AM.test(word) && !extractSkills(word).size),
    ...(inDigits(sentence).match(/\d[\d,.]*(?:%|\s+\p{L}+)?/gu) ?? []).filter((said) => !sentence.includes(said) && !/^1\b/.test(said) && !numbered.has(plainNumber(numbers(said)[0]))), // "one of" counts nothing
  ]);
  return [...new Set([
    ...told, ...(String(text).match(CLOCK) ?? []).filter((hour) => !seen.includes(flat(hour))), ...addresses(text, false).filter((site) => !seen.includes(bareLink(site))),
    ...[...straight(text).matchAll(PASSAGE)].map((match) => match[2]).filter((passage) => !seen.includes(flat(passage).replace(/[.,!?]$/, ''))),
  ])];
}

const stem = (word) => word.replace(/(?:ing|ed|es|s|e)$/, '');
/** Whether every one of these words is in their history, in this form or another: "removed" is in "by removing a lock". */
export const inHistory = (some, own) => { const known = new Set(words(own).map(stem)); return some.every((word) => known.has(stem(flat(word)))); };

/** The sentences that no single line of their history comes close to. A person has to look at these. @param {string[]} history its lines @param {number} least the fewest longer words a sentence needs to be judged */
export function newWording(lines, history, least = 3) {
  const known = history.map(telling);
  return lines.flatMap((line) => sentences(unlinked(line).replaceAll('**', ''))).filter((sentence) => {
    const mine = [...telling(sentence)];
    return mine.length >= least && !known.some((has) => mine.filter((word) => has.has(word)).length / mine.length >= 0.5);
  });
}

// Words that carry a sentence and claim nothing by themselves.
const CARRIES = new Set(`about after again also always anything back because been before being both came change changed changes chose come could decided does doing done each else even ever every everything find first found from give goes going good have here into just kept know last later learned less like looking made make many means more most much need never next nothing once only other over part really reason result results right same should since some something start started still such take tell than that their them then there these they thing things think this those thought through today together told took under until used using very want wanted well went were what when where which while will with without work worked working would your`.split(' '));
const start = (word) => stem(word).slice(0, 5); // "compared", "comparing" and "comparison"
/** Whether a sentence claims more than the words behind it: `least` or more of its telling words, and at least half of them, are not there. */
export function saysMore(sentence, behind, least = 2) {
  const known = new Set(words(behind).map(start));
  const told = [...new Set(words(withoutGaps(sentence)).filter((word) => word.length > 3 && !CARRIES.has(word)).map(start))];
  const more = told.filter((word) => !known.has(word));
  return more.length >= least && more.length >= told.length / 2;
}
/** A history in the parts its headings and bold lines make: one job, or one project of a job. */
export const historyParts = (text) => String(text).split(/\n(?=#{1,6} |\*\*[^*\n]+\*\* *(?:\n|$))/);
/**
 * Whether one of these parts holds every word of a sentence that says anything, and every number. Such a sentence brings lines about
 * the same work together, and there is nothing in it for a person to check.
 */
export function inOnePart(sentence, parts) {
  const told = words(unlinked(sentence).replaceAll('**', '')).filter((word) => /\d/.test(word) || (word.length > 3 && !CARRIES.has(word)));
  return parts.some((part) => { const known = new Set(words(unlinked(part))); const starts = new Set([...known].map(start)); return told.every((word) => (/\d/.test(word) ? known.has(word) : starts.has(start(word)) || isKnown(known, word))); });
}
/** Whether these words stand in the source in this order, whatever the punctuation and the bold. */
export const standsIn = (quote, source) => ` ${words(source).join(' ')} `.includes(` ${words(quote).join(' ')} `);
/** Whether a sentence says what they did: "I built", "we had". Not "I would build". */
export const saysTheyDid = (sentence) => [...sentence.matchAll(/\b(?:I|[Ww]e)\s+((?:\p{L}+\s+){0,2}\p{L}+)/gu)].some(([, next]) => { const all = next.toLowerCase().split(/\s+/); return all.some(isPast) && !all.some((word) => /^(?:would|will|could|should|might|may|can|do)$/.test(word)); });

/** Punctuation is code's job: a dash used as a pause becomes a comma. Ranges such as 2022–2024 stay. */
export const plainPauses = (text) => String(text).replace(/(?<=\d)\s+–\s+(?=[₹$€£]?\d|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{4}|[Pp]resent\b)/g, '–').replace(/\s+[—–]\s+|—/g, ', ');

/**
 * An answer with its words written in full, and what in it only its writer can settle. A field that stands word for
 * word in what they were given is a copy, and stays: a quote, a choice on a form, a name. So does one named in `exact`.
 */
export function inFull(answer, given, exact = []) {
  const open = [];
  let source;
  const copied = (text) => (source ??= flat(given.replaceAll('\\"', '"'))).includes(flat(text));
  const settle = (value, key) => {
    if (Array.isArray(value)) return value.map((item) => settle(item, key));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, settle(inner, name)]));
    if (typeof value !== 'string' || !/['’]/.test(value) || /quote$/.test(key) || exact.includes(key) || copied(value)) return value;
    const { text, unsure } = writeOut(value, copied);
    open.push(...unsure);
    return text;
  };
  return { answer: settle(answer, ''), unsure: open.length ? `these are short forms: ${[...new Set(open)].map((words) => `"${words}"`).join(', ')}. Write them in full, or say it another way.` : null };
}

/** Whether a text is only an empty shape Claude writes for "nothing here", such as "[]", "null" or {"_": null}. */
export const saysNothing = (text) => typeof text === 'string' && /[[\]{}]|null|undefined/i.test(text) && !/[\p{L}\p{N}\p{S}]/u.test(text.replace(/(["'])[^"']*\1\s*:/g, '').replace(/\b(?:null|none|undefined)\b/gi, ''));
const NO_WORD = /^[^\p{L}\p{N}\p{S}]*(?:(?:none|n\/a)[^\p{L}\p{N}\p{S}]*)?$/iu;
const mayBeNull = ({ type = [], anyOf = [] }) => type.includes('null') || anyOf.some((one) => one.type === 'null');
const isEmpty = (value) => value === null || value === '' || (typeof value === 'object' && Object.values(value).every(isEmpty));

/**
 * An answer without those shapes: null where the schema allows it, no row at all in a list, and otherwise no words.
 * "None" and "-" are nothing only where null is allowed, because on a form they can be the answer. What `exact` names is
 * left alone, because in code [] is a value.
 */
export function emptied(answer, schema, exact = []) {
  const read = (value, of = {}, key = '') => {
    if (value === null || of.enum || exact.includes(key)) return value;
    const open = mayBeNull(of);
    if (typeof value === 'string') return saysNothing(value) || (open && NO_WORD.test(value)) ? (open ? null : '') : value;
    if (typeof value !== 'object') return value;
    const { items, properties } = of.anyOf?.find((one) => one.type !== 'null') ?? of;
    // A row that came as "" or null stays, because some lists are matched by position.
    const made = Array.isArray(value) ? value.map((item) => read(item, items, key)).filter((item, i) => !isEmpty(item) || value[i] === '' || value[i] === null)
      : Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, read(inner, properties?.[name], name)]));
    return open && isEmpty(made) ? null : made;
  };
  return read(answer, schema);
}

/** Every problem at once, so one retry can fix them all. */
export const problems = (...found) => found.filter(Boolean).join(' Also: ') || null;

const PAY_WORDS = /\b(?:pay|paid|salary|ctc|compensation|remuneration|per annum|floor|in-hand|bottom line|walk[- ]away|lowest)\b/i;
const MAYBE_PAY = /\b(?:base|fixed|offer|package|accept)\b/i; // enough beside a whole figure such as 31,00,000

/** Each amount in a text that can be somebody's pay, with where it stands and all it could mean (`could`). */
function payMentions(text) {
  const all = String(text);
  return moneyIn(all).filter(({ at, said, low, currency }) => {
    const after = all.slice(at + said.length, at + said.length + 25);
    const near = all.slice(Math.max(0, at - 40), at) + after;
    // "120K records" is not pay. A lakh, a crore, a currency sign or a word about pay makes it pay.
    return currency || PAY_WORDS.test(near) || /^\W*fixed\b/i.test(after) || (low >= 100_000 && MAYBE_PAY.test(near));
  });
}

const hasPrivate = (text, amounts) => [text, inDigits(text)].some((form) => payMentions(form).some(({ could }) => could.some((n) => amounts.includes(n))));

/** The same text without the pay an employer must never read. A sentence that spells the figure out goes whole. */
export function hidePay(text, amounts) {
  const parts = payMentions(text).filter(({ could }) => could.some((n) => amounts.includes(n)));
  const shown = parts.reduceRight((left, { at: start, said }) => `${left.slice(0, start).replace(/ $/, '')} [private] ${left.slice(start + said.length).trimStart()}`, String(text));
  return shown.split(/(?<=[.!?])(?= )|(?=\n)/).map((sentence) => (hasPrivate(sentence, amounts) ? `${sentence.match(/^\s*/)[0]}[private]` : sentence)).join('');
}

/** A figure for their pay that is under the one they ask this company for, unless the company named it. Under half of it is another thing, such as a joining bonus. @param {{ words: string, low: number, currency: string } | null} asks from `payToAsk` */
export function asksLess(text, asks, theirs) {
  const amounts = amountsIn(theirs);
  const less = asks && moneyIn(text).find((one) => !one.bare && (one.currency ?? asks.currency) === asks.currency && one.high < asks.low && one.high > asks.low / 2 && !backed(one, amounts));
  return less ? `it names ${less.said}, and the figure they ask this company for is ${asks.words}. Name that one, or none.` : null;
}

/** @param {number[]} amounts from `privatePay` */
export function leakedPay(text, amounts) {
  return hasPrivate(text, amounts) ? 'it reveals a private pay figure. Name only the pay they ask for in their negotiation script.' : null;
}
