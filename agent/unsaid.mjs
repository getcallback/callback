/**
 * Lines of their jobs that name a thing and not what they did with it: "REST APIs that the shops use". I may not say that they built it, so I ask.
 * Any doubt means that I do not ask: a list of tools, a role, a result, another language.
 */
import { newestFirst } from '../engine/cv-experience-order.mjs';
import { extractSkills } from '../engine/skill-extract.mjs';
import { jobsOf, LISTED, plain } from './cv-text.mjs';
import { flat } from './grounding.mjs';
import { isBreak } from './person.mjs';

/** More than this many at once is work for them. */
export const AT_MOST = 5;

/** What somebody can build and keep running. Only the last word before "for", "that" or "in" counts. */
const THING = /^(?:api|app|application|backend|bot|cli|client|cluster|component|connector|consumer|crawler|dashboard|database|editor|endpoint|engine|exporter|extension|form|framework|frontend|gateway|generator|importer|infrastructure|ingestion|intake|integration|interface|job|library|microservice|module|page|parser|pipeline|platform|plugin|portal|producer|prototype|scheduler|schema|scraper|screen|script|sdk|server|service|shop|simulator|site|software|store|suite|system|tool|tooling|ui|warehouse|webhook|webpage|website|widget|worker|workflow)s?$|^(?:libraries|queries|databases|suites)$/i;
/** A line of these can say what they did, and then it needs no question. "Design system for …" and "Automated tests for …" can be read both ways. */
const DID = /^(?:(?!need|feed|speed|embed|shed)[\p{L}-]+ed|built|rebuilt|wrote|rewrote|made|ran|led|set|cut|kept|took|gave|brought|taught|won|began|grew|found|held|put|sold|split|spent|sent|hit|shut|read|dealt|met|drove|chose|spoke|got|did|had|written|rewritten|taken|undertaken|undertook|given|done|driven|chosen|drawn|drew|shown|grown|spoken|begun|overseen|oversaw|was|were|am|is|are|build|write|make|run|lead|keep|take|give|bring|teach|design|develop|test|help|own|work|maintain|manage|support|create|implement|improve|migrate|move|ship|deliver|plan|review|use|add|fix|handle|lets?|now|also|then|successfully|responsible|on|as|part|member)$/iu;
const AFTER = /\s(?:for|that|which|to|of|with|in|on|from|used|using|between|where|who|behind)\s/i;
/** Words that only English has here. "Webservices in Java für Banken" has none. */
const ENGLISH = /\b(?:for|that|which|to|of|with|from|used|using|the|and)\b/i;
const OTHERS = /(?<!\p{L})(?:für|und|der|die|das|mit|von|pour|des|les|et|du|de|la|le|para|con|del|los|las|di|il|van|een|voor|och|för|dla)(?!\p{L})/iu;

/** First words that are no name, so inside the line they are written small. */
const COMMON = /^(?:small|simple|basic|internal|external|new|custom|large|full|whole|main|first|various|several|central|shared|common|public|private|complex|scalable|distributed|responsive|reusable|automatic|realtime|online|offline|high|low|fast|many|some|all|the|an?|two|three|four|five|six|web|mobile|desktop|browser|command|cloud|network|data|event|message|batch|search|payment|order|booking|billing|invoice|inventory|product|customer|user|admin|feature|recommendation|notification|authentication|login|security|fraud|analytics|machine|chat|content|file|image|video|document|log|load|test|company|hotel|hospital|school|shop|e-commerce)$/i;
const NO_ARTICLE = /^(?:infrastructure|ingestion|software|tooling)$/i;
const HAS_ONE = /^(?:an?|the|my|our|their|its|all|both|several|many|some|various|two|three|four|five|six|\d+)$/i;
/** "an API" and "an SDK", but "a UI" and "a REST API", which is said as a word. */
const article = (word) => (/^(?:hour|(?!eu|one\b)[aeio]|u(?:n(?!i)|p|l)[a-z])/i.test(word) || /^[FHLMNRSX](?![AEIOU])[A-Z\d]+s?$/.test(word) ? 'an' : 'a');

