/** How the user gets better: what to learn next, and what to add to the CV. */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addEntry } from '../engine/add-entry.mjs';
import { buildEvidence, cvMention, normalizeGithubUser } from '../engine/github-evidence.mjs';
import { getCallbackRoot, getProfilePath } from '../engine/path-resolver.mjs';
import { extractSkills } from '../engine/skill-extract.mjs';
import { contactFrom, inDigits, tidyLink } from '../web/src/lib/you/start.mjs';
import { aggregateGaps, knownSkillsText } from '../engine/upskill.mjs';
import { resolveTrackerPath } from '../engine/tracker-utils.mjs';
import { DEFAULT_USER_AGENT } from '../engine/user-agent.mjs';
import { askClaude } from './claude.mjs';
import { run } from './evaluate.mjs';
import { jobsOf, partsOf, plain } from './cv-text.mjs';
import { flat, inventedLink, inventedNumber, inventedQuote, newWording, standsIn } from './grounding.mjs';
import { loadJobs, viewOf } from './jobs.mjs';
import { readJson, readText, writeWhole } from './kits.mjs';
import { get } from './logos.mjs';
import { history, isBreak, isIntern, profileSections, yearsOfExperience } from './person.mjs';
import { list, shape } from './schema.mjs';
import { howFar, whereItStops } from './stuck.mjs';
import { everythingTold, theirWords } from './told.mjs';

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
 * The skills most of these jobs ask for and `known` does not show, each once under the engine's own name for it. No model is asked.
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

export function readGaps(root = getCallbackRoot(), most, jobs = loadJobs(root, { years: yearsOfExperience() })) {
  return countGaps(jobs.filter((job) => ['best', 'stretch'].includes(viewOf(job))), knownSkillsText(history(root), readText(getProfilePath(root))), most);
}

/** One of the engine's reports on the tracker, as JSON. */
const engine = async (root, script, ...args) => JSON.parse((await run(process.execPath, [path.join(CODE_ROOT, 'engine', script), ...args], { env: { ...process.env, CALLBACK_ROOT: root }, maxBuffer: 32e6 })).stdout);

/**
 * What the outcomes show, or null before anything was sent. `stops`: the step where most stop. For the rest the engine decides
 * when there is enough to compare: five finished applications in each of two score ranges, or twenty sent for one kind of job.
 */
