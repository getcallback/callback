/**
 * Work they did and never wrote down: their repositories on GitHub, private ones too, and the repositories and documents in a folder they name. First I only list what is there, and they tick what I may read.
 * Of a repository Claude gets its notes, the names of its files and packages, and what they wrote with each change, never their code. I never open a file that can hold a key. What I would add waits in data/found.json for their yes.
 */
import { closeSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cvMention, normalizeGithubUser } from '../engine/github-evidence.mjs';
import { MAC, WIN, withFolders } from '../engine/lib/computer.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { isNestedCheckout, walkTree } from '../engine/lib/walk-tree.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { DEFAULT_USER_AGENT } from '../engine/user-agent.mjs';
import { fileText } from '../web/src/lib/cv/file-text.mjs';
import { contactFrom } from '../web/src/lib/you/start.mjs';
import { claudeFolders } from './account.mjs';
import { askClaude, claudeIsAway, inParallel } from './claude.mjs';
import { run } from './evaluate.mjs';
import { ENTRY, readGaps, rolesOf, wrongEntries } from './grow.mjs';
import { addFound, loadFound } from './found.mjs';
import { flat, inventedNumber, nameIn } from './grounding.mjs';
import { readText } from './kits.mjs';
import { get } from './logos.mjs';
import { list, shape } from './schema.mjs';
import { STORY, storyProblems } from './story.mjs';
import { askInTalk, KINDS as ASKS } from './talk.mjs';
import { bare, inside, MADE, NOT_THEIRS, pageWords, placeOf, PROJECT, SECRET } from './test-check.mjs';
import { everythingTold, theirWords } from './told.mjs';
import { addWork, isWork, listWork, reasonFor, startWorker } from './work.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'find-work.md');
const SUBJECT = 'your work';
/** What I read at once. More than this and nobody goes through what comes of it. */
export const AT_ONCE = 40;
const history = (root) => readText(path.join(root, 'cv.md'));

