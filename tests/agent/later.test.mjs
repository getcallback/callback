// Jobs kept for later. Everyone here is made up.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { writeWhole } from '../../agent/kits.mjs';
import { keepForLater, laterOn } from '../../agent/later.mjs';

const at = (day) => new Date(`2027-03-${day}T10:00`);
const job = (closes_on, ...ids) => ({ ids, read: { closes_on } });

test('a job kept for later comes back by itself three days before its post closes, and not on the day they put it aside', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'later-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(laterOn(root)(job(null, 'a')), null, 'nobody has kept anything yet');
  keepForLater(['a', 'a2'], true, root, at('01'));
  const on = (day, closes = '2027-03-12') => laterOn(root, at(day))(job(closes, 'a2', 'a'));
  assert.deepEqual([on('01'), on('08'), on('09'), on('12'), on('13'), on('09', null)], ['aside', 'aside', 'back', 'back', 'aside', 'aside'], 'also under another link, and it stays theirs after it closed');
  keepForLater(['a2', 'a'], true, root, at('11'));
  assert.deepEqual([on('11'), on('12')], ['aside', 'back']);
});

test('taking one back leaves the others, and a job I have not read can be kept too', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'later-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeWhole(path.join(root, 'data', 'later.json'), '{"a":"2027-03-01","b":"2027-03-01"}');
  keepForLater(['a2', 'a'], false, root, at('02'));
  assert.deepEqual([laterOn(root, at('02'))(job(null, 'a')), laterOn(root, at('02'))({ ids: ['b'], read: null })], [null, 'aside']);
});
