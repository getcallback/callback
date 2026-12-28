/** Their profiles on other sites, written from the approved CV and nothing else. The person pastes each text in: I never open those sites for them. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { extractSkills } from '../engine/skill-extract.mjs';
import { toSettle, untrue } from './claims.mjs';
import { askClaude } from './claude.mjs';
import { pageText } from './cv-text.mjs';
import { bannedPhrase, flat, plainPauses, problems, standsIn } from './grounding.mjs';
import { loadJobs, viewOf } from './jobs.mjs';
import { readJson, writeWhole } from './kits.mjs';
import { approvedCv, forbiddenPhrases, hidePrivatePay, isBreak, neverSay, privatePay, profileSections, voice, wherePerson, yearsOfExperience } from './person.mjs';
import { shape } from './schema.mjs';
import { jobNow } from './settle.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'profiles.md');
const fileOf = (root) => path.join(root, 'data', 'profiles.json');
const LIMITS_CHECKED = '2026-12-24';

/** `sure`: the site itself gives the limit. Otherwise it comes from guides that agree, and the page says so. */
const limit = (most, sure, source) => ({ most, sure, source });
const LIMITS = {
  headline: limit(220, false, 'https://www.exeedin.com/post/linkedin-character-limits'),
  about: limit(2600, true, 'https://www.linkedin.com/business/talent/blog/product-tips/linkedin-profile-summaries-that-we-love-and-how-to-boost-your-own'),
  job: limit(2000, false, 'https://www.exeedin.com/post/linkedin-character-limits'),
  naukri_headline: limit(250, true, 'https://www.naukri.com/blog/resume-headline-examples-for-naukri/amp/'),
  naukri_summary: limit(1000, false, 'https://www.buildats.com/profile-summary-for-naukri'),
  short: limit(500, true, 'https://wellfound.com/blog/how-to-make-your-wellfound-profile-stand-out-to-recruiters'),
  bio: limit(160, true, 'https://docs.github.com/en/account-and-profile/tutorials/personalize-your-profile'),
};
const NAUKRI_LEAST = 50;
/** How many skills each site takes, or how many are worth giving where it does not say. */
const SKILLS = { linkedin: 50, naukri: 20, instahyre: 10, wellfound: 15 };

const jobName = (job) => `${job.role}, ${job.company}`;
const text = (description) => ({ type: 'string', description });
const profilesSchema = (cv) => shape({
  headline: text(`LinkedIn. At most ${LIMITS.headline.most} characters`), about: text(`LinkedIn. At most ${LIMITS.about.most} characters; 900 to 1500 is what gets read`),
  jobs: { type: 'array', minItems: cv.experience.length, maxItems: cv.experience.length, items: shape({ job: cv.experience.length ? { enum: [...new Set(cv.experience.map(jobName))] } : { type: 'string' }, full: text(`LinkedIn and Naukri. At most ${LIMITS.job.most} characters`), short: text(`Wellfound. At most ${LIMITS.short.most} characters`) }) },
  skills: { type: 'array', minItems: 1, maxItems: SKILLS.linkedin, items: text('One skill as the CV writes it') },
  naukri_headline: text(`${NAUKRI_LEAST} to ${LIMITS.naukri_headline.most} characters`), naukri_summary: text(`At most ${LIMITS.naukri_summary.most} characters`),
  bio: text(`GitHub, one line. At most ${LIMITS.bio.most} characters`), readme: text('The page GitHub shows on top of their profile, in markdown: who they are in two sentences, then what they built. Under 1500 characters'),
});

const LOOKING = /\b(?:open to (?:work|new|opportunit|roles?|offers)|(?:actively )?(?:looking|searching|seeking)\b[^.\n]{0,30}\b(?:job|role|position|opportunit|challenge)|available (?:from|immediately)|immediate joiner|serving (?:my )?notice|notice period|job[- ]hunt|next (?:role|opportunity|challenge))/i;

