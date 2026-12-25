import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const agent = new URL('../../agent/', import.meta.url);

test('every prompt the agent opens is in the repo, not hidden by the rule that keeps cv.md private', () => {
  const tracked = execFileSync('git', ['ls-files', 'agent/prompts'], { cwd: new URL('../..', import.meta.url), encoding: 'utf8' });
  const opened = readdirSync(agent).filter((name) => name.endsWith('.mjs')).flatMap((name) => [...readFileSync(new URL(name, agent), 'utf8').matchAll(/'prompts',\s*'([\w-]+\.md)'/g)].map((m) => m[1]));
  assert.ok(opened.length >= 4);
  assert.deepEqual(opened.filter((name) => !tracked.includes(`agent/prompts/${name}\n`)), []);
});
