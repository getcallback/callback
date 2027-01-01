/** The one-page CV for one job: Opus chooses and words it, the engine's own checks decide if it passes. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renameSyncWithRetry } from '../engine/lib/rename-retry.mjs';
import { inDigits } from '../web/src/lib/money.mjs';
import { newestFirst } from '../engine/cv-experience-order.mjs';
import { runCli as drawCv } from '../engine/build-cv-html.mjs';
import { applyManifestRow, launchChromium } from '../engine/generate-pdf.mjs';
import { extractSkills } from '../engine/skill-extract.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { withPipelineLock } from '../engine/pipeline-lock.mjs';
import { injectThemeStyle, readStyleTokens } from '../engine/theme-style.mjs';
import { resolvePdfIndexPath, writeFileAtomic } from '../engine/tracker-utils.mjs';
import { auditAts, isPass } from '../engine/verify-ats.mjs';
import { runCli as checkFacts, stripMarkup } from '../engine/verify-cv-facts.mjs';
import { byFacts, lineSaying, loose, projectLines } from '../web/src/lib/cv-page/edits.mjs';
import { askClaude } from './claude.mjs';
import { loadPost } from './job-reads.mjs';
import { readJson, saveKit } from './kits.mjs';
import { HALF_EMPTY, waiting } from './more-on-cvs.mjs';
import { onPage, plainSkills, RANK, titlesIn, unheldDegree } from './claims.mjs';
import { whoHires } from './companies.mjs';
import { run, slug, today } from './evaluate.mjs';
import { asChange, changesIn, sameChange, MOVES, scaleOf, secondsIn, stillInvented, wrongFigures } from './figures.mjs';
import { fullWords } from './full-words.mjs';
import { fuller, otherWays, printed, swapLine, worthMore } from './cv-lines.mjs';
import { ownSummary, schoolExams, sectionOrder, withDates, withMarks, yearsOn } from './grow.mjs';
import { candidateOwnWords, voiceIssues, voiceTellMessage } from '../engine/cv-voice.mjs';
import { CARRIES, CO_WORK, droppedCredit, flat, foreignName, historyLines, historyParts, inHistory, inOnePart, inventedLink, isTheirTool, isTheirTrade, leakedPay, ledNobody, namesOnly, newNames, newWording, opensAsDuty, problems, sameCount, saysMore, sentences, sharedWords, standsIn, unknownName, unlinked, yearsGiven, yearsIn } from './grounding.mjs';
import { pagePicture } from './page-picture.mjs';
import { openPrinter, printPdf } from './printer.mjs';
import { approvedCv, hidePrivatePay, houseRules, isBreak, isIntern, mayHaveLeft, neverSay, pagesOf, paperFor, privatePay, profileSections, readProfile, yearsOfExperience } from './person.mjs';
import { knownOf, theirWords, toldElsewhere } from './told.mjs';
import { trackOf } from './rounds.mjs';
import { list, shape } from './schema.mjs';
import { allLanguages, isAdjective, levelIn, spokenLevel } from './spoken.mjs';
import { ownPermit, permitWords, placeFor, wantsPermit } from './sponsor.mjs';
import { deniedClaim, plainLines, untrueOn } from './untrue.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CODE_ROOT = path.dirname(HERE);
const TEMPLATE = path.join(CODE_ROOT, 'templates', 'one-page', 'cv-template.one-page.html');
const designRules = () => readFileSync(path.join(CODE_ROOT, 'modes', 'pdf', 'one-page.md'), 'utf8').trim();
/** A page with less than this on it, in percent, is printed larger: small type on a half-empty page looks like a mistake. Null when they chose a size themselves. */
export const largerType = () => (readStyleTokens()['--font-size'] ? null : { under: 75, style: { '--font-size': '10pt' } });
/** The type a page was printed in when that is smaller than today's, or null. A page that was written to fill it keeps it for as long as it does not fit in today's. @param {string | null} html its file */
export function smallerType(html) {
  if (!html || readStyleTokens()['--font-size'] || !existsSync(html)) return null;
  const [was, now] = [html, TEMPLATE].map((file) => Number([...readFileSync(file, 'utf8').matchAll(/--font-size:\s*([\d.]+)pt/g)].at(-1)?.[1]));
  return was < now ? { style: { '--font-size': `${was}pt` }, more: now / was } : null;
}
/** After this many tries a page that is only a little loose is accepted. A wrong fact never is. */
const TRIES_FOR_POLISH = 3;
const TRIES = 5;

/** Two jobs at one company are two entries, so a job is named by its title and company. */
const jobName = (job) => `${job.role}, ${job.company}`;

const text = { type: 'string' };

/** What they told me beside this CV, as a change to ask the writer for, with whatever else they asked. `done`: the writer has had it, and it stays to be shown beside its gap. `gone`: they took it back after that. */
export const withTold = (told, wish) => [...told.map(({ about, words, gone }) => (gone
  ? `About "${about}" they told me "${words}", and they have taken that back. Take out whatever on the page rests on it.`
  : `Nothing on the page showed this: "${about}". They have just told me: "${words}". It is in their history now. Put it on the page where that work belongs, as a sentence of its own that stays close to their words and claims no more.`)), wish].filter(Boolean).join('\n') || null;

/**
 * The same list once a CV was written with `had`: what they said in the meantime still waits, and what they took back in the meantime has to come out.
 * `asks`: the needs on the new page. One can be worded in another way there, and what they told me moves with it, or I would ask again.
 */
export const toldAfter = (now, had, asks = []) => {
  const beside = (said) => (asks.some(({ need }) => need === said.about) ? said : { ...said, about: asks.find(({ need }) => !saysMore(said.about, need, 1) && !saysMore(need, said.about, 1))?.need ?? said.about });
  const seen = (list, { fact, gone }) => list.some((said) => said.fact === fact && Boolean(said.gone) === Boolean(gone));
  return [...now.flatMap((said) => (!seen(had, said) ? said : said.gone ? [] : { ...said, done: true })).map(beside), ...had.filter((said) => !said.gone && !now.some(({ fact }) => fact === said.fact)).map((said) => ({ ...said, gone: true }))];
};

/** Building software is one kind of work, whichever part of it a title names. Null for a title I cannot place. */
const kindOf = (title) => { const track = trackOf(title); return /^(?:backend|frontend|fullstack)$/.test(track) || (!track && /\b(?:software|developer|programmer|sde|swe)\b/i.test(title)) ? 'software' : track; };
/** Whether the page may need a summary: they have held a job, and the last one or most of their years were another kind of work than this one. @param {string} title of the job they want */
export const changesWork = (approved, title) => {
  const held = newestFirst(approved.experience, (job) => job.dates).filter((job) => !isBreak(job) && !isIntern(job));
  const same = held.filter((job) => kindOf(job.role) && kindOf(job.role) === kindOf(title));
  return held.length > 0 && (!same.includes(held[0]) || yearsOn({ experience: same }) < yearsOn({ experience: held }) / 2);
};

/** Whether their jobs fill so little of a page that the projects have to carry it, and may say more than one thing each. */
const restsOnProjects = ({ experience, projects = [] }) => experience.flatMap((job) => job.bullets).length <= 8 && projects.length > 0;
/** @param {string[]} needs what an earlier page for this job was already held to. The next one is held to the same. `summary`: whether the page may have one. `points`: whether a project may have bullets */
export function cvSchema(approved, needs = [], wish = null, summary = false, points = restsOnProjects(approved)) {
  const jobs = approved.experience.filter((job) => !isBreak(job));
  return shape({
    headline: text,
    ...(summary && { summary: { type: ['string', 'null'], description: 'When they ask for a summary, or for words about them at the top of the page, it goes here, and one in <cv_now> stays. If neither: null when their jobs were this kind of work under other names. When most of their years were another kind of work, such as nine years of teaching before a first year as a developer, the reader wonders how the two fit, and this says it: a title they have held and what they have done that this job needs, then what the years before were and what of it this job can use. One or two plain sentences from their history, each held to it like a bullet, with no wish and no praise. At most 250 characters. With its heading it takes four of the printed lines' } }),
    experience: list(jobs.length, shape({ job: jobs.length ? { enum: jobs.map(jobName) } : text, bullets: list(10) })),
    projects: list(5, shape({ name: { ...text, description: 'Its name exactly as their history has it, with nothing added' }, badge: text, description: { ...text, description: 'What it is, what they did in it and what came of it, in one or two printed lines' },
      ...(points && { bullets: { ...list(3), description: 'Up to three more lines for a project that is among their best proof: a decision they took and why, what went wrong and how they solved it, who uses it and how that is known. Each stands under the description, says something new and is held to their history like a bullet of a job. Empty for a small project' } }) })),
    skills: list(7, shape({ category: text, items: { ...text, description: 'Separated by " | ". What an employer types into a search: tools, languages, methods, standards. "Planning" and "Calm in a loud room" are none, also when their own CV has them here. One thing alone makes no row: it stands with what it is closest to' } })),
    awards: list(6, shape({ title: text, org: text })),
    certifications: list(5, shape({ title: text, url: text })),
    asks: list(14, shape({ need: { ...(needs.length ? { enum: needs } : text), description: 'One requirement from the post that a CV can show, nice-to-haves included. Where they live, a permit and the days they are free are none' }, line: { type: ['string', 'null'], description: 'The exact line on the page that proves it, or null when nothing does. A line about work comes before a row of skills, which only names the tool' } })),
    left_out: list(24, shape({ what: { ...text, description: 'Something in their history that is not on the page' }, why: { ...text, description: 'What this job or the room on the page had to do with it, in a few words. They never saw your drafts or what the checks sent back, so neither is a reason' }, for_room: { type: 'boolean', description: 'True when it is proof this job would ask about and only the room kept it off the page' }, weak: { type: 'boolean', description: 'True when it would make them look weaker on any page, for any job: what nearly everyone in their field has done. False for real work that only does not fit this job' } })),
    ...(wish && { not_done: { ...list(5), description: 'Each part of the change asked for that this page does not have, with the reason, as one short sentence to them ("I kept the first line, because..."). Empty when it has everything' } }),
  });
}

