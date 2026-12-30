/** When a job ends within a year. A post can read like a job that stays and say this in one line near its end, so it takes something from the score, unless they said that such a job is fine for them. */
import { inDigits, isNew, longDate } from '../web/src/lib/you/start.mjs';
import { sentences } from './grounding.mjs';
import { experienceOf, profileSections, readProfile } from './person.mjs';

const A_YEAR = 12;
const DAY = 86_400_000;
const IN_MONTHS = { day: 12 / 365, week: 12 / 52, month: 1, quarter: 3, year: 12 };
/** "26 weeks", "6 to 12 months", "for a year". Not the notice, the probation or the years of work it asks for, nor "at least 12 months" and "6+ months", which name no end. */
const LENGTH = /(?<!\b(?:notice|probation|trial|within|every|experience|least|minimum|min|more than|mindestens)\b[^.;,]{0,15})(?:\b(\d+)(?: ?(?:-|–|to|or|bis) ?(\d+))?|(?<=\b(?:for|of|lasts?|about) )an?)[\s-]*(?:\(\d+\)\s*)?(day|week|month|quarter|year)s?\b(?!\+| or (?:more|longer)|['’]?[^.;,(]{0,12}\b(?:notice|probation|trial|experience)\b)/gi;
const NO_END = /\blong[- ]term\b|\bopen[- ]ended\b|\bindefinite|\bunbefristet/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const LAST_DAY = new RegExp(String.raw`(?:\b(?:until|till|through|to|by|ends?|ending|bis|endet)|[-–])(?: on| in| at| zum| am)?(?: the)?( end of)? (?:(\d{1,2})(?:st|nd|rd|th)?(?: of)? )?(${MONTHS.join('|')})[a-z]*\.?(?: (\d{1,2})(?:st|nd|rd|th)?(?!\d))?,?(?: (20\d\d))?\b`, 'gi');
const GERMAN = ['ein', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf'];
/** Each unit as posts shorten it or say it in German. */
const UNITS = { day: 'tagen?', week: 'wks?|wochen?', month: 'mos?|mths?|monat(?:en?|s)?', year: 'yrs?|jahr(?:en?|es)?' };

/** The words with every number, unit and date as plain English has them: "1 yr" is 1 year, "sechs Monate" 6 months and "31.03.2027" 31 mar 2027. */
const plainly = (words) => Object.entries(UNITS).reduce((text, [unit, others]) => text.replace(new RegExp(String.raw`(\d[\s-]*(?:\(\d+\)\s*)?)(?:${others})\b`, 'gi'), `$1${unit}s`), inDigits(words)
  .replace(new RegExp(String.raw`\b(${GERMAN.join('|')})(?:e[mnrs]?)? (?=tag|woche|monat|jahr)`, 'gi'), (_, n) => `${GERMAN.indexOf(n.toLowerCase()) + 1} `)
  .replace(/(\d)\. (?=(?:jan|feb|mär|apr|mai|jun|jul|aug|sep|okt|nov|dez))/gi, '$1 ').replace(/\bmärz\b/gi, 'mar').replace(/\bmai\b/gi, 'may').replace(/\bokt(?:ober|\b)/gi, 'oct').replace(/\bdez(?:ember|\b)/gi, 'dec').replace(/\bende (?=[a-z]{3,9} 20\d\d\b)/gi, 'end of ')
  .replace(/\bQ([1-4])[ /-]*(?=20\d\d\b)/gi, (_, quarter) => `${MONTHS[quarter * 3 - 1]} `)
  .replace(/\bhalf[- ](?:an? )?year\b|\bhalbe[ns]? jahr\b/gi, '6 months')
  .replace(/\bend of (?:the year )?(?=20\d\d\b)/gi, 'end of december ')
  .replace(/\b(20\d\d)-(\d\d)-(\d\d)\b/g, '$3.$2.$1')
  // shortcut: 06/07/2027 counts as 6 July. Ask for the country of the job when a post from the United States gets it wrong.
  .replace(/\b(\d{1,2})[./](\d{1,2})[./](20\d\d)\b/g, (_, a, b, year) => { const [day, month] = b > 12 ? [b, a] : [a, b]; return `${day} ${MONTHS[month - 1]} ${year}`; }));

const iso = (date) => date.toISOString().slice(0, 10);
/** Every length and every last day in these words: the months it comes to, `least` when it is "6 to 12 months", and the same for a sentence that begins with "It ends". `from`: the day it is counted from. */
function lengthsIn(words, from) {
  const text = plainly(words);
  const lengths = [...text.matchAll(LENGTH)].map(([, least, most, name]) => {
    const [n, unit] = [Number(most ?? least ?? 1), name.toLowerCase()];
    return { months: n * IN_MONTHS[unit], least: Number(least ?? 1) * IN_MONTHS[unit], ends: `after ${most ? `${least} to ` : ''}${n} ${unit}${n === 1 ? '' : 's'}` };
  });
  const days = [...text.matchAll(LAST_DAY)].map(([, atEnd, before, name, after, inYear]) => {
    const [month, day] = [MONTHS.indexOf(name.toLowerCase()), Number(before ?? after ?? 0)];
    const last = (year) => new Date(Date.UTC(year, day ? month : month + 1, day)); // without a day, the last one of that month
    const year = Number(inYear ?? from.getUTCFullYear() + (last(from.getUTCFullYear()) < from ? 1 : 0));
    const [months, on] = [(last(year) - from) / DAY / (365 / A_YEAR), longDate(iso(last(year)))];
    return { months, least: months, ends: day ? `on ${on}` : `${atEnd ? 'at the end of' : 'in'} ${on.replace(/^\d+ /, '')}` };
  });
  return [...days, ...lengths];
}
/**
 * How long a job runs, only when the months that the reader counted and the words it quotes agree, one more or less. Words alone can be about something else, such as "4 weeks of paid vacation", and months alone can be a guess.
 * @param {{ quote: string, months: number | null }} contract @param {string | number} [at] the day it was read
 */
export function runsFor({ quote, months }, at = Date.now()) {
  if (!months || NO_END.test(quote)) return null;
  const off = ({ months: most, least }) => Math.min(Math.abs(most - months), Math.abs(least - months));
  const [nearest] = lengthsIn(quote, new Date(at)).sort((a, b) => Math.round(off(a)) - Math.round(off(b))); // of two that agree the day comes first, because it says more
  return nearest && off(nearest) <= 1 ? nearest : null;
}

/** Work that ends by its nature, which is what somebody at the start looks for. */
const FIRST_STEP = /\b(?:intern(?:ship)?s?|trainee(?:ship)?s?|apprentic\w+|working student|werkstudent\w*|co-?op|(?:graduate|training|rotation) (?:program(?:me)?|scheme))\b/i;
/** @param {{ contract?: { kind: string, quote: string, months: number | null } | null } | null} read @param {{ title?: string, at?: string, them: { takes: boolean, years: number | null, doctorate?: number | null } }} about @returns {string | null} "after 26 weeks", "on 30 September 2027" */
export function endsSoon(read, { title = '', at, them }) {
  const { kind, quote, months } = read?.contract ?? {};
  if (!kind || kind === 'permanent' || them.takes || (isNew(them) && (kind === 'internship' || FIRST_STEP.test(`${title} ${quote}`)))) return null;
  const found = runsFor({ quote, months }, at);
  return found && Math.round(found.months) <= A_YEAR ? found.ends : null;
}

/** A contract as a kind of work, and not one that somebody reads, tests or signs: nothing but these words may follow it. */
const CONTRACT = String.raw`contract(?:s|ing)?(?: (?:work|jobs?|roles?|positions?))?(?=$|[^\w\s-]|-to-hire\b| (?:to hire|or|and|too|also|as well|if|for|with|but|is|are|would)\b)`;
const FINE = '(?:fine|ok(?:ay)?|comfortable)';
const BEFORE = String.raw`(?: (?:an?|any|some|both|also|short|full[- ]time|permanent|and|or|\d+[- ]months?))*`;
/** The few ways to say it that leave no doubt. */
const TAKES = new RegExp([
  String.raw`\bopen to${BEFORE} ${CONTRACT}`, String.raw`\b${FINE} with${BEFORE} ${CONTRACT}`,
  String.raw`(?:^|[,;:"(]|\b(?:an?|any|and|or|but|yes|even|also|short))\W*${CONTRACT} (?:(?:is|are|would be) )?(?:also |just |perfectly |totally )?${FINE}\b`,
  String.raw`\b(?:full[- ]time|permanent)(?: (?:work|jobs?|roles?))? or (?:an? )?${CONTRACT}`, String.raw`(?:^|\W)contract or (?:full[- ]time|permanent)\b`,
  String.raw`\bonly (?:(?:want|take|do|accept|consider|look for) )?${CONTRACT}`, String.raw`\bC2C\b(?! (?:market|commerce|platform|product|app|compan|business))`,
].join('|'), 'i');
/** One of these makes it doubtful, and then it was not said: 0.5 too little is a smaller mistake than a job that ends, first in their list. */
const DOUBTFUL = /\b(?:no|not|never|nor|without|refus\w*|hard|avoid\w*|only if|unless|at least|others|whether|only permanent|permanent only)\b|n['’]t\b/i;
/** Did they say that a job which ends is fine for them? Why they leave and what they rule out can name a contract too, and say nothing of the kind. Neither does the name of a role, which stands in a table. */
function takesContracts(root) {
  const said = profileSections(undefined, root).split(/^(?=## )/m).filter((part) => !/^## (?:Your Exit Narrative|Dealbreakers|Claims To Keep Out)/.test(part)).join('\n').replace(/^\s*\|.*$/gm, '')
    .replace(/Asked "([^"\n]*)"[^"\n]*"([^"\n]*)"/g, (_, question, answer) => (saysYes(question, answer) ? 'A contract is fine.' : answer));
  return sentences(said.replace(/\n/g, '\n\n')).some((one) => TAKES.test(one) && !DOUBTFUL.test(one));
}
/** A plain yes to a question of mine whether they would take a contract. */
const saysYes = (question, answer) => /^(?:would|could|can|will|is|are|do)\b.*\bcontracts?\b/i.test(question) && !/\b(?:leave out|rule out|mind|stop)\b|\bless (?!than)/i.test(question) && !DOUBTFUL.test(question)
  && /^\W*(?:yes|ok(?:ay)?|yep|sure|that(?: is|['’]s) fine)\b/i.test(answer) && !DOUBTFUL.test(answer) && !/\b(?:but|if|permanent)\b/i.test(answer);
/** What of them decides whether a job that ends is a worse one. */
export const forContracts = (root) => ({ ...experienceOf(readProfile(root)), takes: takesContracts(root) });

/** The other half of the same trap: the name on the post is not who employs them. "Paid through our partner Northbeam Payroll", "on the payroll of a staffing firm". */
const PAID_BY_ANOTHER = /\b(?:paid|employed|hired|engaged|contracted|(?:on|under) the payroll)\b[^.;\n]{0,40}\b(?:through|by|via|with|of)\b[^.;\n]{0,30}\b(?:partner|agency|vendor|contractor|staffing|third[- ]party|payroll (?:company|provider|firm)|employer of record)\b|\bthird[- ]party payroll\b/i;
const SAYS_SO = /\b(?:payroll|employ(?:s|ed|er)?|partner|agency|vendor|staffing|third[- ]party|(?:another|other|different) (?:company|firm)|pays? you|paid (?:by|through|via))\b/i;
/** What is missing from a reading whose post says that another company would employ them, in words that Claude can act on, or null. */
export function unsaidEmployer({ top_worry, dealbreakers }, post) {
  const says = sentences(post).flatMap((one) => one.split('\n')).find((one) => PAID_BY_ANOTHER.test(one));
  return says && ![top_worry, ...dealbreakers.map(({ what }) => what)].some((text) => SAYS_SO.test(text)) ? `the post says that another company would employ or pay them: "${says.trim().slice(0, 200)}". That belongs in \`top_worry\`, together with what else stands there.` : null;
}
