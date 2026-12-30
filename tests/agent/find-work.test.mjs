import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { ClaudeLimitError } from '../../agent/claude.mjs';
import { findAgain, findWork, inFolder, onGithub, publicWork, saidWith, startFinding, viewFound, withLinks, withoutKeys } from '../../agent/find-work.mjs';
import { addFound, loadFound, settleFound } from '../../agent/found.mjs';
import { viewTalk } from '../../agent/talk.mjs';
import { listWork } from '../../agent/work.mjs';

const CV = '# CV -- Mira Example\n\n**Email:** mira@example.com\n**GitHub:** https://github.com/mira\n\n## Work Experience\n\n### Northwind -- Pune\n\n**Engineer**\n2024 - Now\n\n- Built the order screens\n\n## Projects\n\n- **Kite** (Open Source) -- A small thing\n';
const JOB = 'Northwind -- Pune | Engineer';

function home(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'callback-find-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [mine, work] = [path.join(root, 'mine'), path.join(root, 'code')];
  for (const folder of [path.join(mine, 'data'), work]) mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(mine, 'cv.md'), CV);
  return { mine, work };
}
function repo(folder, files, commits, remote) {
  mkdirSync(folder, { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', folder, '-c', 'user.name=Mira Example', '-c', 'user.email=mira@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });
  git('init', '-q');
  if (remote) git('remote', 'add', 'origin', `git@github.com:${remote}.git`);
  for (const [name, words] of Object.entries(files)) { mkdirSync(path.dirname(path.join(folder, name)), { recursive: true }); writeFileSync(path.join(folder, name), words); }
  git('add', '-A');
  for (const words of commits) git('commit', '-q', '--allow-empty', '-m', words);
}
const line = (over) => ({ n: 1, gain: 3, section: 'Projects', role: null, title: 'Room finder', entry: '- **Room finder** -- Finds a free room in a building', instead: null, facts: [{ fact: 'You built it', quote: 'Finds a free room' }], ...over });
const says = (over = {}) => ({ seen: [{ n: 1, what: 'A room finder' }], entries: [], stories: [], questions: [], ...over });
/** Claude, who answers once: the check of the caller decides whether that stands. */
const claude = (made, calls = []) => async (call) => { calls.push(call); const wrong = call.check(made, 0); if (wrong) throw new Error(wrong); return made; };

