import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-outcome-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
const { loadApplications } = await import('../../agent/applications.mjs');
const { saveKit } = await import('../../agent/kits.mjs');
const { afterNo, fileOutcome, lessons, reasonsFor, stageReached, whyEnded } = await import('../../agent/outcome.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

test('how it ended is filed with Callback, leaves the status alone and comes back in practice', async () => {
  await makeDemo(root, { pdfs: false });
  const no = loadApplications(root).find((entry) => entry.status === 'Rejected');
  assert.deepEqual(lessons(root), []);
  saveKit(no.n, { outcome: { stage: 'The first call', reason: 'A skill I lack', said: 'more hands-on Spark', at: '2027-01-02T00:00:00Z' } }, root);
  assert.equal(await fileOutcome(no.n, no, root), true);
  const folder = path.join(root, 'data', 'outcomes');
  const journal = readFileSync(path.join(folder, readdirSync(folder)[0], 'outcome.md'), 'utf8');
  assert.match(journal, /The first call[\s\S]*more hands-on Spark/);
  assert.equal(loadApplications(root).find((entry) => entry.n === no.n).status, 'Rejected');
  assert.match(lessons(root)[0], new RegExp(`${no.company}, at "The first call": A skill I lack. They wrote: "more hands-on Spark"`));
});

test('when they change their mind while I file it, the newer status stays and is filed instead', async () => {
  const tracker = path.join(root, 'data', 'applications.md');
  const offer = loadApplications(root).find((entry) => entry.status === 'Offer');
  saveKit(offer.n, { outcome: { stage: null, reason: 'I turned the offer down', said: null, at: '2027-01-02T00:00:00Z' } }, root);
  writeFileSync(tracker, readFileSync(tracker, 'utf8').replace('| Offer |', '| Hired |'));
  assert.equal(await fileOutcome(offer.n, { ...offer, status: 'Discarded' }, root), true);
  assert.equal(loadApplications(root).find((entry) => entry.n === offer.n).status, 'Hired');
  const folder = path.join(root, 'data', 'outcomes');
  const journal = readFileSync(path.join(folder, readdirSync(folder).find((name) => name.startsWith(`${offer.row}_`)), 'outcome.md'), 'utf8');
  assert.deepEqual([/Outcome Type\*\*: hired/.test(journal), /offer_declined/.test(journal)], [true, false]);
});

test('a reason Callback has no name for is only kept', async () => {
  const [entry] = loadApplications(root);
  saveKit(entry.n, { outcome: { stage: null, reason: "It was not for me", said: null, at: '2027-01-02T00:00:00Z' } }, root);
  assert.equal(await fileOutcome(entry.n, { ...entry, status: 'Discarded' }, root), false);
  assert.deepEqual(reasonsFor('Applied'), []);
});

test('one they closed because they took another job is not asked about', () => {
  assert.equal(whyEnded({ out_since: '2027-01-02' }, 'Discarded').reason, 'I took another job');
  assert.equal(whyEnded({ out_since: '2027-01-02', outcome: { reason: 'They never answered' } }, 'Discarded').reason, 'They never answered', 'their own words come first');
  assert.deepEqual([whyEnded({}, 'Discarded'), whyEnded({ out_since: '2027-01-02' }, 'Rejected'), whyEnded(null, 'Discarded')], [undefined, undefined, undefined]);
});

test('how far it got is read from what happened', () => {
  const real = { kind: 'real', job: { n: '4' } };
  assert.deepEqual([stageReached({ n: '004' }), stageReached({ n: '004', test: {} }), stageReached({ n: '004', interview_on: '2027-01-01' }), stageReached({ n: '004' }, [real, real])], ['No call yet', 'Their test', 'The first call', 'The later rounds']);
});

test('after a no I say what it means and who is still in play, and never make it up', () => {
  const at = (company, stage, more) => ({ company, stage, status: '', ...more });
  assert.equal(afterNo('No call yet', []), 'They never spoke to you, so it says little about how you would do the job.');
  assert.equal(afterNo('Their test', [at('Kite', 'interview'), at('Sol', 'applied'), at('Orbit', 'applied'), at('Doubt Co', 'ready', { doubt: true }), at('Second Co', 'ready', { after: {} }), at('Old Co', 'closed')]),
    'They liked what you sent, so your CV did its work. Kite is still talking to you.');
  assert.match(afterNo('The first call', ['A', 'B', 'C', 'D'].map((company) => at(company, 'ready'))), /4 companies are ready for you to send\.$/);
});