/** What the line is about: "Small command line tool" of "Small command line tool in Go to replay events". Null when it is no such line. */
function thingIn(line) {
  const { index } = line.match(AFTER) ?? {};
  const words = index ? line.slice(0, index).split(/\s+/) : [];
  if (!words.length || words.length > 7 || line.split(/\s+/).length < 5 || /[,;:.(]/.test(words.slice(0, -1).join(' ')) || !THING.test(words.at(-1))) return null;
  if (words.slice(1).some((word) => /^(?:the|an?|my|our|their)$/i.test(word))) return null; // "Split the order service"
  if (!ENGLISH.test(line) || OTHERS.test(line) || /\b(?:I|we|my)\b/.test(line.replace(/\b(?:when|until|after|before|since|while) I \w+/g, ''))) return null;
  // "Overnight reports: from 5 hours to 40 minutes" says what came of it, and the first word of any part can say what they did.
  if (/\bfrom\b.*\d.*\bto\b.*\d/i.test(line)) return null;
  const starts = [words[0], ...line.slice(index).replace(/\bused (?=(?:by|in|for|at|on|across|daily|every)\b)/gi, '').split(/[,;:.!?()–—]\s*|\s(?:and|&|then|-)\s/).slice(1).map((part) => part.trim().split(/\s+/)[0])].filter(Boolean);
  return /ing$/i.test(words[0]) || starts.some((word) => DID.test(word)) ? null : words;
}

/** Their line with what they did in front of it. The words after it, their bold ones too, stay as they are. `raw`: without the sign of the list. */
function saying(verb, raw) {
  const words = thingIn(plain(raw));
  const [first, last] = [words[0], words.at(-1)];
  // "Small" becomes "small". "Kafka", "REST" and a name I do not know stay.
  const small = /^\p{Lu}\p{Ll}+$/u.test(first) && !extractSkills(first).size && (words.length === 1 || THING.test(first) || COMMON.test(first));
  const start = small ? raw.replace(first, first.toLowerCase()) : raw;
  const none = /s$/i.test(last) || NO_ARTICLE.test(last) || HAS_ONE.test(first);
  return `${verb} ${none ? '' : /^intake$/i.test(last) || new RegExp(`${last}\\*{0,2} of\\b`, 'i').test(raw) ? 'the ' : `${article(small ? first.toLowerCase() : first)} `}${start}`;
}

/** The answers that I offer, with the line that each makes. */
const WAYS = [['built', 'Built it', 'Built'], ['helped', 'Built it with others', 'Helped build'], ['ran', 'Kept it running', 'Maintained']];
/** They told me already what they did there, in an answer about this line. */
const toldOf = (line, told) => told.split('\n').some((one) => flat(one).includes(flat(line)) && /(?:^|[.:;!?"]\s*|\bI )(?:built|wrote|made|created|developed|helped|maintained|designed|set up|ran|led|implemented)\b/i.test(plain(one.replace(/^[-*]\s+/, '')).slice(line.length)));

/** @typedef {{ line: string, was: string, sign: string, ways: { value: string, say: string, line: string }[] }} Unsaid `was`: the line as it stands in the file, with the `sign` of the list. */
/** The lines of their jobs to ask about, the newest job first. @param {string} cv @param {string} [told] what they told me since @returns {Unsaid[]} */
export function unsaid(cv, told = '') {
  const rows = cv.split(/\r?\n/).filter((row) => LISTED.test(row));
  return newestFirst(jobsOf(cv).filter((job) => !isBreak(job)), (job) => job.dates).flatMap(({ bullets }) => bullets).flatMap((line) => {
    const [was, again] = rows.filter((row) => plain(row.replace(LISTED, '')) === line);
    if (!was || again || !thingIn(line) || toldOf(line, told)) return [];
    const [sign] = was.match(LISTED);
    return [{ line, was, sign, ways: WAYS.map(([value, say, verb]) => ({ value, say, line: `${sign}${saying(verb, was.slice(sign.length))}` })) }];
  }).slice(0, AT_MOST);
}
