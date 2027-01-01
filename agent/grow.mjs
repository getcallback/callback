/** How the user gets better: what to learn next, and what to add to the CV. */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addEntry } from '../engine/add-entry.mjs';
import { analyze } from '../engine/analyze-patterns.mjs';
import { calibrate } from '../engine/calibrate.mjs';
import { cvMention, mergedWork, normalizeGithubUser } from '../engine/github-evidence.mjs';
import { getCallbackRoot, getProfilePath } from '../engine/path-resolver.mjs';
import { extractSkills } from '../engine/skill-extract.mjs';
import { orderOf } from '../web/src/lib/cv-page/paper.mjs';
import { LINKS_BELOW } from '../web/src/lib/pdf-text.mjs';
import { contactFrom, inDigits, isNew, onePhone, spacedPhone, tidyLink } from '../web/src/lib/you/start.mjs';
import { aggregateGaps, knownSkillsText } from '../engine/upskill.mjs';
import { parsePeriod } from '../engine/cv-experience-order.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { resolveTrackerPath } from '../engine/tracker-utils.mjs';
import { DEFAULT_USER_AGENT } from '../engine/user-agent.mjs';
import { wroteFirst } from './before.mjs';
import { askClaude } from './claude.mjs';
import { whoHires } from './companies.mjs';
import { jobsOf, LISTED, partsOf, plain, withLink } from './cv-text.mjs';
import { wordsNeverGiven } from './figures.mjs';
import { droppedCredit, flat, historyLines, inHistory, inventedLink, inventedNumber, inventedQuote, MONTH, newNames, newWording, opensAsDuty, plainDigits, plainPauses, problems, sentences, standsIn, tookCredit, unknownName, unlinked } from './grounding.mjs';
import { loadJobs, viewOf } from './jobs.mjs';
import { allKits, readJson, readText, writeWhole } from './kits.mjs';
import { get } from './logos.mjs';
import { experienceOf, history, isBreak, isIntern, paperFor, profileSections, readProfile, yearsOfExperience, yearsWorked } from './person.mjs';
import { trackOf } from './rounds.mjs';
import { list, shape } from './schema.mjs';
import { allLanguages } from './spoken.mjs';
import { ownPermit } from './sponsor.mjs';
import { STORY, storyProblems, storyWords } from './story.mjs';
import { howFar, whereItStops } from './stuck.mjs';
import { everythingTold, knownOf, theirWords } from './told.mjs';
import { nobodyHas } from './too-new.mjs';
import { bareForm } from './untrue.mjs';

const CODE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const promptText = (name) => readFileSync(path.join(CODE_ROOT, 'agent', 'prompts', name), 'utf8');
const text = { type: 'string' };

// Things posts ask for that are not the name of a tool, so the engine's skill list misses them.
export const TOPICS = {
  'Training large models': /pre-?train|(distributed|large[- ]scale|multi-?gpu) (model )?training|train(ing)? (large|foundation|llms?)/i,
  'Reinforcement learning': /reinforcement learning|\bRL\b|\bRLHF\b/,
  'Fast model serving': /model serving|\bv?LLM (serving|inference)|inference (optimi[sz]ation|infrastructure|engines?)|\bvLLM\b|quanti[sz]ation|low[- ]latency/i,
  'A/B testing': /a\/b test|online experiment|causal inference/i,
  'Distributed systems': /distributed systems?|high[- ](scale|throughput)/i,
  'Voice and speech': /\bvoice\b|\bspeech\b|\bASR\b|\bTTS\b/i,
  'Recommendations and ranking': /recommend(er|ation)|\branking\b/i,
  'Data pipelines': /data (pipelines?|engineering)|\bETL\b|stream(ing)? (data|processing)/i,
  Frontend: /front-?end/i,
  'AI coding tools': /\bAI[- ](?:\w+[- ])?(?:coding|programming|development tools?|dev tools?)|\bcoding (?:agents?|assistants?)\b|\bcopilot\b|\bcursor\b|claude code/i,
};
/** The few that close the most jobs. A longer list is one nobody starts. */
const WORTH_NAMING = 3;

/**
 * The skills most of these jobs ask for and `known` does not show, each once under the engine's own name for it.
 * @param {{ id: string, company: string, title: string, score: number | null, read: { missing: string[] } }[]} jobs the open jobs that fit
 */
export function countGaps(jobs, known, most = WORTH_NAMING) {
  const missing = (job) => job.read?.missing ?? [];
  const byId = new Map(jobs.map((job) => [job.id, job]));
  const { gaps } = aggregateGaps(jobs.map((job) => ({ num: job.id, score: job.score, gapText: missing(job).join('\n') })), extractSkills(known), new Set(jobs.map((job) => job.company)));
  const topics = Object.entries(TOPICS).filter(([, re]) => !re.test(known)).map(([skill, re]) => ({ skill, sources: jobs.filter((job) => missing(job).some((words) => re.test(words))).map((job) => job.id) }));
  return {
    jobs: jobs.length,
    gaps: [...gaps, ...topics].filter((gap) => gap.sources.length > 1)
      .sort((a, b) => b.sources.length - a.sources.length || a.skill.localeCompare(b.skill)).slice(0, most)
      .map(({ skill, sources }) => ({
        skill,
        jobs: sources.map((id) => byId.get(id)).sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
          .map((job) => ({ id: job.id, company: job.company, title: job.title, score: job.score, words: missing(job).find((words) => TOPICS[skill]?.test(words) ?? extractSkills(words).has(skill)) })),
      })),
  };
}

/** Whom a company took instead, or what it wanted more of. Praise names skills too, so the rest of a no teaches nothing. */
const WANTED = /\b(?:candidates?|applicants?|someone|people|others|engineers?|developers?) (?:who|whose|with|that)\b[^.!?\n]*|\b(?:more|deeper|stronger|hands-on)\b[^.!?\n]*\b(?:experience|knowledge|background|skills?)\b[^.!?\n]*/gi;

/** The skills that a company named in its no. One is enough, and a list of skills is no proof: only a line about their work takes it away. */
function namedInANo(root, about) {
  const shown = extractSkills(Object.entries(partsOf(about)).flatMap(([section, lines]) => (LISTS.test(section) ? [] : lines)).join('\n'));
  const named = new Map();
  for (const { n, company, title = '', replies = [], outcome } of allKits(root).reverse()) {
    const no = replies.find(({ kind, kept, scam }) => kind === 'rejection' && kept && !scam);
    const words = [...(no?.text.replaceAll(title || '\0', '').match(WANTED) ?? []), ...(outcome?.reason === 'A skill I lack' && outcome.said ? [outcome.said] : [])];
    for (const said of words) for (const skill of extractSkills(said)) if (!shown.has(skill) && !named.has(skill)) named.set(skill, { n, company, words: said.trim() });
  }
  return named;
}

export function readGaps(root = getCallbackRoot(), most = WORTH_NAMING, jobs = loadJobs(root, { years: yearsOfExperience() })) {
  const about = theirWords(knownOf(root));
  const { gaps, ...rest } = countGaps(jobs.filter((job) => ['best', 'stretch'].includes(viewOf(job))), knownSkillsText(about, readText(getProfilePath(root))), Infinity);
  const named = namedInANo(root, about);
  const first = [...named].map(([skill, no]) => ({ jobs: [], ...gaps.find((gap) => gap.skill === skill), skill, no }));
  return { ...rest, gaps: [...first, ...gaps.filter(({ skill }) => !named.has(skill))].slice(0, most) };
}

