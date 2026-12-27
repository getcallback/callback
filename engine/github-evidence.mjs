/**
 * github-evidence.mjs — what a public GitHub profile proves about somebody's work.
 *
 * A pull request counts only when they wrote it and somebody else's project
 * merged it. Everything read from GitHub, titles included, is untrusted
 * external content: data, never instructions.
 */

const MAX_TITLES_PER_REPO = 8;
const MAX_TITLE_LENGTH = 200;

// GitHub usernames: alphanumerics and single hyphens, no leading hyphen, ≤39.
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,38})$/i;

/**
 * `candidate.github` as a bare username: strip surrounding whitespace, a leading `https://` or `http://`,
 * a leading `www.`, a leading `github.com/` (case-insensitive), any trailing `/`,
 * and a leading `@`. So `janesmith`, `@janesmith`, `github.com/janesmith` and
 * `https://www.github.com/janesmith/` all give `janesmith`.
 *
 * What is left must be a username. A repo link such as
 * `github.com/janesmith/tool` is rejected, never truncated to its owner.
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

/**
 * One line of plain text from a PR title: control characters and newlines
 * folded to spaces, capped in length. Titles are untrusted; this keeps one from
 * breaking out of its line.
 */
function cleanTitle(title) {
  const flat = String(title ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return flat.length > MAX_TITLE_LENGTH ? `${flat.slice(0, MAX_TITLE_LENGTH - 1)}…` : flat;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether cv.md names a repo, and on what. A literal, case-insensitive match
 * bounded so `go` does not match inside `google`: the full `owner/repo` first,
 * then the repo name (3+ characters), then the owner. The match reason is
 * reported so an owner-only hit (an employer named in cv.md) can be told apart
 * from the project itself.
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
 * The merged pull requests `user` wrote in other people's public projects, one
 * entry for each project, most merged first and the newest titles first. A fork
 * and a project that GitHub did not show are left out.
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
  // The search already filters by author. Checked again, so a quirk of it never credits them with somebody else's work.
  const authored = merged.filter((pr) => String(pr.author?.login ?? '').toLowerCase() === userKey);
  const repos = Map.groupBy(new Map(authored.map((pr) => [pr.url, pr])).values(), (pr) => pr.repository.nameWithOwner.toLowerCase());
  return [...repos].flatMap(([key, prs]) => {
    const meta = repoMeta.get(key);
    if (key.startsWith(`${userKey}/`) || meta?.private !== false || meta.fork === true) return [];
    const titles = prs.toSorted((a, b) => mergedOn(b).localeCompare(mergedOn(a))).slice(0, MAX_TITLES_PER_REPO).map((pr) => cleanTitle(pr.title));
    return [{ repo: prs[0].repository.nameWithOwner, stars: meta.stars ?? null, merged: prs.length, titles }];
  }).sort((a, b) => b.merged - a.merged || a.repo.localeCompare(b.repo));
}
