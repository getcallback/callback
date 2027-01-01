/** Checks that what a model wrote is backed by what it was given. Each returns a sentence the model can act on, or null. */
import { foldDiacritics } from '../engine/lib/cv-section-aliases.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { placeName } from '../engine/providers/_location-names.mjs';
import { unmarked } from '../engine/posting-guard.mjs';
import { extractSkills } from '../engine/skill-extract.mjs';
import { inDigits } from '../web/src/lib/you/start.mjs';
import { fullWords, isPast, writeOut } from './full-words.mjs';
import { loadKnown, ownPage } from './trust.mjs';
import { aboutPay } from '../web/src/lib/apply/sensitive-questions.mjs';
import { moneyIn } from '../web/src/lib/money.mjs';

export const flat = (text) => String(text).toLowerCase().replace(/[‘’‛′`]/g, "'").replace(/[“”]/g, '"').replace(/[‐-―−]/g, '-').replace(/[*_#•·]/g, ' ').replace(/\s+/g, ' ').trim();

export function inventedQuote(quotes, source) {
  const haystack = flat(source);
  const bad = [...new Set(quotes.filter((quote) => quote && !haystack.includes(flat(quote))))];
  return bad.length ? `${bad.map((quote) => `the quote "${quote}"`).join(', and ')} is not in the post. Copy the words exactly, or use null.` : null;
}

/** The digits of every script as 0 to 9: "٢٠٢١" and "２０２１" are 2021. Each script has its ten in a row. */
export const plainDigits = (text) => String(text).replace(/(?!\d)\p{Nd}/gu, (digit) => { let n = 0; while (/\p{Nd}/u.test(String.fromCodePoint(digit.codePointAt(0) - n - 1))) n += 1; return String(n % 10); });

// "12 000", "1,5" and "1.234,5" are how much of Europe writes 12,000, 1.5 and 1,234.5.
export const NUMBER = String.raw`(?<![\d.,])\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?![\d.,]*\d)|\d[\d,.]*\d|\d`;
export const numbers = (text) => String(text).match(new RegExp(NUMBER, 'g')) ?? [];
export const plainNumber = (n) => (/\d\.\d{3}[.,]\d/.test(n) ? n.replaceAll('.', '').replace(',', '.') : n).replace(/^(\d+),(\d{1,2})$/, '$1.$2').replace(/[,\s]/g, '').replace(/^0+(?=\d)/, '');
/** A letter in German says "210.000 Nutzer" of 210,000 users. The source keeps its point: "1.250 s" is no 1250. */
const bothWays = (n) => (/^\d{1,3}(?:\.\d{3})+$/.test(n) ? [n, n.replaceAll('.', '')] : [n]);
/** "12k tickets" is 12,000 of them, whichever way it is written. */
const thousands = (text) => String(text).replace(/(?<![\p{L}\d.,])(\d+(?:\.\d+)?)\s?k\b/giu, (_, n) => String(Math.round(Number(n) * 1000)));
/** The numbers and letters of a permit are its name: "H-1B" is no 1 billion. */
const withoutPermits = (text) => String(text).replace(/\b[A-Z]-\d[A-Z]?\b/g, ' ');
/** "Three days" in a source backs a 3, and "1.2 million users" backs 1,200,000 of them. */
export const knownNumbers = (given) => { const source = withoutPermits(plainDigits(given)); return new Set([...numbers(source), ...numbers(inDigits(source)), ...moneyIn(source).filter(({ bare }) => !bare).flatMap(({ low, high }) => [String(low), String(high)]), ...numbers(thousands(source)), ...numbers(digitsOnly(foreignLines(source.split('\n')).join('\n')))].map(plainNumber)); };
// An hour can be right in another time zone, and no rule here can tell.
const CLOCK = /\b\d{1,2}:\d{2}(?:\s?[ap]m)?\b|\b\d{1,2}\s?[ap]m\b/gi;
/** A form can ask for years and months, and "5 years 0 months" says no more than 5 years. */
const NO_MONTHS = /(?<=\d (?:years?|yrs?)(?:,? and|,)? )0 (?:months?|mos?)\b/gi;
/** The numbers a text gives. One written as "12k" counts when either way of writing it is known. */
const claimed = (text) => { const said = plainDigits(text).replace(CLOCK, ' ').replace(NO_MONTHS, ' '); const full = numbers(thousands(said)); return numbers(said).map((n, i) => ({ n, also: full[i] ?? n })); };

/** Every amount a text can mean, however it writes them. */
const amountsIn = (given) => { const text = withoutPermits(plainDigits(given)); return new Set([text, inDigits(text)].flatMap((form) => moneyIn(form)).flatMap(({ could }) => could)); };
const backed = ({ low, high }, known) => [low, high].every((n) => known.has(Math.round(n)));
/** The numbers in a text that its source does not have. An amount is compared as an amount: "₹62,00,000" is in "62 lakh", and "₹62 crore" is not. */
function unbacked(words, numbered, amounts) {
  const text = withoutPermits(words);
  const sums = moneyIn(text).filter((one) => !one.bare);
  const wrong = sums.filter((one) => one.unit && !backed(one, amounts));
  const rest = sums.reduceRight((left, one) => (wrong.includes(one) || backed(one, amounts) ? left.slice(0, one.at) + left.slice(one.at).replace(one.said, ' ') : left), text);
  return [...wrong.map(({ said }) => said), ...claimed(rest).filter(({ n, also }) => ![...bothWays(n), also].some((one) => numbered.has(plainNumber(one)))).map(({ n }) => n)];
}

/** A text without the days that were given, however it writes them: "3 October 2025" backs no other 3. */
const withoutDays = (text, days) => days.filter((day) => /^\d{4}-\d\d-\d\d$/.test(day ?? '')).reduce((left, day) => {
  const [year, , date] = day.split('-').map(Number);
  const month = new Date(day).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
  const on = `0?${date}(?:st|nd|rd|th)?`;
  return left.replace(new RegExp(`${day}|(?:\\b${on} (?:of )?)?\\b(?:${month}|${month.slice(0, 3)}t?\\.?)(?: ${on}\\b)?(?:,? ${year}\\b)?(?![\\p{L}\\d])`, 'giu'), ' ');
}, String(text));

/** Whole numbers only: a source that says 2017 does not back a 7. `days`: the days that were given, as YYYY-MM-DD. @param {Record<string, string>} fields */
export function inventedNumber(fields, source, days = []) {
  const [known, amounts] = [knownNumbers(source), amountsIn(source)];
  // An amount of money is held to the same in words: "fifty-one thousand pounds".
  const inWords = (text) => moneyIn(inDigits(text)).filter((one) => !one.bare && !String(text).includes(one.said) && !backed(one, amounts) && ![one.low, one.high].every((n) => known.has(String(n)))).map(({ said }) => said);
  const bad = Object.entries(fields).flatMap(([field, text]) => [...unbacked(withoutDays(text, days), known, amounts), ...inWords(text)].map((n) => `${field} uses the number ${n}`));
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
const DEGREE = /^[BM]\.(?:tech|com)$/i; // "B.Tech" and "B.Com" end like a site
const addresses = (text, page) => (String(text).match(ADDRESS) ?? []).filter((link) => !DEGREE.test(link) && bareLink(link).includes('/') === page || (page && /^https?:/i.test(link)));

export function inventedLink(text, source) {
  // A PDF breaks a long address over two lines, after a hyphen, a slash or a dot.
  const known = [source, String(source).replace(/(?<=\w[-/._?=&])\s*\n\s*(?=\w)/g, '')].join('\n').toLowerCase();
  const bad = addresses(text, true).find((link) => !known.includes(bareLink(link)));
  return bad ? `the link ${bad} is in none of the sources. Use only links they contain.` : null;
}

/** The links in what the web gave us that are on this employer's own pages. A post can name any address it likes. */
export const employerLinks = (text, company, known = loadKnown(getCallbackRoot())) => (String(text).match(/https?:\/\/[^\s)"'<>\]]+/g) ?? []).filter((link) => ownPage(link, company, known).own).join(' ');

// "US" is a country, "us" is the engineer and their team.
export const speaksOfThem = (sentence) => /\b(?:I|[Mm]e|[Mm]y|[Mm]ine|[Ww]e|[Oo]ur|us)\b/.test(sentence) || /^\W*(?:built|led|cut|ran|made|wrote|grew|won|took|brought|\w{3,}ed)\b/i.test(sentence);
const OPENS = String.raw`(?:I|It|Its|The|This|That|These|Those|They|Their|We|Our|He|His|She|Her|You|Your|My|An?|In|On|At|For|From|With|To|And|But|So|Then|When|After|Before|Since|While|As|If|There|Now|Later|Today|Both|Each|Every|All|No|Not|One)(?![\p{L}’'])`;
/** A full stop that ends no sentence: "71% on time vs. 64%", "Dr. Rao", "Acme Ltd. in Pune", "J. Smith". One letter ends a sentence in "I wrote it in C. It ran" and in "That was plan B. Then". */
const SHORTENED = [
  String.raw`(?:[Vv]s|[Ee]\.g|[Ii]\.e|Dr|Mrs?|Ms|[Pp]rof|Pvt)\.`,
  String.raw`(?:[Aa]pprox|[Ii]ncl)\.(?!\s+${OPENS})`,
  String.raw`(?:etc|[ap]\.m)\.(?=\s+\p{Ll})`,
  String.raw`(?:Inc|Ltd|Co|Corp)\.(?=\s+[\p{Ll}\d])`,
  String.raw`No\.(?=\s+\d)`,
  String.raw`(?<=(?:^|[\n(,&"“]|\p{Lu}[\p{L}.]*|\b(?:and|by|for|from|of|or|to|with))\s*)\p{Lu}\.(?=\s+(?:\p{Lu}\.|(?!${OPENS})\p{Lu}\p{L}))`,
].join('|');
const SENTENCE_END = new RegExp(String.raw`(?<=[.!?])(?<!(?<![\p{L}\p{N}.])(?:${SHORTENED}))\s+|\n+`, 'u');
export const sentences = (text) => String(text).split(SENTENCE_END).filter(Boolean);

/** "I want to make it fast for a person over 60" says what they would do, with the company's own figure. It claims nothing they did, have or run. */
const WISH = /\bI\s+(?:(?:also|really|still|just)\s+)?(?:want|would|will|hope|aim|plan|intend|look forward|am (?:applying|looking|keen|ready)|can)\b/;
/** "I want to grow on that side of the product, building the Kafka flows behind your agents" names their tool, and claims no time with it. "I can build", "bring" and "keep working with" do. */
const wishesToLearn = (sentence) => /\bI (?:(?:also|really) )?(?:want|hope|would like|would love) to\b/.test(sentence) && onlyAWish(sentence) && !/\b(?:can|bring|use|apply|keep|continue|again|deepen|more|further|experience|skills?|knowledge|background|expertise)\b/i.test(sentence);
const onlyAWish = (sentence) => WISH.test(sentence) && !saysTheyDid(sentence) && !/\b(?:[Mm]y|[Mm]ine|[Ww]e|[Oo]ur|I (?:have|had|am (?:running|leading|building)|run|lead|built|own))\b/.test(sentence.replace(WISH, ' '));

const CLAUSE = /[;:]\s+|,\s+(?=(?:and|but|so|because|while|where|which|who|I)\b)|\s+(?=(?:and|but|so|because|while)\s+(?:I|you|we|they|the|your|my)\b)/;
// "You will see that waiting times fell because of my service" does claim something.
const NOT_THEM = /^\W*(?:(?:and|but|so|because|while|as|if|since|that|where|when)\s+)?(?:I (?:think|know|see|believe) (?:that )?)?(?:you|your|the (?:post|role|job|position))\b(?!.*\b(?:that (?:my|our|(?:I|we) (?!like|love|want|would|enjoy|find|know|recogni[sz]e))|(?:because of|due to|thanks to|through|by) (?:my|our|me)\b))|^\W*(?:(?:and|but|so)\s+)?I (?:also |fully )?understand that\b(?!.*\b(?:I|we|my|our|me|us|mine)\b)/i;
/** The parts of a sentence about them that claim something: not what they wish, and not "You serve 300 schools" beside it. */
export const partsOf = (sentence) => withoutGaps(sentence).split(CLAUSE).filter((part) => part?.trim() && !onlyAWish(part) && !NOT_THEM.test(part));

/** A post can hold a number that reads like a result ("cut costs by 87%"). One said of the person has to be in what we know about them. */
export function borrowedNumber(text, own) {
  const [theirs, amounts] = [knownNumbers(own), amountsIn(own)];
  const bad = sentences(text).filter((sentence) => speaksOfThem(sentence) && !onlyAWish(sentence)).flatMap((sentence) => unbacked(partsOf(sentence).join(', '), theirs, amounts).slice(0, 1).map((n) => `"${sentence}" speaks of the engineer and uses the number ${n}, which their own notes do not have.`));
  return bad.length ? `${bad.join(' ')} If it is about the company, say it in a sentence about the company only. If it is about the engineer, take it out.` : null;
}

export const PERSON = '(?:person|people|employees|engineers|developers|designers|reviewers|analysts|scientists|colleagues|staff)';
const EACH = '(?:a|per|each|every)';
const SHORT_FORM = { seconds: '(?:s|secs?)', minutes: '(?:m|mins?)', hours: '(?:h|hrs?)', requests: '(?:req/s|rps|r/s)', queries: '(?:qps|q/s)' };
const OTHER_LANGUAGE = /[^\x00-\x7f\p{P}\p{S}\p{Z}]|(?<!\p{L})(?:und|mit|auf|von|der|das|eine|pour|avec|des|les|une|dans|para|los|las|del|dos|das|voor|het|een|della|och|pro (?:jahr|monat|woche|tag|stunde|minute|sekunde))(?!\p{L})/iu;
const ENGLISH = /\b(?:the|and|of|for|with|to|that|from)\b/i;
/** Whether a line of their history is in another language than English. */
export const isForeign = (line) => OTHER_LANGUAGE.test(line) && !ENGLISH.test(line);
/** Those lines. "Betreute 12.000 Kunden" shows no sign of its own, so among others that do, it is one of them. @param {string[]} lines */
export const foreignLines = (lines) => { const many = lines.filter(isForeign).length > 1; return lines.filter((line) => (many ? !ENGLISH.test(line) : isForeign(line))); };
/** "900.000" and "1,4" there are 900,000 and 1.4 here, and "0,912" is no thousand. */
export const digitsOnly = (text) => text.replace(/(?<=(?<![\d.,])[1-9]\d{0,2}(?:[.,\u00a0\u202f ]\d{3})*)[.,\u00a0\u202f ](?=\d{3}(?!\d))/g, '').replace(/(?<=\d),(?=\d)/g, '.');
/** The fact check cannot read the word beside a number in another language ("900.000 Verträge" for "900,000 contracts"), so the number decides, and every line of such a page goes to them to check. */
const abroad = (claim, own) => {
  const [, n] = digitsOnly(claim).match(/^(\d+(?:\.\d+)?) \p{L}+$/u) ?? [];
  return Boolean(n) && foreignLines(own.split('\n')).some((line) => new RegExp(`(?<![\\d.])${n.replace('.', '\\.')}(?!\\.?\\d)`).test(digitsOnly(line)));
};

/**
 * The fact check compares the words around a number, so it doubts ones that are right: "20 people" for "20-person team", "14 a month" for "from 14 to 3 a month", "95 minutes" for "5 minutes against 95" or "95 min",
 * "45 requests" for "45 req/s", "84%" for "71 percent of the time, now it is 84", "25 kg a day" for "40 kg a day, now 25 kg", "15 tickets" for "200 tickets a week, after this 15",
 * and "12 people" in "12 languages that help people".
 */
export function sameCount(claim, text, own) {
  if (abroad(claim, own)) return true;
  const [, share] = claim.match(/^(\d[\d.]*) ?(?:%|per ?cent)$/i) ?? [];
  if (share) return new RegExp(`\\d ?(?:%|per ?cent\\b)[^\\n.;]{0,60}(?<![\\d.,])${share.replaceAll('.', '\\.')}(?![\\d.,]*\\d| ?[%\\p{L}])`, 'iu').test(own);
  const [, n, unit, thing, period, counted] = claim.match(/^(\d(?:[\d,.]*\d)?)(?: (people|seconds|minutes|hours|days|weeks|months)|(?: (\p{L}+))? (?:a|per|each|every) (day|week|month|year)| (\p{L}+))$/u) ?? [];
  if (!n) return false;
  const number = `(?<![\\d.,])${n.replaceAll('.', '\\.')}\\+?`;
  const next = unit && text.match(new RegExp(`${number}[ -](\\p{L}+)`, 'iu'))?.[1];
  const said = [
    thing && `\\d ${thing} ${EACH} ${period}\\b[^\\n]{0,60}(?:\\bnow\\b|\\bafter\\b|\\bto\\b|->|→)[^\\n]{0,30}${number} ${thing}\\b`,
    counted && `\\d ${counted}\\b[^\\n.;]{0,60}(?:\\bnow\\b|\\bafter\\b|->|→)[^\\n.;]{0,30}${number}(?=[,;.)]|\\s*(?:\\n|$))`,
    period && !thing && `${number} (?:[\\w-]+ )?(?:to [\\d.,]+ (?:[\\w-]+ )?)?${EACH} ${period}\\b`,
    // "One of three engineers" is "with two other engineers", and "our team of 5 uses it" counts the team.
    // "All 9 microservices … coded 3 of the 9" counts services twice, and "incidents came down from 11 to 0" counted 11 of them.
    counted && `${number} (?:micro)${counted}\\b`,
    counted && `(?<![\\d.,])(\\d+) (?:[\\w-]+ )?(?:micro)?${counted}\\b[^\\n]{0,240}${number} of (?:the|those|these) \\1\\b`,
    counted && `\\b${counted}\\b[^\\n.;,]{0,30}\\bfrom ${number} (?=(?:in|to|a|per)\\b)`,
    counted && Number(n) > 1 && `\\b${Number(n) - 1} other (?:[\\w-]+ )?${counted}\\b`,
    counted && new RegExp(`\\bteam of ${number} ${counted}\\b`, 'i').test(text) && `\\bteam of ${number}(?![\\d.,]*\\d)`,
    next && next.toLowerCase() !== unit && `${number}[ -]${next}\\b`,
    unit === 'people' && `${number}[ -](?:[\\w-]+ )?${PERSON}\\b|\\b(?:team|group) of ${number}(?![\\d.,]*\\d)`,
    unit && unit !== 'people' && `\\b${unit} (?:against|versus|vs\\.?|instead of|down from) ${number}(?![\\d.,%]*\\d)|\\bfrom ${number} to [\\d.,]+ ${unit}\\b`,
  ];
  // As it is written: "30 sec" is a time, and "30 SEC reports" is none.
  const short = SHORT_FORM[unit ?? counted];
  return Boolean(short && new RegExp(`${number} ?${short}\\b`).test(own)) || said.some((way) => way && new RegExp(way, 'i').test(own));
}

export function bannedPhrase(text, phrases) {
  const written = flat(fullWords(text));
  const bad = phrases.map((phrase) => ({ phrase, at: written.indexOf(flat(fullWords(phrase))) })).filter(({ at }) => at >= 0);
  if (!bad.length) return null;
  return bad.map(({ phrase, at }) => `"${phrase}" must never appear, and you wrote "${written.slice(Math.max(0, at - 30), at + 40)}".`).join(' ') + ' Remove each one and anything that depends on it.';
}

/** "NodeJS" and "Node JS" are Node.js. */
const words = (text) => flat(text).replace(/\bnode ?js\b/g, 'node.js').match(/[\p{L}\p{N}]+(?:[.'%][\p{L}\p{N}]+)*/gu) ?? [];
const runsOf = (text, size) => { const all = words(fullWords(text)); return all.slice(size - 1).map((_, i) => all.slice(i, i + size).join(' ')); };

/** Eight words in a row that already stand in one of the texts in `used`. An address is the same wherever it stands. */
export function repeatedRun(text, used, size = 8) {
  const said = (all) => String(all).replace(/https?:\/\/\S+/g, ' ');
  const before = new Set(used.flatMap((other) => runsOf(said(other), size)));
  const found = [];
  let last = -2;
  runsOf(said(text), size).forEach((run, i) => {
    if (!before.has(run)) return;
    if (i === last + 1) found.push(`${found.pop()} ${run.split(' ').at(-1)}`);
    else found.push(run);
    last = i;
  });
  return found.length ? `these words are already in something else they sent: ${found.map((run) => `"${run}"`).join(', ')}. Say each in new words, or say something else.` : null;
}

const NEVER_SAID = [
  /\bI(?:'ve| have)?(?: \w+)? (?:read|saw|noticed|came across|come across|watched|followed|been following|listened to) (?:your|about|that|how|the)\b(?! (?:\w+ )?(?:job|role|opening|position|offer|contract|terms|draft|right|correctly)\b)/i,
  /\b(?:after )?(?:reading|seeing|watching|following) (?:your|about your)\b/i,
  /\b(?:caught|got|grabbed|held) my (?:eye|attention)\b|\b(?:stood out to|struck|drew|pulled|stuck with|stayed with) me\b/i,
  // "That is why I wrote the checking tool as well" is about their work, and no reason for writing in.
  /\bwhy (?:I am|I) (?:writing|applying)\b|\bwhy I (?:wrote|applied)(?= (?:to you|to your|for|in|here|now|today)\b|[.,:;!?]|$)|\b(?:writing|applying) because of\b|\b(?:made|makes) me (?:want|apply|write)\b/i,
  /\b(?:post|paper|essay|blog|article|talk)\b[^.!?]{0,60}\bis (?:why|what|the reason)\b(?! I (?:have|am|was|did|do)\b)/i,
];

/** The research step found the employer's posts and papers. The person may never have seen them. @param {string} theirs what the person typed or wrote themselves @param {string} own their history, where "I saw that" is about their work and proves only the words that follow it there */
export function inventedMotive(text, theirs = '', own = '') {
  const [said, told, lived] = [text, theirs, own].map((all) => flat(fullWords(all)));
  const goesOn = (claim, at) => said.slice(at).split(' ').slice(0, claim.split(' ').length + 3).join(' ').replace(/[.,;:!?"]+$/, '');
  const bad = NEVER_SAID.flatMap((claim) => [...said.matchAll(new RegExp(claim, 'gi'))]).find(({ 0: claim, index }) => !told.includes(claim) && !lived.includes(goesOn(claim, index)))?.[0];
  return bad ? `"${bad}" says they read or felt something nobody told you about. State the fact about the company on its own.` : null;
}

/** Each way a job can end, in the words an employer would remember. */
const ENDINGS = [
  /\b(?:I|we)(?: was| were| got| have been| had been|['’]ve been) (?:\w+ )?let go\b|(?<=\w )let (?:me|us) go(?=\W*$|[.,;!]| (?:last|this|when|because|in (?:\d{4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*))\b)|\blaid (?:me |us )?off\b|\blay-?offs?\b|\bmade redundant\b|\bmy (?:last )?(?:job|role|position|team|department)(?: (?:at|with|in) [^.,;]{1,40}?)? (?:was|were|got|has been|had been) (?:(?!to\b)\w+ )?(?:cut|eliminated|closed|axed|dissolved|removed)\b|\b(?:reduction in force|workforce reduction)\b|\bmy (?:last )?(?:job|role|position)(?: (?:at|with) [^.,;]{1,40}?)? (?:ended|was lost|went) (?:in|with|during|after|through|to|because of|due to) (?:an? |the )?(?:[\w-]+ ){0,2}(?:restructur|reorgani[sz]|downsiz)\w*|\bbetriebsbedingt|\bmeine stelle\b[^.]*\b(?:gestrichen|weggefallen|entfallen|abgebaut|entfiel|fiel\b[^.]*\bweg)\b/i,
  /\bmy (?:[\w-]+ )?contract(?: (?:at|with|for) [^.,;]{1,40}?)? (?:has |had )?(?:just |now )?(?:ended(?! up)|ran out|expired|is over|came to an end|was not (?:renewed|extended))\b|\bmein (?:\w+ )?vertrag\b[^.]*\b(?:endete|ausgelaufen|lief\b[^.]*\baus)\b/i,
  /\bI (?:have |had )?(?:just )?(?:quit|resigned|handed in (?:my|the) (?:notice|resignation)|(?:decided|chose) to (?:leave|quit|resign))\b|\bich habe\b[^.]*\bgekündigt\b/i,
  /\bI (?:was|got|have been|had been) (?:\w+ )?(?:fired|sacked|dismissed|terminated)\b|\bmy employment (?:was|got|has been|had been) terminated\b|\b(?:mir|ich) wurde\b[^.]*\b(?:entlassen|gekündigt)/i,
];
/** This says that it was not their wish, and not how it came. */
const LOST = /\bI (?:have |had )?(?:just |recently )?lost my (?:last )?(?:job|role|position)\b/i;
/** "My job ended" is all that somebody has to say. How it ended is never worked out for them. @param {string} known all they told */
export function endedOtherwise(text, known) {
  const found = ENDINGS.map((way) => (way.test(known) ? null : text.match(way)?.[0])).find(Boolean) ?? ([LOST, ...ENDINGS].some((way) => way.test(known)) ? null : text.match(LOST)?.[0]);
  return found ? `"${found}" says how a job of theirs ended, and they did not tell you that. Say no more about it than they did, or leave it out.` : null;
}

const HE_OR_SHE = /\b(?:[Hh]e|[Ss]he|[Hh]im|[Hh]is|[Hh]ers?)(?:self)?\b/;
/** A first name does not say "he" or "she", and a wrong guess is in an email the engineer sends. */
export function guessedPronoun(text, given) {
  const [said] = String(text).match(HE_OR_SHE) ?? [];
  return said && !HE_OR_SHE.test(given) ? `"${said}" is a guess from a name. Use the name, or "they".` : null;
}

/** "Co-led" and "co-author" share the credit. An "AI co-scientist" is a tool, and "co-located" says where. */
export const CO_WORK = String.raw`\bco-(?!pilot|scientist|locat|ordinat|operat|op\b|occur|exist|process|routine)\w+`;
const SHARED = new RegExp(String.raw`\bjoint(?:ly)?\b|${CO_WORK}|\btogether with\b|\bwith (?:[\w-]+ ){0,4}(?:colleagues?|engineers?|scientists?|researchers?|students?|university|lab|institute)\b|\bas (?:a )?part of (?:an?|the|our) (?:[\w-]+ ){0,3}team\b`, 'i');
const ONE_OF = String.raw`\bone of (?:the )?\w+ (?:[\w-]+ )?(?:engineers|developers|people|colleagues)\b`;
// What the history says, and what a line made from it has to say too. "In a team of five" says it, and "ran a team" does not.
const CREDITS = [[SHARED, new RegExp(String.raw`${SHARED.source}|\b(?:in|on|with|within) (?:an?|the|our|my) (?:[\w-]+ ){0,3}team\b|${ONE_OF}`, 'i')], [/\b(?:[Cc]ontest|[Hh]ackathon|[Cc]ompetition|Challenge)\b/, /contest|hackathon|competition|challenge/i]];
// "Involved in migration of the billing system" is a part in it. "Migrated the billing system" is all of it.
const PART = /\b(?:involved|participated|took part|assisted|contributed) (?:in|to|with)\b|^(?:[-*]\s+)?(?:helped|assisted|supported)\b/i;
/** A line may open with a verb their own line has for this work: "Involved in the move to Go, wrote the scripts" makes "Wrote the scripts" true, and "by building" makes "Built" true. */
const ownVerb = (line, from) => {
  const [verb = ''] = flat(line).match(/\p{L}+/u) ?? [];
  const rest = flat(from).replace(PART, ' ');
  return words(rest).includes(verb) || new RegExp(`\\bby (?:\\p{L}+ly )?${stem(verb).slice(0, 4)}\\p{L}*ing\\b`, 'u').test(rest);
};
const telling = (text) => new Set(words(text).filter((word) => word.length > 3));
const OTHERS = '(?:teams?|engineers?|developers?|designers?|scientists?|analysts?|sres?|colleagues?|managers?|vendors?|agenc(?:y|ies)|contractors?|clients?|people|friends?|interns?)';
/** "It found 3,100 duplicates and the support team merged them": merging was the team's. A line that opens with that verb takes it, unless it says with whom. */
const theirsToDo = (line, from) => {
  const [verb = ''] = flat(line).match(/\p{L}+/u) ?? [];
  const [, others, who] = (verb.length > 3 && flat(from).match(new RegExp(`\\b((?:the |a |an |one |two |three |\\d+ )?(?:[\\p{L}-]+ )?(${OTHERS})) (?:\\p{L}+ly )?${verb}\\b`, 'u'))) || [];
  return others && !new RegExp(`\\b(?:with|and|alongside|together)\\b[^.;]{0,40}\\b${who}`, 'i').test(line) ? `${others} ${verb}` : null;
};

/** The first line that takes sole credit for shared work, what it leaves out, and the line it comes from. */
function takenCredit(lines, history, around) {
  const known = history.map((line) => ({ line, has: telling(line) }));
  for (const line of lines) {
    const mine = [...telling(line)];
    const share = ({ has }) => mine.filter((word) => has.has(word)).length / Math.max(1, mine.length);
    const from = known.reduce((best, one) => (share(one) > share(best) ? one : best), { line: '', has: new Set() });
    const credit = share(from) >= 0.5 && (CREDITS.map(([shared, said]) => !said.test(around ?? line) && from.line.match(shared)?.[0]).find(Boolean)
      || (!new RegExp(`\\b(?:help|assist|support|contribut|participat|involve|added to|t(?:ook|ake) part)|${ONE_OF}`, 'i').test(line) && !ownVerb(line, from.line) && from.line.match(PART)?.[0].replace(/^[-*]\s+/, ''))
      || theirsToDo(line, from.line));
    if (credit) return { line, credit, from: from.line };
  }
  return null;
}
const giveItBack = (taken) => taken && `"${taken.line}" leaves out "${taken.credit}", which its line in their history says. Put it back: "${taken.from.replace(/^[-*]\s+/, '')}"`;
/** How a line of a CV opens when it says what somebody was there for, and not what they did. */
const DUTY = /^\W*(?:was )?(?:responsible for|in charge of|worked on|helped with|involved in|tasked with)\b/i;
/** Why such a line of mine goes back, or null. A line that stands so in `theirs` was typed by them, and stays. Only the line itself is in quotes, because on the last try whatever is quoted leaves the page. @param {string[]} lines @param {string[]} theirs */
export function opensAsDuty(lines, theirs = []) {
  const line = lines.find((one) => DUTY.test(one.replace(/^\W*\*\*[^*]+\*\*\s*--?\s*/, '')) && !theirs.some((own) => flat(unlinked(own)).replace(/^- /, '') === flat(unlinked(one)).replace(/^- /, '')));
  return line ? `"${line.trim()}" opens with a duty and does not say what they did. Open it with the verb of their own part, such as Built, Ran, Fixed or Wrote, then say what it is and for whom. When their own words say that they were responsible for it and no more, Owned is right, and then all that they were responsible for. When others did it too, or they say only that they worked on it, Contributed to is right. A line without a number is fine: add none that they did not give.` : null;
}
/** A line that takes sole credit for shared work, or shows contest work as a result of the job. @param {string[]} history its lines @param {string | null} around the words beside it, which may give the credit */
export function droppedCredit(lines, history, around = null) {
  const taken = takenCredit(lines, history, around);
  return taken && `${giveItBack(taken)}${DUTY.test(taken.from) ? ' Do not open the line with that: Contributed to says the same.' : ''}`;
}

const LEADS = '(?:led|leads?|leading|managed|manages?|managing|headed|heads?|ran|runs?|running|supervised|directed)';
const LED = '(?:teams?|engineers?|developers?|testers?|designers?|scientists?|analysts?|people|reports|staff|interns?|juniors?|squads?|department|organi[sz]ation)';
/** "Led calls with 3 teams" and "led the tool that people use" lead nobody: a word such as "with" in between ends it. "The team's engineers" are people, and "the team's notes" are not. */
const WHOM = `\\s+(?:(?!(?:with|for|by|to|of|in|on|at|from|across|between|that|which|while|when|where|as|so)\\b)[\\p{L}\\d'’-]+\\s+){0,4}?(${LED})\\b(?!['’])`;
/** Who leads people, in a line of theirs: "ran the platform team", "tech lead of a team of 5", "the team I led". "Ran the import for the data team" leads nobody. */
const LED_PEOPLE = [`\\b${LEADS}${WHOM}`, `\\b(?:(?:team|tech|technical|engineering|squad) lead(?:er)?|(?:lead(?:er)?|head|manager) of|engineering manager)\\b[^.;]{0,40}\\b${LED}\\b`, `\\b${LED}\\b[^.;]{0,20}\\bI (?:\\p{L}+ )?${LEADS}\\b`].map((way) => new RegExp(way, 'iu'));
/** Leading the work is not leading people. "Led the ML teams" needs a line of theirs that says they led, managed or ran such people. @param {string[]} history its lines */
export function ledNobody(lines, history) {
  for (const line of lines) {
    const [, verb, whom] = line.match(new RegExp(`\\b(led|managed|headed|supervised|directed)${WHOM}`, 'iu')) ?? [];
    const known = whom && history.some((own) => LED_PEOPLE.some((way) => way.test(own)) && new RegExp(`\\b${whom.replace(/s$/i, '')}`, 'i').test(own));
    if (whom && !known) return `"${line}" says they ${verb.toLowerCase()} ${whom.toLowerCase()}, and no line of their history says so. Say what they led in the history's own words, or leave it out.`;
  }
  return null;
}

/** "The part I also moved" with its verb first, as a line of a CV has it: "moved The part ". */
const verbFirst = (sentence) => sentence.replace(/^(.*?)\bI\s+(?:(?:have|had|also|then|later|first|just|now|still|\p{L}+ly)\s+)*(.*)$/su, '$2 $1');
const NOW = { lead: 'led', manag: 'managed', head: 'headed', supervis: 'supervised', direct: 'directed', own: 'owned', maintain: 'maintained', runn: 'ran', build: 'built', rebuild: 'rebuilt', mov: 'moved', migrat: 'migrated', design: 'designed', redesign: 'redesigned', rewrit: 'rewrote' };
/** What they say they lead or run today is held to the same history: "am leading" and "lead" are "led". "I build payment services" says what they do for a living, and stays. */
const asDone = (line) => line.replace(/^(?:(?:am|was|been)\s+(?:(?:now|still|also|\p{L}+ly)\s+)*(?:responsible for\s+|in charge of\s+)?(\p{L}+)ing|(lead|manage|head|supervise|direct|own|maintain))\b/iu, (all, doing, does) => NOW[(doing ?? does).toLowerCase().replace(/e$/, '')] ?? all);
/** Words of theirs as lines of a CV have them: "I helped move billing" is "helped move billing". A sentence about "it" belongs to the work before it, or to `about`. */
const asLines = (told, about = '') => sentences(told.replace(/(?<=[^\n]{60})\n\s*(?=\p{Ll})/gu, ' ')) // a long line that goes on in small letters was only wrapped
  .map((sentence) => verbFirst(sentence.replace(/^\s*[-*•▪●]\s+/, '')))
  .reduce((all, line) => {
    if (!/^(?:[\p{L}\d]+ ){0,6}it\b/iu.test(line)) return [...all, line];
    const before = all.at(-1) ?? about;
    // The verb of the line before would say that they did all of it.
    return [...all.slice(0, -1), PART.test(line) || SHARED.test(line) ? `${line} ${before.replace(/^\W*\p{L}+/u, '')}` : `${all.at(-1) ?? ''} ${line}`.trim()];
  }, []);
/** The same check for lines made from what they told me in whole sentences, or from a CV in another form. @param {string} told @param {string} [about] the line of theirs they were asked about */
export const tookCredit = (lines, told, about) => droppedCredit(lines.map((line) => line.replace(/^(?:[-*]\s+)?\*\*[^*]+\*\*\s*(?:\([^)]*\)\s*)?[\s:–—-]*(?=\S)/, '')), asLines(told, about));

/** Verbs that take no credit, and "built it", which does not say what. */
const NO_CREDIT = /^(?:worked|joined|spent|learn(?:ed|t)|used|saw|watched|enjoyed|liked|loved|paired|shared|met|did not)\b|^\p{L}+ (?:it|this|that|them)\b/iu;
const NOT_ALONE = new RegExp(`\\b(?:we|together|alongside|part (?:of|in)|members? of|help (?:of|from)|(?:with|one of) (?:[\\w-]+ ){0,4}${OTHERS}|${OTHERS} and I)\\b`, 'i');
const NAME_AND_I = /\p{Lu}\p{L}+ and I\b/u;
/** Words two sentences can share without speaking of the same work. */
const ANY_WORK = 'one two three four five seven eight nine hundred thousand second minute hour days week month year team people';

/** "Moved", "wrote" and "rebuilt". */
const isDone = (verb) => isPast(verb) || Object.hasOwn(SAME_VERB, verb.replace(/^re/, ''));
/** "Involved in the audit, wrote the export for it" is two works, and only the first is shared. */
const worksIn = (line) => line.split(/;\s+/).flatMap((part) => (PART.test(part) ? part.replace(/,\s+(?:and\s+|then\s+)?(?=(\p{L}+)\s)/gu, (all, verb) => (isDone(verb.toLowerCase()) ? '\n' : all)).split('\n') : [part]));
/** A heading of theirs with one of these says they lead people, so no line has to. */
const LEADER = /^(?:#|\*\*).*\b(?:(?:engineering|development|software|qa|team) manager|(?:team|tech|technical|engineering) lead(?:er)?|head of|director of|vice president|vp|cto)\b/i;

/** Why a sentence takes more credit than their history gives, and the line of theirs that shares it, as it stands there. */
function claimOver(sentence, own, around) {
  // Without "At Kitebird," or "Last year" in front, and without what somebody or something else did.
  const said = verbFirst(fullWords(sentence).replace(/^(?:[^,]*,\s+|(?:last|this|in|at|during|since|before|after|over|as|for)\b[^,]*?\s)(?=I\b)/i, '')).replace(/\b(?:who|whose|which|where)\b.*$/is, '').trim();
  const line = /\bI\b/.test(sentence) ? asDone(said) : said;
  const [verb = ''] = flat(line).match(/^\p{L}+/u) ?? [];
  if (!isDone(verb)) return null;
  const theirs = historyLines(own).flatMap(sentences);
  const works = theirs.flatMap((whole) => worksIn(whole).map((part) => ({ whole, work: verbFirst(part) })));
  // The words that say what the work was. A letter has many others, and those are in every line.
  const shared = (other) => sharedWords(line, other, [verb, ANY_WORK]);
  const sameWork = works.filter(({ work }) => shared(work) >= Math.max(1, shared(line) / 2)).map(({ work }) => work).sort((a, b) => PART.test(a) - PART.test(b)); // as close to work of their own, it is that
  const alone = !NO_CREDIT.test(line) && !NOT_ALONE.test(sentence) && !NAME_AND_I.test(sentence);
  const taken = alone && takenCredit([line], sameWork, around);
  if (taken) return { why: giveItBack(taken), line: works.find(({ work }) => work === taken.from).whole };
  const why = !/\b(?:not|never)\b/i.test(line) && !theirs.some((one) => LEADER.test(one)) && ledNobody([line], [...theirs, ...works.map(({ work }) => work)]);
  return why ? { why, line: null } : null;
}
/** Why a sentence in the first person may take more credit than their history gives, by the two rules above, or null. It can be wrong, so it is for them to check or for one more try, and never a reason to refuse. `around`: its paragraph. */
export const tooMuchCredit = (sentence, own, around = sentence) => claimOver(sentence, own, around)?.why ?? null;
/** A line of theirs as they wrote it, without its bullet, its bold, and my words around what they told me. */
const asTheySaidIt = (line) => unlinked(line).replace(/^[-*#>\s]+/, '').replace(/^.*?Said by them[^:"]*:?\s*/, '').replaceAll('**', '').replace(/^["“]|["”]?[.!?]?["”]?$/g, '');
/**
 * The sentences of a letter, an answer or a message that may take too much credit, each with the line of theirs that says it otherwise, or alone when no line comes near it.
 * @param {string} own what we know of them @param {(text: string) => string} [asMine] turns a text that speaks to them into their own words
 */
export const overclaims = (text, own, asMine = String) => String(text).split(/\n\s*\n/).flatMap((part) => sentences(part).flatMap((one) => {
  const [claim, over] = [one.replace(/[.!?]+$/, ''), claimOver(asMine(one), own, asMine(part))];
  return !over ? [] : over.line ? [{ claim, line: asTheySaidIt(over.line) }] : [claim];
}));
/** What is said to them, as if they said it, for the checks on what is claimed about them. */
export const asThem = (text) => text.replace(/\byou are\b/gi, 'I am').replace(/\byour\b/gi, 'my').replace(/\byou\b/gi, 'I');

export const unlinked = (text) => String(text).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');

/** The lines and paragraphs of a history, each in one piece however it was wrapped. */
export const historyLines = (text) => String(text).split(/\n\s*\n|\n(?=\s*(?:[-*#>|]|\d+[.)]\s))/).map((line) => line.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);

/** A project, an award or a certificate is theirs when a line of their history begins with its name. A tool named inside a line is not. @param {string[]} own */
export function foreignName(names, own) {
  const starts = own.map((line) => flat(unlinked(line.replace(/^(?:[\s#>*-]|\d+[.)]\s)+/, ''))));
  const bad = names.filter((name) => { const said = flat(unlinked(name)); return !starts.some((line) => said && line.startsWith(said) && !/^[\p{L}\p{N}]/u.test(line.slice(said.length))); });
  return bad.length ? `${bad.map((name) => `"${unlinked(name)}"`).join(', and ')} is not a project, award or certificate in their history. Use one of theirs, under the name it has there.` : null;
}

const TOKEN = /[\p{L}\p{N}]+(?:[.'%][\p{L}\p{N}]+)*/gu;
export const MONTH = /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** The months of a CV that dates its jobs in figures: "10/2021" is October. */
const monthsIn = (own) => [...own.matchAll(/(?<![\d./])(\d{1,2})[/.](?:19|20)\d\d(?!\d)/g)].flatMap(([, n]) => MONTHS[n - 1] ?? []);
/** "February" is the "Feb" of their CV, "Node" the "Node.js", and the GDPR is called DSGVO on a German one. */
const isKnown = (known, word) => (word === 'gdpr' && known.has('dsgvo')) || [word, word.replace(/'?s$/, ''), `${word}s`, `${word}.js`].some((form) => known.has(form)) || (MONTH.test(word) && [...known].some((other) => MONTH.test(other) && other.slice(0, 3) === word.slice(0, 3)));

/** A headline gives ordinary words a capital too. Only a tool, or a name the post has, keeps its own. */
export function namesOnly(headline, post) {
  const asked = new Set(newNames(post, ''));
  return headline.replace(/(?<![\p{L}\d])\p{Lu}\p{Ll}+(?![\p{L}\d])/gu, (word) => (asked.has(word) || extractSkills(word).size ? word : word.toLowerCase()));
}

/** What a line of work is called, and the words that show that they were in it. Who built payouts for banks was in fintech, whatever their CV calls it. */
const TRADES = [
  [/\b(?:fin-?tech|financial technology)\b/gi, /\bpay(?:ments?|outs?)\b|\bbank|\blend(?:er|ing)|\bloans?\b|\bledgers?\b|\bbroker|\btrading\b|\bcredit cards?\b/i],
  [/\b(?:insurance|insur-?tech)\b/gi, /\binsur|\bunderwrit|\bpolicyholder/i],
  [/\bon[- ]call\b/gi, /\bon[- ]?call\b|\bpager|\bout[- ]of[- ]hours\b|\bnight alerts?\b/i],
  [/\bhealth-?(?:care|tech)\b/gi, /\bhospital|\bclinic|\bpatients?\b|\bnurs(?:es?|ing)\b|\bhealth-?(?:care|tech)\b|\bhealth (?:records?|data|insur\w*)|\b(?:public|digital|mental) health\b/i], // no "health checks" of a server
  [/\be-?commerce\b/gi, /\b(?:online|web) (?:shop|store)|\bcheckout\b|\bshopping (?:cart|basket)|\bretail|\be-?commerce\b/i],
  [/\bAI\b/g, /\bLLMs?\b|\blanguage models?\b|\bGPT\b|\b(?:machine|deep) learning\b|\bneural net|\bLangChain\b|\bLlamaIndex\b|\bPyTorch\b|\bTensorFlow\b/i], // whoever only used ChatGPT is not in it
];
/** Whether this is no more than the name of a line of work that their history shows. */
export const isTheirTrade = (item, own) => TRADES.some(([name, shows]) => !item.replace(name, '').trim() && shows.test(own));

/** What everyone who builds software is called, whatever their CV calls it. */
const TRADE = /^(?:engineer|developer|programmer)s?$/;

/** "React and node" is Node.js. A node of a cluster is none, so another word of the web has to stand in the line. */
const usesNode = (own) => historyLines(own).some((line) => /\bnode\.?js\b/i.test(line) || (/(?<!\b(?:no|not|never|without|(?:did|do|does|have|had)n['’]?t)\b[^,;.]{0,20})\bnode\b/i.test(line) && /\b(?:react|javascript|typescript|css|html|npm|express|angular|vue|jquery)\b/i.test(line)));
/** What a thing is, after its name: "search" in "hybrid search (BM25 + embeddings)". */
const SORT_OF = /^(?:search|retrieval|pipelines?|systems?|and|with)$/;
/** "Hybrid search (BM25 + embeddings)" is their "hybrid BM25 + embeddings": one line of theirs has all of it but the kind of thing it is. */
function inOneLine(value, own) {
  const [, name, parts] = value.match(/^([^()]+)\(([^()]+)\)$/) ?? [];
  const said = words(`${name} ${parts}`).filter((word) => !SORT_OF.test(word));
  return Boolean(name) && said.length > 1 && historyLines(own).some((line) => inHistory(said, line) && !/\b(?:no|not|never|without)\b|n['’]t\b/i.test(line));
}
/** Is this tool theirs in other letters? The engine's fact check compares them letter by letter. */
export const isTheirTool = ({ kind, value }, own) => kind === 'tool' && ((value === 'node.js' && usesNode(own)) || inOneLine(value, own));
/** Tools, employers and degrees are written with capitals. These are the ones a text has and their history does not. */
/** "São Paulo" is Sao Paulo, and "B.Tech" is BTech. */
const plainly = (word) => foldDiacritics(word).replaceAll('.', '');
export function newNames(line, own) {
  const named = words(own.replace(/[-/]/g, ' '));
  const theirs = [...named, ...named.map((word) => flat(placeName(word))), ...(usesNode(own) ? ['node.js'] : []), ...monthsIn(own)];
  const known = new Set([...theirs, ...theirs.map(plainly)]);
  // In small letters it is a word, and no name.
  const plain = TRADES.reduce((text, [name, shows]) => (shows.test(own) ? text.replace(name, (word) => word.toLowerCase()) : text), unlinked(line));
  const said = plain.replace(/\*\*/g, '').replace(/\b[A-Z]{1,3}\$(?=\d)/g, ' ').replace(/\s(?:--|—|–)\s/g, ' | ').replace(/[-/]/g, ' ').split(/(?<=[.:!?;|]["'”’]?)\s+/).flatMap((part) => (part.match(TOKEN) ?? [])
    .filter((word, i) => (i ? /^\p{L}/u.test(word) && /\p{Lu}/u.test(word) : /^\p{L}.*\p{Lu}/u.test(word))));  // the first word of a sentence has a capital anyway
  return [...new Set(said.filter((word) => !TRADE.test(flat(word)) && ![flat(word), plainly(flat(word)), flat(placeName(word))].some((form) => isKnown(known, form))))];
}

/** One their history never names was made up, or came from the post. "PostgreSQL" is their "Postgres". */
export function unknownName(lines, own) {
  const theirs = extractSkills(own);
  const bad = [...new Set(lines.flatMap((line) => newNames(line, own)))].filter((word) => ![...extractSkills(word)].some((skill) => theirs.has(skill)));
  return bad.length ? `their history never names ${bad.map((word) => `"${word}"`).join(', ')}. Use the history's own names, or leave it out.` : null;
}

const YEARS_SAID = /(?<![\d.])(\d+(?:\.\d+)?)(\+?)[ -](?:years?|yrs?)\b/gi;
const LEADING = new RegExp(`\\b${LEADS}\\b[^.;]{0,30}\\b${LED}\\b|\\b(?:people|team|engineering) (?:management|leadership|managers?|lead)\\b`, 'i');
/** What somebody can have years of: each tool a text names, and leading people. */
export const thingsIn = (text) => [...extractSkills(text), ...(LEADING.test(text) ? ['leading people'] : [])];
export const yearsIn = (said) => [...inDigits(said).matchAll(YEARS_SAID)].map(([, n]) => Number(n));
/** Whether for each of these things one sentence of theirs gives such a number of years with it. @param {(years: number) => boolean} fits */
export function yearsGiven(things, own, fits) {
  const told = historyLines(own).flatMap(sentences).filter((said) => yearsIn(said).some(fits)).map(thingsIn);
  return things.every((thing) => told.some((said) => said.includes(thing)));
}
const NEXT_CLAIM = /[,;:()—–]|\b(?:but|where|when|while|because|since|which)\b|\band (?:I|have|\p{L}+ed|built|led|ran|wrote|made|cut)\b/u;
/** "I have 5 years of experience with Kubernetes": five can be all their years, beside one line that names the tool. Whether nothing of theirs gives that time with it. */
function yearsUnproven(sentence, own) {
  const text = inDigits(sentence);
  return [...text.matchAll(YEARS_SAID)].some(({ 0: said, 1: n, 2: more, index }) => {
    const [before, after] = [text.slice(0, index), text.slice(index + said.length).split(NEXT_CLAIM)[0]];
    if (/^\W*(?:at|ago|later|old|before|after|in (?:all|total))\b/i.test(after)) return false;
    const things = thingsIn(`${/\bfor (?:[a-z]+ ){0,3}$/i.test(before) ? before : ''} ${after}`);
    return things.length > 0 && !yearsGiven(things, own, (years) => (more ? years >= Number(n) : years === Number(n)));
  });
}

export const straight = (text) => String(text).replace(/[“”„«»]/g, '"').replace(/[‘’]/g, "'");
const PASSAGE = /(?<![\p{L}\d])(["'])(?=\S)((?:\S+\s+){3,80}?\S+?)\1(?![\p{L}\d])/gu;
/** One to three words, such as the "settle" of a button, are no passage. Without their marks, the end of one is not taken for the start of the next. */
const withoutShort = (text) => straight(text).replace(/(?<![\p{L}\d])"(?=\S)([^\s"]+(?:\s+[^\s"]+){0,2})"(?![\p{L}\d])/gu, '$1');
/** The passages in quotes that nobody gave us. The name of a thing that stands in what we were given is none. */
export const madeUpQuotes = (text, known) => [...withoutShort(text).matchAll(PASSAGE)].map((match) => match[2]).filter((passage) => ![known, withoutShort(known)].some((given) => flat(given).includes(flat(passage).replace(/[.,!?]$/, ''))) && !copiedFrom(passage, known));
export const DAY = /^(?:mon|tues|wednes|thurs|fri|satur|sun)days?$/i;
const I_AM = /^(?:I(?:['’]\w+)?|LPA|CTC)$/; // "LPA" is a unit of pay

/** What stands in square brackets is for them to fill in, so it claims nothing. */
export const withoutGaps = (text) => String(text).replace(/\[[^\]\n]*\]/g, '[]');

/**
 * What no rule can settle in words about to go out under their name, for them to check: a tool, a name, a number in words, an hour or a site that we do not know of them, and a quote that nobody gave us.
 * @param {string} own what we know of them @param {string | null} [given] what the web and the post say. Without it every sentence is about them.
 */
export function toCheck(draft, own, given = null) {
  const text = withoutGaps(draft);
  const all = `${own}\n${given ?? ''}`;
  const [numbered, skills, seen, theirs] = [knownNumbers(own), extractSkills(own), flat(all), extractSkills(given ?? '')];
  const about = (given === null ? [text] : sentences(text).filter(speaksOfThem)).map((words) => words.replace(/\bat \p{L}+ in the (?:morning|afternoon|evening)\b|\bGit(?= (?:repo|repository|link)\b)/giu, ' ')); // a repo they send is no skill they claim
  const told = about.flatMap((sentence) => [
    ...[...extractSkills(sentence)].filter((skill) => !skills.has(skill) && !(theirs.has(skill) && wishesToLearn(sentence)) && !(skill === 'Node.js' && usesNode(own))),
    ...newNames(sentence, all).filter((word) => !I_AM.test(word) && !DAY.test(word) && !extractSkills(word).size),
    ...(inDigits(given === null ? sentence : partsOf(sentence).join(', ')).match(/\d[\d,.]*(?:%|\s+\p{L}+)?/gu) ?? []).filter((said) => !sentence.includes(said) && !/^1\b|^\d (?:thirds|quarters|fifths)$/.test(said) && !numbered.has(plainNumber(numbers(said)[0])) && !(/^\d+ months?$/.test(said) && new RegExp(`\\b${Number.parseInt(said, 10) * 30} days\\b`).test(own))), // "one of" counts nothing, a part is for `changeCheck`, and two months are 60 days
  ]);
  // "The ledger was down for four hours" has no "I" in it, and is about their work all the same.
  const inWords = given === null ? [] : sentences(text).filter((sentence) => !speaksOfThem(sentence) && !/\byour?s?\b/i.test(sentence)).flatMap((sentence) => (inDigits(sentence).match(/\d[\d,.]*\s+(?:times|seconds|minutes|hours|days|weeks|months|years)\b/gu) ?? []).filter((said) => !sentence.includes(said) && !knownNumbers(all).has(plainNumber(numbers(said)[0]))));
  return [...new Set([
    ...told, ...inWords, ...about.flatMap(sentences).filter((sentence) => yearsUnproven(sentence, own)).map((sentence) => plainPauses(sentence).replace(/[.!?]+$/, '')), ...(String(text).match(CLOCK) ?? []).filter((hour) => !seen.includes(flat(hour))), ...addresses(text, false).filter((site) => !seen.includes(bareLink(site))),
    ...madeUpQuotes(text, all),
  ])];
}

/** "The cutover was done by me" says that they did it. */
const SAME_VERB = { did: 'do', done: 'do', wrote: 'writ', written: 'writ', ran: 'run', took: 'tak', taken: 'tak', gave: 'giv', given: 'giv', drove: 'driv', driven: 'driv', grew: 'grow', grown: 'grow', began: 'begin', begun: 'begin', chose: 'choos', spoke: 'speak', oversaw: 'overse', undertook: 'undertak', sent: 'send', sold: 'sell', taught: 'teach', brought: 'bring' };
const stem = (word) => SAME_VERB[word] ?? word.replace(/(?:ing|ed|es|s|e)$/, '');
/** Whether every one of these words is in their history, in this form or another: "removed" is in "by removing a lock". */
export const inHistory = (some, own) => { const known = new Set(words(own).map(stem)); return some.every((word) => known.has(stem(flat(word)))); };

/** One letter more, less or other in a long word is a slip of theirs that I put right: "managment", "responsable". */
const isSlip = (one, other) => {
  if (Math.min(one.length, other.length) < 8 || Math.abs(one.length - other.length) > 1 || one[0] !== other[0] || /\d/.test(one + other)) return false;
  let at = 0;
  while (one[at] === other[at]) at += 1;
  return one.slice(at + (one.length >= other.length)) === other.slice(at + (other.length >= one.length));
};
const hasWord = (known, word) => known.has(word) || (word.length > 6 && [...known].some((one) => isSlip(word, one)));

/** "Root cause analysis (RCA)" is their "RCA", or their "root cause analysis": whichever of the two stands in `theirs`. */
const asTheyHaveIt = (text, theirs) => text.replace(/((?:[\p{L}-]+ ){1,6})\((\p{Lu}{2,6})\)/gu, (all, before, short) => {
  const long = before.trim().split(' ').slice(-short.length);
  if (long.map((word) => word[0].toUpperCase()).join('') !== short) return all;
  return `${before.trim().split(' ').slice(0, -short.length).join(' ')} ${new RegExp(`(?<![\\p{L}\\d])${short}(?![\\p{L}\\d])`, 'u').test(theirs) ? short : long.join(' ')}`;
});

/** The sentences that no single line of their history comes close to. A person has to look at these. @param {string[]} history its lines @param {number} least the fewest longer words a sentence needs to be judged */
export function newWording(lines, history, least = 3) {
  const known = history.map((line) => ({ line, has: telling(line) }));
  return lines.flatMap((line) => sentences(unlinked(line).replaceAll('**', ''))).filter((sentence) => {
    const mine = [...telling(sentence)];
    const near = ({ line, has }) => { const all = sentence.includes('(') ? [...telling(asTheyHaveIt(sentence, line))] : mine; return all.filter((word) => hasWord(has, word)).length / all.length >= 0.5; };
    return mine.length >= least && !known.some(near);
  });
}

// Words that carry a sentence and claim nothing by themselves.
export const CARRIES = new Set(`about across after again along also always among anything around back because been before being between both came change changed changes chose come contributed could covered decided does doing done during each else even ever every everything find first found from give goes going good have here including inside instead into just kept know last later learned less like looking made make many means more most much need never next nothing once only onto other over part rather really reason result results right same should since some something start started still such take tell than that their them then there these they thing things think this those thought through throughout today together told took toward towards under until upon used using very want wanted well went were what when where which while will with within without work worked working would your`.split(' '));
export const start = (word) => stem(word).slice(0, 5); // "compared", "comparing" and "comparison"
/** Whether a sentence claims more than the words behind it: `least` or more of its telling words, and at least half of them, are not there. */
export function saysMore(sentence, behind, least = 2) {
  const known = new Set(words(behind).map(start));
  const told = [...new Set(words(withoutGaps(sentence)).filter((word) => word.length > 3 && !CARRIES.has(word)).map(start))];
  const more = told.filter((word) => !known.has(word));
  return more.length >= least && more.length >= told.length / 2;
}
/** How many words that say something two lines share, whatever their endings. `but`: words not to count. */
export const sharedWords = (line, other, but = []) => {
  const told = (text) => new Set(words(text).filter((word) => word.length > 3 && !CARRIES.has(word)).map(start));
  const [mine, theirs, not] = [told(line), told(other), told(but.join(' '))];
  return [...mine].filter((word) => theirs.has(word) && !not.has(word)).length;
};
/** A history in the parts its headings and bold lines make: one job, or one project of a job. */
export const historyParts = (text) => String(text).split(/\n(?=#{1,6} |\*\*[^*\n]+\*\* *(?:\n|$))/);
/**
 * Whether one of these parts holds every number of a sentence and every word that says anything. Such a sentence only brings lines about the same work together, so there is nothing in it to check.
 * What follows a semicolon can come from another line, when that line is about the same thing: "Cut the error of the forecast to 15%; the planners use it every evening". It stands with the same job, or in what they told me since.
 */
export function inOnePart(sentence, parts) {
  // "Running on OpenShift" and "the rota that supports the hub" only tie two things together.
  const all = (text) => words(unlinked(text).replaceAll('**', '').replace(/\b(?:two|2) times\b/gi, 'twice').replace(/\b(?:running (?=on\b)|that supports?\b)/gi, ''));
  const holds = (text) => {
    const tellingIn = (said) => all(said).filter((word) => /\d/.test(word) || (word.length > 3 && !CARRIES.has(word) && !/^(?:cases?|times?|people|person|handles?)$/.test(word)));
    const told = tellingIn(text);
    // Their "run books" are runbooks.
    return (part) => { const theirs = all(part); const known = new Set([...theirs, ...theirs.slice(1).map((word, i) => theirs[i] + word).filter((word) => !/\d/.test(word))]); const starts = new Set([...known].map(start)); return (text.includes('(') ? tellingIn(asTheyHaveIt(text, part)) : told).every((word) => (/\d/.test(word) ? known.has(word) : starts.has(start(word)) || isKnown(known, word) || hasWord(known, word))); };
  };
  const [first, ...more] = sentence.split(/;\s+/);
  const same = more.length ? parts.filter(holds(first)) : [];
  const lines = same.length ? [...same, ...parts.filter((part) => part.startsWith('## What they told'))].flatMap((part) => part.split('\n')) : [];
  return parts.some(holds(sentence)) || (same.length > 0 && more.every((one) => lines.some((line) => sharedWords(first, line) > 1 && holds(one)(line))));
}
/** Whether these words stand in the source in this order, whatever the punctuation and the bold. */
export const standsIn = (quote, source) => ` ${words(source).join(' ')} `.includes(` ${words(quote).join(' ')} `);
const SCALE = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, mio: 1e6, million: 1e6, millions: 1e6, millionen: 1e6, b: 1e9, bn: 1e9, mrd: 1e9, billion: 1e9, billions: 1e9, milliarden: 1e9, lakh: 1e5, lakhs: 1e5, crore: 1e7, crores: 1e7 };
const FIGURE = new RegExp(`(?<![\\p{L}\\d.,])(\\d(?:[\\d.,]*\\d)?)(?:\\s?(${Object.keys(SCALE).join('|')})\\b)?`, 'giu');
/** Each figure written one way: "$40M" is "$40 million", and "1200" is "1,200". */
const inOneWay = (text) => String(text).replace(FIGURE, (_, n, scale) => (scale ? String(Math.round(Number(plainNumber(n)) * SCALE[scale.toLowerCase()])) : plainNumber(n)));
/** Whether a quote was copied from the source. Words may be left out where it says "...", and a figure may be written another way. */
export function copiedFrom(quote, source) {
  const parts = quote.split(/\[?(?:\.{3}|…)\]?/).filter((part) => words(part).length);
  return parts.length > 0 && parts.every((part) => standsIn(part, source) || standsIn(inOneWay(part), inOneWay(source)) || flat(source).includes(flat(part))); // Japanese has no spaces between words
}
/** Whether a sentence says what they did: "I built", "we had", "I will show how I built". Not "I would build", and not "the README will say how I built". */
export const saysTheyDid = (sentence) => [...sentence.replace(/(?<!\b(?:I|[Ww]e) )(\bwill\b.*?\b(?:how|what|why|where)) I\b/g, '$1 it').matchAll(/\b(?:I|[Ww]e)\s+((?:\p{L}+\s+){0,2}\p{L}+)/gu)].some(([, next]) => { const all = next.toLowerCase().split(/\s+/); return all.some(isDone) && !all.some((word) => /^(?:would|will|could|should|might|may|can|do)$/.test(word)); });

/** Punctuation is code's job: a dash used as a pause becomes a comma. Ranges such as 2022–2024 stay. */
export const plainPauses = (text) => String(text).replace(/(?<=\d)\s+–\s+(?=[₹$€£]?\d|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{4}|[Pp]resent\b)/g, '–').replace(/\s+[—–]\s+|—/g, ', ');

/** An answer with its words written in full, and the short forms that only its writer can settle. A field copied word for word from what they were given stays (a quote, a choice on a form, a name), and so does one named in `exact`. */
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
export const saysNothing = (text) => typeof text === 'string' && /[[\]{}]|null|undefined/i.test(text) && !/[\p{L}\p{N}\p{S}]/u.test(text.replace(/"\$null"\s*:\s*true/g, '').replace(/(["'])[^"']*\1\s*:/g, '').replace(/\b(?:null|none|undefined)\b/gi, ''));
const NO_WORD = /^[^\p{L}\p{N}\p{S}]*(?:(?:none|n\/a)[^\p{L}\p{N}\p{S}]*)?$/iu;
const mayBeNull = ({ type = [], anyOf = [] }) => type.includes('null') || anyOf.some((one) => one.type === 'null');
const isEmpty = (value) => value === null || value === '' || (typeof value === 'object' && Object.values(value).every(isEmpty));

/**
 * An answer without those shapes: null where the schema allows it, no row at all in a list, and otherwise no words. "None" and "-" are nothing only where null is allowed, because on a form they can be the answer.
 * What `exact` names is left alone, because in code [] is a value.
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

/** What somebody else wrote, between marks that nothing inside it can close. */
export const within = (mark, text) => `<${mark}>\n${unmarked(mark, text)}\n</${mark}>`;

/** Nothing in it that a person can read. */
export const isBlank = (text) => !/\p{L}/u.test(text ?? '');
/** A text longer than it was asked to be. @param {number} most */
export const tooWordy = (text, most, what = 'message') => { const { length } = String(text).trim().split(/\s+/); return length > most && `the ${what} is ${length} words. Cut it to ${most - 20} or fewer.`; };
/** Every problem at once, so one retry can fix them all. */
export const problems = (...found) => [...new Set(found.filter(Boolean))].join(' Also: ') || null;

const PAY_WORDS = /\b(?:pay|paid|salary|c?ctc|compensation|remuneration|per annum|earn(?:s|ing|ings)?|floor|minimum|in-hand|bottom line|walk[- ]away|lowest|would (?:not |never )?(?:take|accept|(?:move|work) for)|schmerzgrenze|\w*gehalt|gehalts(?:vorstellung|wunsch|erwartung|untergrenze)\w*|salaires?|sal[aá]rios?)\b/i;
/** "My salary is 62,000 of the 75,000 in my band" is pay, and "at a minimum 28 of the 40 teams" is not. */
const PAY_IS = /\b(?:salary|c?ctc|compensation|remuneration|earn(?:s|ing)?|my pay|\w*gehalt)\b[^.;:\n\d]{0,25}$/i;
const MAYBE_PAY = /\b(?:base|fixed|offer|package|accept)\b/i; // enough beside a whole figure such as 31,00,000

// "Never go below 62k for any job" has no word for pay. It is a limit when nothing that is counted follows: "at least 62,000 users" is not one.
const NOT_UNDER = /(?:\b(?:never|nothing|(?<!\bdoes )not|cannot|no|nie|niemals|nichts?|kein\w*)|(?<!\bdoes)n['’]t)(?: (?:to|go|going|move|sign|work|take|accept|settle|consider|want|look|at|for|any|anything|anyone|ever|jobs?|roles?|offers?|gehen?|arbeiten?|annehmen|nehmen|für|etwas|stellen?|angebote?))* (?:below|under|less than|lower than|unter|weniger als)\s+$/i;
const AT_LEAST = /(?:(?:^|\n)[\s*>•-]*|[.!?]\s+|["“]|\bI(?:['’]d| would| will| do)? (?:want|need|expect|like|ask for) |\b(?:ich (?:will|brauche|möchte|erwarte)|(?:will|brauche|möchte|erwarte) ich) )(?:at least|no less than|mindestens|wenigstens)\s+$/i;
const LIMIT_ENDS = /^(?:\s*(?:$|[\n.,;:!?)"”–—]|- )| (?:gross|net|brutto|netto|fixed|fix|base|please|bitte|(?:a|per|pro|im) (?:year|annum|jahr)|p\.? ?a|if|unless|whatever|no matter|egal|gehen|arbeiten|annehmen|wechseln|anfangen|unterschreiben|(?:for|für) (?:(?:an?|any|every|the|this|new|remote|jede[nrs]?|eine[nr]?|diese[nr]?) )*(?:jobs?|roles?|positions?|offers?|company|stelle|rolle|firma|angebot))\b)/i;
const isLimit = (before, after) => ((NOT_UNDER.test(before) || AT_LEAST.test(before)) && (LIMIT_ENDS.test(after) || /^ in \p{Lu}[\p{L}-]+(?: \p{Lu}[\p{L}-]+)*(?:$|[\n.,;:!?)"”])/u.test(after)))
  || (/\b(?:below|under|unter|für weniger als)\s+$/i.test(before) && /^(?: (?:gross|brutto|netto))? (?:I (?:say no|walk away|decline|turn (?:it |them )?down)\b|(?:gehe?|mache?|arbeite|nehme|komme|unterschreibe|wechs(?:el|le|ele)|würde|werde|will|möchte|kann) ich\b[^.\n]*\b(?:nichts?|nie|kein\w*)\b|lehne ich\b[^.\n]*\bab\b)/i.test(after));
/** "Never below 62" is a limit, and "The score was not below 62" is not. */
const LIMIT_ALONE = /(?:^|[\n.!?"“])\W*(?:never|not|nothing|nie|nicht)\b[^.!?\n]*$/i;
const A_MONTH = '(?:jan|feb|mar|mär|apr|ma[iy]|jun|jul|aug|sep|o[ck]t|nov|de[cz])[a-zä]*\\.?';
/** "31 March", "March 31" and "45 LPA, 30 days": a day and a notice, also in an answer about pay. */
const isTime = (before, after) => new RegExp(`\\b${A_MONTH}\\s+$`, 'i').test(before) || new RegExp(`^(?:st|nd|rd|th|\\.)?\\s+(?:(?:of\\s+)?${A_MONTH}|(?:days?|weeks?|months?|years?|tagen?|wochen|monaten?|jahren?)\\b)`, 'i').test(after);
/** Is this line of their notes what they said to a question about pay? */
const askedPay = (line) => aboutPay(line.match(/Asked "([^"\n]+)"/)?.[1] ?? '');

/** Words that count nothing, in front of a figure or behind it. "I would be comfortable at 36" has no others, and "I brought the open faults down to 36" has. */
const SMALL = new Set(`i am was were be been is are at on in to for from of the a an my me mine this that what where now right currently presently present current today moment last first job role place company employer they have had has get getting got make making made earn earning earned draw drawing drew paid pay pays payslip w-2 says give gives bring bringing take taking accept need want would could can cannot will not never no nothing anything something less more than below under above over north least most minimum lowest very low as bottom floor fixed base basic bonus variable pension total comp cctc ctc compensation salary package only just even still around about roughly exactly go going gone come went up down start sign join move moved leave settle live happy fine ok okay comfortable flexible yes say consider clear do with by raise hike and or but if so then also hope looking it must all please works work upwards range jump since hike took sitting joined open manage offers somewhere enough acceptable drop dropped wage pays
  ich bin war habe hatte verdiene verdiente bekomme bekam liege liegt bei auf für ab unter über mit von mein meine meinem aktuell aktuelles derzeit derzeitiges zurzeit momentan jetzt jetziges heute zuletzt gehalt mindestens wenigstens nicht nie weniger mehr als nur auch brauche nehme akzeptiere würde wäre wären könnte sollten sollte minimum untergrenze schmerzgrenze das die der im ist sind es sein gehe komme wechsle dabei zufrieden tausend brutto netto bisher mir reichen reicht genügen`.split(/\s+/));
const BEHIND = /^(?:\s*(?:$|[^\p{L}\p{N}\s]))|^\s+(?:now|right|today|currently|at|and|und|or|oder|but|plus|if|as|is|ist|was|are|would|should|will|wäre|sollten|has|to|for|in|im|on|I|ich|before|after|when|while|fixed|basic|base|gross|net|brutto|netto|all|total|minimum|looking|works?|upwards|wechsle|gehe|nehme|komme|bekomme|reichen|tausend|(?:a|per) (?:year|annum|month))(?![\p{L}\p{N}])/iu;
/** "I make 28 now" and "36 and above": a figure alone, with nothing that it counts. "We are at 28 now", "I am 36" and "from 28 to 4" are no pay. */
function standsAlone(before, said, after) {
  const front = before.split(/[.!?;:,\n]\s+|\n/).at(-1);
  const behind = after.split(/[.!?\n]/)[0];
  if (BEHIND.test(after) && /\b(?:wages?|comp|hike|package|pa(?:ys?|id) me|(?:my|an?|their|the) offer)\b/i.test(front)) return true;
  if (!BEHIND.test(after) || !(front.match(/[\p{L}\d][\p{L}\d'’-]*/gu) ?? []).every((word) => SMALL.has(word.toLowerCase().replace(/^i['’]\w+$/, 'i')))) return false;
  if (/\b(?:it|this|that) (?:is|was|went|came|takes?)\b|\bwork(?:ed|ing)? (?:with|on|for)\s*$|\b(?:I(?: am|['’]m| was| will be)|ich (?:bin|war))\s+$/i.test(front)) return false;
  if (/\bfrom\s+$/i.test(front) && (/ to |[-–]/.test(said) || /^ to \d/.test(after))) return /\b(?:hope|want|jump|hike|raise|looking)\b/i.test(front + behind);
  const rest = behind.match(/\p{L}+/gu) ?? [];
  return /\b(?:I|my|mine|me|ich|mein\w*|mir)\b/i.test(front) || (/\p{L}/u.test(front + behind) && rest.every((word) => SMALL.has(word.toLowerCase())));
}

/** Each figure in a text that stands alone, so that it can only be pay. @param {string} text */
export const aloneIn = (text) => moneyIn(inDigits(text)).filter(({ at, said }) => standsAlone(inDigits(text).slice(0, at), said, inDigits(text).slice(at + said.length)));

/** What a CV counts, behind the figure: "42 lakh daily active users" says how many, and in India a lakh alone is money. */
const NO_KIND = 'a|an|the|of|in|on|at|to|for|from|by|per|as|with|and|or|plus|but|so|if|when|while|because|than|is|are|was|were|be|i|we|my|our|your|their|this|that|base|basic|fixed|gross|net|ctc|salary|pay|rupees?|total|only|annually|yearly|monthly|minimum';
const COUNTED = new RegExp(`^(?:\\s+(?!(?:${NO_KIND})\\b)[a-z][a-z-]*){0,2}\\s+(?:users?|customers?|clients?|people|members?|subscribers?|visitors?|viewers?|readers?|players?|students?|patients?|farmers?|drivers?|riders?|sellers?|merchants?|borrowers?|policyholders?|employees|households?|accounts?|rows?|records?|requests?|queries|events?|messages?|emails?|calls?|orders?|transactions?|payments?|claims?|invoices?|documents?|pages?|views?|images?|photos?|videos?|files?|products?|listings?|tickets?|deliveries|shipments?|parcels?|rides?|trips?|bookings?|downloads?|installs?|sessions?|devices?|lines|questions?|answers?|reviews?|searches|clicks?|impressions?|vehicles?|policies|loans?|leads?|hits)\\b`, 'i');
/** "Even 130k is OK if it is remote", "41,00,000 or I stay where I am": a figure this large can only be pay there. */
const SETTLES = /\bI (?:would|could|can|will|need|stay|left|leave)\b|\b(?:is|be) (?:ok|okay|fine|enough)\b|\bworks for me\b|\bnot\b.*\bless than\b/i;
/** Each amount in a text that can be somebody's pay, with where it stands and all it could mean (`could`). `from`: a figure of this size or more is pay whatever stands beside it. */
function payMentions(text, from = Infinity) {
  const all = String(text);
  return moneyIn(all).filter(({ at, said, low, currency, sign }) => {
    const [before, after] = [all.slice(Math.max(0, at - 80), at), all.slice(at + said.length, at + said.length + 80)];
    if (!sign && COUNTED.test(after)) return false;
    const near = before.slice(-40) + after.slice(0, 25);
    // "120K records" is not pay. A lakh, a crore, a currency sign or a word about pay makes it pay.
    return currency || standsAlone(before, said, after) || (PAY_WORDS.test(near) && (PAY_IS.test(before) || !/^ (?:of (?:the|these|those|our|my)|ms)\b/.test(after))) || /^\W*fixed\b/i.test(after) || (low >= 100_000 && MAYBE_PAY.test(near)) || ((low >= 1000 || LIMIT_ALONE.test(before)) && isLimit(before, after))
      || (low >= 10_000 && BEHIND.test(after) && SETTLES.test(`${before.split(/[.!?\n]/).at(-1)}#${after.split(/[.!?\n]/)[0]}`))
      || ((low >= from || askedPay(all.slice(all.lastIndexOf('\n', at) + 1, at))) && !(low < 100 && isTime(before, after)));
  });
}

const hasPrivate = (text, amounts, from) => [text, inDigits(text)].some((form) => payMentions(form, from).some(({ could }) => could.some((n) => amounts.includes(n))));

/** The same text without the pay an employer must never read. A sentence that spells the figure out goes whole. */
export function hidePay(text, amounts) {
  const parts = payMentions(text).filter(({ could }) => could.some((n) => amounts.includes(n)));
  const shown = parts.reduceRight((left, { at: start, said }) => `${left.slice(0, start).replace(/ $/, '')} [private] ${left.slice(start + said.length).replace(/^ +/, '')}`, String(text));
  return shown.split(/(?=\n)/).flatMap((line) => {
    const from = askedPay(line) ? 0 : undefined;
    return line.split(/(?<=[.!?])(?= )/).map((sentence) => (hasPrivate(sentence, amounts, from) ? `${sentence.match(/^\s*/)[0]}[private]` : sentence));
  }).join('');
}

/** A figure for their pay that is under the one they ask this company for, unless the company named it. Under half of it is another thing, such as a joining bonus. @param {{ words: string, low: number, currency: string } | null} asks from `payToAsk` */
export function asksLess(text, asks, theirs) {
  const amounts = amountsIn(theirs);
  const less = asks && moneyIn(text).find((one) => !one.bare && (one.currency ?? asks.currency) === asks.currency && one.high < asks.low && one.high > asks.low / 2 && !backed(one, amounts));
  return less ? `it names ${less.said}, and the figure they ask this company for is ${asks.words}. Name that one, or none.` : null;
}

/** Pay in a text that must name none but what stands in `allowed`. */
export function otherPay(text, allowed) {
  const amounts = amountsIn(allowed);
  const other = moneyIn(text).find((one) => !one.bare && !backed(one, amounts));
  return other ? `it names ${other.said}. The only pay it may name is what the company said, or what the engineer asks this company for.` : null;
}

/** @param {number[]} amounts from `privatePay` @param {number} [from] 0 for the answer to a question about pay, where every figure is pay, also a bare "62" */
export function leakedPay(text, amounts, from) {
  const [form, one] = [text, inDigits(text)].map((said) => [String(said), payMentions(said, from).find(({ could }) => could.some((n) => amounts.includes(n)))]).find(([, found]) => found) ?? [];
  // With the words around it: a number that only looks like pay, such as a floor, is found on the next try and not on the last. The marks are not the ones of a claim, which a CV drops to go on: with their pay in it no CV is kept.
  const near = one && `${form.slice(0, one.at).split(/[.!?"]\s|["\n]/).at(-1).split(' ').slice(-6).join(' ')}${one.said}${form.slice(one.at + one.said.length).split(/[.!?"](?:\s|$)|["\n]/)[0].split(' ').slice(0, 4).join(' ')}`;
  return one ? `it reveals a private pay figure in “${near.trim()}”. Name only the pay they ask for in their negotiation script.` : null;
}
