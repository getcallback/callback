// tests/verify-cv-facts-linked-metrics.test.mjs — a built CV's bullets still
// hold their Markdown links, because generate-pdf.mjs renders them. The gate
// read "[900](https://…) users" as one token and passed the invented figure,
// and read a figure in a link's URL as a claim the page never makes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

for (const [name, bullet, status] of [
  ['an invented figure inside a link is blocked', 'Built it for [900](https://example.com/n) users.', 1],
  ['a figure only in a link target is not a claim', 'Built it for [40 users](https://example.com/900-users/x).', 0],
]) {
  test(name, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'co-facts-link-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'cv.md'), '# Jane Doe\n## Work Experience\n### Acme\n**Engineer**\n2020 - 2024\n- Built it for 40 users.\n');
    writeFileSync(join(dir, 'cv.html'), `<div class="job"><ul><li>${bullet}</li></ul></div>`);
    const run = spawnSync(process.execPath, [join(ROOT, 'engine/verify-cv-facts.mjs'), join(dir, 'cv.html'), '--source', join(dir, 'cv.md')], { cwd: dir, encoding: 'utf8', timeout: 20_000 });
    assert.equal(run.status, status, run.stdout + run.stderr);
  });
}
