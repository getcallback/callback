import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { byHand, claudeEnv, claudeFolders, isOld, notRefused, packageUpdate, setOld, tooOld, updateClaude } from '../../agent/account.mjs';
import { askClaude, awayIn, backWords, ClaudeLimitError, inParallel, plainQuotes, SIGNED_OUT, whyAway } from '../../agent/claude.mjs';
import { modelFor } from '../../agent/models.mjs';
import { whileOnline } from '../../agent/online.mjs';

function fakeCli(replies, seen = []) {
  return (_cmd, args, { env }) => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill() {} });
    let input = '';
    child.stdin.on('data', (chunk) => { input += chunk; });
    child.stdin.on('end', () => {
      seen.push({ args, input, env });
      const reply = replies.shift();
      const bytes = Buffer.from(typeof reply === 'string' ? reply : JSON.stringify(reply));
      const cut = bytes.indexOf('₹') + 1; // inside the sign, or before everything when there is none
      child.stdout.write(bytes.subarray(0, cut));
      child.stdout.end(bytes.subarray(cut));
      child.stderr.end();
      child.stdout.on('end', () => child.emit('close', 0));
      child.stdout.resume();
    });
    return child;
  };
}
const ask = (replies, extra = {}, seen = []) => askClaude({ task: 'read_job', system: 's', prompt: 'p', schema: {}, log: false, sleep: async () => {}, spawnFn: fakeCli(replies, seen), ...extra });
const good = (data) => ({ is_error: false, structured_output: data, usage: {} });

test('each call leaves one line with its numbers and nothing of what was said, and the list keeps to its size', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'calls-'));
  const { CALLBACK_ROOT: was } = process.env;
  t.after(() => { if (was === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = was; rmSync(root, { recursive: true, force: true }); });
  process.env.CALLBACK_ROOT = root;
  mkdirSync(path.join(root, 'data'));
  const file = path.join(root, 'data', 'claude-calls.jsonl');
  const lines = () => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const took = { duration_ms: 12_400, total_cost_usd: 0.031, usage: { input_tokens: 900, cache_creation_input_tokens: 40, cache_read_input_tokens: 7_000, output_tokens: 310, service_tier: 'standard' }, session_id: 'secret-session' };
  const told = { log: true, system: 'secret-system', prompt: 'secret-prompt' };
  await ask([{ ...good({ n: 'secret-draft' }), ...took }, { ...good({ n: 'secret-answer' }), ...took }], { ...told, check: (d) => (d.n === 'secret-draft' ? 'secret-reason' : null) });
  await assert.rejects(ask([{ is_error: true, result: 'secret-words: 5-hour limit reached ∙ resets 2pm', duration_ms: 300 }], told), ClaudeLimitError);
  await assert.rejects(ask(['secret-words, overloaded', 'secret-words, overloaded'], { ...told, retries: 1 }));
  await assert.rejects(ask([], { ...told, reach: async () => false }), /cannot reach Claude/);
  assert.deepEqual(lines().map(({ ended }) => ended), ['sent back', 'answered', 'limit', 'busy', 'busy'], 'without a connection nothing was asked');
  const { at, ...first } = lines()[0];
  assert.ok(Date.now() - Date.parse(at) < 60_000);
  assert.deepEqual(first, { task: 'read_job', model: modelFor('read_job').model, seconds: 12, input_tokens: 900, cache_creation_input_tokens: 40, cache_read_input_tokens: 7_000, output_tokens: 310, total_cost_usd: 0.031, ended: 'sent back' });
  assert.doesNotMatch(readFileSync(file, 'utf8'), /secret/);

  writeFileSync(file, `${JSON.stringify({ ended: 'long ago' })}\n`.repeat(50_000));
  await ask([good({})], told);
  assert.ok(statSync(file).size < 600_000);
  assert.deepEqual([lines()[0].ended, lines().at(-1).ended], ['long ago', 'answered']);
  rmSync(path.join(root, 'data'), { recursive: true });
  assert.deepEqual(await ask([good({ n: 1 })], told), { n: 1 }, 'a call that cannot be written down is still answered');
});

