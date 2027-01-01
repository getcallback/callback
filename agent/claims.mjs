/**
 * One set of checks for every text that goes out under their name, and for the lines of a CV. What code knows to be wrong goes back to whoever wrote it (`untrue`).
 * What only the person can settle is shown to them beside the text (`toSettle`). A rule that cannot tell shows and does not refuse.
 */
import { extractSkills } from '../engine/skill-extract.mjs';
import { inDigits, moneyIn } from '../web/src/lib/money.mjs';
import { longDate } from '../web/src/lib/you/start.mjs';
import { changeCheck, givesChanges } from './figures.mjs';
import { fullWords } from './full-words.mjs';
import { yearsOn } from './grow.mjs';
import { borrowedNumber, DAY, endedOtherwise, flat, foreignLines, historyLines, historyParts, inventedLink, inventedMotive, inventedNumber, knownNumbers, leakedPay, madeUpQuotes, MONTH, nameIn, newNames, numbers, overclaims, partsOf, plainNumber, plainPauses, problems, saysMore, saysTheyDid, sentences, sharedWords, speaksOfThem, standsIn, start, straight, thingsIn, toCheck, unlinked, withoutGaps } from './grounding.mjs';
import { approvedCv, isBreak, monthsWorked, yearsOfExperience } from './person.mjs';
import { betterSpoken } from './spoken.mjs';

