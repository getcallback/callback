// No file in git holds a path of one person's computer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

test('no script or document names a home folder', () => {
  const r = spawnSync('git', ['grep', '-n', '/Users/', '--', '*.mjs', '*.sh', '*.md', '*.yml',
    // These two hold the pattern, or the path of a made-up person.
    ':!tests/absolute-paths.test.mjs', ':!tests/agent/report.test.mjs'], { cwd: join(import.meta.dirname, '..'), encoding: 'utf8' });
  // Exit 1 is "nothing found". Any other end means that git did not look.
  assert.equal(r.status, 1, r.stdout + r.stderr);
});