test('a rejected answer is asked again with the reason', async () => {
  const seen = [];
  const data = await ask([good({ n: 1 }), good({ n: 2 })], { check: (d) => (d.n === 1 ? 'n must be 2.' : null) }, seen);
  assert.equal(data.n, 2);
  assert.match(seen[1].input, /rejected: n must be 2/);
  assert.match(seen[1].input, /<your_last_answer>\n\{"n":1\}/);
});

test('a check that breaks on this computer is tried once more, and Claude is not asked again for it', async () => {
  const seen = [];
  let looks = 0;
  const breaks = (times) => () => { looks += 1; if (looks <= times) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' }); };
  assert.deepEqual(await ask([good({ n: 1 })], { check: breaks(1) }, seen), { n: 1 });
  looks = 0;
  await assert.rejects(ask([good({ n: 1 })], { check: breaks(9) }, seen), /no space left/);
  assert.deepEqual([looks, seen.length], [2, 2]);
});

test('only Claude being away is worth a wait, and an answer that failed a check goes back at once', async () => {
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); };
  const busy = { is_error: true, result: 'Overloaded' };
  await ask([good({ n: 1 }), good({ n: 1 }), good({ n: 2 })], { sleep, check: (d) => (d.n === 1 ? 'n must be 2.' : null) });
  assert.deepEqual(waits, []);
  await ask([busy, busy, good({ n: 2 })], { sleep });
  assert.deepEqual(waits, [2_000, 8_000]);
});

test('an empty shape counts as nothing, whatever the field is, and code and real words stay', async () => {
  const text = { type: 'string' };
  const maybe = { type: ['string', 'null'] };
  const schema = { properties: { wrong: maybe, proof: maybe, note: maybe, answer: text, code: maybe, rate: maybe, items: { items: text }, story: { anyOf: [{ type: 'null' }, { properties: { title: text, part: text } }] }, rows: { items: { properties: { name: text, why: maybe } } } } };
  const reply = { wrong: '[]', proof: '{"_": null}', note: 'None.', answer: 'None', code: '[]', rate: '₹', items: ['{}', 'one', '', '{"$null": true}'], story: { title: 'null', part: '' }, rows: [{ name: 'a', why: '[null]' }] };
  assert.deepEqual(await ask([good(reply)], { schema, exact: ['code'] }), { wrong: null, proof: null, note: null, answer: 'None', code: '[]', rate: '₹', items: ['one', ''], story: null, rows: [{ name: 'a', why: null }] });
});

test('a letter that arrives in two pieces stays whole', async () => {
  assert.deepEqual(await ask([good({ pay: '₹45 lakh', name: 'Zoë' })]), { pay: '₹45 lakh', name: 'Zoë' });
});

test('something only they can fix stops the tries at once', async () => {
  const seen = [];
  const check = () => { throw Object.assign(new Error('Your CV has no email address.'), { theirs: true }); };
  await assert.rejects(ask([good({}), good({}), good({})], { check }, seen), /^Error: Your CV has no email address\.$/);
  assert.equal(seen.length, 1);
  await assert.rejects(ask([{ is_error: true, result: 'Not logged in · Please run /login' }, good({})], {}, seen), new RegExp(SIGNED_OUT));
  for (const result of ['Your organization has disabled Claude subscription access for Claude Code · Use an Anthropic API key instead', 'Claude Code access has not been granted']) await assert.rejects(ask([{ is_error: true, result }]), new RegExp(SIGNED_OUT), 'an account that may not use Claude Code');
  assert.equal(seen.length, 2);
});

