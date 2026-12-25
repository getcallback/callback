/** The one-page CV for one job: Opus chooses and words it, the engine's own checks decide if it passes. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renameSyncWithRetry } from '../engine/lib/rename-retry.mjs';
import { newestFirst } from '../engine/cv-experience-order.mjs';
import { applyManifestRow } from '../engine/generate-pdf.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { withPipelineLock } from '../engine/pipeline-lock.mjs';
import { injectThemeStyle, readStyleTokens } from '../engine/theme-style.mjs';
import { resolvePdfIndexPath, writeFileAtomic } from '../engine/tracker-utils.mjs';
import { byFacts, lineSaying } from '../web/src/lib/cv-page/edits.mjs';
import { askClaude } from './claude.mjs';
import { run, slug, today } from './evaluate.mjs';
import { fullWords } from './full-words.mjs';
import { firstCv } from './grow.mjs';
import { candidateOwnWords, voiceIssues, voiceTellMessage } from '../engine/cv-voice.mjs';
import { droppedCredit, flat, foreignName, historyLines, historyParts, inHistory, inOnePart, inventedLink, leakedPay, namesOnly, newNames, newWording, problems, saysMore, sentences, standsIn, unknownName } from './grounding.mjs';
import { pagePicture } from './page-picture.mjs';
import { approvedCv, forbiddenPhrases, hidePrivatePay, history, houseRules, isBreak, isIntern, privatePay, profileSections } from './person.mjs';
import { list, shape } from './schema.mjs';
import { deniedClaim, plainLines, untrueOn } from './untrue.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CODE_ROOT = path.dirname(HERE);
const TEMPLATE = path.join(CODE_ROOT, 'templates', 'one-page', 'cv-template.one-page.html');
// The rest of that file is for whoever runs the scripts by hand.
const designRules = () => readFileSync(path.join(CODE_ROOT, 'modes', 'pdf', 'one-page.md'), 'utf8').split('## Fitting the page')[0].trim();
/** A page with less than this on it, in percent, is printed at the size a page usually has: small type on a half-empty page looks like a mistake. Null when they chose a size themselves. */
export const largerType = () => (readStyleTokens()['--font-size'] ? null : { under: 70, size: '10pt' });
/** After this many tries a page that is only a little loose is accepted. A wrong fact never is. */
const TRIES_FOR_POLISH = 3;
const TRIES = 5;

/** Two jobs at one company are two entries, so a job is named by its title and company. */
const jobName = (job) => `${job.role}, ${job.company}`;

/** Their CV, where a job with no dates has the ones they wrote in cv.md since. */
export function withDates(cv, markdown) {
  if (cv.experience.every((job) => job.dates)) return cv;
  const own = firstCv(markdown)?.experience ?? [];
  return { ...cv, experience: cv.experience.map((job) => (job.dates ? job : { ...job, dates: own.find((other) => jobName(other) === jobName(job))?.dates ?? '' })) };
}

const text = { type: 'string' };

/**
 * What they told me beside this CV, as a change to ask the writer for, with whatever else they asked. `done`: the writer has had it, and it stays to be shown beside its gap.
 * `gone`: they took it back after that.
 */
export const withTold = (told, wish) => [...told.map(({ about, words, gone }) => (gone
  ? `About "${about}" they told me "${words}", and they have taken that back. Take out whatever on the page rests on it.`
  : `Nothing on the page showed this: "${about}". They have just told me: "${words}". It is in their history now. Put it on the page where that work belongs, as a sentence of its own that stays close to their words and claims no more.`)), wish].filter(Boolean).join('\n') || null;

/**
 * The same list once a CV was written with `had`. What they said in the meantime still waits, and what they took back in the meantime has to come out.
 * `asks`: the needs on the new page. It words the same need in another way, and what they told me stays beside it, or I would ask again.
 */
export const toldAfter = (now, had, asks = []) => {
  const beside = (said) => (asks.some(({ need }) => need === said.about) ? said : { ...said, about: asks.find(({ need }) => !saysMore(said.about, need, 1) && !saysMore(need, said.about, 1))?.need ?? said.about });
  const seen = (list, { fact, gone }) => list.some((said) => said.fact === fact && Boolean(said.gone) === Boolean(gone));
  return [...now.flatMap((said) => (!seen(had, said) ? said : said.gone ? [] : { ...said, done: true })).map(beside), ...had.filter((said) => !said.gone && !now.some(({ fact }) => fact === said.fact)).map((said) => ({ ...said, gone: true }))];
};

