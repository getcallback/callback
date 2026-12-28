// tests/with-followups-lock.test.mjs: every writer of follow-ups.md must derive the same lock from the
// same path, and holding it must exclude the others.

import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { pass, fail } from './helpers.mjs';
import { withFollowupsLock } from '../engine/followup-seed.mjs';

console.log('\n🔗 withFollowupsLock — the lock other codebases have to share');

const ok = (cond, msg) => (cond ? pass(msg) : fail(msg));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dir = mkdtempSync(join(tmpdir(), 'folk-'));
const followups = join(dir, 'follow-ups.md');
writeFileSync(followups, '# Follow-ups\n');

// Two overlapping read and write cycles: without the lock one append is lost.
{
  const rmw = async (line, holdMs) => withFollowupsLock(followups, async () => {
    const before = readFileSync(followups, 'utf-8');
    await sleep(holdMs);              // the window a lost update needs
    writeFileSync(followups, `${before}${line}\n`);
  });

  await Promise.all([rmw('first', 60), rmw('second', 10)]);

  const text = readFileSync(followups, 'utf-8');
  ok(text.includes('first'), 'the slow writer\'s line survived');
  ok(text.includes('second'), 'the fast writer\'s line survived');
  ok(
    text.split('\n').filter((l) => l === 'first' || l === 'second').length === 2,
    'both writes are present — the second did not read a snapshot the first was about to replace',
  );
}

// Released on a throw.
{
  let threw = false;
  try {
    await withFollowupsLock(followups, () => { throw new Error('boom'); });
  } catch (err) {
    threw = err.message === 'boom';
  }
  ok(threw, 'the error from fn reaches the caller unchanged');

  // A leaked lock would time out here.
  let reacquired = false;
  await withFollowupsLock(followups, () => { reacquired = true; }, { timeoutMs: 3_000 });
  ok(reacquired, 'and the lock was released anyway, so the next caller gets it immediately');
}

// Another spelling of the path must give the same lock.
{
  const spelled = join(dir, '.', 'follow-ups.md');
  let inner = 'not attempted';
  await withFollowupsLock(followups, async () => {
    try {
      await withFollowupsLock(spelled, () => { inner = 'acquired'; }, { timeoutMs: 400, retryMs: 25 });
    } catch {
      inner = 'blocked';
    }
  });
  ok(inner === 'blocked', 'a differently-spelled path to the same file hits the same lock (and is therefore not reentrant)');
}

{
  const got = await withFollowupsLock(followups, () => 'value');
  ok(got === 'value', 'whatever fn returns is what the caller gets');
}

rmSync(dir, { recursive: true, force: true });
ok(!existsSync(dir), 'fixture cleaned up');
