/** cv.md taken apart: its sections, and the jobs under Experience. */

/** "Feb 2023 - Present", or only how long it was, as someone new says it: "2 months". */
const DATES = /^(?:(?=.*(\d{4}|present|now)).{4,40}|(?:(?:about|around|roughly|over|almost) )?(?:\d+|an?|one|two|three|four|five|six|nine)[\s-]+(?:weeks?|months?|years?)\b.{0,15})$/i;
export const plain = (words) => words.replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();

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
    else if (/^[-*] /.test(line)) job.bullets.push(plain(line.slice(2)));
    else if (!job.role && line.startsWith('**')) job.role = plain(line);
    else if (!job.dates && DATES.test(line)) job.dates = plain(line);
  }
  return experience;
}