/** @param {string[]} needs what an earlier page for this job was already held to. The next one is held to the same */
export function cvSchema(approved, needs = [], wish = null) {
  const jobs = approved.experience.filter((job) => !isBreak(job));
  return shape({
    headline: text,
    experience: list(jobs.length, shape({ job: jobs.length ? { enum: jobs.map(jobName) } : text, bullets: list(10) })),
    projects: list(5, shape({ name: text, badge: text, description: text })),
    skills: list(7, shape({ category: text, items: { ...text, description: 'Separated by " | "' } })),
    awards: list(6, shape({ title: text, org: text })),
    certifications: list(5, shape({ title: text, url: text })),
    asks: list(14, shape({ need: { ...(needs.length ? { enum: needs } : text), description: 'One requirement from the post, nice-to-haves included' }, line: { type: ['string', 'null'], description: 'The exact line on the page that proves it, or null when nothing does' } })),
    left_out: list(24, shape({ what: { ...text, description: 'Something strong in their history that is not on the page' }, why: { ...text, description: 'A short reason' } })),
    ...(wish && { not_done: { ...list(5), description: 'Each part of the change they asked for that this page does not have, with the reason, as one short sentence to them ("I kept the first line, because..."). Empty when it has everything' } }),
  });
}

const RANK = /\b(?:intern|junior|senior|staff|principal|lead|head|chief|director|vp|president|founder|founding|co-?founder|manager|architect|fellow|c[etp]o)\b/gi;
const DEGREE = /\b(?:ph\.?\s?d|doctorate|mba|(?:m|b)\.?\s?(?:tech|sc|eng|ed)|master'?s|bachelor'?s)\b/gi;

/**
 * A recruiter looks for the job title first. The place and the dates stand elsewhere on the page. @param {object} approved the CV they approved
 * @returns {{ fix: string, title: string, why: string } | null} `fix`: for the writer. `title` and `why`: for them, when they typed it.
 */