test('a Claude Code that is too old is not asked again, whatever numbers its version has', async () => {
  // Both from https://code.claude.com/docs/en/errors#claude-code-does-not-support-this-model, and the same for a later version.
  for (const result of [
    "API Error: 400 Claude Code 2.1.219 does not support this model; version 2.1.255 or newer is required. Run 'claude update', or update the Claude desktop app, then try again.",
    "API Error: 400 Claude Code 2.1.285 or later is required for your organization. You're on 2.1.240. Run 'claude update', or update the Claude desktop app, to continue. If your IT team manages updates, ask them for 2.1.285 or later.",
    'API Error: 400 Claude Code 2.1.401 does not support this model; version 2.1.529 or newer is required.',
  ]) {
    const seen = [];
    await assert.rejects(ask([{ is_error: true, result }, good({})], {}, seen), (err) => err.old && err.message === 'Claude Code has to be updated. The Settings page says how.');
    assert.equal(seen.length, 1);
  }
});

test('a model that is gone, or an option that is gone, asks for a newer Callback and is not asked again', async () => {
  // The first three from https://code.claude.com/docs/en/errors, the last from the program itself.
  for (const result of [
    "There's an issue with the selected model (claude-opus-9). It may not exist or you may not have access to it. Run --model to pick a different model.",
    "Model 'claude-opus-9' not found",
    'Claude Opus is not available with the Claude Pro plan. If you have updated your subscription plan recently, run /logout and /login for the plan to take effect.',
    "error: unknown option '--json-schema'",
  ]) {
    const seen = [];
    await assert.rejects(ask([{ is_error: true, result }, good({})], {}, seen), (err) => err.behind && err.message.startsWith('Callback has to be updated. The Settings page says how.'), result);
    assert.equal(seen.length, 1);
  }
  // Work that waits says it in fewer words, and those have to say where to update it too.
  assert.equal(whyAway(awayIn('Callback has to be updated.')), 'Callback has to be updated. The Settings page says how.');
});

test('short forms are written out, and one that can mean two things goes back once', async () => {
  const seen = [];
  const data = await ask([good({ letter: "I'm in. Let's talk.", quote: "We're hiring" }), good({ letter: "I'm in. Let's talk.", quote: "We're hiring" })], { check: (d) => (d.letter.startsWith('I am') ? null : 'the check saw a short form.') }, seen);
  assert.deepEqual(data, { letter: "I am in. Let's talk.", quote: "We're hiring" });
  assert.equal(seen.length, 2);
  assert.match(seen[1].input, /rejected: these are short forms: "Let's talk"\. Write them in full/);
});

test('the time the account is back is said as every other time in the app', () => {
  const now = new Date('2026-12-28T20:00:00');
  assert.deepEqual(['11:30pm', 'Dec 28 at 11:30pm', 'Dec 29 at 3am', 'Jan 4, 2027 at 3:30am', 'Mon 4 Jan at 3:30 am', 'later'].map((resets) => backWords(resets, now)),
    ['11:30 pm', '11:30 pm', 'Tue 29 Dec at 3 am', 'Mon 4 Jan at 3:30 am', 'Mon 4 Jan at 3:30 am', 'later']);
});

test('an answer in words of its own is asked for again, also when it speaks of a login', async () => {
  const seen = [];
  assert.ok(await ask([{ is_error: false, result: 'The post asks for OAuth and network knowledge.' }, good({ letter: 'Fine.' })], {}, seen));
  assert.equal(seen.length, 2);
  // So can half of an answer, in words from their own CV.
  for (const said of ['I built the OAuth login and answered every 401', 'I made the network connection hold', 'I found out who had reached your daily limit']) assert.ok(await ask([`{"type":"result","structured_output":{"letter":"${said}`, good({ letter: 'Fine.' })]), said);
});

