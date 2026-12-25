// docs/SCRIPTS.md once left modes/_profile.md out of the files doctor asks for.

import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const scripts = readFileSync(join(ROOT, 'docs/SCRIPTS.md'), 'utf8');

test('SCRIPTS.md lists every file doctor treats as a setup prerequisite', () => {
  const start = scripts.indexOf('## doctor\n');
  assert.ok(start >= 0, 'docs/SCRIPTS.md has a doctor section');
  const section = scripts.slice(start, scripts.indexOf('\n## ', start + 1));
  for (const file of ['cv.md', 'config/profile.yml', 'modes/_profile.md', 'portals.yml']) {
    assert.ok(section.includes(file), `doctor section names ${file}`);
  }
});