/** Each degree with the ways to write it that claim it, and the ways a history may have it. "180 ms" and "MS Office" are none. */
const DEGREES = [
  ['a doctorate', String.raw`ph\.?\s?d|doctorate|dphil`, [/\bph\.?\s?d\b|\bdoctora|\bd\.?phil\b|\bdr\.[- ]?(?:ing|rer|phil|med)\b/i]],
  ['an MBA', 'mba', [/\bmba\b|\bbusiness administration\b/i]],
  ["a master's degree", String.raw`m\.?\s?(?:tech|sc|eng|ed|phil)|master'?s`, [/\bmaster(?:'?s\b| of\b| in\b| degree)|\bmba\b|\bm\.?\s?(?:tech|sc|eng|ed|phil|res|ca)\b|\bdiplom(?!as?\b)|\bmagist/i, /\bM\.?[SA]\b(?! (?:Office|SQL|Excel|Word|Teams|Access|Project|Azure|Windows))/]],
  ["a bachelor's degree", String.raw`b\.?\s?(?:tech|sc|eng|ed)|bachelor'?s`, [/\bbachelor|\bb\.?\s?(?:tech|sc|eng|ed|com|ca|arch)\b/i, /\bB\.?[EAS]\b/]],
];
const names = (ways, text) => ways.some((way) => way.test(text));
/** The degree a headline or a sentence names that `education` does not have. */
export const unheldDegree = (said, education) => DEGREES.filter(([, , ways]) => !names(ways, education)).map(([, claimed]) => said.match(new RegExp(`\\b(?:${claimed})\\b`, 'i'))?.[0]).find(Boolean) ?? null;

/** Whether `said` names a degree and `own` has none of those it names: "a Bachelor's or a Master's" needs only one of them. */
export const noSuchDegree = (said, own) => { const named = DEGREES.filter(([, claimed]) => new RegExp(`\\b(?:${claimed})(?!\\w)`, 'i').test(said)); return named.length > 0 && !named.some(([, , ways]) => names(ways, own)); };

export const RANK = /\b(?:intern|junior|senior|staff|principal|lead|head|chief|director|vp|president|founder|founding|co-?founder|manager|architect|fellow|c[etp]o)\b/gi;
/** A job title a sentence can claim: "tech lead", "principal engineer", "head of data". */
const TITLE = /\b(?:(?:tech(?:nical)?|team) lead|(?:junior|senior|staff|principal|lead|chief|founding|distinguished)(?: [\p{L}/&-]+){0,2} (?:engineer|developer|scientist|analyst|designer|architect|researcher|manager)|(?:head|director|vp) of [\p{L}-]+|engineering manager|c[te]o)\b/giu;
export const titlesIn = (words) => flat(words).match(TITLE) ?? [];

const DENIED = /\b(?:no|not(?! only)|never|without|neither|nor|cannot|rather than|instead of)\b/i;
const HOLDS = '(?:hold|holds|holding|have|has|had|earned|completed|finished|got|did|doing|received|my|am|(?<!\\bwork(?:ed|ing)? )with)';
const SOMEBODY = '(?:students?|candidates?|colleagues?|researchers?|interns?|graduates?|holders?|engineers?|scientists?|friends?|managers?|mentors?|people|someone|teams?|levels?)';
const ONE_OF_THEM = '(?:engineer|developer|programmer|designer|scientist|analyst|tester|hire|employee)';
/** A paper that a company asks for: "my original degree certificate" claims no certificate of its own. */
const PAPER = '(?:degree|original|experience|relieving|birth|salary|tax)';
const COMPUTER_PART = '(?:tls|ssl|client|root|server|renew\\w*|rotat\\w*|expir\\w*)';
/** What nobody has unless a line of their history says so. `named`: there can be several, so another one than theirs is shown. `sure`: whether a history without it settles it. */
const HOLDINGS = [
  ...DEGREES.map(([what, claimed, ways]) => ({ what, ways, says: new RegExp(`(?:\\b${HOLDS} (?:(?!${SOMEBODY}\\b)[\\w'’.-]+ ){0,4}?|^\\W*)(?:${claimed})(?![\\w'’]*\\s+${SOMEBODY}\\b)(?!\\w)`, 'i'), sure: (own) => DEGREES.some(([, , some]) => names(some, own)) })), // a degree of another country can have a name I do not know
  { what: 'an award', named: true, ways: [/\b(?:awards?|awarded|prizes?|medals?|trophy|scholarship|hackathon|contest|competition|(?:1st|2nd|3rd|first|second|third) place|of the (?:year|month|quarter)|honou?rs?)\b/i],
    says: /\b(?:won|win|received|earned|given|awarded|voted)\b[^.;]{0,50}?\b(?:awards?|prizes?|medals?|trophy|scholarship|hackathon|contest|competition)\b|(?<!\b(?:your|their|its) )\baward[- ]winning\b|\b(?:engineer|developer|employee|manager|analyst|teacher|scientist|researcher) of the (?:year|month|quarter)\b|\b(?:first-class (?:degree|honours)|top of my class)\b/i },
  { what: 'a promotion', ways: [/\bpromot(?:ed|ion)\b/i], sure: () => true, says: /\bI (?:was|got|have been|had been|am being)(?: \p{L}+){0,2}? promoted\b|^\W*promoted (?:to|after|twice|within|early|from)\b(?! (?:production|staging|live))|\bmy (?:\p{L}+ )?promotion\b|\b(?:earned|received|got|won) an? (?:\p{L}+ )?promotion\b/iu },
  { what: 'a security clearance', ways: [/\bclearance\b|\b(?:sc|dv|security)[- ](?:cleared|vetted)\b/i], sure: () => true, says: /(?<!\b(?:eligible|apply|applying|need|willing|ready|get|through|pass)\b[^.;]{0,60})\b(?:security|sc|dv|nato|secret|government) (?:clearance|cleared|vetted)\b|\b(?:active|current|valid) clearance\b/i },
  { what: 'a certificate', named: true, ways: [new RegExp(`(?<!\\b${COMPUTER_PART} )\\bcertif|\\blicen[cs]ed\\b`, 'i')], sure: (_, said) => /certified/i.test(said),
    says: new RegExp(`\\b(?:am|was|been|as|became|got) (?:an? |now |also |fully )*(?:[\\p{L}\\d-]+ ){0,2}?certified\\b|^\\W*certified\\b|\\b(?:hold|holds|have|has|earned|passed|completed|got|received|my|with)\\b(?![^.;]{0,60}\\b${COMPUTER_PART}\\b)[^.;]{0,40}(?<!\\b${PAPER} )\\bcertificat(?:e|es|ion|ions)\\b`, 'iu') },
  { what: 'being the first or the only one', ways: [new RegExp(`\\b(?:first|only|sole|founding)\\b[^.;]{0,30}\\b${ONE_OF_THEM}\\b|\\bfounding\\b`, 'i')], says: new RegExp(`\\b(?:am|was|been|became|as) (?:the|their|its) (?:very )?(?:first|only|sole) (?:[\\p{L}-]+ ){0,2}?${ONE_OF_THEM}\\b`, 'iu') },
  { says: /\bI\b(?:(?!\byour\b)[^.;]){0,80}\b(published|founded|co-?founded|internships?|patents?|books?|conferences?|budgets?|startup)\b/i }, // what a history would say, had it happened
];
/** "Work with two PhD researchers" and "I do not have a master's degree" give them neither. */
const isTheirs = (line, ways) => ways.some((way) => { const at = line.match(way); return at && !DENIED.test(line.slice(0, at.index)) && !new RegExp(`^['’]?s?\\s+${SOMEBODY}\\b`, 'i').test(line.slice(at.index + at[0].length)); });
function holdings(part, known) {
  return HOLDINGS.map(({ what, says, named, sure = () => false, ways }) => {
    const said = part.match(says);
    if (!said || DENIED.test(part.slice(0, said.index + said[0].length)) || new RegExp(`\\b(?!(?<=\\b(?:my|our) )team)${SOMEBODY}\\s+$`, 'i').test(part.slice(0, said.index))) return false;
    const has = known.lines.filter((line) => isTheirs(line, ways ?? [new RegExp(`\\b${said.slice(1).find(Boolean).replace(/(?:ed|ships?|s)$/i, '')}(?:ed|er|ing|s|ships?)?\\b`, 'i')]));
    if (!has.length) return known.foreign || !sure(known.lines.join('\n'), said[0]) || `it speaks of ${what}, and no line of their history does. Leave it out`;
    return named && saysMore(part, has.join('\n')) && !has.some((line) => sharedWords(part, line, [what, says.source]) || [...extractSkills(part)].some((tool) => extractSkills(line).has(tool)));
  });
}

/** What people study, each with its other names. A software engineer can have a degree in physics, so a subject is held to what they studied, and not to every line. */
const SUBJECTS = [
  /\bcomput(?:er|ers|ing)\b|\bcse?\b|\binformati[ckq]|\binformation (?:tech|sys)|\bsoftware/i, /\belectr|\belektr|\be[ce]e\b|\btelecom|\bnachrichtentech/i, /\bmechan|\bmaschinenbau|\bmechatron|\bautomo/i, /\bcivil\b|\bbauing/i, /\bchemi/i,
  /\bphysi[ckq](?!al)/i, /\bmath|\bstatisti/i, /\becono|\bvolkswirt|\bvwl\b/i, /\bbusiness\b|\bbetriebswirt|\bbwl\b|\bcommerce\b|\bmanagement\b|\bfinance\b|\baccount|\bb\.?com\b|\b[mb]ba\b/i, /\bbio/i, /\bdesign/i, /\bphiloso/i,
  /\blinguist|\bliterature\b/i, /\bpsycholog/i, /\bmedicine\b|\bnursing\b|\bpharma/i, /\blaw\b|\bjura\b/i, /\bdata science\b|\bmachine learning\b|\bartificial intelligence\b/i,
];
const subjectsIn = (text) => SUBJECTS.filter((one) => one.test(text));
const A_DEGREE = String.raw`(?:degrees?|diploma|(?:bachelor|master)(?:'?s)?|[bm]\.?\s?(?:tech|sc|eng|com|ca)|[bm]\.\s?(?:ed|[aes])|b[as]|ma|mba|ph\.?\s?d|doctorate|graduate)(?![\w'’])`;
export const STUDIED = new RegExp(`\\b(?:${A_DEGREE}|graduat\\w+|studie[ds]|studying|university|college)`, 'i');
/** "A degree in physics", "a physics degree", "I studied physics". */
const IN_SUBJECT = new RegExp(`\\b${A_DEGREE} (?:degree )?(?:in|of) ((?:(?!(?:at|from|with|which|that|where|and I|but|to|for|on|in)\\b)[\\p{L}&-]+ ?){1,5})|\\b((?:[\\p{L}-]+ ){1,2})(?:degree|graduate)\\b(?! (?:in|of)\\b)|\\bI (?:have )?(?:studied|majored in) ((?:(?!(?:at|from|with|which|that|where|how|and I|but|to|for|on|in|the|an?)\\b)[\\p{L}&-]+ ?){1,4})`, 'iu');
/** What a subject can have in its name beside itself. "I studied design systems" names none. */
const WHOLE = /^(?:science|sciences|engineering|studies|technology|applied|administration|and|&)$/i;
/** A subject they never studied: wrong for sure when it is said of a degree, and each of theirs is in a subject I know. */
function otherSubject(part, { studied, lines, foreign }) {
  const [, of, before, alone] = part.match(IN_SUBJECT) ?? [];
  const said = (of ?? before ?? alone ?? '').trim();
  const claimed = subjectsIn(said);
  if (!claimed.length || DENIED.test(part) || /\b(?:institute|university|school|college|academy)\b/i.test(said) || (alone && !said.split(' ').every((word) => WHOLE.test(word) || subjectsIn(word).length))) return false;
  const theirs = [...studied, ...lines.filter((line) => STUDIED.test(line))];
  if (claimed.some((one) => theirs.some((line) => one.test(line)))) return false;
  return foreign || Boolean(alone) || !studied.length || !studied.every((one) => subjectsIn(one).length) || 'it names a subject that they did not study. Use the one in their history';
}
const FINISHED = new RegExp(`\\b(?:(graduated|graduating|graduation|class of|(?:finished|completed|earned|received|got) (?:(?!I\\b)[\\p{L}.'’-]+ ){0,4}?(?:${A_DEGREE}|studies|university|college))|(?:my|an?|have|hold) (?:[\\p{L}.'’-]+ ){0,3}?${A_DEGREE})(?:(?!\\bI\\b|\\b(?:\\p{L}{2,}ed|then|before|after|since|went|took|began|was|had|been|led|ran|built|wrote|made|came|left|taught|gave|thesis|project)\\b)[^.;]){0,60}?\\b((?:19|20)\\d\\d)\\b`, 'iu');
const yearsOf = (text) => [...text.matchAll(/\b((?:19|20)\d\d)(?:\s*[-–—/]\s*(\d\d)\b(?!\d))?/g)].flatMap(([, year, short]) => [Number(year), ...(short ? [Number(year.slice(0, 2) + short)] : [])]);
/** Another year for their degree than the one in their history. */
function otherYearOfStudy(part, { studied, lines, foreign }) {
  const [, finished, year] = part.match(FINISHED) ?? [];
  const named = DEGREES.filter(([, claimed]) => new RegExp(`\\b(?:${claimed})(?!\\w)`, 'i').test(part));
  // A bachelor from 2019 does not make it right that the master is from 2019 too.
  const isIt = (line) => !named.length || named.some(([, , ways]) => names(ways, line));
  if (!year || lines.some((line) => STUDIED.test(line) && yearsOf(line).includes(Number(year)) && !(finished && new RegExp(`${year}\\s*[-–—]`).test(line)) && (isIt(line) || !DEGREES.some(([, , ways]) => names(ways, line))))) return false;
  const kind = studied.filter(isIt);
  const spans = (kind.length ? kind : studied).map((one) => ({ years: yearsOf(one), open: /\b(?:present|now|today|current|expected|ongoing|heute)\b/i.test(one) })).filter(({ years }) => years.length);
  const fits = ({ years, open }) => { const [from, to] = [Math.min(...years), Math.max(...years)]; return (open && year >= from) || Number(year) === to || (!finished && year >= from && year <= to); };
  return !spans.some(fits) && (foreign || !spans.length || `it gives ${year} for their studies, and their history gives ${spans.map(({ years }) => Math.max(...years)).join(' and ')}. Use that`);
}

const CALLS_THEM = String.raw`(?:(?<!\bappl\w+ )\bas|\bi am|\bi was|\bi ha(?:ve|d) been|\bi became|\bmy (?:job )?(?:title|role|position) (?:is|was)|\bpromoted to|\btitle of)(?: (?:an?|the|our|now|currently|also))*`;
const LED_TEAM = /\b(?:led|lead|leading|manage[ds]?|managing|ran) (?:an?|the|our|my) (?:[\p{L}-]+ ){0,2}?(?:team|squad|group)\b/iu;
/** "I am a senior developer", from somebody who never was one. Who led people can be called a team lead. */
function titleAbove(part, { own, jobs, given, foreign, leads }) {
  // "Paired with the lead developer" names the title of somebody else.
  const theirs = own.replace(new RegExp(`\\b(?:with|(?<!promoted )to|by|under|from|for|between) (?:an?|the|our|my|one|two|three|\\d+) (?:\\p{L}+ )?(?:${TITLE.source})`, 'giu'), ' ');
  const held = [...titlesIn(theirs), ...jobs.map((job) => job.role)].join('\n');
  const [said, title] = [...flat(part).matchAll(new RegExp(`(?:${CALLS_THEM} ${given === null ? '|^\\W*' : ''})(${TITLE.source})(?!'|,? you\\b| (?:said|says|put|asked|told|wanted)\\b)`, 'giu'))]
    .find(([, name]) => !(leads && name === 'team lead') && !(name.match(RANK) ?? ['-']).every((rank) => /^(?:junior|intern)$/.test(rank) || nameIn(rank).test(held))) ?? [];
  // "My first role as a senior developer" is what they hope for.
  if (!title || /\b(?:would be|want|hope|next|grow|towards|ready|one day|first (?:job|role|time))\b/i.test(part)) return false;
  return foreign || (leads && /\blead\b/.test(title)) || said.startsWith('as') || `it calls them "${title}", and no job of theirs does. Use a title they have held`;
}

/** A company as a text names it: in full, or by its first word when that says enough. "Years in software" are none at Software AG, and "the" is no Lantern Group. */
const called = (company) => { const [first] = company.split(' '); return `(?:${nameIn(company).source}${first.length > 3 ? `|${nameIn(first).source}(?! \\p{Lu})` : ''})`; };
/** How long a job lasted, by its dates. A break counts only where they speak of time away. */
const lasted = (jobs) => yearsOn({ experience: jobs.map((job) => ({ ...job, role: '' })) });
export function isLength(years, cv, text) {
  const jobs = (cv?.experience ?? []).filter((job) => !isBreak(job) || /\b(?:off|break|away|out|home|leave)\b/i.test(text));
  // "Nine years as a nurse" can be two jobs, and "four years at university" is none. Neither is that much experience for this job.
  const others = new RegExp(`\\b${years}\\+? years?\\b[^.,;]{0,25}\\bexperience\\b`, 'i').test(inYears(text)) ? [] : [...jobs.map((_, i) => jobs.slice(i)), ...(cv?.education ?? []).map(({ year }) => [{ dates: year }])];
  return [...jobs.flatMap((job) => [[job], jobs.filter((other) => other.company === job.company)]), ...others].map(lasted).some((length) => length && years >= Math.floor(length) && years <= length + 1);
}
/** "2 years 3 months", from the dates of one job or of all of them. One month more or less is how somebody counts the month they began in. */
function byMonths(claim, text, root) {
  const [, years, months] = (/^\d+ months?$/.test(claim) && text.match(new RegExp(`\\b(\\d+) years?,? (?:and )?(${claim})\\b`))) || [];
  const jobs = years ? approvedCv(root)?.experience ?? [] : [];
  return [jobs, ...jobs.map((job) => [job])].some((some) => some.length > 0 && Math.abs(yearsOn({ experience: some }, monthsWorked) - years * 12 - Number.parseInt(months, 10)) <= 1);
}
/** "4 years", from somebody with more than that, or with a job or a degree of that length. */
export const byDates = (claim, text, root) => byMonths(claim, text, root) || /^\d+ years?$/.test(claim) && (Number.parseInt(claim, 10) <= yearsOfExperience(root) || isLength(Number.parseInt(claim, 10), approvedCv(root), text));
const YEARS = String.raw`(?<![\d.])(\d+(?:\.\d+)?)(\+?)[ -](?:years?|yrs?)\b(?! (?:old|ago|later|before)\b)`;
/** "A decade" is ten years, more or less. */
const inYears = (text) => inDigits(text).replace(/(?<!\bhalf )\b(?:an?|1) decade\b/gi, '10+ years').replace(/\b(\d) decades\b/gi, '$10 years');
/** "6 years" at a place comes from its dates, so no line of theirs has that number. */
const withoutTimes = (text, root) => [...new Set(text.match(/\b\d+ years?\b/g))].filter((time) => byDates(time, text, root)).reduce((left, time) => left.replace(new RegExp(`\\b${time}\\b`, 'g'), 'years'), text);
/** Longer in one job than its dates. A part of a year may be rounded up. */
const tooLong = (part, { jobs }) => [...new Set(jobs.map((job) => job.company).filter(Boolean))].map((company) => {
  const years = lasted(jobs.filter((job) => job.company === company));
  const [, before, , apart, at, on, away, after] = inYears(part).match(new RegExp(`${YEARS}((?:(?!\\b(?:and|experience|including|before|after)\\b)[^.,;]){0,30}?) (at|with|for|in) ${called(company)}|(?:\\b([Aa]t|[Ff]or|[Ww]ith|[Ii]n) )?${called(company)}([^.,;]{0,25}?) (?:for|over|in|during) (?:(?:the|my|about|almost|nearly|over|more|than|last|past|around|well) ){0,3}${YEARS}`, 'u')) ?? [];
  const said = Number(before ?? after);
  // "10 years of Java started at Tarn" is not ten years there.
  return years && said > years + 1 && ((apart ?? away).trim() || !/^(?:at|for)$/i.test(at ?? on) || `it gives ${said} years at ${company}, and the dates of that job come to ${years}. Use those`);
}).find(Boolean);
/** Years of experience that are not all their years, not the length of a job and no figure they gave, or more years than they have. "I spent 3 years on billing" can well be a part of them. */
function otherYears(part, { said, cv, root, foreign }) {
  const all = yearsOfExperience(root);
  if (all === null || !/\b(?:I|my)\b/i.test(part) || /\byour?\b|\bpost\b/i.test(part)) return false;
  const text = inYears(part);
  const bad = [...text.matchAll(new RegExp(`(\\b(?:more than|over|at least) )?${YEARS}`, 'gi'))].find(([, over, n, more]) => (n > all || /\bexperience\b|\byears? into\b/i.test(part)) && Number(n) !== all && !((over || more) && n <= all) && !isLength(Number(n), cv, part) && !new RegExp(`(?<![\\d.])${n.replace('.', '\\.')}\\+?[ -]years?\\b`, 'i').test(inDigits(said)));
  // The years they gave me can leave out the work before a change of trade.
  return bad && (foreign || bad[2] <= Math.max(all, lasted(cv?.experience ?? [])) + 1 || !/^[^.,;]{0,25}\bexperience\b/i.test(text.slice(bad.index + bad[0].length)) || `"${bad[0]}" is not a time they gave. ${all ? `They have ${all} years in all, so say that or leave` : 'They are new to the work, so leave'} the years out`);
}

const PEOPLE = /\b(?:teams?|groups?|squad|people|person|engineers?|developers?|colleagues?|classmates?|members|staff|department|us|reports|designers?|analysts?|scientists?|researchers?|teachers?|nurses?|students?|graduates?)\b/i;
const TEAM = /(?<!\b(?:your|their) (?:[\p{L}-]+ ){0,2})\b(?:team|squad) of (?:(?:about|around|up to|over|more than|nearly) )?(\d+)\b|\b(\d+)[- ](?:person|people|strong|engineer|developer)[ -](?:\p{L}+ )?(?:team|group|squad)\b/iu;
/** A team of a size that no line about people gives. "With two other engineers" makes three. */
function otherTeam(part, { lines }) {
  const said = inDigits(part).match(TEAM);
  const size = Number(said?.[1] ?? said?.[2] ?? 1);
  return size > 1 && !lines.filter((line) => PEOPLE.test(line)).flatMap((line) => numbers(inDigits(line)).map((n) => size - Number(plainNumber(n)))).some((more) => more === 0 || more === 1) && !/\b(?:like|best|prefer|enjoy|ideal\w*|would|want)\b/i.test(part);
}
const ALONE = /\bI (?!(?:\p{L}+ )?(?:learn|taught|stud))[^.;]{0,80}\b(?:alone|by myself|on my own|single-?handed(?:ly)?)\b/iu;
const READERS = '(?:people|persons?|students?|pupils?|teachers?|nurses?|graduates?|customers?|users?)';
/** Who only uses a thing made it with nobody: "600 students installed it", "used by 90 people", "an app for 40 nurses". */
const ONLY_USE = new RegExp(String.raw`\b${READERS} (?:\p{Ll}+ )?(?:(?:installed|downloaded|opened?|uses?|used|visited|read) (?:it|this|that|the (?:app|site|page|tool|website|service|system))|says? (?:if|when|what|that)|search(?:ed)? for)\b|\b(?:used|opened|installed|downloaded|visited|read) by (?:[\p{L}\d,.+]+ ){0,3}${READERS}\b|\b(?:app|site|page|tool|website|service|system) for (?:[\p{L}\d,.+]+ ){0,3}${READERS}\b|\b(?:shows|tells|lets) (?:\p{Ll}+ )?${READERS}\b|\bso (?:that )?(?:the |\d+ )?${READERS}\b|\b(?:whatsapp|telegram|chat) group\b`, 'giu');
/** Who made it with them, in a line on work that they say they made alone: "with a friend", "we were 3 people". A "student app" is no such word. */
const HELPED = new RegExp(String.raw`\b(?:with|and) (?:[\p{L}\d-]+ ){0,3}${PEOPLE.source}(?! (?:app|site|page|portal|tool)s?\b)|\b(?:we|our|teams?|squad|together|colleagues?|classmates?)\b`, 'iu');
const BY_ONE = /\b(?:alone|by myself|on my own|single-?handed(?:ly)?)\b/i;
/** "I wrote it alone", of work that a line of theirs shares with others. A sentence on another project is about that one, and where they say themselves that they made this one alone, only a sentence on it can say otherwise. */
function notAlone(part, { lines, projects, named }) {
  if (!ALONE.test(part)) return false;
  const namedIn = (text) => projects.filter((name) => nameIn(name).test(text));
  // An answer that names one project is about that one all through.
  const mine = namedIn(part).length || named.length !== 1 ? namedIn(part) : named;
  // Work at a job has no project name. The line of theirs that is nearest to it is about the same work, so what they did alone there they may say here.
  if (!mine.length) {
    const near = lines.map((line) => ({ line, shared: sharedWords(part.replace(BY_ONE, ' '), line) }));
    const most = Math.max(2, ...near.map(({ shared }) => shared));
    const same = near.filter(({ shared }) => shared === most);
    const withOthers = (line) => HELPED.test(line.replace(ONLY_USE, ' '));
    // "I built the page and improved the ranking alone" speaks of a second line too, and that work can be shared. A tool in both says nothing.
    const alsoIn = ({ line }) => withOthers(line) && sharedWords(part, line, [...same.map((one) => one.line), ...extractSkills(part)]) > 0;
    if (same.length && same.every(({ line }) => BY_ONE.test(line) && !withOthers(line)) && !near.some(alsoIn)) return false;
  }
  // What comes after "MessMate is a web app." is about MessMate until another one is named.
  const told = lines.flatMap((line) => { let about = []; return sentences(line).map((said) => { const here = namedIn(said); about = here.length ? here : about; return { line, said, about }; }); });
  const theirs = mine.length > 0 && mine.every((name) => told.some(({ said, about }) => about.includes(name) && BY_ONE.test(said)));
  const onThis = (about) => about.some((name) => mine.includes(name));
  return told.some(({ line, said, about }) => (theirs ? HELPED : PEOPLE).test(said.replace(ONLY_USE, ' ')) && (onThis(about) || ((!mine.length || (!theirs && !about.length)) && sharedWords(part, line) > 0)));
}

const LEARNS = /\b(?:beginner|basics?|(?:am|been|still|now|currently|started) learning|learning (?:now|it|at home)|new to|studying)\b|^\W*(?:learning|exploring)\b/i;
const STILL_NEW = /\b(?:learn\w*|beginner|basics?|study\w*|new to|at home|start(?:ed|ing)|evenings?|weekends?|spare time|side|course|tutorials?|yet|little)\b/i;
const EXPERT = /\b(?:experts?|expertise|advanced|proficien\w+|fluent|strong|deep|solid|extensive|years?|every day|daily|at work|in production|professional\w*)\b/i;
/** The tools they only learn, as their history says it: "Learning now: Rust", "Kubernetes (beginner)". One that another line has them work with is not among them. */
function onlyLearned(lines) {
  const [learned, used] = [new Set(), new Set()];
  for (const said of lines.flatMap(sentences)) {
    const whole = LEARNS.test(said) && /^\W*(?:learning|exploring)\b/i.test(said);
    for (const item of said.split(/[|;]|,(?![^(]*\))/)) for (const tool of extractSkills(item)) (whole || LEARNS.test(item) ? learned : used).add(tool);
  }
  return new Set([...learned].filter((tool) => !used.has(tool)));
}
/** In "with strong SQL I can pick up dbt" the strong one is another, so an expert is wrong for sure only beside one tool. */
function learnedAsKnown(part, { learned }) {
  const tools = [...extractSkills(part)];
  const [tool, expert] = [!STILL_NEW.test(part) && !DENIED.test(part) && tools.find((one) => learned.has(one)), EXPERT.test(part)];
  return tool && expert && tools.length === 1 ? `it speaks of ${tool} as something they know, and their history says that they are learning it. Say that, or leave it out` : Boolean(tool) && (expert || saysTheyDid(part) || /\b(?:I|we) (?:\p{L}+ly )?(?:know|use|run|work|have)\b/iu.test(part));
}
/** The skills a CV lists as known that their history has them only learning. */
export function plainSkills(skills, own) {
  const learned = onlyLearned(historyLines(own));
  const bad = skills.filter(({ category }) => !LEARNS.test(category)).flatMap(({ items }) => items.split('|')).filter((item) => !LEARNS.test(item) && [...extractSkills(item)].some((tool) => learned.has(tool))).map((item) => item.trim());
  return bad.length ? `their history says that they are still learning ${bad.map((item) => `"${item}"`).join(' and ')}. List it the way it stands there, such as “${bad[0]} (beginner)”, or leave it out.` : null;
}

/** "I worked with Product and Design" names no client, and neither do "German customers" and "my current CTC". */
const NO_CLIENT = /^(?:ctc|lpa|hr|english|german|french|spanish|italian|dutch|portuguese|polish|swedish|danish|norwegian|finnish|european|american|british|irish|indian|chinese|japanese|product|design|sales|marketing|finance|support|legal|operations|security|data|platform|engineering|research|customer|success|people|quality)$/i;
/** "I spoke with Sam at Harrowgate" says who they met, not who they worked for. So does "for you and Sam". */
const TALKED = /\b(?:spoke|spoken|speaking|talk\w*|met|meet\w*|chat\w*|calls?|conversations?|interview\w*|agreed|appl\w+|email\w*)\b (?:[\p{Ll}'-]+ ){0,4}?(?:with|for|at|by) (?:\p{Lu}[\p{L}.-]*,?(?: and| or)? ?)+/gu;
/** A client, an employer or a product that only the post or the research names, in words on what they did. A tool is for `toCheck`. */
function borrowedName(part, { said, given, to }) {
  if (!given || DENIED.test(part) || !(saysTheyDid(part) || /\bmy\b/i.test(part))) return false;
  const claim = part.replace(TALKED, ' ').replace(/\byou(?:,| and) \p{Lu}[\p{L}-]+/gu, ' ').replace(/\b(?:(?:what|as|like|where|that|which|how) (?:you|they)|your|their)\b.*$/i, '');
  // The first word of a sentence has a capital anyway, so in the post the name stands inside one.
  return newNames(`x ${claim}`, `${said}\n${to}`).some((word) => /^(?:\p{Lu}{2,}|\p{Lu}\p{L}{3,})$/u.test(word) && !DAY.test(word) && !MONTH.test(flat(word)) && !NO_CLIENT.test(word) && !extractSkills(word).size
    && new RegExp(`(?<=[\\p{Ll}\\d,] )${word}(?!\\p{L})`, 'u').test(given) && !new RegExp(`(?<!\\p{L})${word.toLowerCase()}(?!\\p{L})`, 'u').test(given));
}
const THINGS = '(?:app|product|site|website|service|platform|tool|api|software|sdk|library|game|store|shop)';
/** Having used what this employer makes, or having worked with it. Only they know that, and a letter of mine is no proof. */
function usedTheirs(part, { own, company }) {
  if (!company || nameIn(company).test(own) || DENIED.test(part)) return false;
  const it = nameIn(company.split(' ')[0]).test(own) ? nameIn(company).source : called(company);
  return new RegExp(`\\bI (?:have )?(?:\\p{L}+ly )?worked (?:with|for|at) ${it}|\\b(?:am|was|been|as|are) (?:[\\p{L}-]+ ){0,3}?(?:customer|user|fan|subscriber|client)s? of (?:[\\p{L}-]+ ){0,2}?(?:${it}|yours?\\b)|\\bI (?:\\p{L}+ ){0,3}?(?:use|used(?! to)|using|bought|ordered|subscribed to|rel(?:y|ied) on) (?:\\p{L}+ ){0,2}?(?:${it}|your (?:\\p{L}+ ){0,2}?${THINGS}\\b)|\\bI (?:\\p{L}+ ){0,2}?love your (?:\\p{L}+ ){0,2}?${THINGS}\\b(?!'| (?:team|blog|page|idea|docs))`, 'u').test(part);
}
const READ = /\b(?:I|we) (?:have )?(?:\p{L}+ly )?(?:read|saw|seen|noticed|understood|received|got|checked|found)\b/iu;
/** A number of somebody else's, said of what they did: in the letter of an offer, or in an email I answer. */
const borrowedFigure = (part, { said, given, root }) => given && saysTheyDid(part) && !READ.test(part) && Boolean(borrowedNumber(withoutTimes(part, root), said)) && !borrowedNumber(part, given);
const MANY = { dozens: 24, hundreds: 200, thousands: 2000, millions: 2e6 };
/** "Hundreds of banks", when no line of theirs counts that many. */
function manyMore(sentence, { lines, given, projects }) {
  const [, many, of] = sentence.match(/\b(dozens|hundreds|thousands|millions) of (?:\p{L}+ )?(\p{L}+)/iu) ?? [];
  return many && (given === null || speaksOfThem(sentence) || projects.some((name) => nameIn(name).test(sentence))) && !lines.some((line) => sharedWords(of, line) && numbers(inDigits(line)).some((n) => Number(plainNumber(n)) >= MANY[many.toLowerCase()]));
}
const NONE = /\b(?:with(?:out(?: (?:any|an?|one|a single))?| no| zero)|had (?:no|zero)|and (?:no|zero)|zero|0)\s+(?:\p{L}+\s+)?(downtime|outages?|incidents?|data loss|complaints?|bugs?|defects?|errors?|mistakes?)\b(?! (?:budgets?|messages?|handling|rates?|logs?|reports?|reviews?|channel|bars?))/iu;
/** "With no downtime", when nobody measured it. */
const nothingWrong = (part, { lines }) => { const [, what] = part.match(NONE) ?? []; return what && !lines.some((line) => new RegExp(`\\b(?:no|zero|without|0|never)\\b[^.;]{0,25}\\b${what}`, 'i').test(line)); };

const NOTICE = /\b(\d+)[ -](day|week|month)s?\b[^.;\d]{0,15}\bnotice\b|\bnotice\b[^.;\d]{0,30}\b(\d+) (day|week|month)s?\b/gi;
const noticesIn = (text) => [...inDigits(text).matchAll(NOTICE)].map(([, n, unit, other, its]) => (n ?? other) * { day: 1, week: 7, month: 30 }[(unit ?? its).toLowerCase()]);
/** Another notice period than the one they gave. "One month" has no number that stands out, and an employer plans with it. */
function otherNotice(part, { own }) {
  const [theirs, said] = [noticesIn(own), noticesIn(part)];
  return theirs.length > 0 && said.some((days) => !theirs.some((n) => Math.abs(n - days) <= n / 10)); // eight weeks are about two months
}

const RESULT = /\bsaved?s?\b[^.;]{0,45}?\b(money|costs?|a fortune|millions)\b|\b(?:won|wins?|brought|brings|grew|increased|raised|boosted|drove|generated|earned|improved|added|doubled|tripled|made|gained)\b[^.;]{0,45}?\b((?:revenue|profits?|turnover|sales)(?! (?:people|person|team|staff|reps?|calls?|force|floor|tools?|quotes?|data|reports?|page|orders?|charts?|dashboards?|figures|numbers|forecasts?)\b)|new (?:customers?|clients?|business))\b|\d[\d,.]* paying (\p{L}+)/iu;
/** Money or customers that their work brought. No I has to stand in it: "The API won new customers." */
function businessResult(sentence, { lines, company }) {
  const what = sentence.match(RESULT)?.slice(1).find(Boolean);
  if (!what || /\b(?:you|your|they|their|its)\b/i.test(sentence) || (company && new RegExp(called(company), 'u').test(sentence))) return false;
  return !lines.some((line) => (RESULT.test(line) || /\d/.test(line)) && flat(line).includes(/paying/i.test(sentence) ? 'paying' : flat(what)));
}

/** A figure said of one project of theirs that their history gives for something else. A small one or a year can be about anything. */
function movedFigure(sentence, { own, projects }) {
  const [here, ...more] = projects.filter((name) => nameIn(name).test(sentence));
  if (!here || more.length) return false;
  const about = [...historyLines(own), ...historyParts(own).filter((part) => nameIn(here).test(part.split('\n')[0]))].filter((line) => nameIn(here).test(line)).join('\n');
  return numbers(inDigits(sentence)).map(plainNumber).some((n) => n > 12 && !/^(?:19|20)\d\d$/.test(n) && !knownNumbers(about).has(n) && knownNumbers(own).has(n));
}
const TOOLS_USED = /\b(?:in|with|on|using) ((?:\p{Lu}[\p{L}\d+#.]*(?: \p{Lu}[\p{L}\d+#.]*)*(?:, and |, | and )?)+)/gu;
/** What says a tool without its name: an app in Flask is written in Python, and one on ECS runs on AWS. */
const SAYS = {
  Python: /\b(?:django|flask|fastapi|streamlit|pandas|numpy|scikit-learn|sklearn|pytorch|tensorflow|pyspark|airflow|pytest)\b/i, JavaScript: /\b(?:react|angular|vue|next\.?js|node\.?js|express|jest)\b/i, Java: /\b(?:spring|junit)\b/i, Ruby: /\brails\b/i, PHP: /\b(?:laravel|symfony)\b/i,
  SQL: /\b(?:postgres(?:ql)?|mysql|oracle|snowflake|bigquery|redshift|dbt)\b/i, AWS: /\b(?:s3|ec2|ecs|eks|rds|sqs|lambda|dynamodb|cloudwatch|redshift|sagemaker)\b/i,
};
/** "I wrote the route planner in Go", when they wrote it in Python and used Go at another job. A tool that stands with that work, or anywhere in that job, is theirs there. */
function movedTool(part, { lines, parts, projects, given }) {
  if (DENIED.test(part) || !(given === null || saysTheyDid(part))) return false;
  const tools = [...part.matchAll(TOOLS_USED)].flatMap(([, named]) => [...extractSkills(named)]);
  if (!tools.length) return false;
  const isOn = (line) => sharedWords(part, line, tools) > 1;
  const on = lines.filter(isOn);
  // Projects stand in one list, and each is a work of its own.
  const all = projects.map((name) => ({ name, at: nameIn(name) }));
  const ofProject = (line) => all.find(({ name, at }) => at.test(line.slice(0, name.length + 10)));
  const works = all.filter((one) => one.at.test(part) || on.some((line) => ofProject(line) === one));
  const about = [...on, ...lines.filter((line) => works.some(({ at }) => at.test(line))), ...parts.filter((one) => one.split('\n').some((line) => isOn(line) && !ofProject(line)))];
  // What they only told me of it names no job and no tool, so it cannot say that the tool belongs elsewhere.
  if (about.every((one) => /\bSaid by them on\b/.test(one) && !extractSkills(one).size)) return false;
  // "Next.js: I used it for the clinic board only" is about the tool, so one word of that work is enough.
  const ofTool = (line, tool) => extractSkills(line.match(/^[^:]+(?=: )/)?.[0] ?? '').has(tool) && sharedWords(part, line, tools) > 0;
  return about.length > 0 && tools.some((tool) => lines.some((line) => extractSkills(line).has(tool)) && !about.some((one) => extractSkills(one).has(tool) || SAYS[tool]?.test(one)) && !lines.some((line) => ofTool(line, tool)));
}

/** "I own a budget of €1.8 million" is said of now, and is as much a claim as "I had". */
const HAS_NOW = /\bI (?:(?:now|also|currently|still) )?(?:own|run|lead|manage|hold|handle|am responsible for)\b/;
export const saysOfWork = (sentence) => saysTheyDid(sentence) || HAS_NOW.test(sentence);
/** "Expected CTC: ₹20 lakh fixed" is what they ask for, and no amount of their work. That it is their own figure is for the rules about pay. */
const ASKS_FOR = /\b(?:expected|expecting|desired|asking|target)\b[^.;:\n]{0,20}\b(?:ctc|pay|salary|compensation|package)\b|\b(?:ctc|pay|salary|compensation|package) expect(?:ed|ations?)\b/i;
/** A change or an amount of their work that their history gives otherwise. In a sentence about the company it is the company's. `before`: the sentence in front, which says of what "it now takes 4 hours" is. */
function otherChange(sentence, { given, changes, theirs, company }, before) {
  const mine = given === null ? '' : partsOf(sentence).join(', ');
  if (!mine || ASKS_FOR.test(mine) || (!saysOfWork(mine) && /\b(?:I|you|yours?|please)\b/i.test(mine))) return false;
  if ((!speaksOfThem(mine) || READ.test(mine)) && ((company && new RegExp(called(company), 'u').test(mine)) || theirs(mine))) return false;
  const found = changes(mine, `${before} ${sentence}`);
  return found === 'turned' ? 'it turns the change round. Say it from what it was to what it is now, as their history does' : Boolean(found);
}
const SPOKEN = /\b(?:called|calls|said|says|told|wrote|described|praised)\b[^"\n]{0,40}"(?=\p{L})([^"\n]+)"/iu;
/** What somebody said in two or three words. It can be a name they gave a thing. A longer passage is refused in `untrue`. */
const shortQuote = (sentence, { said, given }) => { const [, words] = straight(sentence).match(SPOKEN) ?? []; return words && !standsIn(words, `${said}\n${given ?? ''}`); };

const HAS_OFFER = /\b(?:I|we)\b[^.?!\n]{0,30}\b(?:have|hold|holding|got|received|weighing|considering)\b[^.?!\n]{0,25}\b(?:another|other|second|competing|better|several|two|more than one)\b[^.?!\n]{0,15}\boffers?\b|\bI (?:have|hold|got|received) an? (?:\p{L}+ )?offer (?:from (?!you\b)|in hand\b)|\b(?:another|other|different|second)\s+(?:company|companies|employer|firm|startup)\b[^.?!\n]{0,40}\boffer|\boffers?\b[^.?!\n]{0,25}\b(?:from|with|by) (?:another|an other|others?|a (?:second|different|competing))\b/iu;
const WANTED = /\byes to (?:another|some other)\b|\b(?:other|another) (?:\p{L}+ )?(?:compan(?:y|ies)|firms?|employers?)\b[^.?!\n]{0,20}\b(?:wants?|after me|interested|waiting|chasing)\b|\b(?:interview\w*|talking|talks|speaking|rounds?) (?:with|at) (?:\p{L}+ ){0,2}?other (?:compan|firm|employer)/iu;
const THE_JOB = String.raw`(?: (?:your|the|this|that|these|those|kind|generous|written|formal|job|employment)){0,3} (?:offer|job|role|position|terms|contract|it|yours)\b`;
const AT_ONCE = String.raw`(?: (?:today|tomorrow|now|right away|gladly|with pleasure|(?:on|by|next|this) (?:\p{L}+day|week|month|\d+)|(?:for|at|on|with) (?:this|that|these|those))\b|(?=\s*(?:[.!,;]|$)))`;
const DECIDES = new RegExp(String.raw`(?<!\b(?:before|until|if|when|once|after|can|could|may|should|shall|that|which|what|unless|whether|terms|documents?|papers?|contract|forms?) )\bI (?:(?:am|will|would|hereby|gladly|happily|can|cannot|do|not|have|be|happy|glad|pleased|delighted|like|to|must|now|formally|decided) ){0,5}(?:(?:accept|accepting|decline|declining|turn(?:ing)? down|reject|sign)(?:${THE_JOB}|${AT_ONCE})|(?<=\bhave (?:\p{L}+ )?)(?:accepted|declined|signed|turned down)${THE_JOB})|\boffer is (?:\p{L}+ )?accepted\b|\bwe have a deal\b|\bcount me in\b|\bmy answer is yes\b|\bI am in(?=\s*(?:[.!,;]|$)| and\b)|\bI (?:will|shall|look forward to) (?:join(?:ing)? (?:you|the (?:team|company))|start(?:ing)? (?:on|in|with you))\b`, 'iu');
const OPEN = /\b(?:if|once|when|provided|unless|until|after|as soon as)\b/i;
const THEY_SAID = /\b(?:accept|sign(?![- ]?on\b)|decline|turn (?:it |this |them )?down|say (?:yes|no)|take (?:it|the (?:job|offer)))\b/i;
/** Another offer, or a yes or a no to this one, when nobody told me of it. */
function offerTalk(sentence, { said, typed, offer, asked }) {
  if (!offer && HAS_OFFER.test(sentence) && !HAS_OFFER.test(said) && !/\banother offer\b/i.test(typed)) return 'it speaks of another offer, and none is saved here. Leave it out';
  if (!DECIDES.test(sentence) || !(asked || /\b(?:offer|sign)\b/i.test(sentence)) || THEY_SAID.test(typed)) return !offer && WANTED.test(sentence) && !WANTED.test(said);
  // "If we agree on the base, I would be glad to accept" leaves it open, and "I will sign today if you do" half open.
  const [open, would] = [OPEN.test(sentence), /\bI would\b/i.test(sentence)];
  return !(open && would) && (!asked || open || would || /\blook forward\b/i.test(sentence) || 'it answers the offer for them. Only they say yes or no to it, so leave that out');
}

const MADE = /\b(?:architected|designed|built|rebuilt|wrote|rewrote|created|developed|made|migrated|moved|ran|owned|led|set up|automated|planned|redesigned)\b/i;
const ALL_OF = /\b(?:architected (?:the |our |a )?|architecture (?:of|for|behind) (?:the |our |a )?|(?:the|our|an?|its) (?:whole|entire|complete|full) )(?:(?:whole|entire|complete|full) )?((?:[\p{L}\d-]+ ){0,2}?[\p{L}\d-]+)(?=\s*(?:$|[.,;:!?)]|(?:of|for|with|in|on|at|from|to|and|by|that|which|where|behind|myself|alone)\b))/iu;
/** "The whole platform", where their line has a part of it: "the retry queue of the platform". A line that says they made just that thing gives all of it. */
function wholeThing(part, { lines }) {
  const [, thing] = (MADE.test(part) && !DENIED.test(part) && part.match(ALL_OF)) || [];
  if (!thing || PEOPLE.test(thing) || !sharedWords(thing, thing)) return false;
  const last = start(flat(thing).split(' ').at(-1));
  return !lines.some((line) => /\b(?:whole|entire|complete|architect\w*|end[- ]to[- ]end|from scratch)\b/i.test(line) ? sharedWords(thing, line) > 0
    : line.split(/[.;]\s+|,\s+(?:and )?/).some((one) => new RegExp(`${MADE.source}(?: (?!of\\b|for\\b|in\\b|on\\b|to\\b|with\\b|from\\b)[\\p{L}\\d'’*-]+){0,4}? \\**${last}`, 'iu').test(flat(one))));
}
const OFTEN = [/\b(?:every (?:single )?(?:day|night|morning|evening)|daily|nightly|each day)\b/i, /\b(?:every (?:single )?week|weekly|each week|every weekend)\b/i, /\b(?:every (?:single )?month|monthly|each month)\b/i, /\b(?:around the clock|24\/7|day and night|at all hours)\b/i];
const ON_CALL = /\bon[- ]call\b|\bpager\b|\brota\b/i;
/** "On call every week for four years", where their line says one week in six, or since last June. */
function moreOften(part, { lines }) {
  const near = ON_CALL.test(part) ? lines.filter((line) => ON_CALL.test(line)) : [];
  if (!near.length) return false;
  if (OFTEN.some((often) => often.test(part) && !near.some((line) => often.test(line)))) return true;
  const year = (text) => Number(text.match(SINCE)?.[1] ?? 0);
  const [first, years] = [Math.min(...near.map(year)), Number(inYears(part).match(new RegExp(`\\bfor (?:[a-z]+ ){0,3}${YEARS}`, 'i'))?.[1] ?? 0)];
  return first > 0 && ((year(part) > 0 && year(part) < first) || (years > 0 && new Date().getFullYear() - years < first - 1));
}
const SINCE = /\bsince (?:\p{L}+\.? )?((?:19|20)\d\d)\b/iu;
/** Where they come from, or have family. A place they want to work in, or that the post names, says nothing of that. */
const ROOTS = /\b(?:grew up|was born|were born|raised|born and raised|childhood|(?:my|have|has) (?:\p{L}+ )?(?:family|parents|wife|husband|partner|relatives|roots)|my home ?town|native of|used to live|lived)\b[^.;]{0,30}?\b(?:in|from|is|near) (\p{Lu}[\p{L}-]+)/iu;
const cameFrom = (part, { own }) => { const [, place] = part.match(ROOTS) ?? []; return Boolean(place) && /^\p{Lu}/u.test(place) && !historyLines(own).some((line) => nameIn(place).test(line) && /\b(?:grew up|born|raised|childhood|family|parents|wife|husband|partner|relatives|roots|home ?town|native|lived?|living|based|address|location|moved from|from)\b/i.test(line)); };

const BY_PART = [holdings, otherSubject, otherYearOfStudy, titleAbove, (part, known) => tooLong(part, known) || otherYears(part, known), otherTeam, notAlone, learnedAsKnown, borrowedName, borrowedFigure, usedTheirs, nothingWrong, movedTool, otherNotice, wholeThing, moreOften, cameFrom];
/** "The role asks for a team lead, which I was for years" says it of them too. */
const ASKED = /^\W*(?:you|your (?:post|team)|the (?:post|role|job|position)) (?:\p{L}+ )?(?:asks?|asked|wants?|needs?|looks?|calls?|mentions?|names?|says|lists?|describes?)(?: for)? (.{3,150}?),? (?:(?:which|and that)(?: is (?:what|who))?|and|as) I (?:am|was|hold|have|did)(?: done| been| one)?(?=\W*$|,| (?:for|at|since)\b)/iu;
/**
 * What a text claims that their history does not hold. Each rule says why, when it is wrong for sure, or only true, when it is theirs to settle. `own`: what is known about them. `said`: that, and what the two have settled in this conversation.
 * `given`: the post and the research, which never prove anything about them, or null for a page about nobody else. `asMine` turns a text that speaks to them into their own words.
 */
function claimed(text, { own, said = own, given = null, company = '', to = '', typed = '', offer = false, asked = false, root, facts = own, cv = approvedCv(root) }, asMine = String) {
  const jobs = (cv?.experience ?? []).filter((job) => !isBreak(job));
  const projects = (cv?.projects ?? []).map(({ name }) => unlinked(name));
  const lines = [...historyLines(own).filter((line) => !/^#/.test(line)), ...(cv?.certifications ?? []).map(({ title }) => `Certificate: ${title}`), ...(cv?.awards ?? []).map(({ title, org }) => `Award: ${title}, ${org ?? ''}`), ...jobs.filter((job) => job.company && jobs.some((other) => other.company === job.company && other.role !== job.role)).map((job) => `Promoted at ${job.company}`)];
  // I cannot read a history in another language, so there nothing is wrong for sure.
  const known = { cv, own, said, given, company, to: `${company} ${to}`, typed, offer, asked, root, jobs, lines, studied: (cv?.education ?? []).map((one) => Object.values(one).join(' ')), foreign: foreignLines(lines).length > lines.length / 2, leads: LED_TEAM.test(own), learned: onlyLearned(lines), projects, parts: historyParts(facts), changes: changeCheck([...historyLines(own), ...sentences(typed.replaceAll('\\n', '\n'))]), theirs: givesChanges(historyLines(given ?? '')), named: projects.filter((name) => nameIn(name).test(text)) };
  const byPart = (part) => BY_PART.flatMap((check) => check(part, known)).filter(Boolean);
  return sentences(text).flatMap((sentence, i, all) => {
    const mine = fullWords(asMine(sentence));
    const [, want] = (given !== null && mine.match(ASKED)) || [];
    return [...(given === null || speaksOfThem(mine) ? partsOf(mine) : []).flatMap(byPart), ...[businessResult, manyMore, movedFigure, otherChange, shortQuote].map((check) => check(mine, known, all[i - 1] ?? '')), betterSpoken(mine, lines), given !== null && offerTalk(mine, known), Boolean(want) && byPart(`I had been ${want}`).length > 0]
      .filter(Boolean).map((why) => ({ why: why !== true && why, claim: plainPauses(sentence).replace(/[.!?]+$/, '').trim() }));
  });
}
const PART_OF = /(?:\d\s?(?:%|per ?cent)|\b(?:half|thirds?|quarters?|fifths?|tenths?))\s+(?:of (?:what|that|this|it|your (?:offer|base|figure)|the (?:offer|base|salary|pay|figure|amount|package)|[£$€₹\d])|(?:less|more|lower|higher)(?= than\b| for\b|\s*(?:[.,;!?]|$))|under\b|below\b|above\b)|\b(?:double|twice) (?:what|that|this|my|your|as much)\b/i;
const THEIR_PAY = /\bI (?:(?:now|currently|only|still|just) )*(?:earn|am (?:on|paid)|get paid)\b|\bmy (?:(?:current|present|last|own) )*(?:pay|salary|package|ctc|minimum|floor|lowest|least)\b(?! expect)|\bI would (?:not |never )?(?:take|accept|move for|go (?:below|under))\b/i;
/** "Just under a hundred thousand", of the 98,000 that they earn. */
const nearly = (sentence, secret) => moneyIn(sentence).some(({ at, low, bare }) => !bare && /\b(?:under|over|above|below|nearly|almost|about|around|roughly|close to|approximately)\s+$/i.test(sentence.slice(0, at)) && secret.some((n) => Math.abs(low - n) <= n / 20));
/** What they earn now, or the least they would take, as a share of a figure that is known, or rounded. */
const payInOtherWords = (text, secret, typed) => (secret.length && !THEIR_PAY.test(typed) && sentences(inDigits(text)).some((sentence) => THEIR_PAY.test(sentence) && (PART_OF.test(sentence) || nearly(sentence, secret))) ? 'it gives what they earn now, or the least they would take, as a share or a round figure. Leave that out.' : null);

/** Marks that a web page turns into bold words or a link, and that an employer reads as they stand. */
const MARKS = /\*\*[^\s*][^*\n]*\*\*|^#{1,6} \S.*|```|<\/(?:p|div|span|b|i|u|a|em|strong|ul|ol|li|h\d)>|<br ?\/?>|&(?:nbsp|amp|lt|gt|quot|#\d+);|\[[^\]\n]+\]\(https?:[^)\s]*\)|\\n\\n/im;
const inMarks = (text, typed) => { const [mark] = String(text).match(MARKS) ?? []; return mark && !typed.includes(mark) && `it has marks that the reader sees as they stand, such as "${mark}". Write plain text without any.`; };

/** "{number}", "<company>" and "___" are left to fill in. `rows{i}` and `Promise<string>` are code. */
const LEFT_OPEN = /(?<![\p{L}\p{N}_)\]$])(?:\{\{?\s*\p{L}[^{}\n:;=]{0,40}\}\}?|<\p{L}[\p{L}\p{N} _-]{0,40}>)|_{3,}|\b(?:TBD|X{3,})\b/u;
/** What a writer says to whoever asked, and no employer should read: "Here is the letter:". */
const TO_THE_ASKER = /^\W*(?:(?:sure|certainly|of course|absolutely)[,!.]?\s*)?(?:(?:here (?:is|are)|here['’]s|below is) (?!my e-?mail\b|[^:\n]*\bto your questions?\b)(?:the|your|a|an|my) (?:[\p{L}-]+ ){0,4}?(?:letter|message|email|e-mail|answers?|reply|draft|note|version|text)\b[^.\n]{0,60}:|(?:word count|words):? ?\d+|(?:let me know if|I can also) you(?:['’]d| would| want)?[^.\n]{0,40}\b(?:change|adjust|shorter|longer|version)[^\n]*)/imu;
const notForThem = (text, known) => {
  const [open] = String(text).match(LEFT_OPEN) ?? [];
  const [aside] = String(text).match(TO_THE_ASKER) ?? [];
  return problems(open && !known.includes(open) && `it leaves "${open}" to fill in, and nobody fills that in. Say it without that.`, aside && !known.includes(aside.trim()) && `"${aside.trim()}" is said to whoever asked for the text, and the employer would read it. Leave it out.`);
};

const unsaid = (text, known, why) => { const quotes = madeUpQuotes(text, known).map((quote) => `"${quote}"`).join(' and '); return quotes && `${quotes} stands in quotes, and ${why}`; };
/**
 * What is wrong for sure in a text that goes out under their name, for whoever wrote it, or null. Beside what `claimed` takes: `figures`, where a number about them may come from,
 * `links`, where a link may come from, `typed`, what they said for this text themselves, `secret`, the pay to keep private, `offer`, true when another offer is theirs to speak of, and `asked`, true when this company waits for their answer to its offer.
 */
export function untrue(text, about) {
  const { own, said = own, figures = said, given, links = figures, typed = '', secret = [], root } = about;
  const words = withoutTimes(withoutGaps(text), root);
  return problems(
    given !== null && notForThem(text, `${typed}\n${own}`), given !== null && inMarks(text, typed), // a page such as their GitHub profile is made of them
    // Each paragraph on its own: "30 days" of notice under an answer about pay is no pay.
    String(text).split(/\n\s*\n/).map((part) => leakedPay(part, secret)).find(Boolean), payInOtherWords(text, secret, typed), inventedNumber({ 'the text': words }, given ?? figures), given !== null && borrowedNumber(words, figures), inventedLink(text, links), given !== null && inventedMotive(text, typed, own), endedOtherwise(text, `${typed}\n${said}\n${own}`),
    unsaid(text, `${said}\n${given ?? ''}`, "nobody said it in what you were given. Say it without the quotes and as no one's words, or leave it out."),
    ...new Set(claimed(text, about).filter(({ why }) => why).map(({ claim, why }) => `"${claim}": ${why}.`)),
  );
}

/** A day I counted, such as their last one, stands in figures: "2027-03-29". Its month in words is no name that nobody knows. */
const daysInWords = (text) => text.replace(/(?<![\d-])(?:19|20)\d\d-\d\d-\d\d(?![\d-])/g, (day) => `${day}, ${longDate(day)}`);

/** What only they can settle in a text about to go out under their name, to show beside it. In one they typed that is all of it, because nothing they type is refused. */
export function toSettle(text, about, asMine = String) {
  const { own, said = own, given = null, company = '', to = '', root } = about;
  const credit = overclaims(plainPauses(text), own, asMine);
  const whole = claimed(text, about, asMine).map(({ claim }) => claim);
  // A tool that stands with a job was theirs to use for as long as that job lasted.
  const parts = historyParts(own);
  const withTool = (claim) => { const tools = thingsIn(claim); const n = Number(inYears(claim).match(new RegExp(YEARS, 'i'))?.[1] ?? Infinity); const jobs = (approvedCv(root)?.experience ?? []).filter((job) => !isBreak(job)); return tools.length > 0 && !newNames(claim, said).length && tools.every((tool) => lasted(jobs.filter((job) => job.company && [...parts.filter((one) => nameIn(job.company).test(one.split('\n')[0])), (job.bullets ?? []).join('\n')].some((one) => extractSkills(one).has(tool)))) >= n); };
  const found = new Set([...toCheck(asMine(text), said, given === null ? null : `${daysInWords(given)}\n${company} ${to}`).filter((claim) => !byDates(claim, text, root) && !withTool(claim) && !(/^\d/.test(claim) && whole.some((one) => inDigits(one).includes(claim.replace(/[.,]$/, ''))))), ...whole]);
  return [...[...found].filter((claim) => !credit.some((one) => (one.claim ?? one) === claim)), ...credit];
}

/** The same for the lines of a CV, where every line is about them (`facts`: their history as it stands, job by job): what is `wrong`, and the lines that are theirs to settle. */
export function onPage(lines, own, cv, facts = own) {
  const all = lines.map((line) => ({ line, found: claimed(line, { own, cv, facts }) }));
  return {
    wrong: problems(unsaid(lines.join('\n'), own, 'nothing in their history says it. Leave it out.'), ...all.flatMap(({ line, found }) => found.filter(({ why }) => why).map(({ why }) => `"${line}": ${why}.`))),
    unsure: all.filter(({ line, found }) => found.some(({ why }) => !why) || toCheck(line, own).length).map(({ line }) => line),
  };
}