test('a used-up account stops at once and says when it comes back', async () => {
  const seen = [];
  await assert.rejects(ask([{ is_error: true, result: '5-hour limit reached ∙ resets 2pm' }, good({})], {}, []), (err) => err instanceof ClaudeLimitError && err.resets === '2pm');
  await assert.rejects(ask([{ is_error: true, result: "You've hit your weekly limit · resets Dec 28 at 3:30am (Europe/Paris)" }, good({})], {}, seen),
    (err) => err instanceof ClaudeLimitError && err.model === null && err.resets === 'Dec 28 at 3:30am');
  await assert.rejects(ask([{ is_error: true, result: "You've hit your Opus limit · resets 3:45pm" }]), (err) => err instanceof ClaudeLimitError && err.model === 'Opus' && err.resets === '3:45pm');
  assert.equal(seen.length, 1);
});

test('no connection is said at once, and one that goes halfway stops the work', async () => {
  const seen = [];
  await assert.rejects(ask([good({})], { reach: async () => false }, seen), /cannot reach Claude/);
  assert.equal(seen.length, 0, 'nothing was started and nothing was asked again');
  const answers = [true, false, true, false, false, false];
  const quick = { reach: async () => answers.shift(), everyMs: 1, againMs: 1 };
  await assert.rejects(whileOnline((signal) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); }), quick), (err) => err.offline && /cannot reach Claude/.test(err.message));
  assert.equal(answers.length, 0, 'one miss is not enough');
  assert.equal(await whileOnline(async () => 'done', { reach: async () => true }), 'done');
});

test('a refusal is not asked again', async () => {
  const seen = [];
  await assert.rejects(ask([{ is_error: true, result: 'Claude Code is unable to respond to this request, which appears to violate our Usage Policy' }, good({})], {}, seen), /safety checks/);
  assert.equal(seen.length, 1);
});

test('the model gets no tools and no project settings, and a post cannot name a file to open', async () => {
  const seen = [];
  await ask([good({})], {}, seen);
  const { args, env } = seen[0];
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.equal(env.CLAUDE_CODE_DISABLE_ATTACHMENTS, '1', 'a file named in a post is never opened');
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
  assert.ok(args.includes('--strict-mcp-config') && args.includes('--disable-slash-commands'));
  assert.equal(env.CLAUDE_CODE_DISABLE_ATTACHMENTS, '1');
});

test('every kind of question that the agent asks has its model, and an offer is read with more thought than a post', () => {
  const folder = new URL('../../agent/', import.meta.url);
  const asked = readdirSync(folder).filter((name) => name.endsWith('.mjs')).flatMap((name) => [...readFileSync(new URL(name, folder), 'utf8').matchAll(/\btask: '([a-z_]+)'/g)].map(([, task]) => task));
  assert.ok(asked.includes('offer') && asked.includes('evaluate'));
  for (const task of asked) assert.ok(modelFor(task).model, task);
  assert.deepEqual([modelFor('evaluate').effort, modelFor('offer').effort], ['medium', 'high']);
});

test('what a call sends is kept for five minutes, not for the hour that costs more', async () => {
  const seen = [];
  await ask([good({})], {}, seen);
  assert.equal(seen[0].env.CLAUDE_CODE_PROMPT_CACHE_TTL, '5m');
});

test('the system prompt is never on the command line, and its file is private and gone afterwards', async () => {
  let file;
  const look = (data) => { assert.match(readFileSync(file, 'utf8'), /^my CV\n\nThe engineer you work for .* Write every word in full/); if (process.platform !== 'win32') { assert.equal(statSync(file).mode & 0o777, 0o600); assert.equal(statSync(path.dirname(file)).mode & 0o777, 0o700); } return data ? null : 'x'; };
  const spawnFn = (cmd, args, options) => { assert.ok(!args.includes('my CV')); file = args[args.indexOf('--system-prompt-file') + 1]; return fakeCli([good({})])(cmd, args, options); };
  await ask([], { system: 'my CV', spawnFn, check: look });
  assert.equal(existsSync(path.dirname(file)), false);
});