/** The words around a skill that ask for nothing more than the skill. */
const AROUND = /^(?:no|not|never|has|have|had|is|are|any|the|a|an|and|with|in|on|of|to|for|using|used?|run|shown?|your|cv|experience|knowledge|skills?|work(?:ed|ing)?|hands)$/i;
/** A line about what they have not done, or would like to do. */
const NOT_DONE = /\b(?:not|never|want|would|hope|plan(?:ning)? to|(?:am|still|now|started) learning)\b|n['’]t\b|(?:^\W*|[.:]\W+)(?:no|learning)\b/i;
const doneLines = (root) => [...historyLines(theirWords(knownOf(root))), ...[readProfile(root).narrative?.superpowers ?? []].flat().map(String)].filter((line) => !NOT_DONE.test(line));
/** What a post asks for that nobody can have, as the page of the job says it. `missing`: with no line of theirs about the tool, its name is a gap like any other. */
export function tooManyYears(post, missing, root = getCallbackRoot()) {
  const lines = doneLines(root);
  const found = nobodyHas(post).map((one) => ({ ...one, shown: lines.some((line) => one.named.test(line)) }));
  return {
    says: found.map(({ tool, years, since, shown }) => `They ask for ${years} years of ${tool}. It came out in ${since}, so nobody has that.${shown ? ' Say what you have built with it.' : ''}`),
    missing: [...missing.filter((line) => !found.some(({ shown, tool }) => shown && line === tool)), ...found.filter(({ shown, named }) => !shown && !missing.some((line) => named.test(line))).map(({ tool }) => tool)],
  };
}
/** What I missed when I read a post, without what one line of theirs shows by now. A word that their line does not have, as in "Kubernetes in production" or "5 years of Kubernetes", keeps it. */
export function stillMissing(missing, root = getCallbackRoot()) {
  const lines = doneLines(root).map((line) => ({ line, has: extractSkills(line) }));
  return missing.filter((gap) => {
    const skills = [...extractSkills(gap)];
    const more = (gap.match(/[\p{L}\p{N}][\p{L}\p{N}.+#]*/gu) ?? []).filter((word) => !AROUND.test(word) && !extractSkills(word).size);
    return !skills.length || !lines.some(({ line, has }) => skills.every((skill) => has.has(skill)) && inHistory(more, line));
  });
}

/**
 * What the outcomes show, or null before anything was sent. `stops`: the step where most stop.
 * For the scores and the kinds of job the engine decides when there is enough to compare: five finished applications in each of two score ranges, or twenty sent for one kind of job.
 * `wrote`: whether writing to somebody there first went better than only applying, or null with fewer than five of either.
 */
export async function whatWorked(root = getCallbackRoot()) {
  const stops = existsSync(resolveTrackerPath(root)) ? whereItStops(howFar(root)) : null;
  if (!stops) return null;
  const { verdict, bands } = calibrate(root);
  const { overall, families = [] } = analyze(undefined, { root }).roleFamilyInterviewRate ?? {};
  const kinds = families.filter((kind) => kind.verdict === 'suggest').map(({ family, applied, interviews }) => ({ name: family, sent: applied, interviews }));
  return {
    stops,
    scores: verdict.kind,
    bands: verdict.kind === 'insufficient' ? [] : bands.filter((band) => band.interviewRate !== null).map(({ band, n, interviews }) => ({ band, sent: n, interviews })).reverse(),
    wrote: wroteFirst(root), kinds, all: overall && { sent: overall.applied, interviews: overall.interviews },
  };
}

const planFile = (root) => path.join(root, 'data', 'learning.json');

/** The last plan, or null when none was made. */
export const loadPlan = (root = getCallbackRoot()) => readJson(planFile(root));

/** What a CV line still has open: "[number of cases]", and not a link. */
const BLANKS = /\[[^\]\n]+\](?!\()/g;

const PLAN_SCHEMA = shape({ plan: list(WORTH_NAMING, shape({ skill: text, worth_it: { type: 'boolean' }, why: text, first_step: text, project: text, at_work: { type: ['string', 'null'] }, line: { type: ['string', 'null'] }, proof: text })) });

const COURSES_SCHEMA = shape({ skills: list(WORTH_NAMING, shape({ skill: text, courses: list(2, shape({ title: text, by: text, url: { type: 'string', description: 'https address of the page the course starts on' }, after: text })) })) });

/** Whether the page is really there: it opens, and most of the title is on it. A page that is gone often still answers. */
async function opens({ url, title }, fetchPage) {
  try {
    const page = (await fetchPage(url, 10_000_000)).bytes.toString('utf8').toLowerCase();
    const words = title.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
    return words.filter((word) => page.includes(word)).length > words.length / 2;
  } catch {
    return false;
  }
}

/** One free course for each skill, by skill, from the web. Only a page that opened just now is kept. Claude is told the skills and nothing about the user. */
export async function findCourses(names, { ask = askClaude, fetchPage = get } = {}) {
  const found = new Map();
  await ask({
    task: 'research', schema: COURSES_SCHEMA, exact: ['title', 'by'], system: promptText('courses.md'), prompt: `Today is ${new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}.\n\n${names.map((name) => `- ${name}`).join('\n')}`,
    check: async ({ skills }, attempt) => {
      const gone = [];
      for (const { skill, courses } of skills) {
        for (const course of courses) {
          if (!names.includes(skill) || found.has(skill)) break;
          if (await opens(course, fetchPage)) found.set(skill, course);
          else gone.push(course.url);
        }
      }
      const without = names.filter((name) => !found.has(name));
      // Better no course than a dead link, so the second answer is taken as it is.
      return without.length && attempt === 0 ? `I still need a course for ${without.join(', ')}.${gone.length ? ` These pages did not open, or did not show the title you gave: ${gone.join(', ')}.` : ''} Find others.` : null;
    },
  });
  return found;
}

/** What is wrong with a plan, or null. Its CV line is for work nobody has done yet, so it may not name a result. */
export function planProblem(made, names, source) {
  if (made.map((p) => p.skill).join() !== names.join()) return `answer for exactly these skills, in this order, with these names: ${names.join(', ')}.`;
  const full = made.find((p) => p.worth_it && (p.line?.match(BLANKS) ?? []).length < 2);
  if (full) return `the line for ${full.skill} claims a result nobody has measured. Put the number of cases and each result in square brackets.`;
  return inventedNumber(Object.fromEntries(made.map((p) => [p.skill, `${p.why} ${p.first_step} ${p.project} ${p.at_work ?? ''} ${p.line ?? ''} ${p.proof}`])), source) ?? inventedLink(JSON.stringify(made), '');
}

export async function planLearning(step = () => {}, root = getCallbackRoot()) {
  step('Counting what the jobs ask for');
  const { gaps } = readGaps(root);
  if (!gaps.length) throw new Error('No skill is missing from more than one job that fits you, and no company named one in its no, so there is nothing to plan yet.');
  step('Finding free courses and a project for each');
  const about = [profileSections(['Your Target Roles', 'Your Cross-cutting Advantage'], root), knownOf(root)].join('\n\n');
  const prompt = gaps.map((gap) => `## ${gap.skill}${gap.jobs.length ? `: ${gap.jobs.length} jobs` : ''}\n${gap.no ? `- ${whoHires(gap.no.company)} said no to them and wrote: "${gap.no.words}"\n` : ''}${gap.jobs.slice(0, 8).map((job) => `- ${job.title}, ${whoHires(job.company)}: ${job.words}`).join('\n')}`).join('\n\n');
  const names = gaps.map((gap) => gap.skill);
  const [courses, { plan }] = await Promise.all([findCourses(names), askClaude({
    task: 'learn', schema: PLAN_SCHEMA, prompt, system: `${promptText('learn.md')}\n\n<engineer>\n${about}\n</engineer>`,
    check: ({ plan: made }) => planProblem(made, names, `${about} ${prompt}`),
  })]);
  writeWhole(planFile(root), JSON.stringify({ at: new Date().toISOString(), plan: plan.map((entry) => ({ ...entry, course: courses.get(entry.skill) ?? null })) }, null, 1));
}

const TITLES_SCHEMA = shape({ titles: list(8, shape({ title: text, why: text })) });
/** The search keeps a title that has any of its lines in it. "AI + Engineer" needs both words. */
export const covered = (title, searched) => searched.some((line) => line.toLowerCase().split('+').every((part) => title.toLowerCase().includes(part.trim())));

/** Job titles their history supports and the search does not look for yet. Proposes only. */
export async function suggestTitles(searched, root = getCallbackRoot()) {
  const about = [profileSections(['Your Target Roles', 'Your Cross-cutting Advantage', 'Dealbreakers (hard no)', 'Your Location Policy'], root), knownOf(root)].join('\n\n');
  const { titles } = await askClaude({
    task: 'message', schema: TITLES_SCHEMA, system: `${promptText('titles.md')}\n\n<engineer>\n${about}\n</engineer>`,
    prompt: `The search already keeps titles with any of these in them. A + means both words must be there.\n${searched.map((line) => `- ${line}`).join('\n')}`,
    check: ({ titles: made }) => {
      const known = made.find((t) => covered(t.title, searched));
      return known ? `the search already finds "${known.title}". Leave it out.` : inventedNumber(Object.fromEntries(made.map((t) => [t.title, t.why])), about);
    },
  });
  return titles;
}

/** Each job on the CV, as "Company -- Place | Title", and each project inside one as "Company -- Place | Title | Project". */
export const rolesOf = (cv) => blocks(cv).filter(({ own }) => own).map((block) => block.role);
/** A name in bold on a line of its own. "**Environment:** React" is a fact about the one above it. */
const NAMED = /^\*\*([^*]+[^*:])\*\*\s*(?:\([^)]*\))?$/;
function blocks(cv) {
  const lines = cv.split('\n');
  const start = lines.findIndex((line) => /^## .*experience/i.test(line));
  if (start < 0) return [];
  const found = [];
  for (let i = start + 1; i < lines.length && !lines[i].startsWith('## '); i += 1) {
    const line = lines[i].trim();
    if (line.startsWith('### ')) found.push({ role: line.slice(4).trim(), last: i, own: true });
    const block = found.at(-1);
    if (!block || !line) continue;
    const title = line.match(/^\*\*(.+?)\*\*/)?.[1];
    if (title && !block.role.includes(' | ')) block.role += ` | ${title}`;
    else if (NAMED.test(line)) {
      // A job that is only a title over its projects takes no line itself: the line belongs to one of them.
      const job = found.findLast(({ part }) => !part);
      job.own &&= job.lines > 0;
      found.push({ role: `${job.role} | ${line.match(NAMED)[1]}`, last: i, own: true, part: true });
      continue;
    }
    if (/^[-*] /.test(line)) block.lines = (block.lines ?? 0) + 1;
    block.last = i;
  }
  return found;
}

/** A first look at a CV is short, about half a minute in one test, and more questions than this about one CV is an exam. */
const WORTH_ASKING = 3;
const SHARE = /\d[\d.,]*\s*(?:%|percent\b|x\b|times\b)|\b(?:halved?|doubled|tripled|twice)\b/gi;
const COUNTED = /(?<![\p{L}\d.-])(?!(?:19|20)\d\d\b|1\b(?![.,]\d))\d/u; // not the 3 in S3, a year, or "one of"
export const hasFigure = (line) => COUNTED.test(inDigits(line));

/** What a line is about, by the pairs of longer words in it that stand together: "table component". */
const pairs = (line) => { const words = flat(line).split(' '); return words.slice(1).map((word, i) => [words[i], word]).filter((two) => /\p{L}$/u.test(two[0]) && two.every((word) => word.length > 4 && !/\d/.test(word))).map((two) => two.join(' ')); };

/**
 * The lines of a CV that would be stronger with a fact only they have, first line first. `told`: every answer they gave.
 * `open`: "changed" when the line names no result in figures, "measured" when it gives a percentage and nothing to weigh it by.
 */
export function thinLines(cv, told = '') {
  const page = firstCv(cv);
  const lines = [...(page?.experience ?? []).flatMap((job) => job.bullets), ...(page?.projects ?? []).filter(({ description }) => description).map(({ name, description }) => `${unlinked(name)}: ${description}`)];
  // An answer with a figure in it, about the same work in other words, has said what came of it. So has another line of the CV that names the same thing.
  const withFigure = (says) => says.filter(hasFigure);
  const [results, beside] = [withFigure(told.split('\n')), withFigure(lines)];
  const answered = (line) => flat(told).includes(flat(line).replace(/[.;:,]+$/, '')) || !newWording([line], results, 0).length
    || pairs(line).some((pair) => [...results, ...beside].some((says) => says !== line && standsIn(pair, says)));
  return lines.filter((line) => line.split(/\s+/).length > 3 && !answered(line)).flatMap((line) => {
    const said = inDigits(line);
    const shares = said.match(SHARE) ?? [];
    if (COUNTED.test(said.replace(SHARE, ' ')) || shares.length > 1 || (shares.length && /\b(?:against|versus|vs|compared)\b/i.test(said))) return [];
    return [{ line, open: shares.length ? 'measured' : 'changed' }];
  }).slice(0, WORTH_ASKING);
}

/** The CV with one confirmed entry in it, or null when it already says that. `instead`: the line it takes the place of. */
export function placeEntry(cv, { section, role, title, entry, instead = null }) {
  const [open] = entry.match(BLANKS) ?? [];
  if (open) throw new Error(`Fill in ${open} first, or take it out. Nothing goes on your CV with a blank in it.`);
  // As `addEntry` does: with its own line ends, no line of a file from Windows is the one I look for.
  if (cv.includes('\r\n')) return placeEntry(cv.replaceAll('\r\n', '\n'), { section, role, title, entry, instead })?.replaceAll('\n', '\r\n') ?? null;
  const others = cv.split('\n').filter((line) => line !== instead || line === entry.trim());
  if (flat(others.join('\n')).includes(flat(entry))) return null;
  const lines = cv.split('\n');
  const block = role ? blocks(cv).find((b) => b.role === role) : null;
  // Two jobs can say the same, and only the one it is about gets the new line.
  const at = !instead ? -1 : [block ? lines.slice(0, block.last + 1).lastIndexOf(instead) : -1, lines.indexOf(instead)].find((i) => i >= 0) ?? -1;
  if (at >= 0) return lines.with(at, entry.trim()).join('\n');
  if (!role) return addEntry(cv, { section, dedupKey: title, entry });
  if (!block) throw new Error(`"${role}" is no longer on your CV. Read it again.`);
  lines.splice(block.last + 1, 0, ...(block.lines ? [] : ['']), entry.trim());
  return lines.join('\n');
}

/** The one job they put right by hand in cv.md, before and after. With nothing left of the old one it is another job, and that is null too. */
export function jobPutRight(before = [], after) {
  const changed = before.length === after.length ? before.map((job, i) => [job, after[i]]).filter(([a, b]) => JSON.stringify(a) !== JSON.stringify(b)) : [];
  const still = ([a, b]) => ['company', 'role', 'dates'].some((fact) => a[fact] && flat(a[fact]) === flat(b[fact])) || a.bullets.some((line) => b.bullets.includes(line));
  return changed.length === 1 && still(changed[0]) ? changed[0] : null;
}

/**
 * The approved CV with what an entry brought to cv.md, in the job and beside the line it stands beside there. What they wrote on that page themselves stays, and the same page comes back when it has no place for the entry:
 * they took that job off it, or put the line it replaces in other words. The company, title, place and dates of a job they put right in cv.md follow, where the page still has the old ones.
 */
export function onPage(page, was, now) {
  const [old, fresh] = [firstCv(was), firstCv(now)];
  if (!fresh) return page;
  // By its words alone: an older page can hold the same line of a school cut in other places.
  const words = (a) => flat(unlinked(leaves(a).filter(Boolean).join(' ')).replaceAll('**', '').replace(/[(),]/g, ' '));
  const same = (a, b) => words(a) === words(b);
  // On a page with bold words, a new line keeps its own.
  const lines = JSON.stringify(page).includes('**') ? now.split(/\r?\n/).map((line) => line.replace(/^[-*] (?:\*\*[^*]+\*\*\s*(?:\([^)]*\))?\s*(?:--|\u2014)\s*)?/, '')) : [];
  const inBold = (text) => lines.find((line) => line.replaceAll('**', '').trim() === text) ?? text;
  const more = (list) => (fresh[list] ?? []).filter((one) => !(old?.[list] ?? []).some((other) => same(one, other)));
  const jobIn = (jobs, { company, role }) => jobs?.find((job) => same([job.company, job.role], [company, role]));
  const [from, to] = jobPutRight(old?.experience, fresh.experience) ?? [];
  const named = page.experience.filter((job) => from && same([job.company, job.role], [from.company, from.role]));
  const it = named.find((job) => job.dates === from.dates) ?? (named.length === 1 ? named[0] : null);
  const experience = page.experience.map((job) => {
    const [had, has] = job === it ? [from, to] : from ? [] : [jobIn(old?.experience, job), jobIn(fresh.experience, job)];
    const [before, after] = [had?.bullets ?? [], has?.bullets ?? []];
    // A job without dates stops every CV, so none are taken off the page.
    const facts = job === it && Object.fromEntries(['company', 'role', 'location', 'dates'].filter((fact) => same([job[fact] ?? ''], [from[fact]]) && (to[fact] || fact === 'location')).map((fact) => [fact, to[fact]]));
    return { ...job, ...facts, bullets: after.reduce((bullets, line, i) => {
      if (before.includes(line) || bullets.some((other) => same(other, line))) return bullets;
      // A line that says more now stands where the old one stood, and only there.
      if (before.length === after.length && !after.includes(before[i])) return bullets.map((other) => (same(other, before[i]) ? inBold(line) : other));
      const beside = bullets.findLastIndex((other) => after.slice(0, i).some((earlier) => same(earlier, other)));
      return bullets.toSpliced(beside < 0 ? bullets.length : beside + 1, 0, inBold(line));
    }, job.bullets) };
  });
  const jobs = more('experience').filter((job) => job !== to && !jobIn(old?.experience, job) && !jobIn(experience, job));
  const skills = more('skills').reduce((all, { category, items }) => {
    const at = all.findIndex((one) => same(one.category, category));
    const known = at < 0 ? [] : all[at].items.split(' | ');
    const added = items.split(' | ').filter((item) => !old?.skills.some((one) => one.items.split(' | ').includes(item)) && !known.some((other) => same(other, item)));
    return !added.length ? all : at < 0 ? [...all, { category, items: added.join(' | ') }] : all.with(at, { ...all[at], items: [...known, ...added].join(' | ') });
  }, page.skills ?? []);
  const rest = Object.fromEntries(['projects', 'awards', 'certifications', 'education'].flatMap((list) => {
    const [add, gone] = [more(list).map((one) => (one.description ? { ...one, description: inBold(one.description) } : one)), (old?.[list] ?? []).filter((one) => !(fresh[list] ?? []).some((other) => same(one, other)))];
    if (!add.length) return [];
    // Under a project they describe in their own words on the page, its date still follows.
    const instead = (one) => (same(one, gone[0]) ? add[0] : one.name && gone[0].badge !== add[0].badge && same([one.name, one.badge], [gone[0].name, gone[0].badge]) ? { ...one, badge: add[0].badge } : one);
    return [[list, add.length === 1 && gone.length === 1 ? (page[list] ?? []).map(instead) : [...(page[list] ?? []), ...add]]];
  }));
  // The title at the top is that of their newest job, until they write their own.
  const candidate = it && same([page.candidate.title], [old.candidate.title]) ? { ...page.candidate, title: fresh.candidate.title } : page.candidate;
  return { ...page, candidate, ...rest, sections: { ...fresh.sections, ...page.sections }, experience: [...jobs, ...experience], skills };
}

export const ENTRY = { section: text, role: { type: ['string', 'null'] }, title: text, entry: text, instead: { type: ['string', 'null'], description: 'The line of the CV that this entry takes the place of, copied exactly, when what they gave is one more fact for that line, such as the grade of a degree that is there. The entry then says everything that line says, and the new fact. A line in a job is never replaced, so this is null when `role` is set. Otherwise null' }, facts: { type: 'array', minItems: 1, maxItems: 8, items: shape({ fact: text, quote: text }) } };
const ENTRIES = {
  entries: list(6, shape(ENTRY)),
  questions: list(4),
};
/** With a story for an interview when they told one. */
const ENTRY_SCHEMA = shape({ ...ENTRIES, stories: list(2, STORY) });
const MISSING_SCHEMA = shape({ ...ENTRIES, page: { anyOf: [{ type: 'null' }, shape({ name: text, lacks: text, first: text })] } });

/** Sections that list names and claim no work. */
const LISTS = /skill|language|education|certif|interest/i;
/** What is wrong with lines I would add, or null. `theirs`: what a line may take its facts, numbers and links from. */
export function wrongEntries(entries, { cv, theirs, roles = rolesOf(cv) }) {
  const wrong = entries.find((e) => e.role && !roles.includes(e.role));
  if (wrong) return `"${wrong.role}" is not one of the jobs on the CV. Copy one from the list exactly, or use null.`;
  const lost = entries.find((e) => e.instead && !(cv.split('\n').includes(e.instead) && e.instead.match(/[\p{L}\d]+/gu).every((word) => e.entry.match(/[\p{L}\d]+/gu)?.includes(word))));
  if (lost) return `"${lost.entry}" does not hold every word of the line it takes the place of, or that line is not on the CV: "${lost.instead}". Copy the line exactly and add to it, or use null.`;
  if (entries.some((e) => e.instead && e.role)) return 'a line in a job is never replaced: use null for `instead` there.';
  const open = entries.flatMap((e) => e.entry.match(BLANKS) ?? []);
  if (open.length) return `${open.join(' and ')} is a blank they did not fill in. Write the line without it, and ask for it in \`questions\`.`;
  const own = `${theirs}\n${entries.map((e) => e.instead ?? '').join('\n')}`;
  // Who did it stands beside the words the line is made from. "Led" said of other work is no proof.
  const beside = (e) => [e.instead, ...e.facts.flatMap(({ quote }) => [quote, ...historyLines(theirs).filter((line) => flat(line).includes(flat(quote)))])].filter(Boolean).join('\n');
  const bigger = (e) => promoted(e.entry, beside(e)) ?? hardened(e.entry, beside(e)) ?? (LISTS.test(e.section) ? null : tookCredit(e.entry.split('\n').filter((line) => LISTED.test(line) || !e.entry.includes('\n')), theirs));
  return inventedQuote(entries.flatMap((e) => e.facts.map((f) => f.quote)), theirs)?.replace('the post', 'what they gave')
    ?? opensAsDuty(entries.filter((e) => !e.instead && !LISTS.test(e.section)).flatMap((e) => e.entry.split('\n')), historyLines(theirs)) // one that takes the place of a line keeps all its words
    ?? inventedNumber(Object.fromEntries(entries.map((e) => [e.title, e.entry])), own) ?? wordsNeverGiven(entries.map((e) => e.entry), own)
    ?? inventedLink(entries.map((e) => e.entry).join('\n'), own)
    ?? entries.map(bigger).find(Boolean) ?? unknownName(entries.map((e) => e.entry.replace(/\s--\s/g, ': ')), `${own}\n${cv}\n${own.replaceAll('.', ' ')}`); // a link to github.com names GitHub
}

/** How a post opens a line about a skill: "5+ years of experience with", "Strong". */
const OPENS = /^.*\b(?:years?|yrs?|experience|knowledge|expertise|understanding|background|familiar(?:ity)?|proficien(?:t|cy)|comfortable|work(?:ed|ing)?|using)\b(?:\s+(?:of|on|with|in))?\s*|^(?:strong|solid|proven|deep(?! learning)|expert|advanced|excellent|good|extensive|hands-on)\s+/i;
/** What stands after its name: "in production", "at scale". */
const AFTER = /\s+(?:in|at|on|for|with|to|using|across|under|from)\b.*$/i;
const A_NAME = 4;
/** "Spark/Flink" and "Kafka + Flink" are two things. "CI/CD" and "C++" are one. */
const SEVERAL = /[,;&]|\b(?:and|or|plus)\b|(?<!\b(?:CI|A|TCP))\/|\/(?!(?:CD|B|IP)\b)|\s\+\s|(?<=[a-z)])\+(?=[a-z])/i;
/** How good they are at it, what they passed, or what they were. They may have done the thing and still not be that. */
const A_CLAIM = /(?<!^)\bexpert\b|\b(?:certif\w*|licen[cs]\w*|accredited|chartered|clearance|degree|diploma|bachelor\w*|master['’]?s|ph\.?\s?d|doctorate|mba|[bm]\.?\s?tech|c(?:ka[ds]?|ks|pa|fa|issp|isa|ism|eh)|pmp|oscp|fluen\w*|bilingual|native speaker|senior|junior|principal|staff|director|chief|(?:head|team) of)\b|-level\b|\b(?:engineer|developer|architect|administrator|manager|scientist|analyst|lead)\b(?:\s*\([^)]*\))?$/i;
/** The one skill that a line of a post names: "6+ years of Kafka in production" is Kafka. null when it names several, a level, a certificate or a language, or is a sentence: then only they can say what they did. */
export function skillNamed(line) {
  if (SEVERAL.test(line) || A_CLAIM.test(line.trim()) || allLanguages().some(({ named }) => named.test(line))) return null;
  const known = extractSkills(line);
  if (known.size > 1) return null;
  let words = line.replace(/\s+(?:experience|knowledge|expertise|skills?)\W*$/i, '').split(/\s+/);
  while (known.size && extractSkills(words.slice(1).join(' ')).size) words = words.slice(1);
  const name = words.join(' ').replace(known.size ? '' : OPENS, '').replace(AFTER, '').replace(/[.:]+$/, '').trim();
  return !name || hasFigure(name) || name.split(/\s+/).length > A_NAME || IN_CHARGE.some(([, re]) => re.test(name)) ? null : name;
}

/**
 * What a new project, paper, talk or document would add to the CV. Proposes only: the caller asks the user before writing. `wanted`: what open jobs ask for and the CV does not show, when I look for what is missing.
 * `did`: what a post asks for and they say they have done. They pressed that beside it, so the name of its one skill is theirs too, and nothing else in it is.
 * `source`: the part of `given` that a line may take its facts from, when not all of it is theirs. `pages`: what an employer sees first of the projects the CV names.
 */
export async function proposeEntries({ given: typed, from, did = null, wanted = null, source, pages = [] }, root = getCallbackRoot(), ask = askClaude) {
  const cv = readFileSync(path.join(root, 'cv.md'), 'utf8');
  const sections = [...cv.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());
  const roles = rolesOf(cv);
  const told = everythingTold(root);
  const skill = did && skillNamed(did);
  const given = skill ? `I have done ${skill}. ${typed}` : typed;
  const theirs = `${source ?? given}\n${theirWords(everythingTold(root, { practice: false }))}`;
  return ask({
    task: 'message', schema: wanted ? MISSING_SCHEMA : ENTRY_SCHEMA, system: promptText(wanted ? 'missing.md' : 'add.md'),
    prompt: `Sections on the CV: ${sections.join('; ')}\nJobs on the CV:\n${roles.map((r) => `- ${r}`).join('\n') || '- none'}\n${wanted ? `Jobs ask for: ${wanted.join(', ') || 'nothing in particular'}\n` : ''}\n<cv>\n${cv}\n</cv>\n\n<given from="${from}">\n${did ? `I asked: What have you done of this, which a job asks for? ${did}\nThey answered: ${given}` : given}\n</given>\n\n<told>\n${told}\n</told>${wanted ? `\n\n<pages>\n${pages.map(({ name, top }) => `# ${name}\n${top || 'There is nothing on it.'}`).join('\n\n')}\n</pages>` : ''}`,
    check: ({ entries, page, stories = [] }) => wrongEntries(entries, { cv, theirs, roles })
      ?? storyProblems(stories, theirs)
      ?? (!page ? null : !pages.some(({ name }) => name === page.name) ? `"${page.name}" is not one of the projects between the <pages> tags. Copy its name exactly, or use null.`
        : inventedNumber({ [page.name]: `${page.lacks} ${page.first}` }, `${cv} ${pages.map(({ top }) => top).join(' ')}`)),
  });
}

/** What they did and never wrote down: lines from their public GitHub, questions only they can answer, and the one project page an employer should not open yet. `problem`: why GitHub could not be read. */
export async function findMissing(link, root = getCallbackRoot(), { ask = askClaude, fetchFn = fetch } = {}) {
  let found = { given: '', pages: [] };
  let problem = null;
  if (link) await githubWork(link, history(root), fetchFn).then((work) => { found = work; }, (err) => { problem = err.message; });
  const wanted = readGaps(root, 8).gaps.map((gap) => gap.skill);
  const { page = null, ...made } = await proposeEntries({ ...found, from: 'their public GitHub', wanted }, root, ask);
  return { ...made, page: page && { ...page, url: found.pages.find(({ name }) => name === page.name).url }, problem };
}

const leaves = (value) => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(leaves) : []);
/** The approved CV after they changed one thing in cv.md by hand, and what it still says that cv.md does not say any more: that part of the page is theirs to change. */
export function afterEdit(page, was, now) {
  const next = onPage(page, was, now);
  const same = next.experience.length > page.experience.length ? page : next; // a job with another name is no second job
  const [before, after, there] = [firstCv(was), firstCv(now), same].map((one) => leaves(one).map((words) => flat(unlinked(words).replaceAll('**', ''))));
  return { page: same, still: leaves(same).filter((_, i) => there[i] && before.includes(there[i]) && !after.includes(there[i])) };
}

/** Two printed lines of a CV, without the marks for bold. */
const TWO_LINES = 265;
const ROUGH = 'about|around|roughly|approx(?:imately)?|(?:an? )?estimated|nearly|almost|some|maybe|perhaps|probably|i think|i guess|close to|up to|more than|less than|over|under|at least|at most|~';
const roughAt = (text, n) => new RegExp(`(?:(?<![\\p{L}])(?:${ROUGH}))[^\\p{L}\\d,;:]{0,3}(?:[\\p{L}]+\\W+){0,2}${n}(?![\\d])|(?<![\\d.,])${n}(?:\\W+[\\p{L}]+)?\\W{1,3}(?:or so|or more|more or less|i think|i guess|maybe|roughly|approx)`, 'iu').test(text);

/** A figure they gave as a rough one stays a rough one. @returns {string | null} */
export function hardened(entry, theirs) {
  const [line, said] = [entry, theirs].map((text) => inDigits(unlinked(text)).replaceAll('**', '').replace(/(?<=\d),(?=\d{2,3}\b)/g, ''));
  const bad = (line.match(/(?<![\d.\p{L}-])\d+(?:\.\d+)?/gu) ?? []).find((n) => {
    const own = said.split(/(?<=[.!?;])\s+|\n+/).filter((part) => new RegExp(`(?<![\\d.])${n.replace('.', '\\.')}(?![\\d])`).test(part));
    return own.length && own.every((part) => roughAt(part, n.replace('.', '\\.'))) && !roughAt(line, n.replace('.', '\\.'));
  });
  return bad ? `they gave ${bad} as a rough figure, and your line gives it as an exact one: "${entry}". Write "about ${bad}" right before what it counts and with no "the" in front, or the words they used.` : null;
}

/** Words that make someone the one in charge, or the only one. They have to come from the person. */
const IN_CHARGE = [['led', /\bled\b(?! to\b)|\blead(?:ing|s)?\b(?! to\b)|\bheaded\b/i], ['managed', /\bmanag(?:ed|es|ing)\b/i], ['owned', /\bown(?:ed|s|ing)\b/i, /(?<!\bnot )\b(?:responsible for|in charge of)\b/i], ['architected', /\barchitect(?:ed|s|ing)?\b/i], ['drove', /\bdr(?:ove|iven|iving)\b|\bspearhead/i], ['founded', /\bfound(?:ed|er|ing)\b/i], ['alone', /\bsingle-?handed|\bsolely\b|\balone\b|\bby myself\b/i]];
/** The line claims a part in the work that they never said they had. */
const promoted = (entry, theirs) => { const [word] = IN_CHARGE.find(([, re, same = re]) => re.test(entry) && !re.test(theirs) && !same.test(theirs)) ?? []; return word ? `"${entry}" says they ${word === 'alone' ? 'did it alone' : `${word} it`}, and they never said so. Use the verb they used.` : null; };

export const figures = (line) => inDigits(line).replace(/(?<=\d),(?=\d{2,3}\b)/g, '').match(/\d+(?:\.\d+)?/g) ?? [];
/** What a line says and other words lost: a figure, or the name of a tool. */
const lost = (line, others) => [...figures(line).filter((n) => !figures(others).includes(n)), ...newNames(line.replace(/^[-*]\s+/, ''), others)];
/** What the line of today says and the new one lost. */
export function dropped(entry, instead) {
  // Who did the other part does not have to be named again. That others did one is for `droppedCredit`.
  const helper = (name) => new RegExp(`\\b(?:friend|colleague|classmate|teammate|flatmate) ${name}\\b|\\b${name} (?:did|made|wrote|built|helped)\\b`, 'u').test(instead);
  // "One small website" may become "a small website". "Cut to one query" gives a figure, and keeps it.
  const line = instead.replace(/\bone (?=([\p{L}-]+))/giu, (one, thing) => (new RegExp(`\\b(?:an?|the) ${thing}(?!\\p{L})`, 'iu').test(entry) ? '' : one));
  const gone = lost(line, entry).filter((one) => /\d/.test(one) || !helper(one));
  return gone.length ? `"${entry}" leaves out ${gone.map((one) => `"${one}"`).join(' and ')}, which the line it takes the place of has: "${instead}". Keep every figure and every name of that line.` : null;
}

const LINES_SCHEMA = shape({ entries: list(8, shape({
  about: { type: 'integer', description: 'The number of the first answer it comes from' },
  instead: { type: ['string', 'null'], description: 'The line of the CV that it takes the place of, copied exactly. Null for work that no line of the CV is about yet' },
  section: text, role: { type: ['string', 'null'] }, title: text, entry: text, facts: { type: 'array', minItems: 1, maxItems: 8, items: shape({ fact: text, quote: text }) },
})), stories: list(3, STORY) });

/**
 * New lines from what they answered about their work, most of them in the place of a line that says less. Proposes only. The questions are mine, so no fact may come from one.
 * @param {{ question: string, answer: string, work?: string | null, line?: string | null }[]} answers `line`: the line of their CV that I asked about
 */
export async function proposeFromAnswers(answers, root = getCallbackRoot(), ask = askClaude) {
  const cv = readFileSync(path.join(root, 'cv.md'), 'utf8');
  const [sections, roles, lines] = [[...cv.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim()), rolesOf(cv), cv.split('\n')];
  const said = answers.map(({ answer }) => answer).join('\n');
  // What they said before backs a line too, and so does the CV itself.
  const theirs = `${said}\n${cv}\n${theirWords(everythingTold(root, { practice: false }))}`;
  const { entries, stories = [] } = await ask({
    task: 'message', schema: LINES_SCHEMA, exact: ['instead', 'section', 'role', 'quote'], system: promptText('talk-lines.md'),
    prompt: `Sections on the CV: ${sections.join('; ')}\nJobs on the CV:\n${roles.map((role) => `- ${role}`).join('\n') || '- none'}\n\n<cv>\n${cv}\n</cv>\n\n<answers>\n${answers.map(({ question, answer, work, line }, i) => `${i + 1}. ${[work && `About: ${work}`, line && `The line on the CV: ${line}`, `I asked: ${question}`, `They answered: ${answer}`].filter(Boolean).join('\n')}`).join('\n\n')}\n</answers>`,
    check: ({ entries: made, stories: tales = [] }, attempt) => {
      const wrongLine = ({ entry, instead, role, facts, about }, i) => {
        const told = answers.filter((one) => one.line && one.line === answers[about - 1]?.line || one.work === answers[about - 1]?.work).map((one) => one.answer).join('\n');
        const own = `${instead ?? ''}\n${told}`;
        const long = unlinked(entry).replaceAll('**', '').replace(/^[-*]\s+/, '').length;
        return (entry.match(BLANKS) && `"${entry}" has a blank in square brackets. Write the line without that part.`)
          || (instead && !lines.includes(instead) && `"${instead}" is not a line of the CV. Copy the line exactly, with its "- " and its bold marks, or use null.`)
          || (role && !roles.includes(role) && `"${role}" is not one of the jobs on the CV. Copy one from the list exactly, or use null.`)
          || (entry.trim().includes('\n') && `"${entry}" is more than one line. Give one line for each entry.`)
          || (long > TWO_LINES && `"${entry}" has ${long} characters, and two printed lines hold ${TWO_LINES}. Say it shorter.`)
          || notWork([entry]) || opensAsDuty([entry]) || promoted(entry, own) || hardened(entry, `${said}\n${instead ?? ''}`) || (instead && dropped(entry, instead))
          || (instead && droppedCredit([entry], [instead])) || tookCredit([entry], told, instead ?? answers[about - 1]?.line ?? '')
          || inventedQuote(facts.map(({ quote }) => quote), theirs)?.replace('the post', 'what they said')
          || inventedNumber({ 'the line': entry }, theirs) || wordsNeverGiven([entry], theirs) || inventedLink(entry, theirs) || unknownName([entry], theirs)
          || (instead && made.findIndex((other) => other.instead === instead) !== i && `two entries take the place of "${instead}". Make them one.`);
      };
      const wrongStory = (story) => storyProblems([story], theirs) ?? inventedNumber({ [`the story "${story.title}"`]: storyWords(story) }, theirs);
      const wrong = problems(...made.map(wrongLine), ...tales.map(wrongStory));
      // On the last try the ones that cannot pass are left out, and take none of the others with them.
      const [right, told] = [made.filter((line, i) => !wrongLine(line, i)), tales.filter((story) => !wrongStory(story))];
      if (!wrong || !(attempt >= 2) || !(right.length + told.length)) return wrong;
      made.splice(0, Infinity, ...right);
      tales.splice(0, Infinity, ...told);
      return null;
    },
  });
  return { entries: entries.map(({ about, ...entry }) => ({ ...entry, entry: plainPauses(entry.entry).trim() })).filter(({ entry, instead }) => flat(entry) !== flat(instead ?? '') && !flat(cv).includes(flat(entry))), stories };
}

const GITHUB = 'https://api.github.com';
const READMES = 6;
const PAGES = 3;
/** About what fits on a screen before anyone scrolls. */
const FIRST_SCREEN = 1500;
const OTHERS = 8;

/**
 * What their public GitHub shows and the CV does not name: their own projects, newest first, and pull requests other people's projects merged. No sign-in.
 * Forks are left out: they prove nothing about who wrote them. `pages`: the top of the page of each project the CV does name.
 */
export async function githubWork(link, cv, fetchFn = fetch) {
  const user = normalizeGithubUser(link);
  if (!user) throw new Error('The GitHub link on your CV is not a profile. Change it under How employers reach you.');
  const get = async (url, accept = 'application/vnd.github+json') => {
    const res = await fetchFn(`${GITHUB}${url}`, { headers: { Accept: accept, 'User-Agent': DEFAULT_USER_AGENT }, signal: AbortSignal.timeout(15_000) });
    if (res.status === 403 || res.status === 429) throw new Error('GitHub allows 60 looks an hour and they are used up. Try again in an hour.');
    if (!res.ok && res.status !== 404) throw new Error('GitHub is not answering properly right now. Try again later.');
    return res;
  };
  // shortcut: only the 100 most recently changed projects and 100 newest merged pull requests, page further when someone has more worth showing.
  const [res, search] = await Promise.all([get(`/users/${user}/repos?type=owner&sort=pushed&per_page=100`), get(`/search/issues?q=${encodeURIComponent(`author:${user} type:pr is:merged is:public -user:${user}`)}&per_page=100`)]);
  if (!res.ok) throw new Error(`GitHub has no profile called ${user}.`);
  // Only a full owner/name counts as named: "React" among the skills is not a pull request to facebook/react, and the profile link names every project's owner.
  const named = (repo) => cvMention(cv.toLowerCase(), repo) === 'repo';
  const mine = (await res.json()).filter((repo) => !repo.fork && !repo.archived);
  const own = mine.filter((repo) => !named(`${user}/${repo.name}`));
  const readme = async (repo, most) => {
    const page = await get(`/repos/${user}/${repo.name}/readme`, 'application/vnd.github.raw+json');
    return page.ok ? (await page.text()).slice(0, most) : '';
  };
  // The CV may give a project's name and not its address. An employer looks for it all the same.
  const projects = (firstCv(cv)?.projects ?? []).map(({ name }) => flat(unlinked(name)));
  const shown = mine.filter((repo) => named(`${user}/${repo.name}`) || projects.includes(flat(repo.name.replace(/[-_]+/g, ' ')))).slice(0, PAGES);
  const [readmes, tops] = await Promise.all([Promise.all(own.slice(0, READMES).map((repo) => readme(repo, 4000))), Promise.all(shown.map((repo) => readme(repo, FIRST_SCREEN)))]);

  const { items = [], total_count: total = 0 } = await search.json();
  const merged = items.map((pr) => ({ author: pr.user, repository: { nameWithOwner: pr.repository_url.split('/').slice(-2).join('/') }, title: pr.title, url: pr.html_url, closedAt: pr.closed_at }));
  const names = [...new Set(merged.map((pr) => pr.repository.nameWithOwner))].slice(0, OTHERS);
  const repoMeta = new Map(await Promise.all(names.map(async (name) => {
    const page = await get(`/repos/${name}`);
    return [name.toLowerCase(), page.ok ? await page.json().then((repo) => ({ private: repo.private, fork: repo.fork, stars: repo.stargazers_count })) : null];
  })));
  const atLeast = total > items.length ? 'at least ' : '';

  const given = [
    ...own.slice(0, 40).map((repo, i) => `# ${repo.name}, their own project\n${repo.html_url}\n${[repo.description, repo.language, repo.topics?.join(', '), `${repo.stargazers_count} stars`, `last changed ${repo.pushed_at?.slice(0, 10)}`].filter(Boolean).join('\n')}\n${readmes[i] ?? ''}`),
    ...mergedWork({ user, merged, repoMeta }).filter(({ repo }) => !named(repo)).map(({ repo, stars, merged: n, titles }) => `# ${repo}, someone else's project\nhttps://github.com/${repo}\n${stars} stars\n${atLeast}${n} merged pull ${n === 1 ? 'request' : 'requests'} by them:\n${titles.map((title) => `- ${title}`).join('\n')}`),
  ].join('\n\n');
  return { given, pages: shown.map((repo, i) => ({ name: repo.name, url: repo.html_url, top: tops[i] })) };
}

const CV_SCHEMA = shape({ markdown: text, check: list(5) });

const ERAS = { 令和: 2018, 平成: 1988, 昭和: 1925, 民國: 1911, 民国: 1911 };
/** Years as most of the world counts them: "令和3年" is "2021年", and "2564" in a Thai text is "2021". shortcut: no Persian or Islamic years, add them when somebody has a CV with one. */
const commonYears = (text, thai) => plainDigits(text)
  .replace(/(令和|平成|昭和|民[國国])\s?(\d+|元)(?=\s?年)/g, (_, era, n) => String(ERAS[era] + (n === '元' ? 1 : Number(n))))
  .replace(/(?<!\d|\d,)25\d\d(?![\d,]*\d)/g, (year) => (thai ? String(year - 543) : year));

/** A text with the years it gives in two digits written out: "Jan'22" is "Jan 2022", "03/19" is "03/2019" and "2014-18" is "2014-2018". My copy writes them so, because the programs that read its dates know no other form. `thai`: whether the text it stands in is Thai. */
export const fullYears = (text, thai = /\p{Script=Thai}/u.test(text)) => commonYears(text, thai).replace(/(\b(\d\d)\d\d\s?[-\u2013/]\s?|['\u2019]|\b\d{1,2}[/.])(\d\d)\b/g, (_, before, century, year) => `${/^['\u2019]/.test(before) ? ' ' : before}${century ?? (Number(year) > (new Date().getFullYear() % 100) + 1 ? 19 : 20)}${year}`);

/** What they say of their own permit is a line of no job. I ask about the permit by itself, and it goes in no CV as a plea. @param {string[]} lines */
const notWork = (lines) => { const line = lines.find(ownPermit); return line ? `"${line}" is about their own permit, and that is no line of a job or a project. Leave it out. If it is work they did, open the line with the verb of that work.` : null; };

/** A CV in any form as cv.md. The user reads it before it is saved. `theirs`: what they told me is wrong in it. */
/** The years that words such as "I finished this year", "since June", "an internship last summer" and "laid off yesterday" can mean. In January most of them are about the year before. */
export function nearYears(said, today = localToday()) {
  const month = [...said.matchAll(/\b(?:in|since|until|till|from) (\p{L}{3,9})\b(?!\.?,? \d{4})/giu)].some(([, word]) => MONTH.test(word.toLowerCase()));
  const near = /\b(?:this|current|last|past) (?:year|summer|winter|spring|autumn|fall|month|week|morning)\b|\byesterday\b|(?<!(?:[-\u2013\u2014]|\bto|\btill|\buntil) ?)\btoday\b|\b(?:days?|weeks?|months?) ago\b|\b(?:just|recently) (?:got|been|was|were|lost|left|finished|graduated)\b|\b(?:got|been|was|were) (?:just|recently)\b/i;
  const year = Number(today.slice(0, 4));
  return month || near.test(said) ? `${year} ${year - 1}` : '';
}

export function importCv(source, ask = askClaude, theirs = '') {
  const given = `${source}\n${theirs}`;
  return ask({
    task: 'read_job', schema: CV_SCHEMA, exact: ['markdown'], system: promptText('import-cv.md'), prompt: `Today is ${localToday()}.\n\n<cv>\n${source}\n</cv>${theirs && `\n\n<their_words>\n${theirs}\n</their_words>`}`,
    check: ({ markdown }, attempt = 0) => (/^# CV --/.test(markdown) ? null : 'the first line must be "# CV -- " and the full name.')
      // Asked for once: some CVs never say what the job was called.
      ?? (attempt === 0 ? jobsOf(markdown).filter((job) => !job.role).map(({ company }) => `"${company}" has no title in bold under it. Use the CV's own words for that work.`)[0] : null)
      // An open end would read as the job they have now.
      ?? (jobsOf(markdown).some((job) => isBreak(job) && /(?:now|present|current|today|[-\u2013\u2014])\s*$/i.test(job.dates)) ? 'a career break that goes on has "Since" and the month it began as its dates.' : null)
      ?? inventedNumber({ 'the CV': markdown }, `${given}\n${fullYears(given)}\n${nearYears(given)}`) ?? inventedLink(markdown, given)
      ?? tookCredit(Object.entries(partsOf(markdown)).flatMap(([section, lines]) => (LISTS.test(section) ? [] : lines.filter((line) => LISTED.test(line)))), `${theirs}\n${source}`)
      ?? notWork(Object.entries(partsOf(markdown)).flatMap(([section, lines]) => (/experience|project/i.test(section) ? lines.filter((line) => LISTED.test(line) && !flat(source).includes(flat(line.replace(LISTED, '')))) : []))) // a line of their CV is theirs, also when it is about visas
      ?? (flat(markdown).length < flat(source).length * 0.6 ? 'a large part of the CV is missing. Keep every job, line and figure.' : null),
  });
}

export const site = (link, kind) => { const display = link && tidyLink(link.match(/\((https?:[^)]+)\)/)?.[1] ?? link, kind); return display && { url: /^https?:/.test(display) ? display : `https://${display}`, display: display.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') }; };


/** Someone doubting themselves out loud, as people do when they say what they did: "i dont know much honestly". It is not for a CV, and nobody wants to read it back. */
export const DOUBTS_SELF = /^\W*(?:(?:but|and|so|well|honestly|to be honest)\b[\s,]*)*(?:sorry\b|i(?:['’]?m| am)? (?:\w+ly )?(?:(?:do|did|have)(?: not|n?['’]?t)|(?:am )?not|have (?:no|nothing|little|never)|know (?:little|nothing|only)|am (?:just|only) an?|(?:just|only) an?|guess)\b|(?:do|did|ca)(?:n?['’]?t| not) (?:know|remember|recall)\b|(?:nothing|not) (?:much|special|big|great|sure|really)\b|no (?:real |work |big )?(?:experience|idea|internships?|job)\b)/i;

/** The name of a section and nothing else, such as "Training and certificates" or "Expérience professionnelle". My copy has its own names for them, and what stood under one is looked for line by line. */
const SECTION = /^(?:(?:about|academics?|accomplishments?|achievements?|additional|and|awards?|background|career|certificat(?:es?|ions?)|competenc(?:e|es|ies)|contact|core|courses?|details|education|employment|expertise|experience|history|hobbies|honou?rs?|information|interests?|key|languages?|licen[cs]es?|me|objective|other|patents?|personal|professional|profile|projects?|publications?|qualifications?|references?|relevant|selected|skills?|summary|talks|technical|technolog(?:y|ies)|tools|trainings?|volunteering|work|areas of|expériences?|professionnelles?|formations?|diplômes|compétences|centres d['’]intérêts?|loisirs|langues|et|berufliche[rn]?|berufserfahrung|erfahrung(?:en)?|werdegang|persönliche|daten|angaben|ausbildung|kenntnisse|fähigkeiten|interessen|und|experiencia|laboral|profesional|formación|datos|personales|habilidades|intereses|y|experiência|profissional|formação|acad[êé]mica|dados|pessoais|competências|esperienz[ae]|lavorativ[ae]|professional[ei]|istruzione|formazione|competenze|dati|personali|e|doświadczenie|zawodowe|dane|osobowe)(?:[\s,/&:]+|$))+$/i;

/** The top row of a table of studies: "Degree University / Board Year Marks". */
const TABLE_TOP = /^(?:(?:s\.? ?no\.?|sr\.? ?no\.?|degree|course|class|exam(?:ination)?|qualifications?|stream|branch|speciali[sz]ation|name|of|the|and|in|school|college|institut(?:e|ion)|university|board|year|passing|completion|duration|marks?|percentage|percent|score|grades?|division|cgpa|gpa|sgpa|obtained|aggregate)\b[\s/&|,.()%-]*){3,}$/i;

/** What some CVs have at their end, and no employer needs to read one. My copy leaves it out, and does not ask for it back. A table there has no colon, so a label that means nothing else is enough. */
const PERSONAL = /^(?:(?:date|place) of birth|d\.?o\.?b\.?|birth ?(?:date|day)|age|gender|sex|marital status|(?:father|mother|husband|wife|spouse)(?:['\u2019]?s)? name|nationality|citizenship|religion|caste|blood group|state of origin|local government area|(?:passport|aadhaa?r|pan)(?: (?:no|number|card|details))*\.?)(?:\s*:|\s+[\u2013-]\s)|^(?:(?:date|place) of birth|d\.?o\.?b\.?|gender|marital status|(?:father|mother|husband|wife|spouse)['\u2019]?s? name|blood group|(?:passport|aadhaa?r|pan) (?:no|number|card)\b)|^[A-Z]{1,5}\d{4,}[A-Z]?\s*\(?valid (?:till|until|up ?to)\b|\babove[- ]mentioned (?:particulars|information|details)\b|\bI (?:hereby|solemnly) declare\b|^(?:(?:references?|referees?)\b\W*)?(?:(?:are|will be) )?(?:available|furnished|provided) (?:up)?on request\W*$/i;
/** The same in the languages of Europe, where most CVs have it, and what stands above and below a CV and says nothing of them: its name, a page number, the day they signed it. */
const PERSONAL_ELSEWHERE = /^(?:geburts(?:datum|ort|tag)|geboren|staatsangehörigkeit|nationalität|familienstand|(?:date|lieu) de naissance|née? le|nationalité|situation (?:familiale|de famille)|état civil|(?:fecha|lugar) de nacimiento|nacionalidad|estado civil|data de nascimento|nacionalidade|(?:data|luogo)(?: e (?:data|luogo))? di nascita|nazionalità|cittadinanza|stato civile|geboorte(?:datum|plaats)|nationaliteit|burgerlijke staat|data urodzenia|narodowość|stan cywilny)(?:\s*:|\s+[\u2013-]\s|\s+(?:am\s+)?\d)|^curriculum vit(?:ae|æ)(?: (?:of|von|de) .{1,40})?$|^(?:page|seite|página|pagina|strona) \d+(?:\D{1,5}\d+)?$|^(?:(?:last )?updated\b|stand\s*:).{0,20}\d{4}$|^(?:place\s*:.*)?date\s*:\s*\d{1,2}[\s./-]/i;
/** How a CV says that a job goes on: "till date", "bis heute". My copy says "Present". */
const GOES_ON = /(?<=\d)[\s,–—-]*(?:(?:up to|till|until|to|bis|à|a|até|hasta|fino a|tot) )?(?:date|now|present|today|current|ongoing|heute|jetzt|aujourd['’]hui|ce jour|en cours|présent|(?:la )?(?:actualidad|fecha)|presente|hoy|hoje|atual|o momento|oggi|in corso|heden)\W*$/iu;
const SINCE = /^\W*(?:since|seit|depuis|desde|dal|sinds)\s+(.*\d)\W*$/iu;
/** Whether a line is only a time, and my copy has it in its own form: "Jul'23 - till date" is "Jul 2023 - Present". */
function hasTime(copy, line) {
  const time = bareForm(fullYears(line.replace(/^\W*(?:duration|period)\W+/i, '').replace(GOES_ON, ' - Present').replace(SINCE, '$1 - Present')));
  return /^[\d/]+-(?:present|[\d/]+)$/.test(time) && new RegExp(`(?<![\\d/])${time}(?![\\d/])`).test(bareForm(copy));
}
/** What of theirs my copy of their CV lost, in words for them. `said`: what they are told about it already. */
export function leftOff(given, markdown, said = []) {
  const [source] = given.split(`\n${LINKS_BELOW}\n`);
  const missing = (from, into) => newWording(from.split('\n').map((line) => line.replace(/^[\s•*-]+/, '')).filter((line) => /\p{Ll}/u.test(line) && !line.startsWith('#') && !SECTION.test(line.trim()) && !TABLE_TOP.test(line.trim()) && !PERSONAL_ELSEWHERE.test(line.trim()) && /\s/.test(line.trim())), [into, ...said], 1).filter((line) => !DOUBTS_SELF.test(line) && !PERSONAL.test(line) && !ownPermit(line));
  const quoted = (lines) => lines.map((line) => `“${line.length > 120 ? `${line.slice(0, 117)}...` : line.replace(/\.$/, '')}”`).join(', ');
  // A line whose years my copy wrote out is still there.
  // What they said of their permit can run over two lines, and the second one has no word of it.
  const permits = sentences(source.replace(/\s*\n\s*(?=[\p{Ll}\d])/gu, ' ')).filter(ownPermit).map(flat);
  const lost = missing(source, markdown).filter((line) => missing(fullYears(line), markdown).length && !hasTime(markdown, line) && !permits.some((said) => said.includes(flat(line))));
  const undated = jobsOf(markdown).filter((job) => job.role && !job.dates && !said.some((line) => line.includes(job.company))).map(({ company }) => company);
  return [undated.length && `I have no dates for ${undated.map((name) => `“${name}”`).join(' and ')}. From when to when was that? Employers look for it first, so I cannot finish a CV without it. A rough time is fine.`, lost.length && `My copy leaves this out: ${quoted(lost)}. Should I put it back?`].filter(Boolean);
}

/** What the CV of somebody who only told me about themselves still needs. They have never seen what stands on one, and think that small things do not count. */
export function notToldYet(markdown) {
  const { education: [degree], projects } = firstCv(markdown);
  const untimed = jobsOf(markdown).filter(({ role, dates }) => role && dates && !/\d{4}/.test(dates)).map(({ company }) => `“${company}”`);
  return [untimed.length > 0 && `From when to when were you at ${untimed.join(' and ')}? The months and the year are enough.`, !(degree?.org && degree.year) && 'If you studied: where was that, what is the degree called, and from when to when?', !projects.length && 'What else have you made or done? A thesis, a course project, an app for friends, helping other people: one line for each is enough, and small things count.'].filter(Boolean);
}

const SCHOOL = /universi|institut|college|school|academ|polytech|hochschule|facul|\b(?:IIT|NIT|IIIT|IISc|BITS|MIT|ETH|EPFL)\b/i;
/** "B.Tech, Computer Science, Example Institute, Pune": the subject has a comma before it too, so the school is found by its name. */
function degreeOf(words) {
  const parts = words.split(', ');
  const school = parts.findIndex((part, i) => i > 0 && SCHOOL.test(part));
  // "React and Node, with a bit of TypeScript" names no place, and the page would say "at" before it.
  const at = school > 0 ? school : /^\p{Lu}/u.test(parts[1] ?? '') && !extractSkills(parts[1]).size ? 1 : parts.length;
  return { title: parts.slice(0, at).join(', '), org: parts.slice(at).join(', ') };
}

/** "A paper -- A journal" is how the history is typed. On a page it reads "A paper, A journal". */
const withCommas = (line) => line.replace(/\s+(?:--|[\u2013\u2014])\s+/g, ', ');
/** "Degree, School, September 2022 - June 2026, 3.4 of 4": the dates between two commas, in the brackets where the layout has them. */
const datesInBrackets = (line) => line.replace(/^([^()]*?), ((?:\p{L}{3,9}\.? )?\d{4}(?:\s*(?:[-\u2013\u2014]|to)\s*(?:(?:\p{L}{3,9}\.? )?\d{4}|present))?)(?=,|$)/iu, '$1 ($2)');

/** Each line of a section, with what stands indented under it, such as a thesis under its degree. */
function nested(cv, re) {
  const [rows, lines] = [[], cv.split(/^## /m).slice(1).filter((part) => re.test(part.split('\n')[0])).flatMap((part) => part.split('\n').slice(1)).filter((line) => line.trim())];
  const listed = lines.some((line) => LISTED.test(line.trim()));
  for (const line of lines.filter((words) => !listed || /^\s/.test(words) || LISTED.test(words))) {
    const [words, deep] = [plain(line.trim().replace(LISTED, '')), line.search(/\S/)];
    if (rows.length && deep > rows.at(-1).deep) rows.at(-1).under.push(words);
    else rows.push({ words, deep, under: [] });
  }
  return rows;
}

const AWARDS = /publication|talk|award|honou?r|achievement|patent/i;
/** A tagline that someone put where the summary goes. A sentence about them is not one. */
const isTitle = (summary) => summary.length > 0 && summary.length <= 120 && !/\bI\b|[.!?](?:\s|$)/.test(summary);
const topOf = (parts) => plain((parts[Object.keys(parts).find((name) => /summary|profile|about/i.test(name))] ?? []).join(' '));
/** What they say about themselves at the top of their history. Empty when there is only a title, or nothing. */
export const ownSummary = (cv) => { const words = topOf(partsOf(cv)); return isTitle(words) ? '' : words; };

/** What they made outside a job stands with their projects on the page, whatever its section is called. */
const MADE = /project|experiment|case.?stud|open.?source/i;
/** "Talk about Kafka in small teams, 2023." is a title with its year at the right, like every date on the page. "Received Star award in 2024" is the Star award. "Won" stays, because it says what the name of a contest does not. */
function datedAtEnd(line) {
  const words = line.replace(/(?<=\p{L}{4}|\d|[)"'\u201D\u2019])\.$/u, '') // "Kite Inc." keeps its own
    .replace(/^(?:received|awarded) (?:the |an? )?(?!(?:by|to|for|from)\b)([\p{L}\d])/iu, (_, first) => first.toUpperCase()).replace(/ in (?=(?:19|20)\d\d$)/, ', ');
  const [, title = words, inside, after] = words.match(/^(.*[^\s\d(,])(?:\s*\(((?:\p{L}{3,9}\.? )?(?:19|20)\d\d)\)|(?:,| [|\u2013\u2014-])\s*((?:\p{L}{3,9}\.? )?(?:19|20)\d\d))$/u) ?? [];
  return { title, ...((inside ?? after) && { year: inside ?? after }) };
}

/** cv.md, in the layout of import-cv.md, as the CV every other one is written from. Null when no job or project can be read out of it. */
export function firstCv(cv) {
  const parts = partsOf(cv);
  const named = (re) => Object.keys(parts).filter((name) => re.test(name));
  // Some people list their skills on one plain line.
  const bullets = (re) => named(re).flatMap((name) => { const marked = parts[name].filter((line) => LISTED.test(line)); return (marked.length ? marked : parts[name]).map((line) => line.replace(LISTED, '')); });
  const contact = (name) => cv.match(new RegExp(`^\\*\\*${name}:\\*\\*\\s*(.+)$`, 'im'))?.[1].trim();
  const experience = jobsOf(cv).filter((job) => job.role); // one with no title cannot stand on a page, and `leftOff` says so
  const jobs = experience.filter((job) => !isBreak(job));
  const { full_name: name } = contactFrom(cv); // empty when the CV does not say, and the plan asks for it
  // A new graduate has projects and no job yet.
  if (!jobs.length && !bullets(MADE).length) return null;
  const summary = topOf(parts);
  const awards = named(AWARDS);
  const spoken = bullets(/^(?:spoken )?languages?$/i).map(plain).join(', ');
  return {
    lang: 'en', page_format: 'a4',
    candidate: {
      name, title: isTitle(summary) ? summary : jobs.find((job) => !isIntern(job))?.role ?? plain(bullets(/education/i)[0]?.split(',')[0] ?? ''), phone: spacedPhone(onePhone(contact('Phone') ?? '')), email: contact('Email') ?? '', location: contact('Location') ?? '',
      ...Object.fromEntries(['LinkedIn', 'GitHub', 'Portfolio'].flatMap((label) => (contact(label) ? [[label.toLowerCase(), site(contact(label), label.toLowerCase())]] : []))),
    },
    sections: { experience: jobs.some((job) => !isIntern(job)) ? 'Professional Experience' : 'Experience', projects: 'Projects', education: 'Education', skills: 'Skills', ...(awards.length ? { awards: awards.join(', ') } : {}) },
    experience,
    projects: bullets(MADE).map((line) => { const [, title, badge = '', description = ''] = line.match(/^(\*\*.+?\*\*|\[[^\]]+\]\([^)\s]+\))\s*(?:\(((?:[^()]|\([^()]*\))*)\))?\s*(?:--|\u2014|:)?\s*(.*)$/) ?? [null, line]; return { name: withLink(title), badge, description: withLink(description) }; }),
    skills: [...bullets(/skill/i), ...(spoken ? [`**${bullets(/skill/i).some((line) => /^\*\*languages\b/i.test(line)) ? 'Spoken languages' : 'Languages'}:** ${spoken}`] : [])].map((line) => { const [, category = '', items] = line.match(/^\*\*(.+?):?\*\*:?\s*(.*)$/) ?? [null, '', line]; return { category, items: plain(items).split(/,\s*(?![^(]*\))/).join(' | ') }; }),
    awards: bullets(AWARDS).map((line) => ({ ...datedAtEnd(withCommas(withLink(line))), org: '' })),
    certifications: bullets(/certif|\bcourses\b/i).map((line) => ({ title: withCommas(plain(line)), url: line.match(/\((https?:[^)]+)\)/)?.[1] ?? '' })),
    education: nested(cv, /education/i).map(({ words: line, under }) => { const [, words, year = '', description = ''] = datesInBrackets(withCommas(line)).match(/^(.*?)(?:\s*\(((?:[^()]|\([^()]*\))*\d{4}(?:[^()]|\([^()]*\))*)\)(?:[,.;:]\s*(.+)?)?)?$/); return { ...degreeOf(words), year, description: [description, ...under].filter(Boolean).join('. ') }; }),
  };
}

/** The years on a CV in work of any kind, internships left out. `count`: in years or in months. */
export function yearsOn({ experience = [] }, count = yearsWorked) {
  const day = ({ year, month }) => (year === Infinity ? null : [year, ...(month ? [String(month).padStart(2, '0')] : [])].join('-'));
  return count(experience.filter((job) => !isBreak(job) && !/\b(?:intern(?:ship)?|trainee)\b/i.test(job.role)).map(({ dates }) => { const at = parsePeriod(fullYears(dates)); return { dates, from: at && day(at.start), to: at && day(at.end) }; }));
}

/**
 * The sections of a new CV from top to bottom, for who they are now. Someone new to work opens on what they studied, unless they have worked for years in another job, which their years of experience leave out.
 * A researcher has papers right after the jobs. Papers share a list with awards, so the name of that section tells them apart.
 */
export function sectionOrder(cv, profile = readProfile()) {
  const them = experienceOf(profile);
  const papers = /publication|paper/i.test(cv.sections?.awards ?? '') && (them.doctorate !== null || trackOf(profile.target_roles?.primary?.[0] ?? '') === 'research');
  return orderOf({ order: [...(isNew(them) && isNew({ years: yearsOn(cv) }) ? ['education'] : []), 'experience', ...(papers ? ['awards'] : [])] });
}

/** Time away, dated in the words they told me ("August 2020"), the way the jobs around it are ("08/2020"). Two ways on one page draw the eye to it. */
function breaksAlike(jobs) {
  const sep = jobs.find((job) => !isBreak(job) && job.dates)?.dates.match(/^\d{1,2}([/.])\d{4}\b/)?.[1];
  const inFigures = (date) => { const at = parsePeriod(date)?.start; return at?.month ? `${String(at.month).padStart(2, '0')}${sep}${at.year}` : date; };
  return sep ? jobs.map((job) => (isBreak(job) ? { ...job, dates: job.dates.replace(/\p{L}{3,9}\.? \d{4}\b/gu, inFigures) } : job)) : jobs;
}

/** Their CV, where a job with no dates has the ones they wrote in cv.md since. */
export function withDates(cv, markdown) {
  const own = cv.experience.every((job) => job.dates) ? [] : firstCv(markdown)?.experience ?? [];
  return { ...cv, experience: breaksAlike(cv.experience.map((job) => (job.dates ? job : { ...job, dates: own.find((other) => other.role === job.role && other.company === job.company)?.dates ?? '' }))) };
}

/** From here on a mark helps them: the line that most employers draw. */
const GOOD_MARK = { 10: 7, 100: 70, 4: 3.3 };
/** Their studies, with the mark they told me since (`told`: the lines of article-digest.md). Many employers name a least mark, and stop where they see none. A low one is theirs to tell. */
export const withMarks = (education = [], told = '') => education.map((one) => {
  const line = !/\d/.test(one.description ?? '') && told.split('\n').find((row) => row.startsWith('- ') && flat(row.slice(2)).startsWith(flat(one.title)) && /\bC?GPA\b|percentage|\bmarks?\b|\bgrades?\b/i.test(row));
  const [, asked = '', said = ''] = (line || '').match(/Asked "(.*)" Said by them on [\d-]+: "(.*)"$/) ?? [];
  const [, mark, of] = said.match(/(?<![\d.])(\d{1,2}(?:\.\d{1,2})?)(?:\s*(?:\/|out of)\s*(\d{1,3}))?(?![\d.])/) ?? [];
  if (!mark) return one;
  const least = GOOD_MARK[Number(of) || (Number(mark) > 10 || /%|per ?cent/i.test(said) ? 100 : /\bCGPA\b/i.test(`${asked} ${said}`) ? 10 : 4)];
  if (!least || Number(mark) < least) return one;
  const words = Number(mark) > 10 ? `${mark}%` : `${/\bCGPA\b/i.test(`${asked} ${said}`) ? 'CGPA' : 'GPA'} ${mark}${of ? `/${of}` : ''}`;
  return { ...one, description: [one.description, words].filter(Boolean).join(', ') };
});

const SCHOOL_EXAM = /^(?:HSC|SSC|SSLC|PUC|ISC|ICSE|CBSE|1[02]th|(?:class|std\.?|standard) (?:XII|X|12|10)|intermediate|matriculation)\b|\b(?:higher|senior) secondary\b/i;
const ASKS_SCHOOL = /\b(?:HSC|SSC|SSLC|1[02]th|class (?:XII|X|12|10))\b|\bthroughout (?:\w+ )?academic/i;
/** The exams of school that a new page leaves out: after a degree and three years of work they say nothing more, unless this post asks for them. */
export const schoolExams = (education = [], years, post) => ((years ?? 0) >= 3 && !ASKS_SCHOOL.test(post) && education.some(({ title }) => !SCHOOL_EXAM.test(title)) ? education.filter(({ title }) => SCHOOL_EXAM.test(title)) : []);

/** The first approved CV. An older cv.md in another layout is copied into ours first, unless the caller has that `copy`. */
export async function approveFirstCv(root = getCallbackRoot(), copy = null) {
  const cv = copy ?? readFileSync(path.join(root, 'cv.md'), 'utf8');
  const made = firstCv(cv) ?? (copy ? null : firstCv((await importCv(cv)).markdown));
  if (!made) throw new Error("I could not find a job or a project on your CV. Open Your CV under You and check that it lists what you worked on.");
  const file = path.join(root, 'data', 'cv-approved.json');
  if (!existsSync(file)) writeWhole(file, JSON.stringify({ ...made, page_format: paperFor(null, readProfile(root)), order: sectionOrder(made, readProfile(root)) }, null, 1));
}