const WORK = 'engineer|developer|programmer|scientist|analyst|designer|researcher|architect|manager';
const IS_TITLE = new RegExp(`\\b(?:${WORK}|lead)$`, 'i');
/** What they call themselves at the top of their own CV: "Frontend developer who builds forms. Web designer at Kite" gives both. @param {string} facts */
const callThemselves = (facts) => ownSummary(facts).split(/(?<=[.!?;])\s+|\n/).flatMap((one) => one.match(new RegExp(`^(?:(?:an?|the) )?((?:[\\p{L}\\d+#/-]+ ){0,3}(?:${WORK}))\\b`, 'iu'))?.[1] ?? []);
/** More than this and it is no headline: it is read in one look, under the name. */
const HEADLINE_WORDS = 7;
/** The titles of the jobs they have had, without what stands behind them: "Backend Engineer (contract)" is "Backend Engineer", and so is "Backend Engineer II - Payments". "Data Scientist / ML Engineer" is two, and "UI/UX Designer" is one. */
const titlesHeld = ({ experience }) => [...new Set(experience.filter((job) => !isBreak(job) && !isIntern(job)).flatMap((job) => {
  const role = job.role.replace(/\s*[(,|].*/, '');
  const [first, ...more] = role.split(/\s*\/\s*|\s+[-\u2013\u2014]\s+/).map((part) => part.replace(/\s+(?:I{1,3}|IV|V|\d)$/, ''));
  return IS_TITLE.test(first) ? [first, ...more.filter((part) => /\s/.test(part) && IS_TITLE.test(part))] : [role];
}))];
/** Where the title of a headline ends and the work begins: "Backend Engineer building payment APIs". */
const ITS_WORK = /:|\s(?:who|that|for|with|(?!(?:learning|engineering|testing|computing|marketing)\b)\p{Ll}{2,}ing)\s/u;
/** Why a new headline is no headline yet, or null. For the writer alone: what they type themselves is theirs. @param {object} approved the CV they approved */
export function longHeadline(headline, approved) {
  const words = headline.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  // "Programmer Analyst" is one title when they have held it, and "building developer tools" names none.
  const front = titlesHeld(approved).sort((a, b) => b.length - a.length).reduce((text, title) => text.replaceAll(title.toLowerCase(), 'engineer'), headline.split(ITS_WORK)[0].toLowerCase());
  const titles = front.match(new RegExp(`\\b(?:${WORK})s?\\b`, 'g')) ?? [];
  return words > HEADLINE_WORDS ? `the headline "${headline}" has ${words} words, and ${HEADLINE_WORDS} is the most it may have. Keep one title and what they build or run that this job needs most.`
    : titles.length > 1 ? `the headline "${headline}" gives them two titles. Keep the one that is nearer to this job: the titles of their jobs stand right below.` : null;
}

/**
 * A recruiter looks for the job title first. The place and the dates stand elsewhere on the page. @param {object} approved the CV they approved @param {string} facts all they told me
 * @param {boolean} typed they may call themselves less than they were: a Staff AI Engineer who wants to go out as "AI Engineer". I never do that for them.
 * @returns {{ fix: string, title: string, why: string } | null} `fix`: for the writer. `title` and `why`: for them, when they typed it.
 */
function headlineFault(headline, approved, facts = '', typed = false) {
  const jobs = approved.experience.filter((job) => !isBreak(job));
  const held = titlesHeld(approved);
  const said = flat(headline);
  // "Tech lead for the ledger" in a job of theirs makes them a tech lead, whatever the title of that job was.
  const done = flat(jobs.flatMap((job) => job.bullets ?? []).join('\n'));
  const higher = (said.match(RANK) ?? []).find((rank) => !flat(jobs.map((job) => job.role).join(' ')).includes(rank) && !(said.match(new RegExp(`\\p{L}+ ${rank}\\b`, 'u')) ?? []).some((two) => done.includes(two))) ?? unheldDegree(headline, JSON.stringify(approved.education ?? ''));
  const from = headline.match(/\b(?:ex|formerly|previously)\b(?:[- ]at)?[- ]([\p{L}\p{N}]+)/iu)?.[1];
  const start = held.length ? `Start with a title you have held: ${held.join(', ')}.` : 'Take it out.';
  const fault = (fix, title, why = start) => ({ fix: `the headline "${headline}" ${fix}`, title, why });
  // Someone who has not had a job yet has no title to start with, so the page starts with what they studied.
  const early = !held.length && headline.match(/\b(?:engineer|developer|programmer|scientist|analyst|designer|researcher)\b/i)?.[0];
  return early ? fault(`calls them "${early}", and they have not had such a job. Start with what they studied, as in "Computer engineering graduate".`, `Your history has no job as "${early}" yet.`, 'Start with what you studied.')
    : held.length && ![...held, ...callThemselves(facts), ...(typed ? held.map((title) => title.replace(/^(?:senior|sr\.?|staff|principal|lead) /i, '')).filter((title) => title.includes(' ')) : [])].some((title) => said.includes(flat(title))) ? fault(`names no job title they have held. Start it with one of: ${held.join(', ')}.`, `"${headline}" names no job title from your history.`)
    : higher ? fault(`says "${higher}", which they have not been or done. Use one of the titles they have held: ${held.join(', ')}.`, `Your history does not back up "${higher}".`)
    : from && !approved.experience.some((job) => flat(job.company).includes(flat(from))) ? fault(`names "${from}", where they have not worked.`, `Your history does not say that you worked at "${from}".`, 'Take it out.')
    : /\b(?:19|20)\d\d\b/.test(headline) ? fault('has a year in it. Use the title and keywords only.', 'The headline has a year in it.', 'Your jobs below give the years.') : null;
}
/** "About 8 years: Java, React" reads as eight years of each, also when React came this year. For the writer alone: what they type themselves is theirs. @param {string} facts what they told */
export function yearsOfTools(headline, { experience }, facts) {
  const years = Math.max(0, ...yearsIn(headline));
  const used = (tool) => yearsOn({ experience: experience.filter(({ context, bullets }) => extractSkills([context, ...bullets].join('\n')).has(tool)) });
  const newer = years ? [...extractSkills(headline)].filter((tool) => used(tool) < years - 1 && !yearsGiven([tool], facts, (said) => said >= years - 1)) : [];
  return newer.length ? `the headline "${headline}" reads as ${years} years of ${newer.join(' and of ')}, and their jobs show fewer. Leave the years out: the dates below give them.` : null;
}
export const headlineProblem = (headline, approved, facts) => headlineFault(headline, approved, facts)?.fix ?? null;

const JOB = /^(?:(?!(?:an?|the|to|of|for|by|in|as)\b)[\p{L}\d+#.-]+ ){0,3}(?:engineer|developer|programmer|scientist|analyst|designer|researcher|architect|manager)$/u;
/** The jobs a summary opens with: "Teacher turned software developer who" has one of a kind that is hired here. */
const openingTitles = (summary) => flat(summary ?? '').split(/[.:;](?:\s|$)|\b(?:who|whose|with|that)\b/)[0].split(/,|\/|&|\b(?:and|turned)\b/).map((part) => part.trim().replace(/^(?:an?|the) /, '')).filter((part) => JOB.test(part) && !titlesIn(part).length);
/** The titles a page claims outside its headline that nothing in `known` has. "Senior engineer" is a fair short form of "Senior Software Engineer". A summary has to open on a title they have held in one of their `jobs`. */
export function unheldTitles(cv, known, jobs = cv.experience) {
  const roles = jobs.filter((job) => !isBreak(job) && !isIntern(job)).map((job) => flat(job.role));
  const isHeld = (title) => roles.some((role) => title.split(' ').every((word) => role.split(/[\s,/()|-]+/).includes(word)) || (title.includes(role.replace(/\s*[(,|].*/, '')) && (title.match(RANK) ?? []).every((rank) => role.includes(rank))));
  const held = titlesIn(known).map((title) => new Set(title.split(' ')));
  const lines = [...plainLines(cv), ...cv.experience.map((job) => job.context), ...(cv.projects ?? []).map((project) => project.badge), ...(cv.skills ?? []).map((group) => group.items)].filter(Boolean);
  return [...openingTitles(cv.summary).filter((title) => !isHeld(title)).map((value) => ({ kind: 'title', value, line: sentences(cv.summary)[0] })), ...lines.flatMap((line) => titlesIn(line).filter((title) => !held.some((words) => title.split(' ').every((word) => words.has(word)))).map((value) => ({ kind: 'title', value, line })))];
}

const SAME_WORD = { publication: 'publish', publications: 'publish', talk: 'speak', talks: 'speak', led: 'lead', taught: 'teach', spoke: 'speak', spoken: 'speak', wrote: 'write', built: 'build' };
const rootOf = (word) => (SAME_WORD[word] ?? word).replace(/iz(?=[aei])/, 'is').replace(/(?:ungen|ung|ing|ed|en|es|s|e|y)$/, '');
/** With less than four letters left, "Daten" also stays whole, so that "Datenauswertung" finds it. */
const rootsOf = (text) => (flat(text).match(/\p{L}+/gu) ?? []).flatMap((word) => { const short = rootOf(word); return short.length < 4 ? [word, short] : short; });
/** Words that a skill can have and that say nothing of what it is. */
const HOLLOW = /^(?:skills?|abilit\w+|experience\w*|knowledge|strong|excellent|solid|advanced|basic|professional|languages?|kenntnisse|erfahrung)$/;
/** Whether a word of a skill is in their history in this form or a longer or a shorter one: "mentoring" is in "mentored two engineers". */
const hasTrace = (item, known) => {
  const telling = (flat(item).match(/\p{L}+/gu) ?? []).filter((word) => word.length > 3 && !CARRIES.has(word) && !HOLLOW.test(word)).map(rootOf);
  return !telling.length || telling.some((word) => known.some((other) => word === other || (Math.min(word.length, other.length) > 3 && (word.startsWith(other) || other.startsWith(word)))));
};
/**
 * The skills of a page in plain words, against their history. The tools are checked with the finished page.
 * `wrong`: a language it never names, or names with a lower level. `fresh`: what no word of it shows, for them to check.
 */
function newSkills(skills, approved, own) {
  const itemsOf = (groups) => (groups ?? []).flatMap(({ items }) => items.split('|')).map((item) => item.trim()).filter(Boolean);
  const theirs = itemsOf(approved.skills);
  const [history, known] = [[...own, ...theirs], [...new Set(rootsOf([...own, ...theirs].join('\n')))]];
  const [unnamed, better, fresh] = [[], [], []];
  for (const item of itemsOf(skills)) {
    if (theirs.some((other) => flat(other) === flat(item)) || extractSkills(item).size) continue;
    // "UI polish" is no Polish, and "German market" no German.
    const spoken = allLanguages().filter(({ name, named }) => { const [said] = item.match(named) ?? []; return said && (flat(said) !== flat(name) || (/^\p{Lu}/u.test(said) && !isAdjective(item, name))); }).map((one) => spokenLevel(one, history));
    if (spoken.includes(null)) unnamed.push(item);
    else if (spoken.some((level) => levelIn(item) > Math.max(level, 0))) better.push(item);
    else if (spoken.length ? spoken.includes(-1) : !/[^\p{Script=Latin}\P{L}]/u.test(item) && !hasTrace(item, known) && !isTheirTrade(item, history.join('\n'))) fresh.push(item);
  }
  const quoted = (items) => items.map((item) => `"${item}"`).join(' and ');
  return { fresh, wrong: problems(
    unnamed.length && `their history never names the language in ${quoted(unnamed)}. Leave it out.`,
    better.length && `${quoted(better)} claims more than their history says of that language. Say it with the level that stands there, or name the language alone.`,
  ) };
}

/** A line of one employer, or of a project of their own, under another one. It is wrong for sure only when it is nearly all that line, and nothing they told me comes half as near to it for this employer. */
function underAnother({ experience }, approved, facts) {
  const plain = (line) => flat(unlinked(line).replaceAll('**', '').replace(/^[-*]\s+/, ''));
  const theirs = [...approved.experience, ...(approved.projects ?? []).map(({ name, description, bullets = [] }) => ({ company: name, context: description, bullets, own: true }))]
    .flatMap(({ company, context, bullets, own }) => [context, ...bullets].filter(Boolean).map((line) => ({ company, own, line: plain(line) })));
  // What stands only in their notes can be of any job.
  const all = [...theirs, ...historyLines(facts).map((line) => ({ company: null, line: plain(line) })).filter(({ line }) => !theirs.some((one) => one.line === line || (one.own && line.includes(one.line))))];
  return experience.flatMap(({ company, bullets }) => bullets.flatMap((bullet) => {
    const near = all.map((one) => ({ ...one, shared: sharedWords(bullet, one.line) }));
    const nearest = (some) => near.filter(some).reduce((best, one) => (one.shared > (best?.shared ?? 0) ? one : best), null);
    const [other, here] = [nearest((one) => one.company && one.company !== company), nearest((one) => !one.company || one.company === company)];
    return other && other.shared > 2 && other.shared >= 0.75 * sharedWords(bullet, bullet) && 2 * (here?.shared ?? 0) <= other.shared ? [`"${bullet}" stands under ${company}, and their history has it ${other.own ? 'as their project' : 'at'} ${other.company}. Put it under that ${other.own ? 'project' : 'job'}, or leave it out.`] : [];
  })).join(' ') || null;
}

/** What only their history can settle, before the page is built. `fresh` are the lines a rule cannot settle, for them to check. */
export function unproven(payload, approved, facts, post = '') {
  const { experience, projects = [], awards = [], certifications = [] } = approved;
  const own = [...historyLines(facts), ...experience.flatMap((e) => e.bullets), ...[...projects, ...awards, ...certifications].map((item) => `${item.name ?? item.title}: ${item.description ?? item.org ?? ''}`)];
  const lines = plainLines(payload);
  const all = `${facts} ${JSON.stringify(approved)}`;
  const { title = '' } = payload.candidate;
  const figures = wrongFigures(lines, all, own);
  const skills = newSkills(payload.skills, approved, own);
  const parts = togetherIn(facts, approved);
  const claims = onPage([...lines, ...(payload.projects ?? []).filter((project) => project.badge).map((project) => project.badge)], own.join('\n\n'), approved, facts);
  return {
    wrong: problems(
      title !== (approved.candidate.title ?? '') && headlineProblem(title, approved, facts), // the one on their own CV is theirs
      foreignName([...payload.projects.map((p) => p.name), ...payload.awards.map((a) => a.title), ...payload.certifications.map((c) => c.title)], own),
      unknownName([namesOnly(title, post), ...lines], all), droppedCredit(lines, own), underAnother(payload, approved, facts), figures.wrong, ledNobody(lines, own), claims.wrong, plainSkills(payload.skills ?? [], facts), skills.wrong,
    ),
    fresh: [...newWording(lines, own).filter((sentence) => !inOnePart(sentence, parts)), ...figures.unsure, ...claims.unsure, ...skills.fresh, ...(newNames(title, all).length ? [title] : [])],
  };
}

const nameOf = (item) => flat(unlinked(item.name ?? item.title));
const LINKED = /\]\(/;
/** Its name as their own CV has it, so a link they put on it is not lost when a page is written. One without a link takes the one that the writer found in their history. */
const asTheirs = (items, key, theirs = []) => items.map((item) => { const own = theirs.find((one) => nameOf(one) === nameOf(item))?.[key]; return { ...item, [key]: own && (LINKED.test(own) || !LINKED.test(item[key])) ? own : item[key] }; });
/** A paper or a talk keeps its year at the right, once. */
const dated = (awards, theirs = []) => awards.map((award) => { const year = theirs.find((one) => nameOf(one) === nameOf(award))?.year; return year ? { ...award, year, org: award.org.endsWith(year) ? award.org.slice(0, -year.length).replace(/[,|(\s]+$/, '') : award.org } : award; });

/**
 * The writer's choices laid over the facts it is not allowed to change. A line copied from their history is written in full here, because `inFull` leaves a copy alone. Jobs in an order that hides newer work are put newest first, because no employer reads a page that does.
 * `permit`: see permitWords. `look`: see lookOf.
 */
export function cvPayload(approved, written, { permit = null, look = {} } = {}) {
  const { own, ...set } = look;
  return {
    ...approved, ...set,
    candidate: { ...approved.candidate, title: written.headline, ...(permit && { permit }), ...own, ...(own && { own }) },
    ...(written.summary && { summary: fullWords(written.summary) }),
    experience: newestFirst(approved.experience, (job) => job.dates).map((job) => ({ ...job, bullets: (written.experience.find((w) => w.job === jobName(job))?.bullets ?? []).map(fullWords) })).filter((job) => job.bullets.length || isBreak(job)),
    projects: asTheirs(written.projects, 'name', approved.projects).map((project) => ({ ...project, description: fullWords(project.description), ...(project.bullets && { bullets: project.bullets.map(fullWords) }) })),
    // The section is called Skills already.
    skills: written.skills.map((group) => (/^skills$/i.test(group.category) ? { ...group, category: '' } : group)), awards: dated(asTheirs(written.awards, 'title', approved.awards), approved.awards), certifications: asTheirs(written.certifications, 'title', approved.certifications),
  };
}

/** The schools of a page that is only changed: one that they took off stays off until they ask for it. A school on the page that their history has no more was put right there, so then all of them are taken as they are now. */
const schoolsOf = ({ education = [] }, now, asked) => {
  const on = new Set((now.education ?? []).map((one) => flat(one.title)));
  const known = new Set(education.map((one) => flat(one.title)));
  return [...on].every((title) => known.has(title)) ? education.filter((one) => on.has(flat(one.title)) || sharedWords(one.title, asked) > 0) : education;
};
/** What a new CV takes from their main one, and what a page that is only changed keeps: the order of its sections, their names, what they hid or added, and how it looks. */
export const lookOf = (approved, now = null, asked = '') => (now
  ? { ...(approved.education && { education: schoolsOf(approved, now, asked) }), ...Object.fromEntries(['order', 'moved', 'sections', 'hidden', 'more', 'design', 'marks'].map((key) => [key, now[key]])), ...(now.candidate?.own && { own: now.candidate.own }) }
  : { order: approved.moved ? approved.order : sectionOrder(approved) });

/** For someone who chose two pages. Everything the writer was told is about one. */
const TWO_PAGES = `They have more than ten years of work and chose up to two pages, so where a rule says one page, read two. Many readers never turn the page, so the first one has to win the interview alone: what this job needs most, and the newest jobs. The second holds the older jobs, the projects and the rest, and is at least half full. When one page says it all, stop there.`;

/** Printed lines on one page, at the usual size. The heading of a section takes two. */
const LINES = { a4: 52, letter: 48 };
/** The room for what the writer chooses, once the headings, the jobs and the education have theirs. A page that runs over is refused, and written again from the start. */
export const roomFor = (approved, pages = 1) => {
  const { experience = [], education = [], more = [], page_format: format } = approved;
  const sections = ['experience', 'projects', 'skills', 'awards', 'certifications', 'education'].filter((name) => approved[name]?.length && !approved.hidden?.includes(name)).length;
  return Math.max(12, pages * (LINES[format] ?? LINES.a4) - 2 * sections - more.reduce((sum, { id, lines }) => sum + (approved.hidden?.includes(id) ? 0 : 2 + lines.length), 0) - experience.reduce((sum, job) => sum + (job.context ? 2 : 1), 0) - education.length);
};

const outputOf = (err) => `${err.stdout ?? ''}\n${err.stderr ?? ''}`;
const complaints = (output) => output.split('\n').map((line) => line.trim()).filter((line) => /^(❌|⚠️|🚫|✗|✖|-\s|•\s)|error:/i.test(line)).join(' ').slice(0, 1800);

/** What no other wording of the page can fix, because only they hold it, in words they can act on. */
const ONLY_THEY = [
  [/No email address found/, () => 'Your CV has no email address, and employers write to you there. Add it on the You page, then try again.'],
  [/No font on this computer has these letters: (.+)/, ([, letters]) => `This computer has no font for these letters on your CV: ${letters.slice(0, 60)}. They would print as empty boxes, so I made no PDF. Write those words in Latin letters, then try again.`],
  [/Very little selectable text/, () => 'There is too little on your CV to make a page of it. Add what you worked on, on the You page, then try again.'],
  [/Missing standard section heading\(s\): ([^.]+)\. ATS/, ([, names]) => `Your CV has nothing under ${names.toLowerCase().replaceAll(', ', ' or ')}, and employers' systems look for both. Add them on the You page, then try again.`],
  [/experience\[(\d+)\] is missing dates/, ([, at], { experience }) => `I cannot finish your CV before I know when you were at ${experience[at].company}. Tell me on Today, then try again.`],
  [/experience\[(\d+)\] is missing (\w+)/, ([, at, what], { experience }) => `Your job as ${experience[at].role || experience[at].company} has no ${what === 'role' ? 'job title' : what} on your CV. Add it under Your work, then try again.`],
  [/The (?:employment-dates|education) "([^"]+)"/, ([, said]) => `Your CV says "${said}", and Your work does not say that any more. Make the two say the same, then try again.`],
];
const onlyThey = (wrong, payload) => ONLY_THEY.map(([said, say]) => { const found = wrong.match(said); return found && say(found, payload); }).find(Boolean) ?? null;
/** Stops the tries at once: another draft would fail the same way, and so would a CV for another job (`firstReady`). Each one costs them. */
const theirs = (message) => Object.assign(new Error(message), { theirs: true });

/** The words a check refused, as they stand on the page: a claim it found, or what its message quotes. */
const refusedWords = (wrong, facts) => [...new Set(facts ? [...facts.invented, ...facts.unsupportedFacts.map(({ value }) => value), ...facts.forbidden] : [...wrong.matchAll(/"([^"\n]{2,})"/g)].map(([, words]) => words))];

/**
 * The same page without the lines that hold these words, and with each of those lines in `left_out`. The headline becomes the title they hold or held last,
 * and a job that loses every line gets one back from their own CV, because a job that is gone looks like years without one.
 */
export function withoutLines(written, words, approved) {
  const plain = (text) => flat(text ?? '').replace(/(?<=\d),(?=\d)/g, '');
  const whole = (word) => new RegExp(`(?<![\\p{L}\\p{N}])(?<!\\d\\.)${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])(?!\\.\\d)`, 'u');
  const all = [written.headline, written.summary, ...written.experience.flatMap((job) => job.bullets), ...written.projects.flatMap((one) => [one.name, one.badge, ...projectLines(one)]), ...written.awards.flatMap((one) => [one.title, one.org]),
    ...written.certifications.map((one) => one.title), ...written.skills.flatMap((group) => group.items.split(' | ')), ...written.asks.map((ask) => ask.line)].map(plain);
  // The checks say a figure in their own way ("94772 users"). So a line goes for the claim word for word. Only when no line has it, for its figure beside its words, and then for its figure alone.
  const refused = words.map((said) => {
    const [figures, others] = [plain(said).match(/\d+(?:\.\d+)?/g) ?? [], plain(said).match(/\p{L}{3,}/gu) ?? []];
    const ways = [[whole(plain(said))], ...(figures.length ? [[...figures, ...others].map(whole)] : []), ...(figures.length && others.length < 3 ? [figures.map(whole)] : [])];
    return { said, has: (ways.find((way) => all.some((line) => way.every((word) => word.test(line)))) ?? ways[0]) };
  });
  const wrongIn = (...texts) => refused.find(({ has }) => texts.some((text) => has.every((word) => word.test(plain(text)))))?.said ?? null;
  const gone = [];
  const kept = (list, texts, name = (one) => one) => list.filter((one) => {
    const wrong = wrongIn(...texts(one));
    const what = name(one).replaceAll('**', '');
    if (wrong) gone.push({ what, why: `I could not find ${wrong === what ? 'this' : `“${wrong}”`} in your history.` });
    return !wrong;
  });
  const own = (texts) => (one) => texts.map((key) => one[key]);
  return {
    ...written, headline: wrongIn(written.headline) ? newestFirst(approved.experience, (job) => job.dates).find((job) => !isBreak(job))?.role ?? approved.candidate.title : written.headline, ...(written.summary && wrongIn(written.summary) && { summary: null }),
    experience: written.experience.map((job) => {
      const bullets = kept(job.bullets, (line) => [line]);
      return { ...job, bullets: bullets.length || !job.bullets.length ? bullets : (approved.experience.find((one) => jobName(one) === job.job)?.bullets ?? []).filter((line) => !wrongIn(line)).slice(0, 1) };
    }),
    projects: kept(written.projects, own(['name', 'badge', 'description']), (one) => one.name).map((one) => (one.bullets ? { ...one, bullets: kept(one.bullets, (line) => [line]) } : one)), awards: kept(written.awards, own(['title', 'org']), (one) => one.title), certifications: kept(written.certifications, own(['title']), (one) => one.title),
    skills: written.skills.map((group) => ({ ...group, items: kept(group.items.split(' | '), (item) => [item]).join(' | ') })).filter((group) => group.items),
    asks: written.asks.map((ask) => (wrongIn(ask.line) ? { ...ask, line: null } : ask)), left_out: [...gone, ...(written.left_out ?? [])],
  };
}

const lostJobs = (payload, approved) => (approved.experience.some((job) => !isBreak(job) && job.bullets.length) && payload.experience.every(isBreak) ? 'the page has none of their jobs. Under experience, give the jobs in their history their lines.' : null);
/** What they read when the summary of their history, or the exams of their school, are not on the page. */
const notOn = ({ payload, data }, own, exams) => [
  ...(!payload.summary && ownSummary(own) && !data.left_out.some(({ what }) => /summary/i.test(what)) ? [{ what: 'Your summary', why: 'The top of the page already says what you do. Ask for it back, and it goes there.' }] : []),
  ...(exams.some(({ title }) => [...(payload.education ?? []).map((one) => one.title), ...data.left_out.map(({ what }) => what)].some((said) => said.includes(title))) || !exams.length ? [] : [{ what: `Your school exams: ${exams.map(({ title }) => title).join(', ')}`, why: 'Your degree and your years of work say more. Ask for them back, and they go there.' }]),
];

/** Why no page came of it, and the one thing they can do. `words`: what the last draft was refused for. */
export const whyNoCv = (wrong, words) => (/allowed maximum is/.test(wrong) ? 'I could not fit your work on the page. Take out an older job or a project on the You page, then try again.'
  : words.length ? `Every page I wrote said something I could not find on your CV, at last “${words[0]}”. If it is true, add it on the You page in those words, then try again.`
  : 'I could not make a page of your CV that passed my checks. Look at your CV on the You page: each job needs a title, a company, dates and a line about the work. Then try again.');

/** What the fact check has against a page, as instructions for whoever wrote it. */
export function factFixes({ invented = [], unsupportedFacts = [], forbidden = [] }) {
  const said = (source) => (source ? ` Their history says: "${source.replace(/^[-*]\s+/, '')}"` : '');
  const keptBack = (f) => `Leave out "${f.value}" and everything about it: they keep it back.`;
  const fixes = {
    'ask-first': keptBack,
    hidden: keptBack,
    award: (f) => `"${f.value}" is not how their history words this award. Copy its line from the approved CV word for word, and keep it out of the bullets.`,
    drift: (f) => `"${f.value}" claims something their history does not${f.added?.length ? ` (${f.added.join(', ')})` : ''}.${said(f.sourceLine)} Keep to that claim and its verb.`,
    headline: (f) => f.fix,
    scope: (f) => `"${f.value}" claims more than their history does.${said(f.sourceLine)} Keep to that claim and its verb.`,
  };
  return [
    ...invented.map((value) => `"${value}" is not in their history. Use a number and noun exactly as the history pairs them, or leave it out.`),
    ...unsupportedFacts.map((f) => (fixes[f.kind] ?? ((other) => `The ${other.kind} "${other.value}" is not in their history under that name. Use the history's own name for it, or leave it out.`))(f)),
    ...forbidden.map((value) => `Take out "${value}".`),
  ].join('\n');
}

const figuresOf = (text) => new Set((text.match(/\d[\d.,]*\d/g) ?? []).filter((n) => !/^(?:19|20)\d\d$/.test(n)));
/** What belongs together in all they told me: each part of their history, and each line of the CV they approved with the lines that give two of its figures, because those are about the same work. */
const togetherIn = (facts, approved) => {
  const own = historyLines(facts).map((line) => ({ line, figures: figuresOf(line) }));
  return [...historyParts(facts), ...(approved ? plainLines(approved) : []).map((line) => {
    const figures = figuresOf(line);
    return [line, ...own.filter((other) => figures.intersection(other.figures).size > 1).map((other) => other.line)].join('\n');
  })];
};
/** The sentences of `lines`, as they read on this page, that bring together what their history says of different work: true or not, a rule cannot tell. */
export function mixed(lines, payload, facts, approved = null) {
  const parts = togetherIn(facts, approved);
  const page = plainLines(payload);
  return lines.flatMap((line) => sentences(page.find((own) => standsIn(line, own)) ?? line)).filter((sentence) => !inOnePart(sentence, parts));
}

/** "40 screens" is theirs when a line of their history speaks of screens and says "total was around 40": the number is called the total, and stands there with no other word to count. */
export const countedThere = (claim, lines) => {
  const [, n, noun] = claim.match(/^(\d[\d.,]*) (\p{L}+)$/u) ?? [];
  const total = new RegExp(`\\b(?:total|altogether|overall|in all)\\b(?:\\s+(?:was|is|of|at|came|to|around|about|roughly|nearly|almost|over)){0,3}\\s+${n?.replaceAll('.', '\\.')}(?![\\d,.]*\\d)`, 'i');
  const after = '(?:\\s+(?:in total|in all|altogether|overall))?'; // "Built the screens, 40 in total"
  return Boolean(n) && lines.some((line) => (total.test(line) || new RegExp(`(?<![\\d.,])${n.replaceAll('.', '\\.')}\\s+(?:in total|in all|altogether|overall)\\b`, 'i').test(line)) && new RegExp(`(?<![\\d.,])${n.replaceAll('.', '\\.')}${after}\\s*(?:[,;:)]|\\.(?!\\d)|$)`, 'i').test(line) && new RegExp(`(?<!\\p{L})${noun}(?!\\p{L})`, 'iu').test(line));
};

/** "S$", "US$" and "Rs" are money as "$" is. */
const MONEY = String.raw`(?:(?:[a-z]{1,3})?[$€£₹]|rs\.? ?)?`;
const FROM_TO = new RegExp(String.raw`\bfrom (?:\p{L}+ ){0,2}?${MONEY}(\d(?:[\d.]*\d)?)\s?(%|\p{L}+)?[^.;]{0,60}? to (?:\p{L}+ ){0,2}?${MONEY}(\d(?:[\d.]*\d)?)\s?(%|\p{L}+)?`, 'iu');
const TIMES = { one: 1, once: 1, two: 2, twice: 2, three: 3 };
const OFTEN = String.raw`(?:about |around )?(\d[\d.]*|${Object.keys(TIMES).join('|')})(?: \p{L}+){0,3}? (?:per|an?|each|every) (hour|day|week|month|quarter|year)\b`;
/** "From one release per quarter to one per week" went up, though both numbers are one. Null when their line does not say the same. */
function oftener(line, from) {
  const [said, theirs] = [line, from].map((words) => words.match(new RegExp(`\\bfrom ${OFTEN} to ${OFTEN}`, 'iu'))?.slice(1));
  if (!said || said.join() !== theirs?.join()) return null;
  const [was, is] = [said.slice(0, 2), said.slice(2)].map(([n, period]) => (TIMES[n] ?? Number(n)) / secondsIn(period));
  return Math.sign(is - was) || null;
}
/** These say the same of a piece of software, so one may stand for another. "Designed", "architected" and "led" each say more. */
const MADE = /^[-*\s]*(?:i )?(?:built|developed|created|made|implemented)\b/;
/** "Ticket reassignment down 23%" gives the way without a before and an after. */
const BY_SHARE = String.raw`\b(down|up) (?:by )?N\s?%|(?<![\d.])N\s?% (lower|fewer|less|down|higher|more|up)\b`;
const DOWN = /down|lower|fewer|less/;
/** Words that share the credit. A line that has one keeps its own verb. "Every delivery team uses it" and "used by 14 teams" name who it is for. */
const NOT_ALONE = new RegExp(String.raw`\b(?:involved|participated|helped|assisted|supported|contributed|worked (?:on|with)|under|guidance|we|our|(?<!(?<!\bwith )\b(?:every|each|all|\d+) (?:\p{L}+ )?)teams?|together|joint(?:ly)?|${CO_WORK}|vendors?|agenc(?:y|ies)|contractors?|outsourced)\b`, 'iu');
/** "Allows the hospital claims team to ask, and improved the productivity of the team" names who it is for, and no team they made it with. */
const FOR_A_TEAM = /\b(?:allow(?:s|ed|ing)?|lets?|letting|enabl(?:e[sd]|ing)|(?<!\b(?:responsible|work(?:s|ed|ing)?|intern(?:ed|ing|ship)?|engineers?|developers?|analysts?|leads?|led|consult(?:s|ed|ing|ants?)?|contract(?:s|ed|ing|ors?)?|freelanc(?:e[ds]?|ers?|ing)) )for) (?:an?|the|our|their) (?:\p{L}+ ){1,3}teams?\b/gu;
/** Only of what they made themselves: who tested a search for a team did not make it faster. */
/** What was made: the "route planner" of "wrote the route planner in Python". */
const whatWas = (verbs, line) => line.match(new RegExp(`^[-*\\s]*(?:i )?(?:${verbs}) (?:(?:an?|the|our|their) )?([\\p{L}\\d -]+?)(?= (?:in|on|for|that|which|with|using|to|of|and|from|by)\\b|[.,;:(]|$)`, 'u'))?.[1];
const MADE_FOR = /^[-*\s]*(?:i )?(?:built|developed|created|made|implemented|wrote|rewrote|designed|automated|shipped|launched)\b/;
const withoutUsers = (line) => { if (!MADE_FOR.test(line)) return line; const rest = line.replace(FOR_A_TEAM, ' '); return rest === line ? line : rest.replace(/(?<!\b(?:part|members?|one|rest) )\bof the team\b/gu, ' '); };

/** Which way the figures of `line` went: 1, -1, or null when `from`, a line of their history, does not give them as a before and an after. */
function direction(line, own) {
  const from = asChange(own);
  const often = oftener(line, from);
  if (often) return often;
  const [, before, unit, after, unitAfter] = line.match(FROM_TO) ?? [];
  if (!after) {
    const share = line.match(/(?<![\d.])(\d[\d.]*)\s?%/)?.[1];
    const [, ...said] = (share && from.match(new RegExp(BY_SHARE.replaceAll('N', share.replaceAll('.', '\\.'))))) || [];
    return said.some(Boolean) ? (DOWN.test(said.find(Boolean)) ? -1 : 1) : null;
  }
  // The 1 of "it took under 1 second" is not that of "changed it to one query", so I look for it with its unit first: its own, or that of the figure before it in "from 9 seconds to under 1 at noon".
  const at = (n, ...units) => { const said = String.raw`(?<![\d.])${n.replaceAll('.', '\\.')}(?![.\d]*\d)`; return [...units.filter(Boolean).map((unit) => `${said}\\s?${unit.replace(/(?<=.)s$/, '')}`), said].map((way) => from.search(new RegExp(way))).find((there) => there >= 0) ?? -1; };
  const [first, second] = [at(before, unit), at(after, unitAfter, unit)];
  if (first < 0 || second < 0) return null;
  const between = from.slice(Math.min(first, second), Math.max(first, second));
  // "4 minutes against 50 by hand" and "87% (was 0)" give what it was second. "91% against 84% for the older tool" is another tool, and no before.
  const turned = !/;|\.\s/.test(between) && (/\b(?:instead of|down from|up from)\b|\b(?:was|previously):? $/.test(between) || (/\b(?:against|versus|vs)\b/.test(between) && /^\S+(?: \p{L}+)? (?:by hand|manually|before|earlier|previously)\b/u.test(from.slice(first))));
  const asSaid = [...from.matchAll(new RegExp(FROM_TO, 'giu'))].some((said) => said[1] === before && said[3] === after && [[said[2], unit], [said[4], unitAfter]].every((units) => new Set(units.map(secondsIn).filter(Boolean)).size < 2));
  if (!asSaid && (first === second || (second < first ? !turned : !/->|→|\b(?:now|after)\b/.test(between)))) return null;
  // "From 1.1 million to 40,000" names the scale once, and "from 2 to 5 million" means it for both.
  const scaled = [unit, unitAfter].map(scaleOf);
  const units = scaled.some(Boolean) ? [unit, unitAfter] : [unit ?? unitAfter, unitAfter ?? unit];
  const times = units.map(secondsIn);
  const [was, is] = times.every(Boolean) ? [before * times[0], after * times[1]] : [before * (scaled[0] ?? (unit ? 1 : scaled[1] ?? 1)), after * (scaled[1] ?? 1)];
  return Math.sign(is - was) || null;
}

/** What was there before: the "paper diary" of "made a sheet in place of a paper diary" and of "before it was a paper diary". */
const OLD_WAY = /\b(?:in place of|instead of|before(?: that)?,? it was) (?:(?:mostly|only|just|an?|the|our|my) )*(\p{L}+(?: (?!(?:that|which|with|and|in|on|for|by|where)\b)\p{L}+)?)/gu;
/** "Replaced a paper diary with a sheet" and "Moved the news onto the site" say no more than `from`, which names the old way and what was moved. */
function tookItsPlace(verb, line, from) {
  const before = [...from.matchAll(OLD_WAY)].map(([, old]) => old);
  const [, moved] = line.match(/\bmoved (?:(?:all|the|our) )*([^.;:]+?) (?:on|in)?to (?:an?|the|our) (?:\p{L}+ )?(?:(?:web)?site|app|page|sheet|form|tool|system)\b/u) ?? [];
  return verb === 'replaced' ? before.some((old) => new RegExp(`\\breplaced (?:(?:an?|the|our) )?${old}(?!\\p{L})`, 'u').test(line)) : verb === 'moved' && before.length > 0 && Boolean(moved) && inHistory(moved.split(' '), from);
}
const ENDED = /^(?:fixed|solved|resolved|ended|stopped)$/;
/** "I changed it to send less often. After that the drivers stopped complaining" says that they fixed it. */
const THEN_IT_ENDED = /\bi (?:changed|fixed|rewrote|added|removed|replaced|moved)\b.*\b(?:after (?:that|this)|since(?: then)?|now)\b[^.;]*\b(?:stop(?:s|ped)?|no (?:more|longer)|gone|(?:not|never)(?: \p{L}+)? again)\b/u;

/** A line of theirs in the words of the engine, which quotes "6 sec" as "6 seconds". Without this no line of their history is the one it quotes. */
const asQuoted = (text) => flat(stripMarkup(text));

const IN_CHARGE_OF = '(?:was )?(?:responsible for|in charge of)';
/** A second thing in the line: "the unlock flow and payment service". */
const SECOND_THING = /[,;&+]|\b(?:and|plus|as well as|along with|together with|including)\b/;
/** Every word of the line that says something stands in their history. */
const allTheirs = (line, own) => inHistory((line.match(/\p{L}{4,}/gu) ?? []).filter((word) => word !== 'owned' && !CARRIES.has(word)), own);
/**
 * "Responsible for the booking page" says that they owned it. "Responsible for tests of the booking page" says that of the tests alone, so what they owned is named whole.
 * "The unlock flow over Bluetooth" may also be "the Bluetooth unlock flow", when the line names nothing else.
 */
const ownedIt = (line, from, own) => {
  const [mine, theirs] = [whatWas('owned', line), whatWas(IN_CHARGE_OF, from)];
  if (!mine || !theirs || [mine, `${mine} used`].includes(theirs)) return Boolean(mine && theirs);
  const [[what, by], [theirWhat, theirBy]] = [mine, theirs].map((one) => one.split(' over '));
  return !SECOND_THING.test(line) && allTheirs(line, own) && (!by || (Boolean(theirBy) && by.startsWith(theirBy) && inHistory(by.split(' '), own)))
    && (what === theirWhat || (what.endsWith(` ${theirWhat}`) && inHistory(what.slice(0, -theirWhat.length).trim().split(' '), from)));
};

/** Whoever ran an A/B test tested, compared and measured. */
const TRIED = /^(?:tested|compared|measured)$/;
const AB_TEST = /\ba\W?b[- ]test/;
/** "Brought the time down by 60%" says that they cut it. */
const CUT = new RegExp(`\\b(?:${Object.keys(MOVES).filter((verb) => MOVES[verb] === -1).join('|')})\\b`);
/**
 * "Earlier p95 was 2.4 seconds, now it is 300 ms" says that they cut it, and "responsible for development of" says that they developed it. The engine knows only the words of the line and refuses both. The figures have to stand
 * in one line of theirs, as a before and an after, in the direction the new verb says, and that line shares the credit with nobody, or the new line names the same people.
 * @returns {string[]} the verbs their line does not prove
 */
export function unprovenVerbs({ line = '', sourceLine = '', added = [] }, own) {
  const plain = (words) => inDigits(asQuoted(words)).replace(/(?<=\d),(?=\d)|~(?=\d)/g, '');
  // The engine reads the file, where an answer still has my question in front of it.
  const from = own.map(plain).find((said) => sourceLine && said.includes(plain(theirWords(sourceLine))));
  // "Helped raise coverage" shares the credit itself, so what is left to prove is that coverage was raised.
  const [, next] = plain(line).match(/^helped (?:to )?(\p{L}+)/u) ?? [];
  const tookPart = /(?:^|\band )t(?:ook|ake) part in\b/.test(plain(line)) && /\b(?:participated|involved)\b/.test(from ?? '');
  // A line that still says with whom keeps the credit where it was.
  // "Designed the service that compares our ledger" shares nothing, and "by designing the service" still says what they did.
  const sameVerb = inHistory(from?.match(/^[-*\s]*(\p{L}+)/u)?.slice(1) ?? ['-'], line);
  // "Worked on the booking system: I rewrote the search page" says who rewrote the page.
  const byThem = [...from?.matchAll(/\bi (?:did|made|built|coded|created|(?:re)?(?:wrote|designed)|developed|implemented)\b([^.;:]*)/gu) ?? []].some(([, what]) => sharedWords(line, what) > 0);
  const shared = [...withoutUsers(from ?? '').matchAll(new RegExp(NOT_ALONE, 'giu'))].map(([word]) => word).filter((word) => !(word === 'our' && sameVerb) && !(word === 'worked on' && byThem));
  // "Contributed to the billing system" claims no more than "Worked on the billing system" or "Responsible for" it. Whom they did it with has to stay.
  const partOf = /^contributed to\b/.test(plain(line)) && /^[-*\s]*(?:i )?(?:was )?(?:worked (?:on|with)|helped|assisted|supported|involved|participated|responsible for|in charge of|tasked with)\b|[,;(] ?(?:participated|involved|helped|assisted|supported)\)?\.?$/.test(from ?? '');
  const taken = shared.length && !shared.every((word) => plain(line).includes(word) || (partOf && /^(?:involved|participated|helped|assisted|supported|worked (?:on|with))$/.test(word)));
  // "Contributed to 3 projects, fixed bugs and did code reviews" joins two lines of theirs. The rest of it has verbs of its own, which are looked at below.
  // "Owned the unlock flow in the rider app for electric scooters" says where, in words that stand elsewhere in their history.
  const placed = () => String(added) === 'owned' && !SECOND_THING.test(plain(line)) && allTheirs(plain(line), own) && ownedIt(plain(line), from, own);
  if (!from || (!next && !tookPart && taken) || (saysMore(partOf ? line.split(/[,;]\s/)[0] : line, from) && !placed())) return added;
  // "62% to 90% exact match" may be a range. Another line of theirs about the same work, their approved CV included, can say that it went from one to the other.
  const way = direction(plain(line), from) ?? own.filter((other) => !NOT_ALONE.test(withoutUsers(plain(other))) && sharedWords(line, other, added) >= 2).map((other) => direction(plain(line), plain(other))).find(Boolean);
  // "Responsible for development of the booking app" says that they developed it, and so does "Development of the booking app" at the start of a line. "Support in the development of" it does not.
  const duty = from.match(/^[-*\s]*(?:(?:was )?(?:responsible for|in charge of)|handled) ([^.;:]+)/)?.[1] ?? from.match(/^[-*\s]*((?:(?!(?:in|on|for|with|to|of|from|by|at)\b)[\p{L}/-]+(?:,? and |, | & | ))*?(?:\p{L}{3,}(?:ment|tion|sion|ance|ing)|design) of\b[^.;:]*)/u)?.[1] ?? '';
  // What was developed has to be in the new line, because tests for the booking app are not the app, and so has the kind: backend development of the shop is not the shop.
  const named = (verb) => [...duty.matchAll(/(?:^((?:(?!(?:in|on|for|with|to|of|from|by|at|and|or)\b|\p{L}+ing\b)[\p{L}/-]+ |end to end )*)|(?:,? and |, | & )(?:the )?)(?=((?:\p{L}{5,}(?:ment|tion|sion|ance|ing)|design)(?: of\b| and\b| &|,).*))/gu)].some(([, kind = '', rest]) => {
    const what = rest.match(/ of (.+?)(?= (?:in|on|for|that|which|with|using|to|of|and|from|by)\b|[.,;:(]|$)/u)?.[1].trim().split(' ').at(-1) ?? '';
    return rest.slice(0, 5) === verb.slice(0, 5) && plain(line).includes(what.replace(/s$/, '')) && (Boolean(way) || kind.split(' ').every((word) => /^(?:|the|end|to|new|full|complete|entire|whole|overall)$/.test(word) || plain(line).includes(word)));
  });
  // "From weekly releases to daily ones" has no numbers. In their own words it did move, and which way is not for me to say.
  const moved = plain(line).match(/\bfrom [^,;:]{3,80}? to [^\s,;:(]+(?: [^\s,;:(]+)?/)?.[0];
  // "The exercise done with the SRE team", or held with them, is their "exercise with the SRE team".
  const withWhom = plain(line).match(/\b(?:done|held) (with (?:\p{L}+ ){1,2}\p{L}+)/u)?.[1];
  // "Doubled" and "halved" are figures, and stand when their history gives them for the same thing.
  const proven = (verb) => (verb === 'owned' && ownedIt(plain(line), from, own)) || (/^(?:doubl|tripl|quadrupl|halv)/.test(verb) && !wrongFigures([line], own.join('\n'), own).wrong) || (/^(?:done|held)$/.test(verb) && withWhom && from.includes(withWhom)) || (MOVES[verb] === 0 && (way || (moved && from.includes(moved)) || (new RegExp(`\\b${verb} [^.;]*\\bdown (?:by|to)\\b`).test(plain(line)) && CUT.test(from)))) || (way && MOVES[verb] === way) || (MOVES[verb] && Object.keys(MOVES).some((other) => MOVES[other] === MOVES[verb] && new RegExp(`\\b${other}\\b`).test(from))) || named(verb) || from.includes(`-${verb}`) || (MADE.test(verb) && [from, plain(sourceLine)].some((said) => MADE.test(said) || (whatWas('wrote|coded', said) ?? '-') === whatWas(verb, plain(line))))
    || (MADE.test(from) && tookItsPlace(verb, plain(line), from)) || (ENDED.test(verb) && THEN_IT_ENDED.test(from)) || (TRIED.test(verb) && AB_TEST.test(from) && AB_TEST.test(plain(line)))
    || [...from.matchAll(/\bi (\p{L}+)\b([^.;]*)/gu)].some(([, did, what]) => did === verb && sharedWords(line, what) > 0);
  return added.filter((verb) => !(tookPart && /^t(?:ook|ake)$/.test(verb)) && !(partOf && verb === 'contributed') && !(verb === 'helped' && next ? inHistory([next], from) || [next, `${next}d`, `${next}ed`].some(proven) : proven(verb)));
}

const WITH_SOMEBODY = /\bwith (?:[\p{L}\d-]+ ){0,3}(?:friends?|colleagues?|classmates?|students?|people|others?|engineers?|developers?)\b/u;
/**
 * What stands under Projects is what they made, so "Built Star Log" is true of "Star Log: a web app", and so is "Made for a school" on a line of the `page` under a project they made. Not when its line has another verb of its own, or names others.
 */
export const isMade = ({ sourceLine = '', line = '' }, approved, page = null) => (approved?.projects ?? []).some(({ name, description = '' }) => (flat(unlinked(sourceLine)).replace(/^[-\s]+/, '').startsWith(flat(unlinked(name))) || (line && (page?.projects ?? []).some((one) => nameOf(one) === nameOf({ name }) && projectLines(one).some((own) => standsIn(line, own)))))
  && (/^(?:an?|the)\b/i.test(description) || MADE.test(flat(description))) && ![NOT_ALONE, WITH_SOMEBODY].some((others) => others.test(flat(description))));
const NEXT_PART = /^(?:[,.;:]|and|or|of|for|with|in|on|at|to|from|by|that|which|who|while|where|since)$/;
/** A summary joins several lines of their CV, so each verb is looked for with the thing it is about: "led a department" in "Led a department of 4 teachers". */
export function saidOfIt(verb, line, own) {
  const about = (text) => {
    const [start = '', after = ''] = ` ${flat(text).replace(/^[-*\s]+/, '')}`.split(` ${verb} `);
    const said = (after.match(/[\p{L}\p{N}-]+|[,.;:]/gu) ?? []).filter((word) => !/^(?:an?|the|my|our|\d+)$/.test(word));
    return { first: /^(?: i)?$/.test(start), what: said.slice(0, [...said, '.'].findIndex((word) => NEXT_PART.test(word))) };
  };
  const { what } = about(line);
  return what.length > 0 && own.some((other) => { const theirs = about(other); return theirs.first && what.every((word) => theirs.what.includes(word)) && !WITH_SOMEBODY.test(flat(other)); });
}

/**
 * The engine compares a line with one line of their history. When every word it misses stands in another line about the same work, two true lines may have been joined, and no rule can tell.
 * A verb from a line about other work proves nothing: "led" of the weekly calls does not make "Led the backend engineers" open.
 */
export const joined = ({ kind, value, line, added }, own) => {
  if (kind !== 'drift' && kind !== 'tool') return false;
  if (!added || !line) return inHistory(added ?? value.match(/[\p{L}\p{N}]+/gu) ?? [], own);
  const lines = historyLines(own);
  return added.every((word) => lines.some((other) => sharedWords(line, other, added) >= 2 && (inHistory([word], other) || !unprovenVerbs({ line, sourceLine: other, added: [word] }, lines).length)));
};

/** "You designed the tables. Why that way?": their answer is about what they designed, and has no word for it. It is asked again only when no other line of theirs holds that verb, which `joined` looks at. @param {string} told with my questions in it */
export const saidInAnswer = ({ sourceLine, added = [] }, told) => Boolean(sourceLine) && added.length > 0
  && told.split('\n').some((line) => asQuoted(line).includes(asQuoted(sourceLine)) && added.every((verb) => new RegExp(`\\byou ${verb}\\b`).test(flat(line.match(/\bAsked "([^"]*)"/)?.[1] ?? ''))));

/** What the engine has against a page, without what a line of their history proves in other words. */
export function notProven(found, payload, own, approved = null) {
  const said = inDigits(plainLines(payload).join('\n'));
  const drifted = ({ kind, added }) => kind === 'drift' && added?.length;
  const facts = found.unsupportedFacts.filter((fact) => !isTheirTool(fact, own.join('\n')));
  const isTrue = (verb, fact) => {
    const mine = (approved?.projects ?? []).filter((project) => isMade(fact, { projects: [project] }, payload)).map((project) => `${project.name} ${project.description}`);
    const from = own.filter((line) => fact.sourceLine && asQuoted(line).includes(asQuoted(theirWords(fact.sourceLine))));
    return (mine.length > 0 && (MADE.test(verb) || tookItsPlace(verb, flat(fact.line ?? ''), flat([...from, ...mine].join('\n'))))) || (payload.summary && fact.line && standsIn(fact.line, payload.summary) && saidOfIt(verb, fact.line, own));
  };
  return {
    invented: stillInvented(found.invented, plainLines(payload), own).filter((claim) => !countedThere(claim, own) && !sameCount(claim, said, inDigits(own.join('\n')))),
    unsupportedFacts: facts.map((fact) => (drifted(fact) ? { ...fact, added: unprovenVerbs(fact, own).filter((verb) => !isTrue(verb, fact)) } : fact)).filter((fact, i) => !drifted(facts[i]) || fact.added.length),
  };
}

/** Without the browser that draws the pages no draft can pass, so I say that before anybody writes one. */
async function canDraw() {
  try {
    await (await launchChromium({ headless: true, projectRoot: getCallbackRoot() })).close();
  } catch (err) {
    console.error(err);
    throw theirs('I cannot make a PDF on this computer, because the browser that draws the pages does not start. The Settings page says how to put it back. Then try again.');
  }
}

/**
 * Check a CV and turn it into a PDF. `fill` is in percent of one page at the usual size, so 140 is a second page that is 40% full. `most`: the pages it may take, and 0 when the lines are only checked and nothing is printed. `vouched`: lines of it that they say are true, which their history does not have yet. `was`: the file of this page as it was printed before. `history`: what cv.md will say once this page is saved.
 * @returns {Promise<{ wrong: string, needs: string | null, facts?: object } | { polish: string | null, fill: number | null, unsure: string[] }>}
 *   `wrong` must be fixed. `needs`: the same for them to read, when only they can fix it. `facts`: the claims their history does not hold. `polish` would only make the page look better. `unsure`: lines for them to check.
 */
export async function buildCv(payload, { json, html, pdf }, most = pagesOf(), vouched = '', was = null, history = null) {
  const script = (name, ...args) => run(process.execPath, [path.join(CODE_ROOT, name), ...args], { cwd: getCallbackRoot(), maxBuffer: 8e6 });
  const failed = (wrong, facts) => ({ wrong, needs: onlyThey(wrong, payload), ...(facts && { facts }) });
  const draw = async (page) => {
    writeFileSync(json, JSON.stringify(page, null, 1));
    if (await drawCv([json, html, TEMPLATE], { log() {}, error() {} }).catch(() => 1)) await script('engine/build-cv-html.mjs', json, html, TEMPLATE); // which says what is wrong
  };
  const print = async () => {
    // Its own fact and voice checks are the two below, which have run by then.
    const output = outputOf(await printPdf(html, pdf, `--format=${payload.page_format ?? 'a4'}`, `--max-pages=${most}`, '--strict-pages', '--allow-reorder', '--skip-fact-check').catch(async (err) => { await canDraw(); throw err; }));
    return { output, fill: Number(output.match(/Page fill: (\d+)%/)?.[1]) || null };
  };
  const said = ({ output }, what) => output.split('\n').filter((line) => line.startsWith(`⚠️  ${what}`)).map((line) => line.replace(/^⚠️\s*/, ''));
  let printed, last, fill, unsure;
  try {
    const gaps = (payload.experience ?? []).map((job) => ['company', 'role', 'dates'].filter((field) => !String(job?.[field] ?? '').trim()).join(', '));
    if (gaps.some(Boolean)) return failed(gaps.flatMap((none, at) => (none ? `experience[${at}] is missing ${none}` : [])).join('; '));
    if (most) openPrinter();
    await draw({ ...payload, hidden: undefined }); // what they hide can come back, and it counts as true from then on
    const known = `${theirWords(knownOf())}\n\n${vouched}`;
    // The engine reads files, and what they told me since is in none of theirs.
    const since = path.join(path.dirname(html), 'told.md');
    writeFileSync(since, `${theirWords(toldElsewhere())}\n${vouched}`);
    const next = path.join(path.dirname(html), 'cv-next.md');
    if (history !== null) writeFileSync(next, history);
    const files = theirFiles().map((file) => (history !== null && path.basename(file) === 'cv.md' ? next : file));
    const found = await factProblems(html, [...files, since]).finally(() => [since, next].forEach((file) => rmSync(file, { force: true })));
    if (payload.hidden?.length) await draw(payload);
    const approved = approvedCv();
    const own = [...historyLines(known), ...(approved ? plainLines(approved) : [])];
    const { invented, unsupportedFacts: unproved } = notProven(found, payload, own, approved);
    // Whoever wrote the page: I, or they, by hand. The title of their own CV is theirs already.
    const fault = approved && payload.candidate.title !== approved.candidate.title && headlineFault(payload.candidate.title, approved, known, true);
    const claimed = [...(fault ? [{ kind: 'headline', value: payload.candidate.title, ...fault }] : []), ...unheldTitles(payload, `${known} ${JSON.stringify(approved)}`, approved?.experience)];
    const unsupportedFacts = [...unproved, ...claimed];
    const facts = { ...found, invented, unsupportedFacts, verdict: claimed.length ? 'block' : invented.length || unsupportedFacts.length || found.forbidden.length ? found.verdict : 'pass' };
    const open = facts.unsupportedFacts.filter((fact) => joined(fact, known));
    if (facts.verdict === 'block' && !(open.length && open.length === facts.unsupportedFacts.length && !facts.invented.length && !facts.forbidden.length)) {
      const against = { ...facts, unsupportedFacts: facts.unsupportedFacts.filter((fact) => !open.includes(fact)) };
      return failed(factFixes(against), against);
    }
    unsure = mixed(open.filter((fact) => fact.kind === 'drift' && !saidInAnswer(fact, knownOf())).map(({ line, value }) => line ?? value), payload, known, approved)
      .map((line) => line.replace(/ +(?=[,;:)]|\.(?:\s|$))/g, '')); // a word in bold leaves a space behind
    const page = readFileSync(html, 'utf8');
    const voice = voiceTellMessage(voiceIssues(page, `${readFileSync(path.join(getCallbackRoot(), 'cv.md'), 'utf8')}\n${candidateOwnWords(getCallbackRoot())}`), 'the CV');
    if (voice) return failed(voice);
    if (!isPass(auditAts(page))) await script('engine/verify-ats.mjs', html); // which says what is wrong
    if (!most) return { polish: null, fill: null, unsure, rows: [] };
    const small = payload.design?.size ? null : smallerType(was);
    printed = last = await print().catch((err) => {
      if (!small || !/pages; the allowed maximum/.test(outputOf(err))) throw err;
      writeFileSync(html, injectThemeStyle(page, small.style));
      return print();
    });
    ({ fill } = printed);
    const larger = payload.design?.size ? null : largerType(); // a size they chose stays
    if (larger && fill && fill < larger.under) {
      // Type that pushes a line onto a third row is no help to the reader. The editor chooses the same way (paper.tsx).
      const long = (page) => said(page, 'Line check').filter((line) => /runs to \d+ lines/.test(line)).length;
      const usual = [html, pdf].map((file) => [file, readFileSync(file)]);
      writeFileSync(html, injectThemeStyle(page, larger.style));
      last = await print().catch(() => null);
      if (!last || long(last) > long(printed)) {
        for (const [file, was] of usual) writeFileSync(file, was);
        last = printed;
      }
    }
  } catch (err) {
    if (typeof err.code !== 'number') throw err;
    return failed(complaints(outputOf(err)) || outputOf(err).trim().slice(-900));
  }
  // Room is measured at the usual size: how much more could stand on the page. Lines are counted at the size that is printed.
  const polish = [...said(printed, 'Page fill'), ...said(last, 'Line check')].join(' ');
  const list = (what) => JSON.parse(last.output.match(new RegExp(`^${what}: (.+)$`, 'm'))?.[1] ?? '[]');
  return { polish: polish || null, fill, unsure, rows: list('📏 Rows'), links_out: list('🔗 No room for') };
}

/** What was left out of a page, with the links that its line of contact details has no room for now. `link` says that asking for it does not bring it back. */
export const withLinks = (leftOut = [], links = []) => [...links.map((what) => ({ what, why: 'Your contact details stand on one line, and it had no room for this link. With a shorter one there, or a shorter email, it comes back.', link: true })), ...leftOut.filter(({ link }) => !link)];

export const theirFiles = (root = getCallbackRoot()) => ['cv.md', 'article-digest.md'].map((file) => path.join(root, file)).filter(existsSync);

/** What the fact check has against a rendered page, claim by claim. `verdict` is "block" when it cannot be used. `sources`: files to check against instead of their history alone. */
export async function factProblems(html, sources = []) {
  let [stdout, stderr] = ['', ''];
  // Here and not in a program of its own: its patterns are slow to make, and from the second page on they are there.
  checkFacts(['--json', html, '--config', path.join(getCallbackRoot(), 'config', 'cv-facts.json'), ...sources.flatMap((file) => ['--source', file])], { log: (text) => { stdout = text; }, error: (text) => { stderr += `${text}\n`; } });
  if (!stdout) throw Object.assign(new Error('The fact check could not start.'), { code: 1, stderr });
  return JSON.parse(stdout);
}

export const cvFiles = (number, company, name, root = getCallbackRoot()) => {
  const base = path.join(root, 'output', `${number}-${slug(company)}-cv-${slug(name)}-${today()}`);
  return { json: `${base}.json`, html: `${base}.html`, pdf: `${base}.pdf` };
};

/** Move a finished CV over the old one, all three files together, and record it under its report number. */
export async function publishCv(from, to, { root = getCallbackRoot() } = {}) {
  const format = readJson(from.json)?.page_format ?? 'a4';
  mkdirSync(path.dirname(to.pdf), { recursive: true });
  for (const kind of ['json', 'html', 'pdf']) renameSyncWithRetry(from[kind], to[kind]);
  const index = resolvePdfIndexPath(path.join(root, 'data', 'applications.md'));
  const rel = (file) => path.relative(root, file).split(path.sep).join('/');
  await withPipelineLock(index, () => {
    const rows = readFileSync(index, 'utf8').split('\n');
    const kept = applyManifestRow(rows.filter((row) => !row.includes('output/.draft-')), { reportNum: path.basename(to.pdf).match(/^(\d+)-/)?.[1] ?? '', pdf: rel(to.pdf), html: rel(to.html), format, date: today(), kind: 'cv' });
    writeFileAtomic(index, `${rows[0]}\n${kept.join('\n')}\n`);
  });
  pagePicture(to.pdf, root).catch(() => {}); // ready before anyone looks. If it fails, the screen asks for it again.
}

const openDrafts = new Set();
export function draftFiles(root = getCallbackRoot()) {
  const output = path.join(root, 'output');
  // Work that was stopped in the middle could not clear its own. No draft takes a day, but a laptop can sleep for two with one still open here.
  for (const left of readdirSync(output).filter((name) => name.startsWith('.draft-')).map((name) => path.join(output, name))) if (!openDrafts.has(left) && Date.now() - (statSync(left, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 864e5) rmSync(left, { recursive: true, force: true, maxRetries: 5 });
  const dir = mkdtempSync(path.join(output, '.draft-'));
  openDrafts.add(dir);
  return { dir, json: path.join(dir, 'cv.json'), html: path.join(dir, 'cv.html'), pdf: path.join(dir, 'cv.pdf'), clear: () => { openDrafts.delete(dir); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } };
}

/** The needs of the last page, in their order. One that a line proved is proven for as long as that line stands, whatever the writer says of it this time. */
export function sameNeeds(asks, before, cv) {
  return before.length ? before.map(({ need, line }) => ({ need, line: line && (lineSaying(cv, line) || byFacts(cv, line)) ? line : asks.find((ask) => ask.need === need)?.line ?? null })) : asks;
}

/** Where a third printed line starts, in characters without the bold marks, and what the writer is told to stay under: its lines come out longer than it counts. */
const [THIRD_LINE, BULLET] = [265, 230];
/** The bullets and project lines of a draft that print on more lines than the two a reader takes in, and a summary on more than three. The page check names each by its first words. */
export function overTwoLines(polish, data) {
  const key = (words) => flat(unlinked(fullWords(words)).replaceAll('**', '')).replace(/[^\p{L}\p{N}]/gu, '');
  const named = [...(polish ?? '').matchAll(/Line check: "(.+?)…?" runs to \d+ lines \(limit ([23])\)/g)].map(([, start, limit]) => [key(start), limit]);
  const over = (limit) => (line) => named.some(([start, most]) => most === limit && key(line).startsWith(start));
  return [...[data.summary ?? ''].filter(over('3')), ...[...data.experience.flatMap((job) => job.bullets), ...data.projects.flatMap(projectLines)].filter(over('2'))];
}
/** The same draft without them, each in `left_out`. A job keeps its only line: years with nothing under them look worse than a long line. */
export const withoutLong = (data, long) => ({
  ...data, ...(long.includes(data.summary) && { summary: null }), experience: data.experience.map((job) => ({ ...job, bullets: job.bullets.filter((line) => !long.includes(line) || job.bullets.every((own) => long.includes(own))) })),
  projects: data.projects.filter((project) => !long.includes(project.description)).map((project) => (project.bullets ? { ...project, bullets: project.bullets.filter((line) => !long.includes(line)) } : project)),
  left_out: [...long.filter((line) => line !== data.summary).map((line) => ({ what: line.replaceAll('**', ''), why: 'It ran to three lines on the page, and I could not say it in two.', for_room: false })), ...(data.left_out ?? [])],
});

const FULL = 85;
/** What an entry of `left_out` names, such as "Titanic" and "78%". */
const namedIn = ({ what }) => what.replace(/^\P{L}*\p{L}+/u, '').match(/\p{Lu}[\p{L}\p{N}]+|\d[\d.,]*%?/gu) ?? [];
const isAward = (entry, award) => { const [names, said] = [namedIn(entry), flat(`${unlinked(award.title)} ${award.org ?? ''}`)]; return said.includes(flat(entry.what)) || (names.length > 0 && names.every((name) => said.includes(flat(name)))); };
/** Every graduate has a to-do app. The writer left it out because it makes them look weaker, so white lines do not bring it back. */
const weakIn = ({ left_out: gone = [] }) => gone.filter(({ weak }) => weak);
/** The awards and papers of `from` that still fit, in their order. Each is one line that every employer respects, so none stays off a page with room, but for a weak one. */
export function awardsForRoom(from, written, fill) {
  const named = new Set(written.awards.map(nameOf));
  return from.filter((award) => !named.has(nameOf(award)) && !weakIn(written).some((entry) => isAward(entry, award))).slice(0, Math.max(0, Math.floor(((97 - fill) * LINES.a4) / 100)));
}
/** A draft with these on it, and out of `left_out`: an entry goes when all it names stands in one of them. */
export function withAwards(data, awards) {
  return { ...data, awards: [...data.awards, ...awards], left_out: data.left_out.filter((entry) => !awards.some((award) => isAward(entry, award))) };
}
/** The projects of `from` that a page with room can still take, in their order. Its last lines are worth more filled than white. */
export function roomForMore(from, written, fill) {
  let lines = Math.floor(((97 - fill) * LINES.a4) / 100);
  const named = new Set(written.projects.map(nameOf));
  const told = workLines(written).flatMap(changesIn);
  return fill >= 92 ? [] : from.filter((project) => {
    const takes = 1 + projectLines(project).reduce((sum, line) => sum + Math.ceil(unlinked(line).length / 125), 0);
    const weak = weakIn(written).some(({ what }) => flat(what).includes(nameOf(project).split(':')[0]));
    return !named.has(nameOf(project)) && !weak && !projectLines(project).flatMap(changesIn).some((one) => told.some((other) => sameChange(one, other))) && takes <= lines && (lines -= takes) >= 0;
  });
}
const workLines = (page) => [...page.experience.flatMap((job) => job.bullets), ...page.projects.flatMap(projectLines)];
/** The same change on two lines of a page is one of them too many. What to change, or null. @param {string[]} lines @param {Set<string>} [theirs] lines I did not write: two of those may repeat each other */
export function saidTwice(lines, theirs = new Set()) {
  const told = lines.map((line) => ({ line, changes: changesIn(line) }));
  const pairs = told.flatMap((one, i) => told.slice(i + 1).filter((other) => !(theirs.has(one.line) && theirs.has(other.line)) && one.changes.some((a) => other.changes.some((b) => sameChange(a, b)))).map((other) => [one.line, other.line]));
  return pairs.length ? `One result stands there twice: ${pairs.map((some) => some.map((line) => `"${line}"`).join(' and ')).join('; ')}. Say it once, where it proves most, and use the room for something else.` : null;
}
/** Three lines that open with "Built" read as one list, and nobody can tell them apart. What to change on such a page, or null. @param {string[]} lines the bullets of its jobs */
export function sameOpening(lines) {
  const by = Map.groupBy(lines, (line) => flat(line.replaceAll('**', '')).match(/^\p{L}+/u)?.[0]);
  const often = [...by].filter(([verb, some]) => verb && some.length > 2);
  return often.length ? `Opening words: ${often.map(([verb, some]) => `${some.length} lines open with "${verb}"`).join(', and ')}. Two may. Open the others with what changed ("Cut", "Raised", "Replaced"), or with another verb that their history gives that work.` : null;
}
/**
 * What is worth another try on a page that passed every check, or null. Room is, when it shows and when the `more` things left out for room alone, at two lines each, could fill it. A half-empty page is, for any one of them. When the writer says that nothing strong is left out, asking again only brings a filler.
 * A line that ends on one word is mended on the way, and is no reason of its own: nobody turns a person down for it.
 */
export const workLeft = ({ polish, fill }, more) => {
  const asked = more && (fill > 100 || fill < HALF_EMPTY || (fill < FULL && fill + (more * 200) / LINES.a4 >= FULL)) ? polish : polish?.replace(/Page fill:.*?(?=Line check|$)/s, '');
  return asked && !/^(?:\s*Line check: (?:(?!Line check).)* ends on a line holding only a word or two)*\s*$/s.test(asked) ? asked : null;
};

/** What they want kept, in every line I write for them. */
export const writerRules = () => `${mayHaveLeft()}${hidePrivatePay(`${houseRules()}\n\n${profileSections(['Claims To Keep Out', 'Your Adaptive Framing'])}`)}${neverSay()}`;

/** The lines on their CVs, of applications not sent yet, that wait for "Is this true of you?", checked once more. A later version of me can prove one, or something they told me since. Without Claude. */
export async function checkMarksAgain(root = getCallbackRoot()) {
  const facts = theirWords(knownOf(root));
  for (const { n, job_id, kit: { cv } } of waiting(root).filter(({ kit }) => kit.cv.new_wording?.length)) {
    const page = readJson(path.join(root, cv.json));
    if (!page) continue;
    const draft = draftFiles(root);
    try {
      const { wrong, fresh } = unproven(page, approvedCv(root), facts, loadPost(job_id, root) ?? '');
      const built = await buildCv(page, draft, 0);
      if (wrong || built.wrong) continue; // what no longer passes keeps its marks
      const open = new Set([...fresh, ...built.unsure].map(flat));
      saveKit(n, (now) => ({ cv: { ...now.cv, new_wording: now.cv.new_wording.filter((line) => open.has(flat(line))) } }), root);
    } finally {
      draft.clear();
    }
  }
}

/**
 * A checked page with the best of the other ways to say its lines. One is kept when the page passes every check with it, leaves them nothing more to look at, and prints it with less white.
 * All at once first, because each try prints the page.
 * @param {object} page @param {{ line: string, ways: string[] }[]} lines @param {(data: object) => Promise<object>} judge
 */
export async function withFuller(page, lines, judge, theirs) {
  const doubts = (one) => new Set([...one.fresh, ...one.unsure]).size;
  const white = (one, line) => { const row = printed(one.rows, line); return row ? 1 - row.last : 1; };
  const good = (now, before, swaps) => !now.wrong && doubts(now) <= doubts(before) && (!saidTwice(workLines(now.data), theirs) || saidTwice(workLines(before.data), theirs)) && !overTwoLines(now.polish, now.data).some((line) => swaps.some(({ by }) => by === line))
    && swaps.every(({ line, by }) => !loose(printed(now.rows, by)) || white(now, by) < white(before, line));
  const put = async (before, swaps) => { const now = await judge(swaps.reduce((data, { line, by }) => swapLine(data, line, by), before.data)); return good(now, before, swaps) ? now : null; };
  const first = lines.filter(({ ways }) => ways.length).map(({ line, ways }) => ({ line, by: ways[0] }));
  const all = first.length > 1 && await put(page, first);
  if (all) return all;
  let best = page;
  for (const { line, ways } of lines) for (const by of ways) { const now = await put(best, [{ line, by }]); if (now) { best = now; break; } }
  return best;
}

/**
 * @param {{ number: string, job: object, post: string, evaluation: object, step?: (text: string) => void, wish?: string, asked?: string | null, byThem?: boolean, now?: object, asks?: { need: string, line: string | null }[], stillWanted?: () => boolean, ask?: typeof askClaude }} input
 * `asked`: the part of `wish` in their own words, without what they told me beside the page. `was`: the file of the page `now`.
 * @returns the new CV's files, or null when `stillWanted` says the user changed theirs in the meantime
 */
export async function writeCv({ number, job, post, evaluation, step = () => {}, wish = null, asked = wish, byThem = Boolean(wish), now = null, was = null, asks = [], stillWanted = () => true, ask = askClaude }) {
  const kept = approvedCv();
  if (!kept) throw new Error('Approve a CV first, on the You page. Every tailored CV starts from it.');
  const own = readFileSync(path.join(getCallbackRoot(), 'cv.md'), 'utf8');
  const known = knownOf();
  const facts = theirWords(known);
  const exams = schoolExams(kept.education, yearsOfExperience(), post);
  // A page that is only changed stays on the paper it is on: what fits on one can run over on the other.
  const approved = { ...withDates(kept, own), ...(kept.education && { education: withMarks(now ? kept.education : kept.education.filter((one) => !exams.includes(one)), known) }), page_format: now ? now.page_format : paperFor(evaluation.where), candidate: { ...kept.candidate, location: placeFor(kept.candidate.location, evaluation.where) } };
  if (!approved.candidate.email) throw theirs(onlyThey('No email address found'));
  const pages = pagesOf();
  const rules = writerRules();
  const { cv_plan, needs, keywords, level_plan } = evaluation;
  mkdirSync(path.join(getCallbackRoot(), 'output'), { recursive: true });
  await canDraw();
  const draft = draftFiles();
  // A page that is only changed keeps the room it had: that was weighed when it was first written.
  let built = null, toldOfRoom = Boolean(now), stop = null;
  // What they asked for is theirs to decide. On a page I change myself, only what fell off it may come back.
  const [spare, spareAwards] = [(byThem ? null : (now ?? approved).projects) ?? [], (byThem ? null : (now ?? approved).awards) ?? []];
  const typed = [...historyLines(facts), ...workLines({ projects: [], ...approved })];
  const theirOwn = new Set([now?.summary, ...(now?.experience ?? []).flatMap((job) => job.bullets), ...(now?.projects ?? []).flatMap(projectLines)]);
  const room = Math.floor(roomFor(approved, pages) * (smallerType(was)?.more ?? 1));
  const { line: permit } = permitWords(evaluation.where, readProfile().location);
  const look = lookOf(approved, now, wish ?? '');
  /** A draft against everything I check. `words`: what it was refused for. */
  const judge = async (data) => {
    const payload = cvPayload(approved, data, { permit, look });
    const loose = inventedLink(JSON.stringify([payload.projects, payload.awards, payload.certifications]).replaceAll('\\"', '"'), `${facts} ${JSON.stringify(approved)}`);
    const secret = leakedPay(JSON.stringify(payload), privatePay());
    const { wrong: claims, fresh } = unproven(payload, approved, facts, post);
    const plea = byThem && wantsPermit(asked) ? null : [data.headline, data.summary, ...data.experience.flatMap((job) => job.bullets), ...data.projects.flatMap(projectLines)].find((line) => !theirOwn.has(line) && ownPermit(line));
    const refused = problems(loose, secret, claims, yearsOfTools(data.headline, approved, facts), data.headline !== now?.candidate?.title && longHeadline(data.headline, approved), opensAsDuty(workLines(data).filter((line) => !theirOwn.has(line)), typed), deniedClaim(payload, fresh), lostJobs(payload, approved), plea && `"${plea}" is about their own permit. When an employer hears of that is theirs to decide, so leave it out, and out of \`left_out\`. A line about work they did opens with the verb of that work.`);
    // Both, whatever the first one says: a fault that is only named on the next try costs a try.
    const result = await buildCv(payload, draft, pages, '', was);
    // The next draft is written over these, so whoever goes back to this one puts them back.
    const files = result.wrong ? [] : [draft.json, draft.html, draft.pdf].map((file) => [file, readFileSync(file)]);
    return { ...result, files, wrong: problems(refused, result.wrong), data, payload, fresh, words: [...new Set([...(refused ? refusedWords(refused) : []), ...(result.wrong ? refusedWords(result.wrong, result.facts) : [])])] };
  };
  const putBack = ({ files }) => { for (const [file, was] of files) writeFileSync(file, was); };
  try {
    await ask({
      task: 'write', schema: cvSchema(approved, asks.map(({ need }) => need), wish, byThem || Boolean(now?.summary) || changesWork(approved, job.title), now?.projects?.some(({ bullets }) => bullets?.length) || undefined), retries: TRIES - 1,
      system: [readFileSync(path.join(HERE, 'prompts', 'write-cv.md'), 'utf8'), `<design_rules>\n${designRules()}\n</design_rules>`,
        `<their_rules>\n${rules}\n</their_rules>`,
        `<their_history>\n${known}\n</their_history>`, `<approved_cv>\n${JSON.stringify(approved)}\n</approved_cv>`].join('\n\n'),
      prompt: `<post>\n${post}\n</post>\n\n<evaluation>\n${JSON.stringify({ cv_plan, needs, keywords, level_plan })}\n</evaluation>${now ? `\n\n<cv_now>\n${JSON.stringify(now)}\n</cv_now>` : ''}\n\nWrite the CV for ${job.title} at ${whoHires(job.company)}.\n\n${pages > 1 ? `${TWO_PAGES}\n\nThe two pages have` : 'The page has'} room for ${room} printed lines of bullets, projects, skill rows, awards and certificates together. A bullet or a project of up to 130 characters is one line and a longer one is two. Every other row is one. Add them up row by row in your thinking before you answer: over ${room} the page runs over and is sent back, and under ${Math.round(room * 0.85)} it has room that strong proof for this job should fill, when their history has any left. A bullet over ${THIRD_LINE} characters prints on three lines and is sent back, so write ${BULLET} or fewer.${!wish ? '' : byThem ? `\n\nThe engineer asked for this change: ${wish}${now ? '\nStart from <cv_now>, which holds their own edits. Change only what they asked for.' : ''}` : `\n\n${wish}\nThe engineer has seen none of this, so \`left_out\` and \`not_done\` never say that they asked for it.${now ? '\nStart from <cv_now>. Change only what a doubt is about, and keep the first bullet of each job first unless a doubt names it.' : ''}`}`,
      check: async (data, attempt) => {
        step(attempt ? `Fixing the CV, try ${attempt + 1}` : 'Checking the CV');
        let result = await judge(data);
        // Once can be the writer's doing, such as a section it left out.
        if (result.needs && attempt) throw theirs(result.needs);
        // One line I cannot prove is no reason to go without the rest of the page.
        if (result.wrong && attempt === TRIES - 1) {
          const left = withoutLines(data, result.words, approved);
          const [mine, stays] = [data, left].map((page) => page.experience.flatMap((job) => job.bullets));
          const most = mine.filter((line) => stays.includes(line)).length * 2 >= mine.length; // with less than that it is no CV, and the one they have is better
          const less = result.words.length && most ? await judge(left) : result;
          stop = less.wrong && whyNoCv(result.wrong, result.words);
          result = less;
        }
        if (result.wrong) return `the CV failed its checks:\n${result.wrong}`;
        // A line on three printed lines is never kept, unless it is one they wrote that way themselves.
        const long = overTwoLines(result.polish, result.data).filter((line) => !theirOwn.has(line));
        if (long.length && attempt < TRIES - 1) return `the CV failed its checks:\n${long.map((line) => (line === data.summary ? 'The summary prints on more than three lines. Say it in 330 characters or fewer.' : `This prints on three lines, and a reader takes in two: "${line}". Say it in ${BULLET} characters or fewer, or make two bullets of it.`)).join('\n')}`;
        if (long.length) result = await judge(withoutLong(result.data, long));
        if (result.wrong) return `the CV failed its checks:\n${result.wrong}`;
        const fill = async (from, more, add) => {
          for (let some = more; some.length; some = some.slice(0, -1)) {
            const fuller = await judge(add(from, some));
            if (!fuller.wrong && overTwoLines(fuller.polish, fuller.data).every((line) => theirOwn.has(line))) { result = fuller; return; }
            if (some.length === 1) putBack(result); // the files are the ones of the page that stays
          }
        };
        await fill(result.data, awardsForRoom(spareAwards, result.data, result.fill), withAwards);
        await fill(result.data, roomForMore(spare, result.data, result.fill), (page, more) => {
          const back = new Set(more.map((project) => flat(unlinked(project.name).split(':')[0])));
          return { ...page, projects: [...page.projects, ...more], left_out: page.left_out.filter(({ what }) => !back.has(flat(what.split(':')[0]))) };
        });
        built = { ...result, fresh: [...new Set([...result.fresh, ...result.unsure])] };
        const polish = [workLeft(result, toldOfRoom ? 0 : result.data.left_out.filter((one) => one.for_room).length || Number(result.fill > 100)), sameOpening([...result.data.experience, ...result.data.projects].flatMap((one) => one.bullets ?? []).filter((line) => !theirOwn.has(line))),
          saidTwice(workLines(result.data), theirOwn)].filter(Boolean).join(' ');
        toldOfRoom ||= /Page fill:/.test(result.polish ?? '');
        return polish && attempt < TRIES_FOR_POLISH - 1 ? `the page needs a little work: ${polish}` : null;
      },
    }).catch((err) => {
      // A page that passed every fact check and only wanted polish beats no page at all.
      if (!built) throw stop && err.fix ? new Error(stop) : err;
      putBack(built);
    });
    if (!stillWanted()) return null;
    // One more look at the lines that leave white behind them. The page is good without it, so nothing that goes wrong here stops it.
    const [rowOf, hasRoom] = [(line) => printed(built.rows, line), built.fill < FULL];
    const early = worthMore(workLines(built.data).filter((line) => !theirOwn.has(line)), rowOf, hasRoom);
    if (early.length) {
      step('Giving each line its full row');
      const good = built;
      try {
        const ways = await otherWays(early.map((line) => ({ line, want: fuller(line, rowOf(line), hasRoom) })), { page: good.payload, post, known, rules, ask });
        const next = await withFuller(good, early.map((line, i) => ({ line, ways: ways[i] ?? [] })), judge, theirOwn);
        if (next !== good) built = { ...next, fresh: [...new Set([...next.fresh, ...next.unsure])] };
      } catch (err) {
        console.error(err);
      }
      putBack(built);
    }
    if (!stillWanted()) return null;
    const files = cvFiles(number, job.company, approved.candidate.name);
    await publishCv(draft, files);
    return { ...relative(files), fill: built.fill, polish: built.polish, asks: sameNeeds(built.data.asks, asks, built.payload), left_out: withLinks([...notOn(built, own, exams), ...built.data.left_out.filter(({ what }) => !ownPermit(what)).map(({ what, why }) => ({ what, why }))], built.links_out), ...(built.data.not_done?.length && { not_done: built.data.not_done }), new_wording: built.fresh, untrue: untrueOn(built.payload) }; // said while the page was being made
  } finally {
    draft.clear();
  }
}

const relative = (files) => Object.fromEntries(Object.entries(files).map(([kind, file]) => [kind, path.relative(getCallbackRoot(), file)]));
