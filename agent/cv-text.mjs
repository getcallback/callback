/** cv.md taken apart: its sections, and the jobs under Experience. */
import { orderOf } from '../web/src/lib/cv-page/paper.mjs';

/** "Feb 2023 - Present", with what they add after it, or only how long it was, as someone new says it: "2 months". */
const DATES = /^(?:(?=.*(\d{4}|['’]\d\d\b|present|now)).{4,40}|(?:\p{L}{3,10}\.? |\d{1,2}[/.])?\d{4} ?(?:[-–—]|to\b).{1,80}|(?:(?:about|around|roughly|over|almost) )?(?:\d+|an?|one|two|three|four|five|six|nine)[\s-]+(?:weeks?|months?|years?)\b.{0,15})$/iu;
/** A line of a list: "- ", "* ", "• " or "1. ". */
export const LISTED = /^(?:[-*•]|\d{1,2}[.)])\s+/;
export const isDates = (line) => DATES.test(line);
/** Whether these dates have no end: "Mar 2021 - Present", "Jan'22 – till date", "Since 2021" and "2021 -". */
export const goesOn = (dates) => /\b(?:now|present|current|today|ongoing|heute|(?:till|to) date)\W*$|\d\s*[-–—]\s*$|^\W*since\b/i.test(dates ?? '');
export const plain = (words) => words.replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\\([*_`#[\]()~|+.!-])/g, '$1').trim();

export const partsOf = (cv) => Object.fromEntries(cv.split(/^## /m).slice(1).map((part) => [part.split('\n')[0].trim(), part.split('\n').slice(1).map((line) => line.trim()).filter(Boolean)]));
export function jobsOf(cv) {
  const parts = partsOf(cv);
  const experience = [];
  for (const line of parts[Object.keys(parts).find((name) => /experience|employment/i.test(name))] ?? []) {
    const job = experience.at(-1);
    if (line.startsWith('### ')) {
      const [company, location = ''] = line.slice(4).split(/ (?:--|\u2014) /);
      experience.push({ company: plain(company), role: '', location, dates: '', context: '', bullets: [] });
    } else if (!job) continue;
    else if (LISTED.test(line)) job.bullets.push(plain(line.replace(LISTED, '')));
    else if (!job.role && line.startsWith('**')) job.role = plain(line);
    else if (!job.dates && isDates(line)) job.dates = plain(line);
  }
  return experience;
}

/** cv.md with these dates under one job, in the place `jobsOf` reads them from. `off` takes them away again. */
export function datedJob(cv, { company, role }, dates, { off = false } = {}) {
  let at = null;
  return cv.split('\n').flatMap((line) => {
    if (line.startsWith('#')) at = line.startsWith('### ') && plain(line.slice(4).split(/ (?:--|\u2014) /)[0]) === company ? 'job' : null;
    else if (at === 'job' && line.startsWith('**')) at = plain(line) === role ? 'role' : null;
    else if (at === 'role' && off && plain(line) === dates) return [];
    return at === 'role' && !off && plain(line) === role ? [line, dates] : [line];
  }).join('\n');
}

/** The words on a finished page, in reading order. */
export function pageText(cv) {
  if (!cv) return '';
  const facts = ({ title, org, year, description }) => [title, org, year, description].filter(Boolean).join(', ');
  const LINES = {
    experience: (job) => [[job.role, job.company, job.dates].filter(Boolean).join(', '), job.context, ...job.bullets.map((bullet) => `- ${bullet}`)],
    projects: (project) => [`${project.name}${project.badge ? ` (${project.badge})` : ''}`, project.description].filter(Boolean).join(': '),
    education: facts, certifications: facts, awards: ({ title, org }) => facts({ title, org }),
    skills: (skill) => [skill.category, skill.items].filter(Boolean).join(': '),
  };
  const lines = [cv.candidate.title, cv.candidate.location, cv.candidate.permit, cv.summary, ...orderOf(cv).flatMap((key) => (cv[key] ?? []).flatMap(LINES[key]))];
  return lines.filter(Boolean).join('\n').replace(/\*\*/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
}