const BULLET = /^[•*#-]+[ \t]+/gm;
/** The texts that are too long, not from the CV, or that would tell an employer they are looking. */
function wrong(made, cv, root) {
  const source = JSON.stringify(cv);
  const fields = { headline: made.headline, about: made.about, naukri_headline: made.naukri_headline, naukri_summary: made.naukri_summary, bio: made.bio, readme: made.readme, ...Object.fromEntries(made.jobs.flatMap(({ job, full, short }) => [[`the full text for ${job}`, full], [`the short text for ${job}`, short]])) };
  const long = Object.entries(fields).filter(([key, words]) => words.length > (LIMITS[key]?.most ?? (/^the full/.test(key) ? LIMITS.job.most : /^the short/.test(key) ? LIMITS.short.most : 2500)));
  const all = Object.values(fields).join('\n');
  const known = flat(source);
  return problems(
    long.length && `too long for the site: ${long.map(([key, words]) => `${key} has ${words.length} characters`).join(', ')}.`,
    made.naukri_headline.length < NAUKRI_LEAST && `Naukri asks for at least ${NAUKRI_LEAST} characters in the headline.`,
    // The same title at the same company twice is two jobs with one name.
    made.jobs.map(({ job }) => job).sort().join('|') !== cv.experience.map(jobName).sort().join('|') && 'give every job once.',
    made.skills.filter((skill) => !known.includes(flat(skill))).map((skill) => `"${skill}" is not in the CV under that name.`)[0],
    /(?:\*\*|^#+ |\]\(|`)/m.test(all.replace(made.readme, '')) && 'the sites show markdown as it is typed. Use plain text outside the GitHub page.',
    LOOKING.test(all) && `"${all.match(LOOKING)[0]}" tells their employer they are looking. Leave it out.`,
    untrue(all.replace(BULLET, ''), { own: pageText(cv), given: null, figures: source, secret: privatePay(root), root }), bannedPhrase(all, forbiddenPhrases(root)),
  );
}

const loadProfiles = (root = getCallbackRoot()) => readJson(fileOf(root));
function save(profiles, root) {
  writeWhole(fileOf(root), JSON.stringify(profiles, null, 1));
  return profiles;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** The part of the CV that belongs on a public page. Their phone and email stay out of it. */
function publicCv(root) {
  const cv = approvedCv(root);
  const experience = (cv?.experience ?? []).filter((job) => !isBreak(job));
  // A new graduate has projects and a degree, and no job yet.
  if (![experience, cv?.projects, cv?.education].some((list) => list?.length)) return null;
  const { phone, email, ...candidate } = cv.candidate;
  const { projects, skills, education, awards, certifications } = cv;
  return { candidate, experience, projects, skills, education, awards, certifications };
}

/** Their skills, the ones most of these jobs ask for first. A site cuts the list short, and recruiters filter by it. No model is asked. @param {{ read?: { must_have?: string[] } }[]} jobs */
export function byDemand(skills, jobs) {
  const asked = jobs.map(({ read }) => (read?.must_have ?? []).join('\n')).map((words) => ({ words, names: extractSkills(words) }));
  const wanted = new Map(skills.map((skill) => [skill, asked.filter(({ words, names }) => standsIn(skill, words) || [...extractSkills(skill)].some((name) => names.has(name))).length]));
  return [...skills].sort((a, b) => wanted.get(b) - wanted.get(a));
}

export async function writeProfiles({ root = getCallbackRoot(), ask = askClaude } = {}) {
  const cv = publicCv(root);
  if (!cv) throw new Error(approvedCv(root) ? 'Your CV has no job, project or degree on it yet, and I write these texts from them. Add your first one on the You page.' : 'Approve your CV first. I write your profiles from it.');
  const before = loadProfiles(root);
  if (before && JSON.stringify(before.cv) === JSON.stringify(cv)) return before;
  const out = profileSections(['Claims To Keep Out'], root);
  const next = hidePrivatePay(profileSections(['Your Target Roles'], root), root);
  const made = await ask({
    task: 'write', schema: profilesSchema(cv), check: (data) => wrong(data, cv, root),
    system: `${readFileSync(PROMPT, 'utf8')}\n\n<their_voice>\n${voice(root)}\n</their_voice>${out ? `\n\n<keep_out>\nNever claim any of this:\n${out}\n</keep_out>` : ''}${neverSay([], root)}`,
    prompt: `<cv>\n${JSON.stringify(cv, null, 1)}\n</cv>${before ? `\n\n<texts_now>\n${JSON.stringify(before.texts, null, 1)}\n</texts_now>` : ''}${next ? `\n\n<work_they_want>\n${next}\n</work_they_want>` : ''}`,
  });
  const texts = JSON.parse(plainPauses(JSON.stringify(made)));
  // The same skills stay in the order they were pasted in.
  const was = before?.texts.skills ?? [];
  const skills = same([...was].sort(), [...texts.skills].sort()) ? was : byDemand(texts.skills, loadJobs(root, { years: yearsOfExperience(root) }).filter((job) => /^(best|stretch)$/.test(viewOf(job))));
  // A job that is the same on the CV keeps the text they already pasted, whatever came back.
  const kept = (entry) => { const [was, now] = [before?.cv, cv].map((page) => page?.experience.find((job) => jobName(job) === entry.job)); return was && same(was, now) ? before.texts.jobs.find(({ job }) => job === entry.job) ?? entry : entry; };
  return save({ at: new Date().toISOString(), cv, texts: { ...texts, skills, jobs: cv.experience.map((job) => kept(texts.jobs.find((entry) => entry.job === jobName(job)))) }, changes: before ? cvChanges(before.cv, cv) : [], copied: before?.copied ?? {} }, root);
}

/** They copied a text, so I can say later when it needs pasting again. */
export function markCopied(key, root = getCallbackRoot()) {
  const profiles = loadProfiles(root);
  const field = profiles && profileSites(root)?.sites.flatMap((site) => site.fields).find((entry) => entry.key === key);
  if (!field) return false;
  save({ ...profiles, copied: { ...profiles.copied, [key]: { text: field.text, on: localToday() } } }, root);
  return true;
}

const skillsOf = (cv) => (cv.skills ?? []).flatMap(({ items }) => String(items).split(/\s*\|\s*/)).filter(Boolean);
const some = (list) => (list.length > 4 ? `${list.slice(0, 4).join(', ')} and ${list.length - 4} more` : list.join(', '));
/** What is different on the CV, in plain words. */
function cvChanges(was, now) {
  const job = (cv, name) => cv.experience.find((entry) => jobName(entry) === name);
  const [old, fresh] = [was, now].map((cv) => cv.experience.map(jobName));
  const [had, has] = [was, now].map(skillsOf);
  return [
    ...fresh.filter((name) => !old.includes(name)).map((name) => `New job: ${name}`),
    ...old.filter((name) => !fresh.includes(name)).map((name) => `Gone: ${name}`),
    ...fresh.filter((name) => old.includes(name) && !same(job(was, name), job(now, name))).map((name) => `Changed: ${name}`),
    has.some((skill) => !had.includes(skill)) && `New skills: ${some(has.filter((skill) => !had.includes(skill)))}`,
    had.some((skill) => !has.includes(skill)) && `Skills gone: ${some(had.filter((skill) => !has.includes(skill)))}`,
    was.candidate?.title !== now.candidate?.title && 'Your title line',
    !same(was.projects, now.projects) && 'Your projects',
    !same([was.education, was.awards, was.certifications], [now.education, now.awards, now.certifications]) && 'Your education, awards or certificates',
  ].filter(Boolean);
}

const SEEN = {
  linkedin: { says: 'Anyone at your company can open your profile and read this. LinkedIn can also tell your network about a job you change. To stop that, go to Settings & Privacy, Visibility, Share profile updates, and turn it off before you paste.', source: 'https://www.linkedin.com/help/linkedin/answer/a529062' },
  naukri: { says: 'Recruiters at your company search Naukri too. Before you paste, add your company under Settings, Blocked Companies. Naukri does not promise it catches everyone.', source: 'https://www.naukri.com/faq/job-seeker-settings' },
  instahyre: { says: 'Before you paste, hide yourself from your company in Profile, Status and Privacy Settings.', source: 'https://help.instahyre.com/en/article/your-profile-5pj32v/' },
  wellfound: { says: 'Tick “I currently work here” on your present job, and Wellfound hides your job profile from that company.', source: 'https://help.wellfound.com/article/761-how-can-i-prevent-a-current-employer-from-seeing-that-i-am-looking-for-a-new-job' },
  github: { says: 'Everyone can see this, your company too.', source: null },
};
const IN_INDIA = ['naukri', 'instahyre'];
/** Read on 28 December 2026. Their help for recruiters calls it resume freshness: the day somebody was last active on the site. */
export const NAUKRI_ACTIVE = { says: 'Recruiters on Naukri can search by how recently you were active there, so open your profile now and then.', source: 'https://recruiterfaq.naukri.com/2016/12/29/what-is-resume-freshness', open: 'https://www.naukri.com/mnjuser/profile' };
const inIndia = (root) => wherePerson(root).country.toLowerCase() === 'india';
/** The last day they pasted a text into Naukri. Null when I know of no profile there. */
export const naukriSince = (root = getCallbackRoot()) => (inIndia(root) && Object.entries(loadProfiles(root)?.copied ?? {}).filter(([key]) => key.startsWith('naukri.')).map(([, { on }]) => on).sort().at(-1)) || null;

/** Every text with its place, its limit and whether what they pasted is still right. Null before the first writing. */
export function profileSites(root = getCallbackRoot()) {
  const profiles = loadProfiles(root);
  if (!profiles) return null;
  const { texts, copied, cv } = profiles;
  const history = [cv.candidate.name, pageText(cv)].join('\n');
  const doubts = (words) => toSettle(words.replace(BULLET, ''), { own: history, root });
  const field = (key, name, words, limits = {}, note = null) => {
    const was = copied[key];
    return { key, name, text: words, note, count: words.length, doubts: doubts(words), ...limits, state: !was ? 'new' : was.text === words ? 'copied' : 'changed', on: was?.on ?? null };
  };
  const skills = (site, note) => field(`${site}.skills`, 'Skills', texts.skills.slice(0, SKILLS[site]).join(', '), {}, note);
  const jobs = (site, part, most) => texts.jobs.map((entry) => field(`${site}.${entry.job}`, entry.job, entry[part], most));
  const sites = [
    { id: 'linkedin', name: 'LinkedIn', open: 'https://www.linkedin.com/in/me/', fields: [field('linkedin.headline', 'Headline', texts.headline, LIMITS.headline), field('linkedin.about', 'About', texts.about, LIMITS.about), ...jobs('linkedin', 'full', LIMITS.job), skills('linkedin', 'LinkedIn takes 100, one at a time. Recruiters filter on them, so start from the left.')] },
    { id: 'naukri', name: 'Naukri', open: NAUKRI_ACTIVE.open, active: NAUKRI_ACTIVE, fields: [field('naukri.headline', 'Resume headline', texts.naukri_headline, LIMITS.naukri_headline), field('naukri.summary', 'Profile summary', texts.naukri_summary, LIMITS.naukri_summary), ...jobs('naukri', 'full', {}), skills('naukri', 'I could not find how many Naukri takes, so what your jobs ask for most comes first.')] },
    { id: 'instahyre', name: 'Instahyre', open: 'https://www.instahyre.com/', fields: [skills('instahyre', 'Instahyre takes 10 and has no headline or summary. The rest comes from the CV you upload.')] },
    { id: 'wellfound', name: 'Wellfound', open: 'https://wellfound.com/', fields: [...jobs('wellfound', 'short', LIMITS.short), skills('wellfound', null)] },
    { id: 'github', name: 'GitHub', open: 'https://github.com/settings/profile', fields: [field('github.bio', 'Bio', texts.bio, LIMITS.bio), field('github.readme', 'Page on top of your profile', texts.readme, {}, 'Put it in README.md, in a public repository named after your username.')] },
  ].filter(({ id }) => inIndia(root) || !IN_INDIA.includes(id));
  const working = Boolean(jobNow(cv));
  // Through JSON, as the saved one went: a field that is not there is not a change.
  const cvNow = JSON.parse(JSON.stringify(publicCv(root)));
  const behind = Boolean(cvNow) && !same(cvNow, cv);
  return {
    at: profiles.at, checked: LIMITS_CHECKED, changes: behind ? cvChanges(cv, cvNow) : profiles.changes ?? [], behind,
    again: sites.flatMap((site) => site.fields).filter(({ state }) => state === 'changed').length,
    sites: sites.map((site) => ({ ...site, seen: working ? SEEN[site.id] : null })),
  };
}