test('a stopped process leaves no system prompt behind, and a killed one is tidied by the next call', { skip: process.platform === 'win32' }, async () => {
  const mod = new URL('../../agent/claude.mjs', import.meta.url).href;
  const stuck = `import { askClaude } from ${JSON.stringify(mod)}; import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path'; import { PassThrough } from 'node:stream';
    askClaude({ task: 'read_job', system: 'my CV', prompt: 'p', schema: {}, log: false, spawnFn: (c, args) => { console.log(args.at(-1)); return Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill() {} }); } });`;
  const startAndStop = async (signal) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', stuck]);
    const file = String((await once(child.stdout, 'data'))[0]).trim();
    assert.equal(existsSync(file), true);
    child.kill(signal);
    await once(child, 'exit');
    return file;
  };
  assert.equal(existsSync(await startAndStop('SIGTERM')), false);
  const left = await startAndStop('SIGKILL');
  assert.equal(existsSync(left), true);
  await once(spawn(process.execPath, ['--input-type=module', '-e', stuck.replace('kill() {} });', 'kill() {} }), process.kill(process.pid);')]), 'exit');
  assert.equal(existsSync(left), false);
});

test('a limit stops new work', async () => {
  const done = [];
  await assert.rejects(inParallel([1, 2, 3, 4], 1, async (n) => { if (n === 2) throw new ClaudeLimitError('hit your limit'); done.push(n); }), ClaudeLimitError);
  assert.deepEqual(done, [1]);
});

