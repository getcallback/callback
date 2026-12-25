import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { startPractice, startReal } from '../../agent/interview.mjs';
import { loadKit, saveKit } from '../../agent/kits.mjs';
import { lookBack, warningLevel } from '../../agent/redflags.mjs';

const sign = (kind, round) => ({ kind, round, what: 'They did it.', quote: 'nobody knew' });

test('one moment is not a warning, and the same thing in two rounds counts double', () => {
  assert.equal(warningLevel([sign('scope', 1)]), 'none');
  assert.equal(warningLevel([sign('scope', 1), sign('scope', 1)]), 'none');
  assert.equal(warningLevel([sign('scope', 1), sign('scope', 2)]), 'caution');
  assert.equal(warningLevel([sign('scope', 1), sign('scope', 2), sign('process', 1), sign('process', 2)]), 'warning');
});

test('only real interviews at that company count, and Callback gets its own file', async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'cb-signs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  saveKit('001', { company: 'Acme Pvt Ltd', title: 'AI Engineer' }, root);
  let asked = null;
  const ask = async ({ prompt, check }) => {
    asked = prompt;
    const made = { signs: [sign('scope', 1), sign('scope', 2)], means: 'The job is not settled yet.', ask: ['Who decides what I work on?'] };
    assert.equal(check(made), null);
    assert.match(check({ ...made, signs: [{ ...sign('scope', 2), quote: 'never said' }] }), /not in round 2/);
    return made;
  };
  startPractice({ round: 'manager' }, root);
  startReal({ company: 'Other', date: '2027-01-01', told: 'Fine.' }, root);
  assert.equal(await lookBack('001', root, ask), null);
  assert.equal(asked, null);
  startReal({ company: 'Acme', round: 'manager', date: '2027-01-02', told: 'I asked what the job was and nobody knew.' }, root);
  startReal({ company: 'Acme', round: 'design', date: '2027-01-05', told: 'Again, nobody knew who I would report to.' }, root);
  assert.equal((await lookBack('001', root, ask)).level, 'caution');
  assert.doesNotMatch(asked, /Fine\./);
  assert.match(loadKit('001', root).signs.signs[0].round, /^Hiring manager, 2027-01-02$/);
  assert.match(readFileSync(path.join(root, 'interview-prep', 'acme-pvt-ltd-redflags.md'), 'utf8'), /\*\*Warning level:\*\* ⚠️ Enter with eyes open[\s\S]*\| Scope ambiguity \| 2\/2 \| pattern \|/);
});
