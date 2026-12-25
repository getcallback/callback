/** Ready-made searches on the job sites that refuse software. Only the person ever opens these. */
import { readProfile, wherePerson } from './person.mjs';

const TITLES = 3;
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** @returns {{ site: string, searches: { title: string, url: string }[] }[]} */
export function readySearches(root) {
  const { country, cities } = wherePerson(root);
  const titles = (readProfile(root).target_roles?.primary ?? []).map(String).slice(0, TITLES);
  const sites = [
    ['LinkedIn', (title) => `https://www.linkedin.com/jobs/search/?${new URLSearchParams({ keywords: title, ...(country && { location: country }), sortBy: 'DD' })}`],
    ['HiringCafe', (title) => `https://hiringcafe.com/classic?${new URLSearchParams({ searchState: JSON.stringify({ searchQuery: title }) })}`],
    ...(country === 'India' ? [['Naukri', (title) => `https://www.naukri.com/${slug(title)}-jobs${cities[0] ? `-in-${slug(cities[0])}` : ''}`]] : []),
  ];
  return titles.length ? sites.map(([site, link]) => ({ site, searches: titles.map((title) => ({ title, url: link(title) })) })) : [];
}
