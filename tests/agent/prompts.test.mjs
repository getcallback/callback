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

test('what only a prompt can ask for is in it', () => {
  const says = (name) => readFileSync(new URL(`prompts/${name}`, agent), 'utf8');
  assert.match(says('write-cv.md'), /What they did in paid work comes before what they only learned/, 'the order of the headline');
  assert.match(says('write-cv.md'), /A limit they put on a skill never goes/);
  assert.match(says('application.md'), /When the post welcomes people who come back after a break[^.]*, the letter says it in one calm sentence[^.]*no reason unless they gave one for employers/);
  for (const name of ['application.md', 'message.md']) assert.match(says(name), /In a language other than English, write as somebody who grew up with it writes at work/, name);
  assert.match(says('message.md'), /Payslips are never refused[^.]*: they come once there is an offer/);
  assert.match(says('application.md'), /use a wish only where the post offers just that, and never say why they have it/);
});