test('from an address alone I read the best three of their own public projects, and never one of somebody else', async () => {
  const names = (n, over = {}) => ({ name: n, full_name: `mira/${n}`, owner: { login: 'mira' }, stargazers_count: 0, pushed_at: '2026-01-01', size: 9, fork: false, archived: false, description: `About ${n}`, ...over });
  const repos = [names('newest', { pushed_at: '2026-11-01' }), names('copied', { fork: true, stargazers_count: 900 }), names('kite', { stargazers_count: 40 }), names('empty', { size: 0 }), names('older'), names('old', { pushed_at: '2020-01-01' })];
  const asked = [];
  const gh = async ([, ...args]) => {
    const address = args.find((one) => !one.startsWith('-'));
    asked.push(address);
    if (address === 'user') return '{"login":"mira"}';
    if (address.startsWith('users/')) return JSON.stringify(repos);
    if (/^repos\/mira\/[a-z]+$/.test(address)) return JSON.stringify(repos.find(({ full_name: name }) => address.endsWith(name)));
    if (address.includes('/git/trees/')) return JSON.stringify({ tree: [{ type: 'blob', path: 'README.md' }] });
    if (address.includes('/contents/')) return `Notes of ${address.split('/')[2]}. password: hunter22222`;
    return '[]';
  };
  const words = await publicWork('mira', gh);
  assert.deepEqual(words.match(/^## .*/gm), ['## kite', '## newest', '## older']);
  assert.match(words, /Notes of kite/);
  assert.doesNotMatch(words, /hunter/);
  assert.ok(!asked.some((address) => address.includes('copied')));
  assert.equal(await publicWork('mira', async () => '[]'), '');
});

test('a folder is listed by its repositories and documents, without what tools made, hidden folders and my own', async (t) => {
  const { mine, work } = home(t);
  repo(path.join(work, 'rooms'), { 'README.md': 'Finds a free room' }, ['Find the nearest free room'], 'mira/rooms');
  repo(path.join(work, 'deep', 'orders'), { 'a.js': '1' }, ['Move the orders to a queue'], 'northwind/orders');
  mkdirSync(path.join(work, 'node_modules'));
  for (const [name, words] of Object.entries({ 'node_modules/readme.md': 'x', '.secret.md': 'x', 'Thesis.md': 'On rooms', 'shopping.txt': 'milk', 'LICENSE.txt': 'MIT', 'photo.png': 'x', 'empty.md': '' })) writeFileSync(path.join(work, name), words);
  const found = await inFolder(work, mine);
  assert.deepEqual(found.repos.map(({ name, owner, own, mine: n }) => [name, owner, own, n]).sort(), [['orders', 'northwind', false, 1], ['rooms', 'mira', true, 1]]);
  assert.deepEqual(found.papers.map(({ name, work: tick }) => [name, tick]), [['Thesis.md', true], ['shopping.txt', false]]);
  assert.deepEqual((await inFolder(path.join(work, 'rooms'), mine)).repos.map(({ name }) => name), ['rooms'], 'a repository by itself');
  for (const quote of ['"', "'"]) assert.equal((await inFolder(`${quote}${path.join(work, 'rooms')}${quote}`, mine)).repos.length, 1, 'the path stood in quotes');
  assert.deepEqual((await inFolder(path.join(work, 'Thesis.md'), mine)).papers.map(({ name }) => name), ['Thesis.md'], 'a document by itself');
  assert.deepEqual((await inFolder(path.dirname(mine), mine)).papers.filter(({ id }) => id.includes(`${path.sep}mine${path.sep}`)), [], 'my own files are not their work');
  await assert.rejects(inFolder('/', mine), /everything on this computer/);
  await assert.rejects(inFolder(process.env.HOME ?? '~', mine), /everything on this computer/);
  await assert.rejects(inFolder(mine, mine), /not in that folder/);
  await assert.rejects(inFolder(path.join(work, 'gone'), mine), /cannot find/);
});

test('a folder this computer keeps closed is left out, and said', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const { mine, work } = home(t);
  mkdirSync(path.join(work, 'shut'));
  writeFileSync(path.join(work, 'paper.md'), 'words');
  chmodSync(path.join(work, 'shut'), 0);
  const { papers, shut } = await inFolder(work, mine).finally(() => chmodSync(path.join(work, 'shut'), 0o700));
  assert.deepEqual([papers.length, shut], [1, [path.join(work, 'shut')]]);
});

test('Claude gets the notes, the names and what they wrote with their changes, and never code or a key', async (t) => {
  const { mine, work } = home(t);
  const folder = path.join(work, 'rooms');
  writeFileSync(path.join(work, 'outside.md'), 'NOT FOR ANYONE');
  repo(folder, { 'README.md': 'Finds a free room.\nDB_PASSWORD=hunter2hunter2', 'src/rooms.py': 'def nearest(): return CODE_BODY', '.env': 'TOKEN=abcdefghijkl', 'package.json': '{"dependencies":{"fastify":"1"}}' }, ['Find the nearest free room', 'wip'], 'mira/rooms');
  symlinkSync(path.join(work, 'outside.md'), path.join(folder, 'design.md'));
  execFileSync('git', ['-C', folder, 'add', '-A']);
  const calls = [];
  const made = says({ entries: [line()], questions: [{ ask: 'Who uses the room finder?', work: null, kind: 'who' }] });
  const result = await findWork([`repo:${folder}`, `repo:${path.join(work, 'gone')}`], () => {}, mine, { ask: claude(made, calls) });
  const { prompt } = calls[0];
  for (const there of ['Finds a free room.', 'src/rooms.py', 'fastify', 'Find the nearest free room', 'Changes by them: 2 of 2']) assert.ok(prompt.includes(there), there);
  for (const never of ['CODE_BODY', 'hunter2', '.env', 'abcdefghijkl', 'NOT FOR ANYONE', 'wip']) assert.ok(!prompt.includes(never), never);
  assert.deepEqual(result, { lines: 1, stories: 0, questions: 1 });
  assert.deepEqual(loadFound(mine).entries.map(({ title, from }) => [title, from]), [['Room finder', 'rooms']]);
  assert.deepEqual(loadFound(mine).left.map(({ name }) => name), ['gone'], 'what I could not read is said');
  assert.deepEqual(viewTalk(mine).questions.map(({ ask }) => ask), ['Who uses the room finder?']);
  assert.equal((await inFolder(folder, mine)).repos[0].read, true);
});

test('a line stands on what was read, and the name of an employer’s repository stays out of it', async (t) => {
  const { mine, work } = home(t);
  repo(path.join(work, 'x'), { 'README.md': 'Moves orders to a queue' }, ['Move the orders to a queue'], 'northwind/polar-queue');
  const pick = [`repo:${path.join(work, 'x')}`];
  const inJob = { section: 'Work Experience', role: JOB, title: 'Order queue', facts: [{ fact: 'You moved them', quote: 'Move the orders to a queue' }] };
  const tryIt = async (entry) => { await findWork(pick, () => {}, mine, { ask: claude(says({ entries: [line({ ...inJob, entry })] })) }); return loadFound(mine); };
  const named = await tryIt('- Moved the orders to a queue in Polar Queue');
  assert.deepEqual([named.entries, named.left.length], [[], 1]);
  assert.deepEqual((await tryIt('- Moved the orders to a queue, which cut the wait by 40%')).entries, [], 'a number nobody gave');
  assert.deepEqual((await tryIt('- Moved the orders to a queue')).entries.map(({ role }) => role), [JOB]);
});

test('private repositories are listed through the sign-in of GitHub’s own program, with their own changes only', async (t) => {
  const { mine } = home(t);
  const nodes = [{ nameWithOwner: 'mira/kite', isPrivate: false }, { nameWithOwner: 'northwind/orders', isPrivate: true }, { nameWithOwner: 'northwind/theirs', isPrivate: true }, { nameWithOwner: 'mira/copy', isFork: true }, null];
  const reply = JSON.stringify({ data: { viewer: { login: 'mira', topRepositories: { nodes } } } });
  const gh = async (args) => (args[1] === 'graphql' ? reply : args[2].includes('/kite/') ? '[{"sha":"1"}]' : args[2].includes('/orders/') ? 'link: <https://api.github.com/x?author=mira&per_page=1&page=74>; rel="last"\n\n[{"sha":"1"}]' : '[]');
  const { login, repos } = await onGithub(mine, { gh });
  assert.deepEqual([login, repos.map(({ id, own, mine: n, onCv }) => [id, own, n, onCv])], ['mira', [['github:northwind/orders', false, 74, false], ['github:mira/kite', true, 1, true]]]);
  const stops = (err) => async () => { throw Object.assign(new Error('gh'), err); };
  assert.equal(await onGithub(mine, { gh: stops({ code: 'ENOENT' }) }), null);
  assert.equal(await onGithub(mine, { gh: stops({ code: 4 }) }), null);
  await assert.rejects(onGithub(mine, { gh: stops({ code: 1, stdout: '' }) }), /Try again later/);
});

test('when Claude is away what is read stays, and goes on from there', async (t) => {
  const { mine, work } = home(t);
  const picks = Array.from({ length: 5 }, (_, i) => { const file = path.join(work, `report ${i}.md`); writeFileSync(file, `Finds a free room ${'word '.repeat(4)}`); return `paper:${file}`; });
  let kept;
  let asked = 0;
  const ask = async ({ prompt }) => { asked += 1; if (asked === 2) throw new ClaudeLimitError('used up'); return says({ seen: [...prompt.matchAll(/^# (\d+)\. /gm)].map(([, n]) => ({ n: Number(n), what: 'A report' })) }); };
  await assert.rejects(findWork(picks, (_, now) => { kept = now ?? kept; }, mine, { ask }), ClaudeLimitError);
  await findWork(picks, () => {}, mine, { ask, kept });
  assert.equal(asked, 3);
  assert.equal(loadFound(mine).seen.length, 5);
});

test('what they said yes or no to waits no longer, and the rest does', async (t) => {
  const { mine } = home(t);
  const entries = [line(), line({ title: 'Kite', entry: '- **Kite** -- More' })];
  addFound({ entries, stories: [{ title: 'The night it broke' }] }, mine);
  addFound({ entries: [line({ gain: 5, entry: '- The strongest' }), line()], stories: [{ title: 'The night it broke' }] }, mine);
  assert.deepEqual(loadFound(mine).entries.map(({ gain }) => gain), [5, 3, 3], 'the strongest first, and nothing twice');
  settleFound({ entries: [entries[1].entry, '- The strongest'] }, mine);
  assert.deepEqual([loadFound(mine).entries.length, loadFound(mine).stories.length], [1, 1]);
  settleFound({ entries: loadFound(mine).entries.map(({ entry }) => entry), stories: ['The night it broke'] }, mine);
  assert.deepEqual([loadFound(mine).entries, loadFound(mine).stories], [[], []]);
  startFinding(['paper:/a.md'], mine, () => {});
  assert.deepEqual([listWork(mine)[0].kind, viewFound(mine).reading], ['work', true]);
  assert.throws(() => startFinding([], mine, () => {}), /Tick at least one/);
});

test('changes are told from first to last, and what looks like a key is left out', () => {
  const commits = Array.from({ length: 200 }, (_, i) => ({ on: `20${10 + (i % 10)}-01-02`, words: `Change number ${i} of the engine` }));
  const kept = saidWith([...commits, { on: '2030-01-01', words: 'Merge pull request #1' }]);
  assert.equal(kept.length, 60);
  assert.ok(kept[0].startsWith('- 2010-01') && kept.at(-1).startsWith('- 2019-01'));
  for (const key of ['ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'AKIAABCDEFGHIJKLMNOP', 'password = "correct horse"', 'postgres://me:letmein@db/x', '-----BEGIN PRIVATE KEY-----\nabc']) assert.notEqual(withoutKeys(key), key);
  assert.equal(withoutKeys('Uses a token bucket to limit requests'), 'Uses a token bucket to limit requests');
});

test('a link they give is opened, and one that will not open is said', async () => {
  const open = async (url) => { if (url.includes('gone')) throw new Error('HTTP 404'); return { bytes: Buffer.from('<title>x</title><script>no()</script><p>We measured 12 kites. api_key=abcdef123456</p>') }; };
  const { words, shut } = await withLinks('My paper (https://example.com/paper). And https://example.com/gone', undefined, { open });
  assert.match(words, /From https:\/\/example\.com\/paper:\n[^]*We measured 12 kites/);
  assert.doesNotMatch(words, /no\(\)|abcdef/);
  assert.deepEqual(shut, ['https://example.com/gone']);
  const long = `https://example.com/paper ${'A CV they pasted. '.repeat(120)}`;
  assert.deepEqual(await withLinks(long, undefined, { open }), { words: long, shut: [] }, 'the links in a document are not what they are giving me');
  assert.throws(() => findAgain(mkdtempSync(path.join(tmpdir(), 'callback-none-')), () => {}), /Tick at least one/);
});

test('two that write what I found at the same moment lose nothing', async (t) => {
  const { mine } = home(t);
  const add = (who) => promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    const { addFound } = await import(${JSON.stringify(new URL('../../agent/found.mjs', import.meta.url).href)});
    for (let i = 0; i < 8; i++) addFound({ stories: [{ title: '${who} ' + i }] }, ${JSON.stringify(mine)});`]);
  await Promise.all(['the page', 'the worker', 'the talk'].map(add));
  assert.equal(loadFound(mine).stories.length, 24); // few enough that nobody waits five seconds for a turn on a slow disk
});

test('a hundred copies of other projects do not hide their own, and one that does not open takes no other with it', async () => {
  const repo = (name, over) => ({ name, full_name: `mira/${name}`, owner: { login: 'mira' }, stargazers_count: 0, pushed_at: '2026-01-01', size: 9, fork: false, archived: false, ...over });
  const repos = [...Array.from({ length: 100 }, (_, i) => repo(`copy${i}`, { fork: true })), repo('kite'), repo('closed')];
  const gh = (shut) => async ([, ...args]) => {
    const address = args.find((one) => !one.startsWith('-'));
    if (shut.some((name) => address === `repos/mira/${name}`)) throw new Error('GitHub: 403');
    if (address.startsWith('users/')) { const page = Number(address.match(/&page=(\d+)/)?.[1] ?? 1); return JSON.stringify(repos.slice((page - 1) * 100, page * 100)); }
    if (/^repos\/mira\/[a-z]+$/.test(address)) return JSON.stringify(repos.find(({ full_name: name }) => address.endsWith(name)));
    if (address.includes('/git/trees/')) return JSON.stringify({ tree: [{ type: 'blob', path: 'README.md' }] });
    return address.includes('/contents/') ? 'Notes' : address === 'user' ? '{"login":"mira"}' : '[]';
  };
  assert.deepEqual((await publicWork('mira', gh(['closed']))).match(/^## .*/gm), ['## kite']);
  await assert.rejects(publicWork('mira', gh(['kite', 'closed'])), 'and when none opens they are told');
});