/** GitHub's own program, which holds their sign-in. I never see it. */
const callGh = async (args) => (await run('gh', args, { env: withFolders(process.env, [], [...claudeFolders(), ...(WIN ? [path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'GitHub CLI')] : [])]), timeout: 20_000, maxBuffer: 30e6, windowsHide: true })).stdout;
/** The same answers for a public repository, from GitHub's public pages, when nobody is signed in to that program. */
const publicly = (login) => async ([, ...args]) => {
  const address = args.find((one) => !one.startsWith('-'));
  if (address === 'user') return JSON.stringify({ login });
  const res = await fetch(`https://api.github.com/${address}`, { headers: { Accept: args.includes('-H') ? args[args.indexOf('-H') + 1].replace('Accept: ', '') : 'application/vnd.github+json', 'User-Agent': DEFAULT_USER_AGENT }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`GitHub: ${res.status}`);
  return `${args.includes('-i') ? `link: ${res.headers.get('link')}\n\n` : ''}${await res.text()}`;
};
const signedOut = ({ code }) => code === 'ENOENT' || code === 4; // the program is not here, or nobody is signed in to it
const MINE = 'query { viewer { login topRepositories(first: 100, since: "2008-01-01T00:00:00Z", orderBy: { field: PUSHED_AT, direction: DESC }) { nodes { nameWithOwner isPrivate isFork description pushedAt } } } }';
const says = (reply) => { try { return JSON.parse(reply).data?.viewer ?? null; } catch { return null; } };

/** How many changes in a repository are by `who`, or by anybody. GitHub says it in the address of the last page. */
async function changesOn(gh, name, who = '') {
  const page = await gh(['api', '-i', `repos/${name}/commits?${who && `author=${who}&`}per_page=1`]).catch(() => ''); // an empty one, or one their employer keeps from other programs
  return Number(page.match(/[?&]page=(\d+)>; rel="last"/)?.[1] ?? (page.includes('"sha"') ? 1 : 0));
}

const onCv = (cv, name) => /^(?:repo|name)$/.test(cvMention(cv.toLowerCase(), name) ?? '');

/**
 * The repositories they changed themselves, private ones too, most changes first. Null when GitHub's program is not here or nobody is signed in to it.
 * shortcut: the 100 they touched last, page further when somebody has more that are worth a line.
 */
export async function onGithub(root = getCallbackRoot(), { gh = callGh } = {}) {
  let viewer;
  try {
    viewer = says(await gh(['api', 'graphql', '-f', `query=${MINE}`]));
  } catch (err) {
    if (signedOut(err)) return null;
    viewer = says(err.stdout); // one organisation that says no does not hide the others
  }
  if (!viewer) throw new Error('GitHub is not answering properly right now. Try again later.');
  const { login, topRepositories: { nodes } } = viewer;
  const [cv, read] = [history(root), readBefore(root)];
  const repos = [];
  await inParallel(nodes.filter((one) => one && !one.isFork), 8, async ({ nameWithOwner: name, isPrivate, description, pushedAt }) => {
    const mine = await changesOn(gh, name, login);
    const id = `github:${name}`;
    if (mine) repos.push({ id, name: name.split('/')[1], owner: name.split('/')[0], own: name.startsWith(`${login}/`), private: isPrivate, mine, last: pushedAt?.slice(0, 10) ?? null, about: description, onCv: onCv(cv, name), read: read.has(id) });
  });
  return { login, repos: repos.sort((a, b) => b.mine - a.mine) };
}

const git = async (folder, ...args) => (await run('git', ['-C', folder, '--no-pager', '-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', ...args], { timeout: 20_000, maxBuffer: 30e6, windowsHide: true })).stdout.trim();
const setting = (folder, name) => git(folder, 'config', name).catch(() => '');
/** Who they are in a repository on this computer: the name and the address git has, and the ones on their CV. */
async function themIn(folder, cv) {
  const { full_name: name, email } = contactFrom(cv);
  const all = [await setting(folder, 'user.email'), await setting(folder, 'user.name'), email, name].filter(Boolean);
  return ['--fixed-strings', ...new Set(all.map((one) => `--author=${one}`))];
}
const homeOf = async (folder) => (await setting(folder, 'remote.origin.url')).match(/[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/)?.slice(1) ?? [null, null];

const DOCUMENT = /\.(?:pdf|docx|md|txt|tex|rst)$/i;
const NO_WORK = /^(?:licen[cs]e|copying|requirements|cmakelists|robots|changelog|contributing|code_of_conduct)\b/i;
/** What the name of a document says that work of theirs is in it. */
const WORK = /paper|thesis|dissertation|report|r[eé]sum[eé]|\bcv\b|certificat|diploma|degree|transcript|case.?stud|research|design|portfolio|project|review|apprais|publication|award|talk|poster|experiment|abstract|manuscript|achievement/i;
const DEEP = 6;
/** Entries I look at before I stop, so that a folder of a million files does not hold them up. */
const MOST_SEEN = 40_000;
const MOST_PAPERS = 60;
const BIG = 10e6;

/** The repositories and the documents in a folder on this computer. Only names, sizes and dates: I open nothing in it yet. */
export async function inFolder(given, root = getCallbackRoot()) {
  const place = placeOf(bare(given));
  const [cv, mine, read] = [history(root), realpathSync(root), readBefore(root)];
  const paper = (file) => { const { size, mtime } = statSync(file); return size && size < BIG ? [{ id: `paper:${file}`, name: path.basename(file), last: localToday(mtime), read: read.has(`paper:${file}`), work: WORK.test(path.basename(file)) }] : []; };
  if (!statSync(place).isDirectory()) return { where: place, repos: [], papers: DOCUMENT.test(place) && !SECRET.test(place) ? paper(place) : [], shut: [], more: false };
  if (place === path.parse(place).root || inside(place, realpathSync(homedir()))) throw new Error('That is everything on this computer. Give me only the folder your work is in.');
  if (inside(mine, place) || place.split(path.sep).some((part) => part.startsWith('.'))) throw new Error('Your work is not in that folder. Give me another one.');
  const [found, shut] = [isNestedCheckout(place) ? [place] : [], []];
  let seen = 0;
  /** A folder that this computer keeps closed is left out, and said. */
  const opens = (folder) => { try { readdirSync(folder); return true; } catch { shut.push(folder); return false; } };
  if (!found.length && !opens(place)) throw new Error(`This computer does not let me look into ${path.basename(place)}.${MAC ? ' When it asks, press Allow. If it does not ask, open System Settings, Privacy & Security, Files & Folders, and allow it for node.' : ''}`);
  const files = found.length ? [] : walkTree(place, {
    skip: (entry, dir, depth) => {
      seen += 1;
      if (seen > MOST_SEEN || NOT_THEIRS.test(entry.name) || /\.(?:app|bundle|framework|photoslibrary)$|^Library$/.test(entry.name)) return true;
      if (!entry.isDirectory()) return !DOCUMENT.test(entry.name) || NO_WORK.test(entry.name) || SECRET.test(entry.name);
      const at = path.join(dir, entry.name);
      if (at === mine) return true;
      if (isNestedCheckout(at)) found.push(at);
      return isNestedCheckout(at) || depth >= DEEP || !opens(at);
    },
  });
  const user = normalizeGithubUser(contactFrom(cv).github);
  const repos = [];
  await inParallel(found, 8, async (folder) => {
    const [[owner, name], who] = await Promise.all([homeOf(folder), themIn(folder, cv)]);
    const [count, last] = await Promise.all([git(folder, 'rev-list', '--count', ...who, 'HEAD').catch(() => 0), git(folder, 'log', '-1', '--format=%as').catch(() => '')]);
    repos.push({ id: `repo:${folder}`, name: name ?? path.basename(folder), owner, own: !owner || owner.toLowerCase() === user?.toLowerCase(), private: null, mine: Number(count), last: last || null, about: null, onCv: onCv(cv, `${owner ?? user ?? 'them'}/${name ?? path.basename(folder)}`), read: read.has(`repo:${folder}`) });
  });
  const papers = files.flatMap(paper).sort((a, b) => b.work - a.work || b.last.localeCompare(a.last));
  return { where: place, repos: repos.sort((a, b) => b.mine - a.mine), papers: papers.slice(0, MOST_PAPERS), shut, more: seen > MOST_SEEN || papers.length > MOST_PAPERS };
}

/** Folders where people keep their work, as far as this computer has them. Nothing in them is looked at. */
export const usualFolders = (home = homedir()) => ['Projects', 'Developer', 'code', 'Code', 'src', 'dev', 'work', 'repos', 'github', 'GitHub', 'Documents', path.join('Documents', 'GitHub')]
  .map((name) => path.join(home, name)).filter((folder, i, all) => { try { const real = realpathSync(folder); return statSync(folder).isDirectory() && all.findIndex((other) => { try { return realpathSync(other) === real; } catch { return false; } }) === i; } catch { return false; } }).slice(0, 4);

const NOTES = /(?:^|\/)(?:readme|design|architecture|decisions?|overview|summary|results?|evaluations?|experiments?|case.?stud(?:y|ies)|report)[^/]*\.(?:md|rst|txt)$/i;
const PACKAGES = /(?:^|\/)(?:package\.json|pyproject\.toml|requirements[^/]*\.txt|go\.mod|cargo\.toml)$/i;
const [README, NOTE, PAPER_LENGTH] = [4_500, 2_000, 12_000];
const cut = (words, most) => (words.length > most ? `${words.slice(0, most)}\n(cut here)` : words);

const KEYS = /\b(?:gh[opsur]_\w{20,}|github_pat_\w{20,}|sk-[\w-]{16,}|xox[abprs]-[\w-]{10,}|A(?:KIA|SIA)[A-Z0-9]{16}|AIza[\w-]{30,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,})|-----BEGIN[\s\S]*?(?:-----END[^\n]*|$)|(?<=(?:password|passwd|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?)[^\s"'<{$]{6,}|(?<=:\/\/[^\s/:@]+:)[^\s@/]+(?=@)/gi;
/** Without anything that looks like a key or a password. */
export const withoutKeys = (words) => words.replace(KEYS, '(a key, left out)');

const packagesIn = (name, words) => {
  if (name.endsWith('package.json')) { try { const { dependencies = {}, devDependencies = {} } = JSON.parse(words); return Object.keys({ ...dependencies, ...devDependencies }); } catch { return []; } }
  return words.split('\n').flatMap((line) => line.match(/^\s*(?:"|require\s+)?([A-Za-z][\w./-]+)(?=["\s]*(?:[<>=~!^[,;"]|v?\d|$))/)?.[1] ?? []).filter((one) => !/^(?:name|version|description|module|go|edition|readme|require|requires-python|license|authors)$/.test(one));
};

const EMPTY = /^(?:merge (?:pull|branch|remote)|wip\b|bump |update readme|initial commit|fix(?:es|ed)?\.?$|lint|format)/i;
/** What they wrote with their changes, from the first to the last, without the ones that say nothing. */
export function saidWith(commits, most = 60) {
  const told = [...new Map(commits.map(({ on, words }) => [words.trim(), on])).entries()].filter(([words]) => words.length > 12 && !EMPTY.test(words)).map(([words, on]) => `- ${on.slice(0, 7)}: ${words.slice(0, 160)}`).sort((a, b) => a.localeCompare(b));
  return told.filter((_, i) => told.length <= most || Math.floor((i * most) / told.length) !== Math.floor(((i - 1) * most) / told.length));
}

/** A repository on this computer. */
async function onDisk(folder, cv) {
  const who = await themIn(folder, cv);
  const [[owner, name], names, all, log] = await Promise.all([homeOf(folder), git(folder, 'ls-files'), git(folder, 'rev-list', '--count', 'HEAD'), git(folder, 'log', ...who, '--no-merges', '-n', '2000', '--format=%as%x09%s')]);
  const user = normalizeGithubUser(contactFrom(cv).github);
  // A link in it can lead anywhere on this computer, so only what really is in the folder is opened.
  const open = (file) => { const at = path.join(folder, file); return inside(realpathSync(folder), realpathSync(at)) ? startOf(at) : ''; };
  return { name: name ?? path.basename(folder), owner, own: !owner || owner.toLowerCase() === user?.toLowerCase(), private: null, about: null, names: names.split('\n'), all: Number(all), open, commits: log.split('\n').filter(Boolean).map((line) => ({ on: line.slice(0, 10), words: line.slice(11) })) };
}
function startOf(file) {
  const [handle, part] = [openSync(file), Buffer.alloc(60_000)];
  try { return part.subarray(0, readSync(handle, part, 0, part.length, 0)).toString('utf8'); } finally { closeSync(handle); }
}

/** A repository on GitHub, through their own sign-in. */
async function onSite(name, gh) {
  const ask = async (address, ...more) => JSON.parse(await gh(['api', address, ...more]));
  const raw = (address) => gh(['api', address, '-H', 'Accept: application/vnd.github.raw+json']).catch(() => '');
  const [{ login }, repo] = await Promise.all([ask('user'), ask(`repos/${name}`)]).catch((err) => { throw new Error('GitHub does not let me open it. Its owner may keep it from other programs, or it is private and GitHub’s own program is not signed in on this computer.', { cause: err }); });
  const [tree, mine, all] = await Promise.all([ask(`repos/${name}/git/trees/HEAD?recursive=1`).catch(() => ({ tree: [] })), changesOn(gh, name, login), changesOn(gh, name)]);
  const pages = [...new Set([1, Math.ceil(mine / 200), Math.ceil(mine / 100)])].filter(Boolean); // the newest, the middle and the first
  const commits = (await Promise.all(pages.map((page) => ask(`repos/${name}/commits?author=${login}&per_page=100&page=${page}`).catch(() => [])))).flat();
  return {
    name: repo.name, owner: repo.owner.login, own: repo.owner.login === login, private: repo.private, about: [repo.description, repo.language, repo.topics?.join(', '), repo.stargazers_count > 1 && `${repo.stargazers_count} stars`, !repo.private && repo.html_url].filter(Boolean).join('\n'),
    names: tree.tree.filter(({ type, mode }) => type === 'blob' && mode !== '120000').map((one) => one.path), all, mine, open: (file) => raw(`repos/${name}/contents/${file.split('/').map(encodeURIComponent).join('/')}`),
    commits: commits.map(({ commit }) => ({ on: commit.author.date.slice(0, 10), words: commit.message.split('\n')[0] })),
  };
}

/** What Claude is told about one repository. */
async function describe(repo) {
  const names = repo.names.filter((name) => name && !NOT_THEIRS.test(name) && !MADE.test(name) && !SECRET.test(name)).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  const notes = names.filter((name) => NOTES.test(name)).slice(0, 3);
  const packages = names.filter((name) => PACKAGES.test(name)).slice(0, 3);
  const [read, used] = await Promise.all([Promise.all(notes.map(async (name) => [name, await repo.open(name)])), Promise.all(packages.map(async (name) => packagesIn(name, await repo.open(name))))]);
  const days = repo.commits.map(({ on }) => on).sort();
  return withoutKeys([
    `Whose it is: ${repo.own ? 'their own' : `${repo.owner}, not their own`}${repo.private ? ', private' : ''}`, repo.about,
    `Changes by them: ${repo.mine ?? repo.commits.length} of ${repo.all}${days.length ? `, from ${days[0]} to ${days.at(-1)}` : ''}`,
    used.flat().length > 0 && `Packages it uses: ${[...new Set(used.flat())].slice(0, 60).join(', ')}`,
    `Files (${names.length}): ${names.slice(0, 90).join(', ')}${names.length > 90 ? ' and more' : ''}`,
    ...read.filter(([, words]) => words.trim()).map(([name, words]) => `From ${name}:\n${cut(words.trim(), /readme/i.test(name) ? README : NOTE)}`),
    repo.commits.length > 0 && `What they wrote with their changes:\n${saidWith(repo.commits).join('\n')}`,
  ].filter(Boolean).join('\n'));
}

async function readOne(id, root, gh) {
  const [, kind, where] = id.match(/^(github|repo|paper):(.+)$/s) ?? [];
  if (kind === 'paper') {
    const file = placeOf(where);
    if (!DOCUMENT.test(file) || SECRET.test(file) || statSync(file).size > BIG) throw new Error('I cannot read a file like this.');
    return { id, name: path.basename(file), words: withoutKeys(cut((await fileText(readFileSync(file), file)).trim(), PAPER_LENGTH)) };
  }
  const repo = kind === 'repo' ? await onDisk(placeOf(where), history(root)) : await onSite(where, gh).catch((err) => {
    if (!signedOut(err.cause)) throw err;
    return onSite(where, publicly(normalizeGithubUser(contactFrom(history(root)).github) ?? where.split('/')[0]));
  });
  return { id, name: repo.name, secret: !repo.own && repo.private !== false, words: await describe(repo) };
}

/** How many of their projects I look at when they only gave their address. Without a sign-in GitHub answers sixty times in an hour, and one project takes about twelve. */
const AT_FIRST = 3;
/** What anybody can see of theirs on GitHub: the projects that others liked most and the newest, as Claude is told of them. "" when there are none. */
export async function publicWork(login, gh = publicly(login)) {
  const theirs = [];
  // shortcut: the 500 newest, because each page is one of the sixty. Their own can stand behind a hundred copies of other people's.
  for (let page = 1, all = Array(100); page <= 5 && all.length === 100 && theirs.length < AT_FIRST; page += 1) {
    all = JSON.parse(await gh(['api', `users/${login}/repos?sort=pushed&per_page=100&page=${page}`]));
    theirs.push(...all.filter(({ fork, archived, size }) => !fork && !archived && size));
  }
  const best = theirs.sort((a, b) => b.stargazers_count - a.stargazers_count || String(b.pushed_at).localeCompare(String(a.pushed_at))).slice(0, AT_FIRST);
  const read = await Promise.allSettled(best.map(async ({ full_name: name }) => { const repo = await onSite(name, gh); return `## ${repo.name}\n${await describe(repo)}`; }));
  const open = read.flatMap(({ value }) => value ?? []);
  if (best.length && !open.length) throw read[0].reason; // one that does not open is no reason to lose the others
  return open.join('\n\n');
}

const LINK = /https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]']/gi;
const LINKS = 3;
/** Longer than this is a document they pasted, and its links are not what they are giving me. */
const A_NOTE = 1_500;
/** What they typed, with what stands behind the links in it. `shut`: the ones I could not open. */
export async function withLinks(typed, root = getCallbackRoot(), { gh = callGh, open = get } = {}) {
  const [shut, read] = [[], []];
  for (const link of typed.length > A_NOTE ? [] : [...new Set(typed.match(LINK))].slice(0, LINKS)) {
    try {
      const [, owner, name] = link.match(PROJECT) ?? [];
      if (name) { read.push(`From ${link}:\n${(await readOne(`github:${owner}/${name}`, root, gh)).words}`); continue; }
      const { bytes } = await open(link, BIG);
      const words = (bytes.subarray(0, 5).toString() === '%PDF-' ? await fileText(bytes, 'paper.pdf') : pageWords(bytes.toString('utf8'))).trim();
      if (!words) throw new Error('There is no text on it.');
      read.push(`From ${link}:\n${withoutKeys(cut(words, PAPER_LENGTH))}`);
    } catch {
      shut.push(link);
    }
  }
  return { words: [typed, ...read].join('\n\n'), shut };
}

const text = { type: 'string' };
const FOUND = shape({
  seen: list(4, shape({ n: { type: 'integer' }, what: text }), 1),
  entries: list(8, shape({ n: { type: 'integer' }, gain: { type: 'integer', minimum: 1, maximum: 5 }, ...ENTRY })),
  stories: list(2, STORY),
  questions: list(4, shape({ ask: text, work: { type: ['string', 'null'] }, kind: { enum: ASKS } })),
});

/** The name of a repository that is not theirs to tell, in words they would send out. A name of one plain word counts where it is written as a name. */
const told = (name, words) => (/[-_ ]/.test(name) ? nameIn(name).test(words) || nameIn(name.replace(/[-_]+/g, ' ')).test(words) : new RegExp(`(?<!^\\s*|[.!?:]\\s+|^[-*]\\s+)\\b${name[0].toUpperCase()}${name.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'm').test(words));

/** One look by Claude at a few things they made. */
async function readTogether(items, root, ask) {
  const cv = history(root);
  const roles = rolesOf(cv);
  const given = items.map(({ name, words }, i) => `# ${i + 1}. ${name}\n${words}`).join('\n\n');
  const theirs = `${given}\n${theirWords(everythingTold(root, { practice: false }))}`;
  const { entries, seen, ...rest } = await ask({
    task: 'review', schema: FOUND, exact: ['role', 'instead', 'quote', 'work'], system: readFileSync(PROMPT, 'utf8'),
    prompt: `Sections on the CV: ${[...cv.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim()).join('; ')}\nJobs on the CV:\n${roles.map((role) => `- ${role}`).join('\n') || '- none'}\nJobs ask for: ${readGaps(root, 8).gaps.map(({ skill }) => skill).join(', ') || 'nothing in particular'}\n\n<cv>\n${cv}\n</cv>\n\n<given>\n${given}\n</given>\n\n<told>\n${everythingTold(root)}\n</told>`,
    check: (made) => {
      const lost = items.findIndex((_, i) => !made.seen.some(({ n }) => n === i + 1));
      if (lost >= 0) return `\`seen\` says nothing about number ${lost + 1}. Say in one sentence what each one is.`;
      const off = made.entries.find(({ n }) => !items[n - 1]);
      if (off) return `there is no number ${off.n} between the <given> tags.`;
      const out = [...made.entries.map(({ n, title, entry }) => [items[n - 1], `${title}\n${entry}`]), ...made.stories.flatMap((story) => items.map((item) => [item, Object.values(story).join('\n')]))]
        .find(([{ secret, name }, words]) => secret && !flat(cv).includes(flat(name)) && told(name, words));
      if (out) return `"${out[0].name}" is the name of something that belongs to their employer. Say what the work is, and leave its name out.`;
      return wrongEntries(made.entries, { cv, theirs, roles }) ?? storyProblems(made.stories, theirs) ?? inventedNumber(Object.fromEntries(made.questions.map((one) => ['a question', one.ask])), `${cv}\n${theirs}`);
    },
  });
  return { ...rest, seen: seen.filter(({ n }) => items[n - 1]).map(({ n, what }) => ({ id: items[n - 1].id, name: items[n - 1].name, what })), entries: entries.map(({ n, ...entry }) => ({ ...entry, from: items[n - 1].name })) };
}

const readBefore = (root) => new Set(loadFound(root).seen.map(({ id }) => id));
/** Four in one call, or fewer when they are long, so that each gets a proper look. */
function together(items, most = 30_000) {
  const batches = [];
  for (const item of items) {
    const last = batches.at(-1);
    if (last && last.length < 4 && last.reduce((sum, { words }) => sum + words.length, item.words.length) <= most) last.push(item);
    else batches.push([item]);
  }
  return batches;
}
/** More questions than this at once and it is a form. */
const QUESTIONS = 6;

/** Read what they ticked, and keep what I would add. `kept`: what is finished already, when this goes on after a stop. */
export async function findWork(picks, step = () => {}, root = getCallbackRoot(), { ask = askClaude, gh = callGh, kept = {} } = {}) {
  const [items, left] = [new Map(), []];
  const say = (done) => `Reading what you ticked: ${done} of ${picks.length}`;
  step(say(0));
  await inParallel(picks.slice(0, AT_ONCE), 4, async (id) => {
    try {
      const item = await readOne(id, root, gh);
      if (item.words) items.set(id, item);
      else left.push({ id, name: item.name, why: 'There is no text in it.' });
    } catch (err) {
      left.push({ id, name: path.basename(id.replace(/^\w+:/, '')), why: reasonFor(err) });
    }
    step(say(items.size + left.length));
  });
  const batches = together(picks.flatMap((id) => items.get(id) ?? []));
  const made = { ...kept };
  let refused = null;
  step(`Working out what your CV should say: 0 of ${batches.length}`);
  await inParallel(batches, 3, async (batch) => {
    const key = batch.map(({ id }) => id).join('\n');
    try {
      made[key] ??= await readTogether(batch, root, ask);
    } catch (err) {
      if (claudeIsAway(err)) throw err;
      if (err.refused) refused = err;
      left.push(...batch.map(({ id, name }) => ({ id, name, why: reasonFor(err) })));
    }
    step(`Working out what your CV should say: ${batches.filter((one) => made[one.map(({ id }) => id).join('\n')]).length} of ${batches.length}`, made);
  });
  if (refused && !Object.keys(made).length) throw refused; // to try again would not help, and the list of what is left offers that
  const all = batches.flatMap((batch) => made[batch.map(({ id }) => id).join('\n')] ?? []);
  const cv = flat(history(root));
  const entries = all.flatMap((one) => one.entries).filter(({ entry }) => !cv.includes(flat(entry)));
  const stories = all.flatMap((one) => one.stories);
  addFound({ entries, stories, left, seen: all.flatMap((one) => one.seen).map((one) => ({ ...one, on: localToday() })) }, root);
  // The first of each look before the second of any: about as many pieces of work as there are questions.
  const questions = [0, 1, 2, 3].flatMap((nth) => all.flatMap((one) => one.questions[nth] ?? [])).slice(0, QUESTIONS);
  if (questions.length) askInTalk(questions, root);
  return { lines: entries.length, stories: stories.length, questions: questions.length };
}

/** Have what they ticked read, in the background. */
export function startFinding(picks, root = getCallbackRoot(), start = startWorker) {
  if (!picks.length) throw new Error('Tick at least one thing for me to read.');
  addWork({ kind: 'work', subject: SUBJECT, input: { picks } }, root);
  start(root);
}

const LIVE = /^(?:queued|running)$/;
const looking = (root) => listWork(root).find(isWork('work', SUBJECT));
/** The same look once more, after it stopped. What was read by then stays read. */
export const findAgain = (root = getCallbackRoot(), start = startWorker) => startFinding(looking(root)?.input.picks ?? [], root, start);
export function viewFound(root = getCallbackRoot()) {
  const item = looking(root);
  const { entries, stories, left, seen } = loadFound(root);
  return { reading: LIVE.test(item?.status), step: item?.step ?? null, problem: /^(?:waiting|failed)$/.test(item?.status) ? { limit: item.status === 'waiting', message: item.error } : null, asked: item?.status === 'done' ? item.result?.questions ?? 0 : 0, entries, stories, left, seen: seen.length };
}