test('an API key left in the shell never bills someone who signed in with their plan', () => {
  const env = claudeEnv({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/x', ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't' });
  assert.equal('ANTHROPIC_API_KEY' in env || 'ANTHROPIC_AUTH_TOKEN' in env, false);
  assert.equal(env.CLAUDE_CONFIG_DIR, '/x');
  const work = claudeEnv({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/x', ANTHROPIC_BASE_URL: 'https://proxy.example', CLAUDE_CODE_USE_BEDROCK: '1' });
  assert.equal('ANTHROPIC_BASE_URL' in work || 'CLAUDE_CODE_USE_BEDROCK' in work, false, 'and their CV does not go through what an employer set up');
  assert.deepEqual([env.DISABLE_TELEMETRY, env.DISABLE_ERROR_REPORTING], ['1', '1'], 'and Claude Code sends no usage log to anyone else');
  assert.ok(claudeEnv().CLAUDE_CONFIG_DIR?.startsWith(tmpdir()), 'and a test that starts the real one finds nobody signed in there');
});

test('Claude Code is found where npm keeps it for another Node, although a program started at login does not have that in its PATH', { skip: process.platform === 'win32' && 'nvm keeps no folder like this there' }, (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'callback-home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const npm = path.join(home, '.nvm', 'versions', 'node', 'v22.19.0', 'bin');
  assert.equal(claudeFolders(home).includes(npm), false);
  mkdirSync(npm, { recursive: true });
  assert.ok(claudeFolders(home).includes(npm));
  const searched = claudeEnv({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/x' }).PATH.split(path.delimiter);
  assert.deepEqual(searched, ['/bin', ...claudeFolders()]);
});

test('a version is old when it comes before the least one, and one that cannot be read is not', () => {
  assert.deepEqual(['2.1.219 (Claude Code)', '2.1.99', '2.1.354 (Claude Code)', '2.2.0', '10.0.0', 'command not found', undefined].map(tooOld), [true, true, false, false, false, false, false]);
});

const unix = { skip: process.platform === 'win32' && 'a script cannot stand in for a program there' };
test('a version that Claude turned away stays old, also when I would take it, until there is another one', unix, async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-old-'));
  const { PATH } = process.env;
  t.after(() => { process.env.PATH = PATH; rmSync(root, { recursive: true, force: true }); });
  process.env.PATH = `${root}${path.delimiter}${PATH}`;
  const has = (version) => writeFileSync(path.join(root, 'claude'), `#!/bin/sh\necho '${version} (Claude Code)'\n`, { mode: 0o755 });
  mkdirSync(path.join(root, 'data'));
  has('9.0.1');
  assert.equal(await isOld(root), false);
  await setOld(root);
  assert.equal(await isOld(root), true);
  has('9.0.2');
  assert.equal(await isOld(root), false);
  has('9.0.1');
  notRefused(root);
  assert.equal(await isOld(root), false, 'a call went through');
});

test('Homebrew and WinGet update the copy they installed, and any other copy updates itself', unix, (t) => {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'callback-copies-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(path.join(base, 'bin'));
  const copy = (name, ...folders) => {
    const [folder, bin] = [path.join(base, ...folders), path.join(base, 'bin', name)];
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'claude'), '');
    symlinkSync(path.join(folder, 'claude'), bin);
    return bin;
  };
  const stable = copy('a', 'Caskroom', 'claude-code', '2.1.219');
  assert.deepEqual(updateClaude(stable), [path.join(base, 'bin', 'brew'), ['upgrade', 'claude-code']]);
  assert.equal(byHand(stable).update, 'brew upgrade claude-code');
  assert.equal(byHand(copy('b', 'Caskroom', 'claude-code@latest', '2.1.219')).update, 'brew upgrade claude-code@latest');
  assert.equal(byHand(copy('c', 'WinGet', 'Packages', 'Anthropic.ClaudeCode')).update, 'winget upgrade Anthropic.ClaudeCode');
  const own = copy('d', 'versions', '2.1.219');
  assert.deepEqual([updateClaude(own), byHand(own).update, byHand(null).update], [[own, ['update']], `${own} update`, null]);
  const theirs = path.join(base, "O'Brien");
  mkdirSync(theirs);
  writeFileSync(path.join(theirs, 'claude'), '#!/bin/sh\necho "$CLAUDE_CONFIG_DIR: $*"\n', { mode: 0o755 });
  assert.equal(spawnSync('sh', ['-c', byHand(path.join(theirs, 'claude'), theirs).signIn], { encoding: 'utf8' }).stdout, `${theirs}: auth login\n`, 'the line to paste is whole in any folder');
});

test('a copy from apt, dnf or apk is updated by an administrator, and one from npm or in the home folder is not', () => {
  const on = (tool) => (file) => packageUpdate(file, (at) => at === tool);
  assert.equal(on('/usr/bin/apt')('/usr/bin/claude'), 'sudo apt update && sudo apt upgrade claude-code');
  assert.equal(on('/usr/bin/dnf')('/usr/bin/claude'), 'sudo dnf upgrade claude-code');
  assert.equal(on('/sbin/apk')('/usr/bin/claude'), 'apk update && apk upgrade claude-code');
  assert.equal(on(null)('/usr/bin/claude'), null, 'another system');
  for (const file of ['/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js', '/usr/local/bin/claude', '/home/mira/.local/share/claude/versions/2.1.219']) assert.equal(on('/usr/bin/apt')(file), null, file);
});

test('a quotation mark escaped twice loses its backslash, and nothing else changes', () => {
  const fine = { path: 'C:\\new', end: 'back\\', list: ['a "b" c', 4, null] };
  assert.deepEqual(plainQuotes({ why: 'It says \\"Senior\\" twice', ...fine }), { why: 'It says "Senior" twice', ...fine });
});

test('a check on a web task sees everything the searches gave back, over all tries', async () => {
  const steps = (found, answer) => [{ type: 'system' }, { type: 'user', message: { content: [{ type: 'tool_result', content: found }] } }, { type: 'result', ...good(answer) }];
  const [asked, given] = [[], []];
  await ask([steps('first page', { n: 1 }), steps('second page', { n: 2 })], { task: 'research', check: (data, attempt, seen) => { given.push(seen.trim()); return attempt ? null : 'Look again.'; } }, asked);
  assert.deepEqual(given, ['first page', 'first page\nsecond page']);
  assert.ok(asked[0].args.includes('--verbose'));
});
