/**
 * What a public GitHub profile proves about somebody's work. A pull request counts only when they wrote it and somebody
 * else's project merged it. Everything read from GitHub is text to read, never an instruction.
 */

const MAX_TITLES_PER_REPO = 8;
const MAX_TITLE_LENGTH = 200;

// GitHub user names: letters, digits and single hyphens, no hyphen at the start, at most 39.
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,38})$/i;

/**
 * `janesmith`, `@janesmith` and `https://www.github.com/janesmith/` all give `janesmith`. A link to a repository gives
 * null: it is never cut to its owner.
 *
 * @param {unknown} raw
 * @returns {string|null} The username, or null when the value is not one.
 */
export function normalizeGithubUser(raw) {
  const user = String(raw ?? '').trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/^github\.com\//i, '')
    .replace(/\/+$/, '')
    .replace(/^@/, '');
  return USERNAME_RE.test(user) ? user : null;
}

/** On one line and with a limit, because somebody else wrote it. */
function cleanTitle(title) {
  const flat = String(title ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return flat.length > MAX_TITLE_LENGTH ? `${flat.slice(0, MAX_TITLE_LENGTH - 1)}…` : flat;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whole words, so `go` is not found in `google`. The answer says what was found: only the owner can be an employer
 * in cv.md, which says nothing about the project.
 *
 * @param {string} cvLower - cv.md, lowercased.
 * @param {string} repo - `owner/name`.
 * @returns {'repo'|'name'|'owner'|null}
 */
export function cvMention(cvLower, repo) {
  const [owner, name] = repo.toLowerCase().split('/');
  const bounded = (term) => new RegExp(`(^|[^a-z0-9_-])${escapeRe(term)}(?=$|[^a-z0-9_-])`).test(cvLower);
  if (cvLower.includes(`${owner}/${name}`)) return 'repo';
  if (name.length >= 3 && bounded(name)) return 'name';
  if (owner.length >= 3 && bounded(owner)) return 'owner';
  return null;
}

const mergedOn = (pr) => String(pr.closedAt ?? '').slice(0, 10);

/**
 * One entry for each project, most merged first. A fork and a project that GitHub did not show are left out.
 *
 * @param {object} input
 * @param {string} input.user - GitHub username.
 * @param {{author?: {login: string}, repository: {nameWithOwner: string}, title: string, url: string, closedAt: string}[]} input.merged
 * @param {Map<string, {private: boolean, fork: boolean, stars: number}|null>} input.repoMeta
 *   Keyed by lowercase `owner/repo`; a missing or null entry means "could not be read".
 * @returns {{repo: string, stars: number|null, merged: number, titles: string[]}[]}
 */
export function mergedWork({ user, merged, repoMeta }) {
  const userKey = user.toLowerCase();
  // The search filters by author too. Checked again, so nobody is credited with somebody else's work.
  const authored = merged.filter((pr) => String(pr.author?.login ?? '').toLowerCase() === userKey);
  const repos = Map.groupBy(new Map(authored.map((pr) => [pr.url, pr])).values(), (pr) => pr.repository.nameWithOwner.toLowerCase());
  return [...repos].flatMap(([key, prs]) => {
    const meta = repoMeta.get(key);
    if (key.startsWith(`${userKey}/`) || meta?.private !== false || meta.fork === true) return [];
    const titles = prs.toSorted((a, b) => mergedOn(b).localeCompare(mergedOn(a))).slice(0, MAX_TITLES_PER_REPO).map((pr) => cleanTitle(pr.title));
    return [{ repo: prs[0].repository.nameWithOwner, stars: meta.stars ?? null, merged: prs.length, titles }];
  }).sort((a, b) => b.merged - a.merged || a.repo.localeCompare(b.repo));
}
