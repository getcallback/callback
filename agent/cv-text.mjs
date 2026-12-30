/** cv.md taken apart: its sections, and the jobs under Experience. */
import { parseExperienceStart, parsePeriod } from '../engine/cv-experience-order.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { onPage, orderOf } from '../web/src/lib/cv-page/paper.mjs';
import { isDates } from '../web/src/lib/you/fields.mjs';

export { isDates };

/** A line of a list: "- ", "* ", "• " or "1. ". */
export const LISTED = /^(?:[-*•]|\d{1,2}[.)])\s+/;
/** Whether these dates have no end: "Mar 2021 - Present", "Jan'22 – till date", "Since 2021" and "2021 -". */
export const goesOn = (dates) => /\b(?:now|present|current|today|ongoing|heute|(?:till|to) date)\W*$|\d\s*[-–—]\s*$|^\W*since\b/i.test(dates ?? '');
/** Dates that go on, with the month they ended in, written the way they begin: "Mar 2021 - Oct 2026". Null when these words name no month, one still to come, or one before the job began. */
export function endedIn(dates, said, today = localToday()) {
  const end = /^(?:\d{1,2}(?:st|nd|rd|th)? )?(?:\p{L}{3,9}\.?,? |\d{1,2}[/.-])\d{4}$/u.test(said) ? parseExperienceStart(said) : null;
  const [, began, dash = '-'] = dates.replace(/^\W*since\s+/i, '').match(/^(.*\d)\s*(?:([-–—])|to\b|till\b)?\D*$/i) ?? [];
  const start = parseExperienceStart(dates);
  const months = ({ year, month }) => year * 12 + (month ?? 1);
  if (!end?.month || !began || months(end) > months(parseExperienceStart(today)) || (start && months(end) < months(start))) return null;
  return `${began} ${dash} ${new Date(Date.UTC(end.year, end.month - 1)).toLocaleDateString('en-US', { month: /\p{L}{4,}/u.test(began) ? 'long' : 'short', year: 'numeric', timeZone: 'UTC' })}`;
}
/** Without its bold and code signs. A link stays one, for the places on a page that can hold it. */
export const withLink = (words) => words.replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\((?!https?:)[^)]*\)/g, '$1').replace(/\\([*_`#[\]()~|+.!-])/g, '$1').trim();
export const plain = (words) => withLink(words.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'));

/** The lines of a part. One that goes on below its sign, as many editors break it, is one line here, as it is under Your work. */
const linesOf = (part) => part.split('\n').slice(1).reduce((all, line, i, raw) => {
  const words = line.trim();
  const goesOn = /^\s/.test(line) && raw[i - 1]?.trim() && LISTED.test(all.at(-1) ?? '') && !LISTED.test(words) && !/^(?:<!--|```|\||#)/.test(words);
  return !words ? all : goesOn ? all.with(-1, `${all.at(-1)} ${words}`) : [...all, words];
}, []);
/** Two parts with one name are one here. What they put inside a remark is out of use, and no page may bring it back. */
export const partsOf = (cv) => cv.split(/<!--[\s\S]*?-->/).join('').split(/^## /m).slice(1).reduce((parts, part) => { const name = part.split('\n')[0].trim(); return { ...parts, [name]: [...(parts[name] ?? []), ...linesOf(part)] }; }, {});
/** Whether these dates, under a second name in bold, are those of a title they had before or after this one. A project is done while the job runs, so its dates lie inside. */
function apart(dates, job) {
  const [one, other] = [parsePeriod(dates), parsePeriod(job)].map((period) => period && [period.start, period.end].map(({ year, month }, end) => year * 12 + (month ?? (end ? 12 : 1))));
  return Boolean(one && other) && (one[0] < other[0] || one[0] >= other[1]);
}
export function jobsOf(cv) {
  const parts = partsOf(cv);
  const experience = [];
  const lines = parts[Object.keys(parts).find((name) => /experience|employment/i.test(name))] ?? [];
  for (const [i, line] of lines.entries()) {
    const job = experience.at(-1);
    if (line.startsWith('### ')) {
      const [company, location = ''] = line.slice(4).split(/ (?:--|\u2014) /);
      experience.push({ company: plain(company), role: '', location, dates: '', context: '', bullets: [] });
    } else if (!job) continue;
    else if (LISTED.test(line)) job.bullets.push(plain(line.replace(LISTED, '')));
    else if (!job.role && line.startsWith('**')) job.role = plain(line);
    else if (/^\*\*[^*]+\*\*$/.test(line) && isDates(lines[i + 1] ?? '') && apart(plain(lines[i + 1]), job.dates)) experience.push({ ...job, role: plain(line), dates: '', bullets: [] });
    else if (!job.dates && isDates(line)) job.dates = plain(line);
  }
  return experience;
}

/** cv.md with these dates under one job, in the place `jobsOf` reads them from. `was`: the ones they replace. Empty dates take those away. */
export function datedJob(cv, { company, role }, dates, was = '') {
  let at = null;
  const lines = cv.split('\n');
  /** Another job with that title at that company can have its own dates, and keeps them. */
  const hasDates = (from) => { const next = lines.findIndex((line, i) => i > from && line.startsWith('#')); return lines.slice(from + 1, next < 0 ? undefined : next).some((line) => isDates(line.trim()) && !LISTED.test(line.trim())); };
  return lines.flatMap((line, i) => {
    if (line.startsWith('#')) at = line.startsWith('### ') && plain(line.slice(4).split(/ (?:--|\u2014) /)[0]) === company ? 'job' : null;
    else if (at && line.startsWith('**')) at = plain(line) === role ? 'role' : 'job';
    else if (at === 'role' && was && plain(line) === was) return dates ? [dates] : [];
    return at === 'role' && !was && plain(line) === role && !hasDates(i) ? [line, dates] : [line];
  }).join('\n');
}

/** The words on a finished page, in reading order. */
export function pageText(cv) {
  if (!cv) return '';
  const facts = ({ title, org, year, description }) => [title, org, year, description].filter(Boolean).join(', ');
  const LINES = {
    experience: (job) => [[job.role, job.company, job.dates].filter(Boolean).join(', '), job.context, ...job.bullets.map((bullet) => `- ${bullet}`)],
    projects: (project) => [[`${project.name}${project.badge ? ` (${project.badge})` : ''}`, project.description].filter(Boolean).join(': '), ...(project.bullets ?? []).map((bullet) => `- ${bullet}`)],
    education: facts, certifications: facts, awards: ({ title, org }) => facts({ title, org }),
    skills: (skill) => [skill.category, skill.items].filter(Boolean).join(': '),
  };
  const lines = [cv.candidate.title, cv.candidate.location, cv.candidate.permit, onPage(cv, 'summary') && cv.summary, ...orderOf(cv).filter((key) => onPage(cv, key)).flatMap((key) => {
    const own = cv.more?.find(({ id }) => id === key);
    return own ? [own.name, ...own.lines.map((line) => `- ${line}`)] : cv[key].flatMap(LINES[key]);
  })];
  return lines.filter(Boolean).join('\n').replace(/\*\*/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
}