export async function whatWorked(root = getCallbackRoot()) {
  const stops = existsSync(resolveTrackerPath(root)) ? whereItStops(howFar(root)) : null;
  if (!stops) return null;
  const [{ verdict, bands }, patterns] = await Promise.all([engine(root, 'calibrate.mjs', '--json'), engine(root, 'analyze-patterns.mjs').catch((err) => JSON.parse(err.stdout))]);
  const { overall, families = [] } = patterns.roleFamilyInterviewRate ?? {};
  const kinds = families.filter((kind) => kind.verdict === 'suggest').map(({ family, applied, interviews }) => ({ name: family, sent: applied, interviews }));
  return {
    stops,
    scores: verdict.kind,
    bands: verdict.kind === 'insufficient' ? [] : bands.filter((band) => band.interviewRate !== null).map(({ band, n, interviews }) => ({ band, sent: n, interviews })).reverse(),
    kinds, all: overall && { sent: overall.applied, interviews: overall.interviews },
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
    task: 'research', schema: COURSES_SCHEMA, exact: ['title', 'by'], system: promptText('courses.md'), prompt: names.map((name) => `- ${name}`).join('\n'),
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
  if (!gaps.length) throw new Error('No skill is missing from more than one job that fits you, so there is nothing to plan yet.');
  step('Finding free courses and a project for each');
  const about = [profileSections(['Your Target Roles', 'Your Cross-cutting Advantage'], root), history(root)].join('\n\n');
  const prompt = gaps.map((gap) => `## ${gap.skill}: ${gap.jobs.length} jobs\n${gap.jobs.slice(0, 8).map((job) => `- ${job.title}, ${job.company}: ${job.words}`).join('\n')}`).join('\n\n');
  const names = gaps.map((gap) => gap.skill);
  const [courses, { plan }] = await Promise.all([findCourses(names), askClaude({
    task: 'evaluate', schema: PLAN_SCHEMA, prompt, system: `${promptText('learn.md')}\n\n<engineer>\n${about}\n</engineer>`,
    check: ({ plan: made }) => planProblem(made, names, `${about} ${prompt}`),
  })]);
  writeWhole(planFile(root), JSON.stringify({ at: new Date().toISOString(), plan: plan.map((entry) => ({ ...entry, course: courses.get(entry.skill) ?? null })) }, null, 1));
}

const TITLES_SCHEMA = shape({ titles: list(8, shape({ title: text, why: text })) });
/** The search keeps a title that has any of its lines in it. "AI + Engineer" needs both words. */
export const covered = (title, searched) => searched.some((line) => line.toLowerCase().split('+').every((part) => title.toLowerCase().includes(part.trim())));

/** Job titles their history supports and the search does not look for yet. Proposes only. */
export async function suggestTitles(searched, root = getCallbackRoot()) {
  const about = [profileSections(['Your Target Roles', 'Your Cross-cutting Advantage', 'Your Location Policy'], root), history(root)].join('\n\n');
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
const rolesOf = (cv) => blocks(cv).filter(({ own }) => own).map((block) => block.role);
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

/** Past the first few lines nobody reads closely, and more questions than this about one CV is an exam. */
const WORTH_ASKING = 3;
const SHARE = /\d[\d.,]*\s*(?:%|percent\b|x\b|times\b)|\b(?:halved?|doubled|tripled|twice)\b/gi;
const COUNTED = /(?<![\p{L}\d.-])(?!(?:19|20)\d\d\b|1\b(?![.,]\d))\d/u; // not the 3 in S3, a year, or "one of"

/** What a line is about, by the pairs of longer words in it that stand together: "table component". */
const pairs = (line) => { const words = flat(line).split(' '); return words.slice(1).map((word, i) => [words[i], word]).filter((two) => /\p{L}$/u.test(two[0]) && two.every((word) => word.length > 4 && !/\d/.test(word))).map((two) => two.join(' ')); };

/**
 * The lines of a CV that would be stronger with a fact only they have, first line first. `open`: "changed" when the line
 * names no result in figures, "measured" when it gives a percentage and nothing to weigh it by. `told`: every answer they gave.
 */
export function thinLines(cv, told = '') {
  const page = firstCv(cv);
  const lines = [...(page?.experience ?? []).flatMap((job) => job.bullets), ...(page?.projects ?? []).filter(({ description }) => description).map(({ name, description }) => `${name}: ${description}`)];
  // An answer with a figure in it, about the same work in other words, has said what came of it. So has another line of the CV that names the same thing.
  const withFigure = (says) => says.filter((line) => COUNTED.test(inDigits(line)));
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
  if (flat(cv).includes(flat(entry))) return null;
  if (instead && cv.split('\n').includes(instead)) return cv.split('\n').map((line) => (line === instead ? entry.trim() : line)).join('\n');
  if (!role) return addEntry(cv, { section, dedupKey: title, entry });
  const block = blocks(cv).find((b) => b.role === role);
  if (!block) throw new Error(`"${role}" is no longer on your CV. Read it again.`);
  const lines = cv.split('\n');
  lines.splice(block.last + 1, 0, ...(block.lines ? [] : ['']), entry.trim());
  return lines.join('\n');
}

/**
 * The approved CV with what an entry brought to cv.md, in the job and beside the line it stands beside there. What they wrote on that page themselves stays.
 * The same page comes back when it has no place for the entry, such as a job they took off it.
 */
export function onPage(page, was, now) {
  const [old, fresh] = [firstCv(was), firstCv(now)];
  if (!fresh) return page;
  const same = (a, b) => flat(JSON.stringify(a)) === flat(JSON.stringify(b));
  const more = (list) => (fresh[list] ?? []).filter((one) => !(old?.[list] ?? []).some((other) => same(one, other)));
  const jobIn = (jobs, { company, role }) => jobs?.find((job) => same([job.company, job.role], [company, role]));
  const experience = page.experience.map((job) => {
    const [before, after] = [jobIn(old?.experience, job)?.bullets ?? [], jobIn(fresh.experience, job)?.bullets ?? []];
    return { ...job, bullets: after.reduce((bullets, line, i) => {
      if (before.includes(line) || bullets.some((other) => same(other, line))) return bullets;
      const beside = bullets.findLastIndex((other) => after.slice(0, i).some((earlier) => same(earlier, other)));
      return bullets.toSpliced(beside < 0 ? bullets.length : beside + 1, 0, line);
    }, job.bullets) };
  });
  const jobs = more('experience').filter((job) => !jobIn(old?.experience, job) && !jobIn(experience, job));
  const skills = more('skills').reduce((all, { category, items }) => {
    const at = all.findIndex((one) => same(one.category, category));
    const known = at < 0 ? [] : all[at].items.split(' | ');
    const added = items.split(' | ').filter((item) => !old?.skills.some((one) => one.items.split(' | ').includes(item)) && !known.some((other) => same(other, item)));
    return !added.length ? all : at < 0 ? [...all, { category, items: added.join(' | ') }] : all.with(at, { ...all[at], items: [...known, ...added].join(' | ') });
  }, page.skills ?? []);
  const rest = Object.fromEntries(['projects', 'awards', 'certifications', 'education'].flatMap((list) => {
    const [add, gone] = [more(list), (old?.[list] ?? []).filter((one) => !(fresh[list] ?? []).some((other) => same(one, other)))];
    if (!add.length) return [];
    // A line that says more now stands where the old one stood.
    const at = add.length === 1 && gone.length === 1 ? (page[list] ?? []).findIndex((one) => same(one, gone[0])) : -1;
    return [[list, at < 0 ? [...(page[list] ?? []), ...add] : page[list].with(at, add[0])]];
  }));
  return { ...page, ...rest, sections: { ...fresh.sections, ...page.sections }, experience: [...jobs, ...experience], skills };
}

const ENTRIES = {
  entries: list(6, shape({ section: text, role: { type: ['string', 'null'] }, title: text, entry: text, instead: { type: ['string', 'null'], description: 'The line of the CV that this entry takes the place of, copied exactly, when what they gave is one more fact for that line, such as the grade of a degree that is there. The entry then says everything that line says, and the new fact. Otherwise null' }, facts: { type: 'array', minItems: 1, maxItems: 8, items: shape({ fact: text, quote: text }) } })),
  questions: list(4),
};
const ENTRY_SCHEMA = shape(ENTRIES);
const MISSING_SCHEMA = shape({ ...ENTRIES, page: { anyOf: [{ type: 'null' }, shape({ name: text, lacks: text, first: text })] } });

/**
 * What a new project, paper, talk or document would add to the CV. Proposes only: the caller asks the user before writing.
 * `wanted`: what open jobs ask for and the CV does not show, when I am the one looking for what is missing.
 * `source`: the part of `given` that a line may take its facts from, when not all of it is theirs.
 * `pages`: what an employer sees first of the projects the CV names.
 */
export async function proposeEntries({ given, from, wanted = null, source = given, pages = [] }, root = getCallbackRoot(), ask = askClaude) {
  const cv = readFileSync(path.join(root, 'cv.md'), 'utf8');
  const sections = [...cv.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());
  const roles = rolesOf(cv);
  const told = everythingTold(root);
  const theirs = `${source}\n${theirWords(everythingTold(root, { practice: false }))}`;
  return ask({
    task: 'message', schema: wanted ? MISSING_SCHEMA : ENTRY_SCHEMA, system: promptText(wanted ? 'missing.md' : 'add.md'),
    prompt: `Sections on the CV: ${sections.join('; ')}\nJobs on the CV:\n${roles.map((r) => `- ${r}`).join('\n') || '- none'}\n${wanted ? `Jobs ask for: ${wanted.join(', ') || 'nothing in particular'}\n` : ''}\n<cv>\n${cv}\n</cv>\n\n<given from="${from}">\n${given}\n</given>\n\n<told>\n${told}\n</told>${wanted ? `\n\n<pages>\n${pages.map(({ name, top }) => `# ${name}\n${top || 'There is nothing on it.'}`).join('\n\n')}\n</pages>` : ''}`,
    check: ({ entries, page }) => {
      const wrong = entries.find((e) => e.role && !roles.includes(e.role));
      if (wrong) return `"${wrong.role}" is not one of the jobs on the CV. Copy one from the list exactly, or use null.`;
      const lost = entries.find((e) => e.instead && !(cv.split('\n').includes(e.instead) && e.instead.match(/[\p{L}\d]+/gu).every((word) => e.entry.match(/[\p{L}\d]+/gu)?.includes(word))));
      if (lost) return `"${lost.entry}" does not hold every word of the line it takes the place of, or that line is not on the CV: "${lost.instead}". Copy the line exactly and add to it, or use null.`;
      if (entries.some((e) => e.instead && e.role)) return 'a line in a job is never replaced: use null for `instead` there.';
      const open = entries.flatMap((e) => e.entry.match(BLANKS) ?? []);
      if (open.length) return `${open.join(' and ')} is a blank they did not fill in. Write the line without it, and ask for it in \`questions\`.`;
      return inventedQuote(entries.flatMap((e) => e.facts.map((f) => f.quote)), theirs)?.replace('the post', 'what they gave')
        ?? inventedNumber(Object.fromEntries(entries.map((e) => [e.title, e.entry])), `${theirs}\n${entries.map((e) => e.instead ?? '').join('\n')}`)
        ?? inventedLink(entries.map((e) => e.entry).join('\n'), `${theirs}\n${entries.map((e) => e.instead ?? '').join('\n')}`)
        ?? (!page ? null : !pages.some(({ name }) => name === page.name) ? `"${page.name}" is not one of the projects between the <pages> tags. Copy its name exactly, or use null.`
          : inventedNumber({ [page.name]: `${page.lacks} ${page.first}` }, `${cv} ${pages.map(({ top }) => top).join(' ')}`));
    },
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

/** Lines from what they answered. The questions are mine, so no fact may come from one. */
export function proposeFromAnswers(answers, root = getCallbackRoot(), ask = askClaude) {
  return proposeEntries({
    given: answers.map(({ question, answer }) => `I asked: ${question}\nThey answered: ${answer}`).join('\n\n'),
    from: 'their answers to my questions', source: answers.map(({ answer }) => answer).join('\n\n'),
  }, root, ask);
}

const GITHUB = 'https://api.github.com';
const READMES = 6;
const PAGES = 3;
/** About what fits on a screen before anyone scrolls. */
const FIRST_SCREEN = 1500;
const OTHERS = 8;

/**
 * What their public GitHub shows and the CV does not name: their own projects, newest first, and pull requests other people's projects merged.
 * No sign-in. Forks are left out: they prove nothing about who wrote them. `pages`: the top of the page of each project the CV does name.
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
  const projects = (firstCv(cv)?.projects ?? []).map(({ name }) => flat(name));
  const shown = mine.filter((repo) => named(`${user}/${repo.name}`) || projects.includes(flat(repo.name.replace(/[-_]+/g, ' ')))).slice(0, PAGES);
  const [readmes, tops] = await Promise.all([Promise.all(own.slice(0, READMES).map((repo) => readme(repo, 4000))), Promise.all(shown.map((repo) => readme(repo, FIRST_SCREEN)))]);

  const { items = [], total_count: total = 0 } = await search.json();
  const merged = items.map((pr) => ({ author: pr.user, repository: { nameWithOwner: pr.repository_url.split('/').slice(-2).join('/') }, title: pr.title, url: pr.html_url, closedAt: pr.closed_at, createdAt: pr.created_at }));
  const names = [...new Set(merged.map((pr) => pr.repository.nameWithOwner))].slice(0, OTHERS);
  const repoMeta = new Map(await Promise.all(names.map(async (name) => {
    const page = await get(`/repos/${name}`);
    return [name.toLowerCase(), page.ok ? await page.json().then((repo) => ({ private: repo.private, fork: repo.fork, stars: repo.stargazers_count })) : null];
  })));
  const { contributions } = buildEvidence({ user, merged, open: [], closed: [], repoMeta });
  const atLeast = total > items.length ? 'at least ' : '';

  const given = [
    ...own.slice(0, 40).map((repo, i) => `# ${repo.name}, their own project\n${repo.html_url}\n${[repo.description, repo.language, repo.topics?.join(', '), `${repo.stargazers_count} stars`, `last changed ${repo.pushed_at?.slice(0, 10)}`].filter(Boolean).join('\n')}\n${readmes[i] ?? ''}`),
    ...contributions.filter(({ repo }) => !named(repo)).map(({ repo, stars, counts: { merged: n }, recentMerged }) => `# ${repo}, someone else's project\nhttps://github.com/${repo}\n${stars} stars\n${atLeast}${n} merged pull ${n === 1 ? 'request' : 'requests'} by them:\n${recentMerged.map((pr) => `- ${pr.title}`).join('\n')}`),
  ].join('\n\n');
  return { given, pages: shown.map((repo, i) => ({ name: repo.name, url: repo.html_url, top: tops[i] })) };
}

const CV_SCHEMA = shape({ markdown: text, check: list(5) });

/** A CV in any form as cv.md. The user reads it before it is saved. `theirs`: what they told me is wrong in it. */
export function importCv(source, ask = askClaude, theirs = '') {
  const given = `${source}\n${theirs}`;
  return ask({
    task: 'read_job', schema: CV_SCHEMA, exact: ['markdown'], system: promptText('import-cv.md'), prompt: `<cv>\n${source}\n</cv>${theirs && `\n\n<their_words>\n${theirs}\n</their_words>`}`,
    check: ({ markdown }, attempt = 0) => (/^# CV --/.test(markdown) ? null : 'the first line must be "# CV -- " and the full name.')
      // Asked for once: some CVs never say what the job was called.
      ?? (attempt === 0 ? jobsOf(markdown).filter((job) => !job.role).map(({ company }) => `"${company}" has no title in bold under it. Use the CV's own words for that work.`)[0] : null)
      // An open end would read as the job they have now.
      ?? (jobsOf(markdown).some((job) => isBreak(job) && /(?:now|present|current|today|[-\u2013\u2014])\s*$/i.test(job.dates)) ? 'a career break that goes on has "Since" and the month it began as its dates.' : null)
      ?? inventedNumber({ 'the CV': markdown }, given) ?? inventedLink(markdown, given)
      ?? (flat(markdown).length < flat(source).length * 0.6 ? 'a large part of the CV is missing. Keep every job, line and figure.' : null),
  });
}

export const site = (link, kind) => { const display = link && tidyLink(link.match(/\((https?:[^)]+)\)/)?.[1] ?? link, kind); return display && { url: /^https?:/.test(display) ? display : `https://${display}`, display: display.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') }; };


/** Someone doubting themselves out loud, as people do when they say what they did: "i dont know much honestly". It is not for a CV, and nobody wants to read it back. */
export const DOUBTS_SELF = /^\W*(?:(?:but|and|so|well|honestly|to be honest)\b[\s,]*)*(?:sorry\b|i(?:['’]?m| am)? (?:\w+ly )?(?:(?:do|did|have)(?: not|n?['’]?t)|(?:am )?not|have (?:no|nothing|little|never)|know (?:little|nothing|only)|am (?:just|only) an?|(?:just|only) an?|guess)\b|(?:do|did|ca)(?:n?['’]?t| not) (?:know|remember|recall)\b|(?:nothing|not) (?:much|special|big|great|sure|really)\b|no (?:real |work |big )?(?:experience|idea|internships?|job)\b)/i;

/** The name of a section and nothing else, such as "Training and certificates". My copy has its own names for them, and what stood under one is looked for line by line. */
const SECTION = /^(?:(?:about|academics?|accomplishments?|achievements?|additional|and|awards?|background|career|certificat(?:es?|ions?)|competenc(?:e|es|ies)|contact|core|courses?|details|education|employment|expertise|experience|history|hobbies|honou?rs?|information|interests?|key|languages?|licen[cs]es?|me|objective|other|patents?|personal|professional|profile|projects?|publications?|qualifications?|references?|relevant|selected|skills?|summary|talks|technical|technolog(?:y|ies)|tools|trainings?|volunteering|work)(?:[\s,/&:]+|$))+$/i;

/**
 * What of theirs is not where they would look for it, in words for them: lines my copy of their CV lost, and lines
 * the page made from that copy has no place for. `said`: what they are told about it already.
 */
export function leftOff(source, markdown, said = []) {
  const missing = (from, into) => newWording(from.split('\n').map((line) => line.replace(/^[\s•*-]+/, '')).filter((line) => /\p{Ll}/u.test(line) && !line.startsWith('#') && !SECTION.test(line.trim()) && /\s/.test(line.trim())), [into, ...said], 1).filter((line) => !DOUBTS_SELF.test(line));
  const quoted = (lines) => lines.map((line) => `“${line.length > 120 ? `${line.slice(0, 117)}...` : line}”`).join(', ');
  const [lost, off] = [missing(source, markdown), missing(markdown, JSON.stringify(firstCv(markdown) ?? ''))];
  const undated = jobsOf(markdown).filter((job) => job.role && !job.dates && !said.some((line) => line.includes(job.company))).map(({ company }) => company);
  return [undated.length && `Tell me when you were at ${undated.join(' and at ')}. Employers look for that first, so I cannot finish a CV without it. A rough time is fine.`, lost.length && `My copy does not have this. Put it back if it matters: ${quoted(lost)}`, off.length && `This stays in your history, and the page I send has no place for it: ${quoted(off)}`].filter(Boolean);
}

const SCHOOL = /universi|institut|college|school|academ|polytech|hochschule|facul|\b(?:IIT|NIT|IIIT|IISc|BITS|MIT|ETH|EPFL)\b/i;
/** "B.Tech, Computer Science, Example Institute, Pune": the subject has a comma before it too, so the school is found by its name. */
function degreeOf(words) {
  const parts = words.split(', ');
  const at = Math.max(1, parts.findIndex((part, i) => i > 0 && SCHOOL.test(part)));
  return { title: parts.slice(0, at).join(', '), org: parts.slice(at).join(', ') };
}

const AWARDS = /publication|talk|award|honou?r|achievement|patent/i;
/** A tagline that someone put where the summary goes. A sentence about them is not one. */
const isTitle = (summary) => summary.length > 0 && summary.length <= 120 && !/\bI\b|[.!?](?:\s|$)/.test(summary);

/** cv.md, in the layout of import-cv.md, as the CV every other one is written from. Null when no job or project can be read out of it. */
export function firstCv(cv) {
  const parts = partsOf(cv);
  const named = (re) => Object.keys(parts).filter((name) => re.test(name));
  // Some people list their skills on one plain line.
  const bullets = (re) => named(re).flatMap((name) => { const marked = parts[name].filter((line) => /^[-*] /.test(line)); return (marked.length ? marked : parts[name]).map((line) => line.replace(/^[-*] /, '')); });
  const contact = (name) => cv.match(new RegExp(`^\\*\\*${name}:\\*\\*\\s*(.+)$`, 'im'))?.[1].trim();
  const experience = jobsOf(cv).filter((job) => job.role); // one with no title cannot stand on a page, and `leftOff` says so
  const jobs = experience.filter((job) => !isBreak(job));
  const { full_name: name } = contactFrom(cv); // empty when the CV does not say, and the plan asks for it
  // A new graduate has projects and no job yet.
  if (!jobs.length && !bullets(/project/i).length) return null;
  const summary = plain((parts[named(/summary|profile|about/i)[0]] ?? []).join(' '));
  const awards = named(AWARDS);
  const spoken = bullets(/^(?:spoken )?languages?$/i).map(plain).join(', ');
  return {
    lang: 'en', page_format: 'a4',
    candidate: {
      name, title: isTitle(summary) ? summary : jobs.find((job) => !isIntern(job))?.role ?? plain(bullets(/education/i)[0]?.split(',')[0] ?? ''), phone: contact('Phone') ?? '', email: contact('Email') ?? '', location: contact('Location') ?? '',
      ...Object.fromEntries(['LinkedIn', 'GitHub', 'Portfolio'].flatMap((label) => (contact(label) ? [[label.toLowerCase(), site(contact(label), label.toLowerCase())]] : []))),
    },
    sections: { experience: 'Experience', projects: 'Projects', education: 'Education', skills: 'Skills', ...(awards.length ? { awards: awards.join(', ') } : {}) },
    experience,
    projects: bullets(/project/i).map((line) => { const [, title, badge = '', description = ''] = line.match(/^\*\*(.+?)\*\*\s*(?:\(([^)]*)\))?\s*(?:--|\u2014|:)?\s*(.*)$/) ?? [null, plain(line)]; return { name: plain(title), badge, description: plain(description) }; }),
    skills: [...bullets(/skill/i), ...(spoken ? [`**Languages:** ${spoken}`] : [])].map((line) => { const [, category = '', items] = line.match(/^\*\*(.+?):?\*\*:?\s*(.*)$/) ?? [null, '', line]; return { category, items: plain(items).split(/,\s*(?![^(]*\))/).join(' | ') }; }),
    awards: bullets(AWARDS).map((line) => ({ title: plain(line), org: '' })),
    certifications: bullets(/certif/i).map((line) => ({ title: plain(line), url: line.match(/\((https?:[^)]+)\)/)?.[1] ?? '' })),
    education: bullets(/education/i).map((line) => { const [, words, year = '', description = ''] = plain(line).replace(/\s+(?:--|[\u2013\u2014])\s+/g, ', ').match(/^(.*?)(?:\s*\(([^)]*\d{4}[^)]*)\)(?:,\s*(.+))?)?$/); return { ...degreeOf(words), year, description }; }),
  };
}

/** The first approved CV. An older cv.md in another layout is copied into ours first, unless the caller has that `copy`. */
export async function approveFirstCv(root = getCallbackRoot(), copy = null) {
  const cv = copy ?? readFileSync(path.join(root, 'cv.md'), 'utf8');
  const made = firstCv(cv) ?? (copy ? null : firstCv((await importCv(cv)).markdown));
  if (!made) throw new Error("I could not find a job or a project on your CV. Check that cv.md lists what you worked on.");
  const file = path.join(root, 'data', 'cv-approved.json');
  if (!existsSync(file)) writeWhole(file, JSON.stringify(made, null, 1));
}