function headlineFault(headline, approved) {
  const jobs = approved.experience.filter((job) => !isBreak(job));
  const held = [...new Set(jobs.filter((job) => !isIntern(job)).map((job) => job.role.replace(/\s*[(,|].*/, '')))];
  const said = flat(headline);
  const higher = (said.match(RANK) ?? []).find((rank) => !flat(jobs.map((job) => job.role).join(' ')).includes(rank)) ?? (said.match(DEGREE) ?? []).find((degree) => !flat(JSON.stringify(approved.education ?? '')).includes(degree));
  const from = headline.match(/\b(?:ex|formerly|previously)\b(?:[- ]at)?[- ]([\p{L}\p{N}]+)/iu)?.[1];
  const start = held.length ? `Start with a title you have held: ${held.join(', ')}.` : 'Take it out.';
  const fault = (fix, title, why = start) => ({ fix: `the headline "${headline}" ${fix}`, title, why });
  // Someone who has not had a job yet has no title to start with, so the page starts with what they studied.
  const early = !held.length && headline.match(/\b(?:engineer|developer|programmer|scientist|analyst|designer|researcher)\b/i)?.[0];
  return early ? fault(`calls them "${early}", and they have not had such a job. Start with what they studied, as in "Computer engineering graduate".`, `Your history has no job as "${early}" yet.`, 'Start with what you studied.')
    : held.length && !held.some((title) => said.includes(flat(title))) ? fault(`names no job title they have held. Start it with one of: ${held.join(', ')}.`, `"${headline}" names no job title from your history.`)
    : higher ? fault(`says "${higher}", which they have not been or done. Use one of the titles they have held: ${held.join(', ')}.`, `Your history does not back up "${higher}".`)
    : from && !approved.experience.some((job) => flat(job.company).includes(flat(from))) ? fault(`names "${from}", where they have not worked.`, `Your history does not say that you worked at "${from}".`, 'Take it out.')
    : /\b(?:19|20)\d\d\b/.test(headline) ? fault('has a year in it. Use the title and keywords only.', 'The headline has a year in it.', 'Your jobs below give the years.') : null;
}
export const headlineProblem = (headline, approved) => headlineFault(headline, approved)?.fix ?? null;

/** A job title a sentence can claim: "tech lead", "principal engineer", "head of data". */
const TITLE = /\b(?:(?:tech(?:nical)?|team) lead|(?:junior|senior|staff|principal|lead|chief|founding|distinguished)(?: [\p{L}/&-]+){0,2} (?:engineer|developer|scientist|architect|researcher|manager)|(?:head|director|vp) of [\p{L}-]+|engineering manager|c[te]o)\b/giu;
const titlesIn = (words) => flat(words).match(TITLE) ?? [];
/** The titles a page claims outside its headline that nothing in `known` has. "Senior engineer" is a fair short form of "Senior Software Engineer". */
export function unheldTitles(cv, known) {
  const held = titlesIn(known).map((title) => new Set(title.split(' ')));
  const lines = [cv.summary, ...plainLines(cv), ...cv.experience.map((job) => job.context), ...(cv.projects ?? []).map((project) => project.badge), ...(cv.skills ?? []).map((group) => group.items)].filter(Boolean);
  return lines.flatMap((line) => titlesIn(line).filter((title) => !held.some((words) => title.split(' ').every((word) => words.has(word)))).map((value) => ({ kind: 'title', value, line })));
}

/** What only their history can settle, before the page is built. `fresh` are the lines a rule cannot settle, for them to check. */
export function unproven(payload, approved, facts, post = '') {
  const { experience, projects = [], awards = [], certifications = [] } = approved;
  const own = [...historyLines(facts), ...experience.flatMap((e) => e.bullets), ...[...projects, ...awards, ...certifications].map((item) => `${item.name ?? item.title}: ${item.description ?? item.org ?? ''}`)];
  const lines = plainLines(payload);
  const all = `${facts} ${JSON.stringify(approved)}`;
  const { title } = payload.candidate;
  return {
    wrong: problems(
      headlineProblem(payload.candidate.title, approved),
      foreignName([...payload.projects.map((p) => p.name), ...payload.awards.map((a) => a.title), ...payload.certifications.map((c) => c.title)], own),
      unknownName([namesOnly(title, post), ...lines], all), droppedCredit(lines, own),
    ),
    fresh: [...newWording(lines, own).filter((sentence) => !inOnePart(sentence, historyParts(facts))), ...(newNames(title, all).length ? [title] : [])],
  };
}

/** The writer's choices laid over the facts it is not allowed to change. A line copied from their history is written in full here: `inFull` leaves a copy alone. Jobs in an order that hides newer work are put newest first, because no employer reads a page that does. */
export function cvPayload(approved, written) {
  return {
    ...approved,
    candidate: { ...approved.candidate, title: written.headline },
    experience: newestFirst(approved.experience, (job) => job.dates).map((job) => ({ ...job, bullets: (written.experience.find((w) => w.job === jobName(job))?.bullets ?? []).map(fullWords) })).filter((job) => job.bullets.length || isBreak(job)),
    projects: written.projects.map((project) => ({ ...project, description: fullWords(project.description) })),
    // The section is called Skills already.
    skills: written.skills.map((group) => (/^skills$/i.test(group.category) ? { ...group, category: '' } : group)), awards: written.awards, certifications: written.certifications,
  };
}

/** Printed lines on one page, at the usual size. The heading of a section takes two. */
const LINES = { a4: 56, letter: 52 };
/** The room for what the writer chooses, once the headings, the jobs and the education have theirs. A page that runs over is refused, and written again from the start. */
export const roomFor = (approved) => {
  const { experience = [], education = [], page_format: format } = approved;
  const sections = ['experience', 'projects', 'skills', 'awards', 'certifications', 'education'].filter((name) => approved[name]?.length).length;
  return Math.max(12, (LINES[format] ?? LINES.a4) - 2 * sections - experience.reduce((sum, job) => sum + (job.context ? 2 : 1), 0) - education.length);
};

const outputOf = (err) => `${err.stdout ?? ''}\n${err.stderr ?? ''}`;
const complaints = (output) => output.split('\n').map((line) => line.trim()).filter((line) => /^(❌|⚠️|🚫|✗|✖|-\s|•\s)|error:/i.test(line)).join(' ').slice(0, 1800);

/** What no other wording of the page can fix, because only they hold it, in words they can act on. */
const ONLY_THEY = [
  [/No email address found/, () => 'Your CV has no email address, and employers write to you there. Add it on the You page, then try again.'],
  [/Very little selectable text/, () => 'There is too little on your CV to make a page of it. Add what you worked on, on the You page, then try again.'],
  [/Missing standard section heading\(s\): ([^.]+)\. ATS/, ([, names]) => `Your CV has nothing under ${names.toLowerCase().replaceAll(', ', ' or ')}, and employers' systems look for both. Add them on the You page, then try again.`],
  [/experience\[(\d+)\] is missing (\w+)/, ([, at, what], { experience }) => `Your job as ${experience[at].role || experience[at].company} has no ${what === 'role' ? 'job title' : what} on your CV. Add it to cv.md, then try again.`],
  [/The (?:employment-dates|education) "([^"]+)"/, ([, said]) => `Your CV says "${said}", and cv.md does not say that any more. Make the two say the same, then try again.`],
];
const onlyThey = (wrong, payload) => ONLY_THEY.map(([said, say]) => { const found = wrong.match(said); return found && say(found, payload); }).find(Boolean) ?? null;
/** Stops the tries at once: another draft would fail the same way, and each one costs them. */
const theirs = (message) => Object.assign(new Error(message), { theirs: true });

