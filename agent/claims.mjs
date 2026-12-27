/**
 * One set of checks for every text that goes out under their name: a letter, an answer, a message, a note, a pitch, a profile, the reply to an
 * offer and the lines of a CV. What code knows to be wrong goes back to whoever wrote it (`untrue`). What only the person can settle is shown
 * to them beside the text (`toSettle`). A rule that cannot tell shows and does not refuse.
 */
import { extractSkills } from '../engine/skill-extract.mjs';
import { inDigits } from '../web/src/lib/money.mjs';
import { fullWords } from './full-words.mjs';
import { yearsOn } from './grow.mjs';
import { borrowedNumber, DAY, flat, historyLines, historyParts, inventedLink, inventedMotive, inventedNumber, knownNumbers, leakedPay, madeUpQuotes, MONTH, nameIn, newNames, numbers, overclaims, partsOf, plainNumber, plainPauses, problems, saysMore, saysTheyDid, sentences, sharedWords, speaksOfThem, standsIn, straight, toCheck, withoutGaps } from './grounding.mjs';
import { approvedCv, isBreak, yearsOfExperience } from './person.mjs';

/** Each degree with the ways to write it that claim it, and the ways a history may have it. "180 ms" and "MS Office" are none. */
const DEGREES = [
  ['a doctorate', String.raw`ph\.?\s?d|doctorate|dphil`, [/\bph\.?\s?d\b|\bdoctora|\bd\.?phil\b/i]],
  ['an MBA', 'mba', [/\bmba\b|\bbusiness administration\b/i]],
  ["a master's degree", String.raw`m\.?\s?(?:tech|sc|eng|ed|phil)|master'?s`, [/\bmaster(?:'?s\b| of\b| in\b| degree)|\bmba\b|\bm\.?\s?(?:tech|sc|eng|ed|phil|res|ca)\b|\bdiplom|\bmagist/i, /\bM\.?[SA]\b(?! (?:Office|SQL|Excel|Word|Teams|Access|Project|Azure|Windows))/]],
  ["a bachelor's degree", String.raw`b\.?\s?(?:tech|sc|eng|ed)|bachelor'?s`, [/\bbachelor|\bb\.?\s?(?:tech|sc|eng|ed|com|ca|arch)\b/i, /\bB\.?[EAS]\b/]],
];
const names = (ways, text) => ways.some((way) => way.test(text));
/** The degree a headline or a sentence names that `education` does not have. */
export const unheldDegree = (said, education) => DEGREES.filter(([, , ways]) => !names(ways, education)).map(([, claimed]) => said.match(new RegExp(`\\b(?:${claimed})\\b`, 'i'))?.[0]).find(Boolean) ?? null;

export const RANK = /\b(?:intern|junior|senior|staff|principal|lead|head|chief|director|vp|president|founder|founding|co-?founder|manager|architect|fellow|c[etp]o)\b/gi;
/** A job title a sentence can claim: "tech lead", "principal engineer", "head of data". */
const TITLE = /\b(?:(?:tech(?:nical)?|team) lead|(?:junior|senior|staff|principal|lead|chief|founding|distinguished)(?: [\p{L}/&-]+){0,2} (?:engineer|developer|scientist|analyst|designer|architect|researcher|manager)|(?:head|director|vp) of [\p{L}-]+|engineering manager|c[te]o)\b/giu;
export const titlesIn = (words) => flat(words).match(TITLE) ?? [];

const DENIED = /\b(?:no|not(?! only)|never|without|neither|nor|cannot|rather than|instead of)\b/i;
const HOLDS = '(?:hold|holds|holding|have|has|had|earned|completed|finished|got|did|doing|received|my|am|(?<!\\bwork(?:ed|ing)? )with)';
const SOMEBODY = '(?:students?|candidates?|colleagues?|researchers?|interns?|graduates?|holders?|engineers?|scientists?|friends?|managers?|mentors?|people|someone|teams?|levels?)';
/** What nobody has unless a line of their history says so. `named`: there can be several, so another one than theirs is shown. `sure`: whether a history without it settles it. */
const HOLDINGS = [
  ...DEGREES.map(([what, claimed, ways]) => ({ what, ways, says: new RegExp(`(?:\\b${HOLDS} (?:(?!${SOMEBODY}\\b)[\\w'’.-]+ ){0,4}?|^\\W*)(?:${claimed})(?![\\w'’]*\\s+${SOMEBODY}\\b)(?!\\w)`, 'i'), sure: (own) => DEGREES.some(([, , some]) => names(some, own)) })), // a degree of another country can have a name I do not know
  { what: 'an award', named: true, ways: [/\b(?:awards?|awarded|prizes?|won|winner|winning|medals?|trophy|scholarship|hackathon|contest|competition|(?:1st|2nd|3rd|first|second|third) (?:place|of)|of the (?:year|month|quarter)|honou?rs?)\b/i],
    says: /\b(?:won|win|received|earned|given|awarded|voted)\b[^.;]{0,50}?\b(?:awards?|prizes?|medals?|trophy|scholarship|hackathon|contest|competition)\b|(?<!\b(?:your|their|its) )\baward[- ]winning\b|\b(?:engineer|developer|employee|manager|analyst|teacher|scientist|researcher) of the (?:year|month|quarter)\b/i },
  { what: 'a promotion', ways: [/\bpromot(?:ed|ion)\b/i], says: /\bI (?:was|got|have been|had been|am being)(?: \p{L}+){0,2}? promoted\b|^\W*promoted (?:to|after|twice|within|early|from)\b(?! (?:production|staging|live))|\bmy (?:\p{L}+ )?promotion\b|\b(?:earned|received|got|won) an? (?:\p{L}+ )?promotion\b/iu },
  { what: 'a security clearance', ways: [/\bclear(?:ance|ed)\b|\bvett(?:ed|ing)\b/i], says: /(?<!\b(?:eligible|apply|applying|need|willing|ready|get|through|pass)\b.*)\b(?:security|sc|dv|nato|secret|government) (?:clearance|cleared|vetted)\b|\b(?:active|current|valid) clearance\b/i },
  { what: 'a certificate', named: true, ways: [/\bcertif|\blicen[cs]ed?\b|\bcredential/i], sure: (_, said) => /certified/i.test(said),
    says: /\b(?:am|as|became|got) (?:an? |now |also |fully )*(?:[\p{L}\d-]+ ){0,2}?certified\b|^\W*certified\b|\b(?:hold|holds|have|has|earned|passed|completed|got|received|my|with)\b(?!.*\b(?:tls|ssl|client|root|server|renew\w*|rotat\w*|expir\w*)\b)[^.;]{0,40}\bcertificat(?:e|es|ion|ions)\b/iu },
];
function holdings(part, { lines }) {
  return HOLDINGS.flatMap(({ what, says, ways, named, sure = () => true }) => {
    const said = part.match(says);
    if (!said || DENIED.test(part.slice(0, said.index + said[0].length)) || new RegExp(`\\b${SOMEBODY}\\s+$`, 'i').test(part.slice(0, said.index))) return [];
    const has = lines.filter((line) => names(ways, line));
    if (!has.length) return { why: `it speaks of ${what}, and no line of their history does. Leave it out`, sure: sure(lines.join('\n'), said[0]) };
    return named && saysMore(part, has.join('\n')) && !has.some((line) => sharedWords(part, line, [what, says.source]) || [...extractSkills(part)].some((tool) => extractSkills(line).has(tool))) ? { why: `it speaks of ${what} that is not theirs`, sure: false } : [];
  });
}

const COMPUTING = /\b(?:comput\w+|cse?|informati\w+|software|it)\b/i;
/** "A computer science degree", from somebody who studied physics. A field can have other names, so it is shown. */
function otherField(part, { cv }) {
  const studied = (cv?.education ?? []).map((one) => Object.values(one).join(' ')).join('\n');
  const [said, before, after] = part.match(new RegExp(`\\b${HOLDS} an? ((?:[\\p{L}-]+ ){1,3})degree\\b|\\bdegree in ((?:[\\p{L}-]+ ?){1,3})`, 'iu')) ?? [];
  const field = flat(before ?? after ?? '').split(' ').filter((word) => word.length > 3 && !/^(?:first|second|class|good|university|college|formal|technical|engineering|science|honou?rs|year|bachelor.*|master.*|relevant|undergraduate|graduate|doctoral|and|with|from)$/.test(word));
  return studied && field.length && !DENIED.test(part.slice(0, part.indexOf(said) + said.length)) && !field.some((word) => flat(studied).includes(word)) && !(COMPUTING.test(field.join(' ')) && COMPUTING.test(studied)) ? { why: 'it speaks of a degree in another field than theirs', sure: false } : [];
}

const CALLS_THEM = String.raw`(?:(?<!\bappl\w+ )\bas|\bi am|\bi was|\bi have been|\bi became|\bmy (?:job )?(?:title|role|position) (?:is|was)|\bpromoted to)(?: (?:an?|the|our|now|currently|also))*`;
/** "As Senior Software Engineer at Pellworth I built", from somebody who never was one. */
function titleAbove(part, { own, jobs, given }) {
  // "Paired with the lead developer" names the title of somebody else.
  const theirs = own.replace(new RegExp(`\\b(?:with|(?<!promoted )to|by|under|from|for|between) (?:an?|the|our|my|one|two|three|\\d+) (?:\\p{L}+ )?(?:${TITLE.source})`, 'giu'), ' ');
  const held = [...titlesIn(theirs), ...jobs.map((job) => job.role)].join('\n');
  const title = [...flat(part).matchAll(new RegExp(`(?:${CALLS_THEM} ${given === null ? '|^\\W*' : ''})(${TITLE.source})(?!'|,? you\\b)`, 'giu'))].map(([, said]) => said)
    .find((said) => !(said.match(RANK) ?? ['-']).every((rank) => /^(?:junior|intern)$/.test(rank) || nameIn(rank).test(held)));
  // "My first role as a senior developer" is what they hope for.
  return title && !/\b(?:would be|want|hope|next|grow|towards|ready|first (?:job|role|time))\b/i.test(part) ? { why: `it calls them "${title}", and no job of theirs does. Use a title they have held`, sure: true } : [];
}

/** How long a job lasted, by its dates. A break counts only where they speak of time away. */
const lasted = (jobs) => yearsOn({ experience: jobs.map((job) => ({ ...job, role: '' })) });
const isLength = (years, jobs, text) => jobs.filter((job) => !isBreak(job) || /\b(?:off|break|away|out|home|leave)\b/i.test(text)).flatMap((job, _, all) => [lasted([job]), lasted(all.filter((other) => other.company === job.company))]).some((length) => length && years >= Math.floor(length) && years <= length + 1);
/** "4 years", from somebody with a job of that length. */
export const byDates = (claim, text, root) => /^\d+ years?$/.test(claim) && isLength(Number.parseInt(claim, 10), approvedCv(root)?.experience ?? [], text);
const YEARS = String.raw`(?<![\d.])(\d+(?:\.\d+)?)\+?[ -](?:years?|yrs?)\b(?! (?:old|ago|later|before)\b)`;
/** Longer in one job than its dates. A part of a year may be rounded up. */
function tooLong(part, { jobs }) {
  return [...new Set(jobs.map((job) => job.company))].flatMap((company) => {
    const years = lasted(jobs.filter((job) => job.company === company));
    const there = `(?:${[company, company.split(' ')[0]].filter((name) => name.length > 3).map((name) => nameIn(name).source).join('|')})`;
    const [, before, after] = inDigits(part).match(new RegExp(`${YEARS}(?:(?!\\b(?:and|experience|including|before|after)\\b)[^.,;]){0,30}?\\b(?:at|with|for|in) ${there}|${there}[^.,;]{0,25}?\\b(?:for|over|in|during) (?:(?:the|my|about|almost|nearly|over|more|than|last|past|around|well) ){0,3}${YEARS}`, 'iu')) ?? [];
    return years && Number(before ?? after) > years + 1 ? { why: `it gives ${before ?? after} years at ${company}, and the dates of that job come to ${years}. Use those`, sure: true } : [];
  });
}

const PEOPLE = /\b(?:teams?|groups?|squad|people|person|engineers?|developers?|colleagues?|members|staff|department|us|reports|designers?|analysts?|scientists?|researchers?|teachers?|nurses?|students?|graduates?)\b/i;
const TEAM = /(?<!\b(?:your|their) (?:[\p{L}-]+ ){0,2})\b(?:team|squad) of (?:(?:about|around|up to|over|more than|nearly) )?(\d+)\b|\b(\d+)[- ](?:person|people|strong|engineer|developer)[ -](?:\p{L}+ )?(?:team|group|squad)\b/iu;
/** A team of a size that no line about people gives. "With two other engineers" makes three. */
function otherTeam(part, { lines, own }) {
  const said = inDigits(part).match(TEAM);
  const size = Number(said?.[1] ?? said?.[2] ?? 1);
  const known = new Set(lines.filter((line) => PEOPLE.test(line)).flatMap((line) => numbers(inDigits(line)).map((n) => Number(plainNumber(n)))).flatMap((n) => [n, n + 1]));
  return size > 1 && !known.has(size) && !/\b(?:like|best|prefer|enjoy|ideal\w*|would|want)\b/i.test(part) ? { why: `it speaks of a team of ${size}, and their history gives no team that size. Use the size it gives, or none`, sure: known.size > 0 || !knownNumbers(own).has(String(size)) } : [];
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
function learnedAsKnown(part, { learned }) {
  const tool = [...extractSkills(part)].find((one) => learned.has(one));
  return tool && !STILL_NEW.test(part) && !DENIED.test(part) && (EXPERT.test(part) || saysTheyDid(part) || /\b(?:I|we) (?:\p{L}+ly )?(?:know|use|run|work|have)\b/iu.test(part)) ? { why: `it speaks of ${tool} as something they know, and their history says that they are learning it. Say that, or leave it out`, sure: EXPERT.test(part) } : [];
}
/** The skills a CV lists as known that their history has them only learning. */
export function plainSkills(skills, own) {
  const learned = onlyLearned(historyLines(own));
  const bad = skills.filter(({ category }) => !LEARNS.test(category)).flatMap(({ items }) => items.split('|')).filter((item) => !LEARNS.test(item) && [...extractSkills(item)].some((tool) => learned.has(tool))).map((item) => item.trim());
  return bad.length ? `their history says that they are still learning ${bad.map((item) => `"${item}"`).join(' and ')}. List it the way it stands there, such as “${bad[0]} (beginner)”, or leave it out.` : null;
}

/** "I worked with Product and Design" names no client. */
const DEPARTMENT = /^(?:product|design|sales|marketing|finance|support|legal|operations|security|data|platform|engineering|research|customer|success|people|quality)$/i;
/** "I spoke with Sam at Harrowgate" says who they met, not who they worked for. */
const TALKED = /\b(?:spoke|spoken|speaking|talk\w*|met|meet\w*|chat\w*|calls?|conversations?|interview\w*|agreed|appl\w+|email\w*)\b (?:[\p{Ll}'-]+ ){0,4}?(?:with|for|at|by) (?:\p{Lu}[\p{L}.-]*,?(?: and| or)? ?)+/gu;
/** A client or an employer that only the post or the research names. It says nothing of who they worked for. */
function borrowedClient(part, { said, given, to }) {
  if (!given || !speaksOfThem(part) || (/\b(?:I|we)\b/i.test(part) && !saysTheyDid(part))) return [];
  const own = `${said}\n${to}`;
  const name = newNames(part.replace(TALKED, ' ').replace(/\b(?:(?:what|as|like|where|that|which|how) (?:you|they)|your|their)\b.*$/i, ''), own).find((word) => /^\p{Lu}\p{Ll}{2,}$/u.test(word) && !DAY.test(word) && !MONTH.test(flat(word)) && !DEPARTMENT.test(word) && !extractSkills(word).size && nameIn(word).test(given)
    && new RegExp(`\\b(?:with|for|at|by|such as|like|includ(?:e|ed|es|ing))(?: (?:the|our|an?))?(?: \\p{Lu}[\\p{L}\\d&.-]*,?(?: and| or)?)*? ${word}(?!\\p{L})`, 'u').test(part));
  return name ? { why: `it says that they worked with or for ${name}. Only the post or the research names it, and that says nothing about them. Leave it out`, sure: true } : [];
}

/** Having used what this employer makes, or having worked with it. Only they know that. */
function usedTheirs(part, { said, company }) {
  if (!company || nameIn(company).test(said)) return [];
  const it = `(?:${nameIn(company).source}|${nameIn(company.split(' ')[0]).source})`;
  const claims = new RegExp(`\\bI (?:have )?(?:\\p{L}+ly )?worked (?:with|for|at) ${it}|\\b(?:am|was|been|as|are) (?:[\\p{L}-]+ ){0,3}?(?:customer|user|fan|subscriber|client)s? of (?:[\\p{L}-]+ ){0,2}?(?:${it}|yours\\b|your\\b)|\\bI (?:\\p{L}+ ){0,3}?(?:use|used(?! to)|using|bought|ordered|subscribed to|rel(?:y|ied) on) (?:\\p{L}+ ){0,2}?(?:${it}|your (?:\\p{L}+ ){0,2}?(?:app|product|site|website|service|platform|tool|api|software|sdk|library|game|store|shop)\\b)|\\bI (?:\\p{L}+ ){0,2}?love your (?:\\p{L}+ ){0,2}?(?:app|product|site|website|service|platform|tool|software|game|store|shop)\\b(?!'| (?:team|blog|page|idea|docs))`, 'iu');
  return claims.test(part) && !DENIED.test(part) ? { why: `it says that they have used what ${company} makes or have worked with it, and nobody told you so. Leave it out`, sure: true } : [];
}

const NONE = /\b(?:with(?:out(?: (?:any|an?|one|a single))?| no| zero)|had (?:no|zero)|and (?:no|zero)|zero|0)\s+(?:\p{L}+\s+)?(downtime|outages?|incidents?|data loss|complaints?|bugs?|defects?|errors?)\b(?! (?:budgets?|messages?|handling|rates?|logs?|reports?|reviews?|channel|bars?))/iu;
/** "With no downtime", when nobody measured it, or measured some. */
function nothingWrong(part, { lines }) {
  const [, what] = part.match(NONE) ?? [];
  if (!what || lines.some((line) => new RegExp(`\\b(?:no|zero|without|0|never)\\b[^.;]{0,25}\\b${what}`, 'i').test(line))) return [];
  const some = lines.find((line) => new RegExp(`[1-9][\\d.,]*[^.;\\d]{0,25}\\b${what}`, 'i').test(line) && sharedWords(part, line, [what]) > 1);
  return { why: `it says that there was no ${what}, and their history does not${some ? `: “${some.replace(/^[-*]\s+/, '')}”` : ''}. Leave that out`, sure: Boolean(some) };
}

const RESULT = /\bsaved?s?\b[^.;]{0,45}?\b(money|costs?|a fortune)\b|\b(?:won|wins?|brought|brings|grew|increased|raised|boosted|drove|generated|earned|improved|added|doubled|tripled|made|gained)\b[^.;]{0,45}?\b((?:revenue|profits?|turnover|sales)(?! (?:people|person|team|staff|reps?|calls?|force|floor|tools?|quotes?|data|reports?|page|orders?|charts?|dashboards?|figures|numbers|forecasts?)\b)|new (?:customers?|clients?|business))\b|\d[\d,.]* paying (\p{L}+)/iu;
/** Money or customers that their work brought. No I has to stand in it: "The API won new customers." */
function businessResult(sentence, { lines, company }) {
  const what = sentence.match(RESULT)?.slice(1).find(Boolean);
  if (!what || /\b(?:you|your|they|their|its)\b/i.test(sentence) || (company && nameIn(company.split(' ')[0]).test(sentence))) return [];
  return lines.some((line) => (RESULT.test(line) || /\d/.test(line)) && flat(line).includes(/paying/i.test(sentence) ? 'paying' : flat(what))) ? [] : { why: 'it speaks of a result for the business', sure: false };
}

/** A figure said of one project of theirs that their history gives for something else. A small one or a year can be about anything. */
function movedFigure(sentence, { own, projects }) {
  const here = projects.filter((name) => nameIn(name).test(sentence));
  if (here.length !== 1) return [];
  const about = [...historyLines(own), ...historyParts(own).filter((part) => nameIn(here[0]).test(part.split('\n')[0]))].filter((line) => nameIn(here[0]).test(line)).join('\n');
  const [mine, all] = [knownNumbers(about), knownNumbers(own)];
  return numbers(inDigits(sentence)).map(plainNumber).some((n) => n > 12 && !/^(?:19|20)\d\d$/.test(n) && !mine.has(n) && all.has(n)) ? { why: `it gives ${here[0]} a figure of something else`, sure: false } : [];
}

const SPOKEN = /\b(?:called|calls|said|says|told|wrote|described|praised)\b[^"\n]{0,40}"(?=\p{L})([^"\n]+)"/iu;
/** What somebody said in two or three words. It can be a name they gave a thing, so it is shown. A longer passage is refused in `untrue`. */
function shortQuote(sentence, { said, given }) {
  const [, words] = straight(sentence).match(SPOKEN) ?? [];
  return words && !standsIn(words, `${said}\n${given ?? ''}`) ? { why: 'it quotes words that nobody gave you', sure: false } : [];
}

const HAS_OFFER = /\b(?:I|we)\b[^.?!\n]{0,30}\b(?:have|hold|holding|got|received|had|weighing|considering)\b[^.?!\n]{0,25}\b(?:another|other|second|competing|better|several|two|more than one)\b[^.?!\n]{0,15}\boffers?\b|\b(?:another|other|different|second)\s+(?:company|companies|employer|firm|team|startup)\b[^.?!\n]{0,40}\boffer|\boffers?\b[^.?!\n]{0,25}\b(?:from|with|by) (?:another|an other|others?|a (?:second|different|competing))\b/i;
const DECIDES = /(?<!\b(?:before|until|if|when|once|after|can|could|may|should|shall|that|which|what|unless|whether|agreement|documents?|papers?|contract|forms?) )\bI (?:(?:am|will|would|hereby|gladly|happily|can|cannot|do|not|have|be|happy|glad|pleased|delighted|like|to|must|now|formally|have to|decided) ){0,5}(?:accept|accepted|accepting|decline|declined|declining|turn(?:ed|ing)? down|reject|sign|signed)\b(?=[^.?!\n]{0,40}\b(?:offer|yours|job|role|position|terms|contract|today|tomorrow|now|right away|if|(?:on|by|next|this) (?:\p{L}+day|week|month))\b|\s*(?:it\s*)?[.!,\n]|$)/iu;
/** Another offer, or a yes or a no to this one, when nobody told me of it. */
const offerTalk = (sentence, { said, typed, offer, decided }) => [
  ...(!offer && HAS_OFFER.test(sentence) && !HAS_OFFER.test(said) && !/\banother offer\b/i.test(typed) ? [{ why: 'it speaks of another offer, and none is saved here. Leave it out', sure: true }] : []),
  // "If we agree on the base, I would be glad to accept" leaves it open. "I will sign today if you do" does not.
  ...(!decided && DECIDES.test(sentence) && !/\bif\b.*\bI would\b/i.test(sentence) && !/\b(?:accept|sign(?![- ]?on\b)|decline|turn (?:it |this |them )?down|say (?:yes|no)|take (?:it|the (?:job|offer)))\b/i.test(typed) ? [{ why: 'it answers the offer for them. Only they say yes or no to it, so leave that out', sure: true }] : []),
];

/** Years of experience that are not all their years, not the length of a job and no figure they gave, or more years than they have. "I spent 3 years on billing" can well be a part of them. */
function otherYears(part, { said, experience, root }) {
  const all = yearsOfExperience(root);
  if (all === null || !/\b(?:I|my)\b/i.test(part) || /\byour?\b|\bpost\b/i.test(part)) return [];
  const bad = [...inDigits(part).matchAll(new RegExp(YEARS.replace('\\+?', '(\\+?)'), 'gi'))].find(([, n, more]) => (n > all || /\bexperience\b|\byears? into\b/i.test(part)) && Number(n) !== all && !(more && Number(n) === Math.floor(all)) && !isLength(Number(n), experience, part) && !new RegExp(`(?<![\\d.])${n.replace('.', '\\.')}\\+?[ -]years?\\b`, 'i').test(inDigits(said)));
  return bad ? { why: `"${bad[0]}" is not a time they gave. ${all ? `They have ${all} years in all, so say that or leave` : 'They are new to the work, so leave'} the years out`, sure: true } : [];
}

const BY_PART = [holdings, otherField, titleAbove, tooLong, otherTeam, learnedAsKnown, borrowedClient, usedTheirs, nothingWrong, otherYears];
/**
 * What a text claims that their history does not hold, by kind. `own`: what is known about them. `said`: that, and what the two have settled in this conversation. `given`: the post and
 * the research, or null for a page about nobody else. What only stands there may be said of the company and never proves anything about them. `asMine` turns a text that speaks to them into their own words.
 */
function claimed(text, { own, said = own, given = null, company = '', to = '', typed = '', offer = false, decided = false, root, cv = approvedCv(root) }, asMine = String) {
  const experience = cv?.experience ?? [];
  const jobs = experience.filter((job) => !isBreak(job));
  const twice = jobs.filter((job) => jobs.some((other) => other.company === job.company && other.role !== job.role));
  const lines = [...historyLines(own).filter((line) => !/^#/.test(line)), ...(cv?.certifications ?? []).map(({ title }) => `Certificate: ${title}`), ...(cv?.awards ?? []).map(({ title, org }) => `Award: ${title}, ${org ?? ''}`), ...twice.map((job) => `Promoted at ${job.company}`)];
  const known = { cv, own, said, given, company, to: `${company} ${to}`, typed, offer, decided, root, experience, jobs, lines, learned: onlyLearned(lines), projects: (cv?.projects ?? []).map(({ name }) => name) };
  return sentences(text).flatMap((sentence) => {
    const mine = fullWords(asMine(sentence));
    return [...(given === null || speaksOfThem(mine) ? partsOf(mine) : []).flatMap((part) => BY_PART.flatMap((check) => check(part, known))), ...[businessResult, movedFigure, shortQuote].flatMap((check) => check(mine, known)), ...(given === null ? [] : offerTalk(mine, known))]
      .map((found) => ({ ...found, claim: plainPauses(sentence).replace(/[.!?]+$/, '').trim() }));
  });
}

const PART_OF = /\b\d[\d.]*\s?(?:%|per ?cent\b)|\b(?:half|thirds?|quarters?|fifths?|tenths?)\s+(?:of|less|more|under|below|above|lower|higher)\b|\b(?:double|twice)\b/i;
const THEIR_PAY = /\bI (?:(?:now|currently|only|still|just) )*(?:earn|am (?:on|paid)|get paid)\b|\bmy (?:(?:current|present|last|own) )*(?:pay|salary|package|ctc|minimum|floor|lowest|least)\b|\bI would (?:not |never )?(?:take|accept|move for|go (?:below|under))\b/i;
/** What they earn now, or the least they would take, as a share of a figure that is known. */
const payAsShare = (text, secret, typed) => (secret.length && !THEIR_PAY.test(typed) && sentences(inDigits(text)).some((sentence) => PART_OF.test(sentence) && THEIR_PAY.test(sentence)) ? 'it gives what they earn now, or the least they would take, as a share. Leave that out.' : null);

/**
 * What is wrong for sure in a text that goes out under their name, for whoever wrote it, or null. Beside what `claimed` takes: `figures`, where a number about them may come from,
 * `links`, where a link may come from, `typed`, what they said for this text themselves, `secret`, the pay to keep private, `offer`, true when another offer is theirs to speak of, and `decided`, true when they said yes or no to a job.
 */
export function untrue(text, about) {
  const { own, said = own, figures = said, given, links = figures, typed = '', secret = [] } = about;
  const words = withoutGaps(text);
  const quotes = madeUpQuotes(text, `${said}\n${given ?? ''}`);
  return problems(
    // Each paragraph on its own: "30 days" of notice under an answer about pay is no pay.
    String(text).split(/\n\s*\n/).map((part) => leakedPay(part, secret)).find(Boolean), payAsShare(text, secret, typed), inventedNumber({ 'the text': words }, given ?? figures), given !== null && borrowedNumber(words, figures), inventedLink(text, links), given !== null && inventedMotive(text, typed),
    quotes.length && `${quotes.map((quote) => `"${quote}"`).join(' and ')} stands in quotes, and nobody said it in what you were given. Say it without the quotes and as no one's words, or leave it out.`,
    ...new Set(claimed(text, about).filter(({ sure }) => sure).map(({ claim, why }) => `"${claim}": ${why}.`)),
  );
}

/** What only they can settle in a text about to go out under their name, to show beside it. In one they typed that is all of it, because nothing they type is refused. */
export function toSettle(text, about, asMine = String) {
  const { own, said = own, given = null, root } = about;
  const credit = overclaims(plainPauses(text), own, asMine);
  const found = new Set([...toCheck(asMine(text), said, given).filter((claim) => !byDates(claim, text, root)), ...claimed(text, about, asMine).map(({ claim }) => claim)]);
  return [...[...found].filter((claim) => !credit.some((one) => (one.claim ?? one) === claim)), ...credit];
}

/** The same for the lines of a CV, where every line is about them: what is `wrong`, and the lines that are theirs to settle. */
export function onPage(lines, own, cv) {
  const all = lines.map((line) => ({ line, found: claimed(line, { own, cv }) }));
  const quotes = madeUpQuotes(lines.join('\n'), own);
  return {
    wrong: problems(quotes.length && `${quotes.map((quote) => `"${quote}"`).join(' and ')} stands in quotes, and nothing in their history says it. Leave it out.`, ...all.flatMap(({ line, found }) => found.filter(({ sure }) => sure).map(({ why }) => `"${line}": ${why}.`))),
    unsure: all.filter(({ line, found }) => found.some(({ sure }) => !sure) || toCheck(line, own).length).map(({ line }) => line),
  };
}
