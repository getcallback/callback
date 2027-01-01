// Jobs kept for later. Everyone here is made up.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { writeWhole } from '../../agent/kits.mjs';
import { exceptLater, keepForLater, laterOn } from '../../agent/later.mjs';
import { today } from '../../agent/today.mjs';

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

test('Today names no job they keep for later, and says where the good ones wait instead of that nothing fits', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'later-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const now = Date.parse('2027-03-01T10:00');
  const good = (id, company) => ({ id, ids: [id], company, title: 'Data Engineer', view: 'best', score: 4.5, foundAt: '2027-03-01T08:00:00', posted: '2027-03-01', tracked: null, read: { closes_on: null, top_reason: 'It is your main work.' } });
  const jobs = [good('a', 'Fernhill'), good('b', 'Tidewell')];
  const next = () => today({ ...exceptLater({ jobs, applications: [] }, root, new Date(now)), now, looks: '07:00' }).next;
  keepForLater(['a'], true, root, new Date(now));
  assert.equal(next().title, 'Tidewell looks right for you.');
  keepForLater(['b'], true, root, new Date(now));
  const { title, why, href } = next();
  assert.deepEqual([title, why.split('.')[0], href], ['No other job fits you well yet.', 'Two good jobs wait under Kept for later', '/jobs?view=later']);
  const applied = { ...jobs[0], view: 'applied' };
  const left = exceptLater({ jobs: [applied], applications: [{ n: '1', job_id: 'a', stage: 'ready' }, { n: '2', job_id: 'a', stage: 'applied' }] }, root, new Date(now));
  assert.deepEqual([left.jobs[0].view, left.applications.map(({ n }) => n)], ['applied', ['2']], 'what they sent goes on, and what waits to be sent waits with its job');
});