/** The words a check refused, as they stand on the page: a claim it found, or what its message quotes. */
export const refusedWords = (wrong, facts) => [...new Set(facts ? [...facts.invented, ...facts.unsupportedFacts.map(({ value }) => value), ...facts.forbidden] : [...wrong.matchAll(/"([^"\n]{2,})"/g)].map(([, words]) => words))];

/**
 * The same page without the lines that hold these words, and with each of those lines in `left_out`. The headline becomes the title they
 * hold or held last, and a job that loses every line gets one back from their own CV, because a job that is gone looks like years without one.
 */
export function withoutLines(written, words, approved) {
  const plain = (text) => flat(text ?? '').replace(/(?<=\d),(?=\d)/g, '');
  const whole = (word) => new RegExp(`(?<![\\p{L}\\p{N}])(?<!\\d\\.)${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])(?!\\.\\d)`, 'u');
  const all = [written.headline, ...written.experience.flatMap((job) => job.bullets), ...written.projects.flatMap((one) => [one.name, one.badge, one.description]), ...written.awards.flatMap((one) => [one.title, one.org]),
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
    if (wrong) gone.push({ what: name(one), why: `I could not find “${wrong}” in your history.` });
    return !wrong;
  });
  const own = (texts) => (one) => texts.map((key) => one[key]);
  return {
    ...written, headline: wrongIn(written.headline) ? newestFirst(approved.experience, (job) => job.dates).find((job) => !isBreak(job))?.role ?? approved.candidate.title : written.headline,
    experience: written.experience.map((job) => {
      const bullets = kept(job.bullets, (line) => [line]);
      return { ...job, bullets: bullets.length || !job.bullets.length ? bullets : (approved.experience.find((one) => jobName(one) === job.job)?.bullets ?? []).filter((line) => !wrongIn(line)).slice(0, 1) };
    }),
    projects: kept(written.projects, own(['name', 'badge', 'description']), (one) => one.name), awards: kept(written.awards, own(['title', 'org']), (one) => one.title), certifications: kept(written.certifications, own(['title']), (one) => one.title),
    skills: written.skills.map((group) => ({ ...group, items: kept(group.items.split(' | '), (item) => [item]).join(' | ') })).filter((group) => group.items),
    asks: written.asks.map((ask) => (wrongIn(ask.line) ? { ...ask, line: null } : ask)), left_out: [...gone, ...(written.left_out ?? [])],
  };
}

/** Why no page came of it, and the one thing they can do. `words`: what the last draft was refused for. */
export const whyNoCv = (wrong, words) => (/allowed maximum is/.test(wrong) ? 'I could not fit your work on one page. Take out an older job or a project on the You page, then try again.'
  : words.length ? `Every page I wrote said something I could not find on your CV, at last “${words[0]}”. If it is true, add it on the You page in those words, then try again.`
  : 'I could not make a page of your CV that passed my checks. Look at your CV on the You page: each job needs a title, a company, dates and a line about the work. Then try again.');

/** What the fact check has against a page, as instructions for whoever wrote it. */
export function factFixes({ invented = [], unsupportedFacts = [], forbidden = [] }) {
  const said = (source) => (source ? ` Their history says: "${source.replace(/^[-*]\s+/, '')}"` : '');
  const fixes = {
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

/** The sentences of `lines`, as they read on this page, that bring together what their history says of different work: true or not, a rule cannot tell. */
export function mixed(lines, payload, facts) {
  const parts = historyParts(facts);
  const page = plainLines(payload);
  return lines.flatMap((line) => sentences(page.find((own) => standsIn(line, own)) ?? line)).filter((sentence) => !inOnePart(sentence, parts));
}

/** "40 screens" is theirs when a line of their history speaks of screens and says "total was around 40": the number is called the total, and stands there with no other word to count. */
export const countedThere = (claim, lines) => {
  const [, n, noun] = claim.match(/^(\d[\d.,]*) (\p{L}+)$/u) ?? [];
  const total = new RegExp(`\\b(?:total|altogether|overall|in all)\\b(?:\\s+(?:was|is|of|at|came|to|around|about|roughly|nearly|almost|over)){0,3}\\s+${n?.replaceAll('.', '\\.')}(?![\\d,.]*\\d)`, 'i');
  return Boolean(n) && lines.some((line) => total.test(line) && new RegExp(`(?<![\\d.,])${n.replaceAll('.', '\\.')}\\s*(?:[,;:)]|\\.(?!\\d)|$)`).test(line) && new RegExp(`(?<!\\p{L})${noun}(?!\\p{L})`, 'iu').test(line));
};

/** The engine compares a line with one line of their history. When every word it misses stands in another, two true lines may have been joined: no rule can tell. */
export const joined = ({ kind, value, added }, own) => (kind === 'drift' || kind === 'tool') && inHistory(added ?? value.match(/[\p{L}\p{N}]+/gu) ?? [], own);

/**
 * Check a CV and turn it into a PDF.
 * @returns {Promise<{ wrong: string, needs: string | null, facts?: object } | { polish: string | null, fill: number | null, unsure: string[] }>}
 *   `wrong` must be fixed. `needs`: the same for them to read, when only they can fix it. `facts`: the claims their history does not hold. `polish` would only make the page look better. `unsure`: lines for them to check.
 */
export async function buildCv(payload, { json, html, pdf }) {
  writeFileSync(json, JSON.stringify(payload, null, 1));
  const script = (name, ...args) => run(process.execPath, [path.join(CODE_ROOT, name), ...args], { cwd: getCallbackRoot(), maxBuffer: 8e6 });
  const failed = (wrong, facts) => ({ wrong, needs: onlyThey(wrong, payload), ...(facts && { facts }) });
  const print = async () => {
    // Its own fact and voice checks are the two below, which have run by then.
    const output = outputOf(await script('engine/generate-pdf.mjs', html, pdf, `--format=${payload.page_format ?? 'a4'}`, '--max-pages=1', '--strict-pages', '--allow-reorder', '--skip-fact-check'));
    return { output, fill: Number(output.match(/Page fill: (\d+)%/)?.[1]) || null };
  };
  let printed, fill, unsure;
  try {
    await script('engine/cv-title-check.mjs', json, '--summary');
    await script('engine/verify-cv-structure.mjs', json);
    await script('engine/build-cv-html.mjs', json, html, TEMPLATE);
    const found = await factProblems(html);
    const invented = found.invented.filter((claim) => !countedThere(claim, historyLines(history())));
    const approved = approvedCv();
    // Whoever wrote the page: I, or they, by hand. The title of their own CV is theirs already.
    const fault = approved && payload.candidate.title !== approved.candidate.title && headlineFault(payload.candidate.title, approved);
    const claimed = [...(fault ? [{ kind: 'headline', value: payload.candidate.title, ...fault }] : []), ...unheldTitles(payload, `${history()} ${JSON.stringify(approved)}`)];
    const unsupportedFacts = [...found.unsupportedFacts, ...claimed];
    const facts = { ...found, invented, unsupportedFacts, verdict: claimed.length ? 'block' : invented.length || unsupportedFacts.length || found.forbidden.length ? found.verdict : 'pass' };
    const open = facts.unsupportedFacts.filter((fact) => joined(fact, history()));
    if (facts.verdict === 'block' && !(open.length && open.length === facts.unsupportedFacts.length && !facts.invented.length && !facts.forbidden.length)) {
      const against = { ...facts, unsupportedFacts: facts.unsupportedFacts.filter((fact) => !open.includes(fact)) };
      return failed(factFixes(against), against);
    }
    unsure = mixed(open.filter(({ kind }) => kind === 'drift').map(({ line, value }) => line ?? value), payload, history())
      .map((line) => line.replace(/ +(?=[,;:)]|\.(?:\s|$))/g, '')); // a word in bold leaves a space behind
    const page = readFileSync(html, 'utf8');
    const voice = voiceTellMessage(voiceIssues(page, `${readFileSync(path.join(getCallbackRoot(), 'cv.md'), 'utf8')}\n${candidateOwnWords(getCallbackRoot())}`), 'the CV');
    if (voice) return failed(voice);
    await script('engine/verify-ats.mjs', html);
    printed = await print();
    ({ fill } = printed);
    const larger = largerType();
    if (larger && fill && fill < larger.under) {
      writeFileSync(html, injectThemeStyle(page, { '--font-size': larger.size }));
      ({ fill } = await print().catch(() => { writeFileSync(html, page); return print(); }));
    }
  } catch (err) {
    if (typeof err.code !== 'number') throw err;
    return failed(complaints(outputOf(err)) || outputOf(err).trim().slice(-900));
  }
  // Room is measured at the usual size: how much more could stand on the page.
  const polish = printed.output.split('\n').filter((line) => /⚠️ {2}(Page fill|Line check)/.test(line)).map((line) => line.replace(/^⚠️\s*/, '')).join(' ');
  return { polish: polish || null, fill, unsure };
}

/** What the fact check has against a rendered page, claim by claim. `verdict` is "block" when it cannot be used. `sources`: files to check against instead of their history alone. */
export async function factProblems(html, sources = []) {
  try {
    return JSON.parse((await run(process.execPath, [path.join(CODE_ROOT, 'engine/verify-cv-facts.mjs'), '--json', html, ...sources.flatMap((file) => ['--source', file])], { cwd: getCallbackRoot(), maxBuffer: 8e6 })).stdout);
  } catch (err) {
    if (typeof err.code !== 'number' || !err.stdout) throw err;
    return JSON.parse(err.stdout);
  }
}

export const cvFiles = (number, company, name, root = getCallbackRoot()) => {
  const base = path.join(root, 'output', `${number}-${slug(company)}-cv-${slug(name)}-${today()}`);
  return { json: `${base}.json`, html: `${base}.html`, pdf: `${base}.pdf` };
};

/** Move a finished CV over the old one, all three files together, and record it under its report number. */
export async function publishCv(from, to, { root = getCallbackRoot(), format = 'a4' } = {}) {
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

export function draftFiles(root = getCallbackRoot()) {
  const dir = mkdtempSync(path.join(root, 'output', '.draft-'));
  return { dir, json: path.join(dir, 'cv.json'), html: path.join(dir, 'cv.html'), pdf: path.join(dir, 'cv.pdf'), clear: () => rmSync(dir, { recursive: true, force: true }) };
}

/** The needs of the last page, in their order. One that a line proved is proven for as long as that line stands, whatever the writer says of it this time. */
export function sameNeeds(asks, before, cv) {
  return before.length ? before.map(({ need, line }) => ({ need, line: line && (lineSaying(cv, line) || byFacts(cv, line)) ? line : asks.find((ask) => ask.need === need)?.line ?? null })) : asks;
}

/** What is left to do on a page that passed every check. Room is worth a second try only when it shows, and when something they left out was not weighed yet. */
export const workLeft = ({ polish, fill }, moreToAdd) => (moreToAdd && fill < 85 ? polish : polish?.replace(/Page fill:.*?(?=Line check|$)/s, '')) || null;

/**
 * @param {{ number: string, job: object, post: string, evaluation: object, step?: (text: string) => void, wish?: string, now?: object, asks?: { need: string, line: string | null }[], stillWanted?: () => boolean, ask?: typeof askClaude }} input
 * @returns the new CV's files, or null when `stillWanted` says the user changed theirs in the meantime
 */
export async function writeCv({ number, job, post, evaluation, step = () => {}, wish = null, now = null, asks = [], stillWanted = () => true, ask = askClaude }) {
  const kept = approvedCv();
  if (!kept) throw new Error('Approve a CV first, on the You page. Every tailored CV starts from it.');
  const approved = withDates(kept, readFileSync(path.join(getCallbackRoot(), 'cv.md'), 'utf8'));
  if (!approved.candidate.email) throw theirs(onlyThey('No email address found'));
  const facts = history();
  const { cv_plan, needs, keywords, level_plan } = evaluation;
  mkdirSync(path.join(getCallbackRoot(), 'output'), { recursive: true });
  const draft = draftFiles();
  // A page that is only changed keeps the room it had: that was weighed when it was first written.
  let built = null, toldOfRoom = Boolean(now), stop = null;
  /** A draft against everything I check. `words`: what it was refused for. */
  const judge = async (data) => {
    const payload = cvPayload(approved, data);
    const loose = inventedLink(JSON.stringify([payload.projects, payload.awards, payload.certifications]).replaceAll('\\"', '"'), `${facts} ${JSON.stringify(approved)}`);
    const secret = leakedPay(JSON.stringify(payload), privatePay());
    const { wrong: claims, fresh } = unproven(payload, approved, facts, post);
    const wrong = problems(loose, secret, claims, deniedClaim(payload, fresh));
    const result = wrong ? { wrong } : await buildCv(payload, draft);
    return { ...result, data, payload, fresh, words: result.wrong ? refusedWords(result.wrong, result.facts) : [] };
  };
  try {
    await ask({
      task: 'write', schema: cvSchema(approved, asks.map(({ need }) => need), wish), retries: TRIES - 1,
      system: [readFileSync(path.join(HERE, 'prompts', 'write-cv.md'), 'utf8'), `<design_rules>\n${designRules()}\n</design_rules>`,
        `<their_rules>\n${hidePrivatePay(`${houseRules()}\n\n${profileSections(['Claims To Keep Out', 'Your Adaptive Framing'])}`)}\n\nForbidden phrases: ${forbiddenPhrases().join('; ')}\n</their_rules>`,
        `<their_history>\n${facts}\n</their_history>`, `<approved_cv>\n${JSON.stringify(approved)}\n</approved_cv>`].join('\n\n'),
      prompt: `Write the CV for ${job.title} at ${job.company}.\n\n<evaluation>\n${JSON.stringify({ cv_plan, needs, keywords, level_plan })}\n</evaluation>\n\nThis page has ${roomFor(approved)} printed lines for all your bullets, projects, skill rows, awards and certificates together. Count them before you answer: over 130 characters is two lines.\n\n<post>\n${post}\n</post>${now ? `\n\n<cv_now>\n${JSON.stringify(now)}\n</cv_now>` : ''}${wish ? `\n\nThe engineer asked for this change: ${wish}${now ? '\nStart from <cv_now>, which holds their own edits. Change only what they asked for.' : ''}` : ''}`,
      check: async (data, attempt) => {
        step(attempt ? `Fixing the CV, try ${attempt + 1}` : 'Checking the CV');
        let result = await judge(data);
        // Once can be the writer's doing, such as a section it left out.
        if (result.needs && attempt) throw theirs(result.needs);
        // One line I cannot prove is no reason to go without the rest of the page.
        if (result.wrong && attempt === TRIES - 1) {
          const less = result.words.length ? await judge(withoutLines(data, result.words, approved)) : result;
          stop = less.wrong && whyNoCv(result.wrong, result.words);
          result = less;
        }
        if (result.wrong) return `the CV failed its checks:\n${result.wrong}`;
        built = { ...result, fresh: [...new Set([...result.fresh, ...result.unsure])] };
        const polish = workLeft(result, data.left_out.length > 0 && !toldOfRoom);
        toldOfRoom ||= /Page fill:/.test(result.polish ?? '');
        return polish && attempt < TRIES_FOR_POLISH - 1 ? `the page needs a little work: ${polish}` : null;
      },
    }).catch(async (err) => {
      // A page that passed every fact check and only wanted polish beats no page at all.
      if (!built) throw stop && err.fix ? theirs(stop) : err;
      await buildCv(built.payload, draft);
    });
    if (!stillWanted()) return null;
    const files = cvFiles(number, job.company, approved.candidate.name);
    await publishCv(draft, files, { format: approved.page_format });
    return { ...relative(files), fill: built.fill, polish: built.polish, asks: sameNeeds(built.data.asks, asks, built.payload), left_out: built.data.left_out, ...(built.data.not_done?.length && { not_done: built.data.not_done }), new_wording: built.fresh, untrue: untrueOn(built.payload) }; // said while the page was being made
  } finally {
    draft.clear();
  }
}

const relative = (files) => Object.fromEntries(Object.entries(files).map(([kind, file]) => [kind, path.relative(getCallbackRoot(), file)]));
