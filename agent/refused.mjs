/** The places whose rules keep software out: the `refused` list in sources.yml, and nowhere else. The person opens those links. I never do, whichever part of me would be the one to open it. */
import { readFileSync } from 'node:fs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { robotsAllows } from '../engine/robots-check.mjs';

export const loadSources = () => loadYaml(readFileSync(new URL('./sources.yml', import.meta.url), 'utf8'));

let sites;
/** Every address on the list and the name of its site. An `except` address is there too, as false. */
const allSites = () => (sites ??= new Map(loadSources().refused.flatMap(({ name, hosts, except = [] }) => [...hosts.map((host) => [host, name]), ...except.map((host) => [host, false])])));
const COUNTRY = /^(?:com?\.)?[a-z]{2,3}$/;

/** The name of the site when its rules keep software out, or false. The closest address on the list decides. */
export function refusesSoftware(url) {
  if (!URL.canParse(url ?? '')) return false;
  const parts = new URL(url).hostname.toLowerCase().replace(/\.$/, '').split('.');
  for (let i = 0; i < parts.length; i += 1) {
    const rest = parts.slice(i + 1).join('.');
    const name = allSites().get(`${parts[i]}.${rest}`) ?? (COUNTRY.test(rest) ? allSites().get(parts[i]) : undefined);
    if (name !== undefined) return name;
  }
  return false;
}

/** The same for a site of jobs. Notion holds pages of every kind, so a link there says nothing about a job. */
export const refusedJobSite = (url) => { const name = refusesSoftware(url); return name !== 'Notion Sites' && name; };

/** The name of the site when an entry of portals.yml points at a place whose rules keep software out, or false. */
export function refusedEntry({ name, provider, careers_url, api }, { refused } = loadSources()) {
  return refusesSoftware(careers_url) || refusesSoftware(api) || (refused.find((no) => no.name === name || (no.provider && no.provider === provider))?.name ?? false);
}

/** Whether the site's own robots.txt closes this address to everyone. One that is missing or does not answer closes nothing. */
export const closedToRobots = async (url) => (await robotsAllows(url)).code === 'robots_disallowed';

/** For `node`, ahead of an engine script that opens links: keep-out.mjs holds the script, and the browser it starts, to this list. */
export const KEEP_OUT = ['--import', new URL('./keep-out.mjs', import.meta.url).href];
