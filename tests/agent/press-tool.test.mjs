/** One tool of a connection, pressed for me by Claude: only with what I wrote, only this tool, and never with what came back. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-press-'));
process.env.CALLBACK_ROOT = root;
const { pressTool } = await import('../../agent/claude.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

const HOOK = fileURLToPath(new URL('../../agent/only-mine.mjs', import.meta.url));
const NAME = 'mcp__claude_ai_Gmail__get_thread';
/** Runs the guard as Claude Code does: the request on its standard input, the answer on its standard output. */
const guard = (file, tool_name, tool_input) => JSON.parse(spawnSync(process.execPath, [HOOK, file], { input: JSON.stringify({ tool_name, tool_input }), encoding: 'utf8' }).stdout).hookSpecificOutput;

test('the guard puts in what I wrote, and says no to every other tool and every other input', () => {
  const file = path.join(root, 'job.json');
  writeFileSync(file, JSON.stringify({ tool: NAME, inputs: [{ threadId: 'a' }, { threadId: 'ü"\\n' }] }));
  assert.deepEqual([guard(file, NAME, { threadId: '2' }).permissionDecision, guard(file, NAME, { threadId: 2 }).updatedInput], ['allow', { threadId: 'ü"\\n' }]);
  for (const [tool, input] of [[NAME, { threadId: 'b' }], [NAME, { threadId: '3' }], [NAME, { threadId: '0' }], [NAME, { threadId: '-1' }], [NAME, {}], [NAME, null], ['mcp__claude_ai_Gmail__send_message', { to: '1' }], ['Bash', { command: '1' }]]) {
    const said = guard(file, tool, input);
    assert.deepEqual([said.permissionDecision, said.updatedInput], ['deny', undefined], `${tool} ${JSON.stringify(input)}`);
  }
  assert.equal(readFileSync(`${file}.asked`, 'utf8').split('\n').filter(Boolean).length, 10, 'each time it was asked is written down');
  assert.notEqual(spawnSync(process.execPath, [HOOK, path.join(root, 'none.json')], { input: '{}' }).status, 0, 'without its file it fails, and then nothing is allowed');
});

/** A stand-in for Claude Code. `uses`: the number it gives each tool use. `hooks`: whether this computer runs them. */
function claude({ uses = [[1, 2]], tools = [NAME], hooks = true, result = { subtype: 'error_max_turns', is_error: true } } = {}) {
  const runs = [];
  const spawnFn = (_cmd, args) => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill() {} });
    const given = (flag) => args[args.indexOf(flag) + 1];
    let prompt = '';
    child.stdin.on('data', (part) => { prompt += part; }).on('end', () => {
      const [, , file] = JSON.parse(given('--settings')).hooks.PreToolUse[0].hooks[0].command.match(/"([^"]+)"/g).map((part) => part.slice(1, -1));
      const { inputs } = JSON.parse(readFileSync(file, 'utf8'));
      if (hooks) writeFileSync(`${file}.asked`, '1\n');
      const now = uses[Math.min(runs.length, uses.length - 1)];
      runs.push({ prompt, args, given });
      const lines = [
        { type: 'system', subtype: 'init', tools, mcp_servers: [{ name: 'claude.ai Gmail', status: 'connected' }, { name: 'claude.ai Notion', status: 'connected' }] },
        { type: 'assistant', message: { content: now.map((n) => ({ type: 'tool_use', id: `u${n}`, name: NAME, input: { threadId: String(n) } })) } },
        { type: 'user', message: { content: now.map((n) => ({ type: 'tool_result', tool_use_id: `u${n}`, content: [{ type: 'text', text: `${inputs[n - 1]?.threadId}: ₹` }] })) } },
        { type: 'result', ...result },
      ];
      child.stdout.end(lines.map((line) => JSON.stringify(line)).join('\n'));
      child.stderr.end();
      child.stdout.on('end', () => child.emit('close', 1));
      child.stdout.resume();
    });
    return child;
  };
  return { runs, spawnFn };
}
const ask = (stand, more = {}) => pressTool({ server: 'claude_ai_Gmail', tool: 'get_thread', inputs: [{ threadId: 'secret-a' }, { threadId: 'secret-b' }], others: ['claude_ai_Notion'], spawnFn: stand.spawnFn, ...more });

test('Claude hears the numbers and nothing else, in one turn, with this one tool and no other connection', async () => {
  const stand = claude();
  const servers = [];
  assert.deepEqual(await ask(stand, { onServers: (names) => servers.push(...names) }), ['secret-a: ₹', 'secret-b: ₹']);
  const [{ prompt, args, given }] = stand.runs;
  assert.ok(!`${prompt} ${args.join(' ')}`.includes('secret'), 'every account on a computer can read a command line');
  assert.deepEqual([given('--max-turns'), given('--allowedTools'), given('--permission-mode'), given('--tools')], ['1', NAME, 'dontAsk', '']);
  for (const never of ['send_message', 'reply', 'forward', 'trash_thread']) assert.ok(given('--disallowedTools').split(',').includes(`mcp__claude_ai_Gmail__${never}`), never);
  assert.ok(given('--disallowedTools').split(',').includes('mcp__claude_ai_Notion'));
  assert.deepEqual([stand.runs.length, servers], [1, ['claude_ai_Gmail', 'claude_ai_Notion']]);
});

test('one that Claude left out is asked for once more, and one that never comes is null', async () => {
  const late = claude({ uses: [[1], [2]] });
  assert.deepEqual([await ask(late), late.runs.length, /"2"/.test(late.runs[1].prompt), /"1"/.test(late.runs[1].prompt)], [['secret-a: ₹', 'secret-b: ₹'], 2, true, false]);
  assert.deepEqual(await ask(claude({ uses: [[1]] })), ['secret-a: ₹', null]);
});

test('a computer that runs no hooks, a connection that is gone and a used-up plan each stop it', async () => {
  await assert.rejects(ask(claude({ hooks: false })), /left your email alone/);
  await assert.rejects(ask(claude({ tools: [] })), (err) => err.unconnected === true);
  await assert.rejects(ask(claude({ uses: [[]], result: { subtype: 'success', is_error: true, result: "You've hit your limit · resets 3am" } })), { name: /Limit/ });
});
