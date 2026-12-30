import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { localToday } from '../../engine/lib/local-today.mjs';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-outcome-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
const { applicationsNow, loadApplications } = await import('../../agent/applications.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { endedLate } = await import('../../web/src/lib/applications.mjs');
const { afterNo, leftToDo, fileOutcome, forgetWhy, lessons, reasonsFor, stageReached, STAGES, statusesBefore, whyEnded } = await import('../../agent/outcome.mjs');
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
  const tracker = () => readFileSync(path.join(root, 'data', 'applications.md'), 'utf8');
  assert.match(tracker(), /A skill I lack, after: The first call/);
  await forgetWhy(no.row, root);
  assert.deepEqual([/A skill I lack/.test(tracker()), loadKit(no.n, root).outcome], [false, undefined], 'an ending that is taken back takes its reason along');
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

test('a thank-you after a no is offered only when it came late, and is never something to do', async () => {
  assert.deepEqual([STAGES.filter((stage) => endedLate('Rejected', stage)), STAGES.filter((stage) => endedLate('Discarded', stage))], [['The later rounds', 'The last round'], []]);
  const { n, row, company } = loadApplications(root).find((entry) => entry.status === 'Rejected');
  const tracker = path.join(root, 'data', 'applications.md');
  writeFileSync(tracker, readFileSync(tracker, 'utf8').replace(/\| (?:Applied|Responded|Assessment|Interview|Offer|Hired) \|/g, '| Rejected |'));
  const now = async () => { const { due, yours, drafted, draft } = (await applicationsNow(root)).find((entry) => entry.n === n); return [due, yours, drafted, draft]; };
  const { doWork } = await import('../../agent/tasks.mjs'); // it writes into the folder, which the first test needs empty
  let asked;
  await doWork({ kind: 'message', subject: n, input: { purpose: 'after_no', channel: 'Email', received: 'We chose somebody else.', ask: async ({ prompt }) => { asked = prompt; return { subject: 'Thank you', body: 'Hello,\n\nThank you for your time.' }; } } }, () => {});
  assert.match(asked, /^Thank the company after it said no[\s\S]*<they_wrote>\nWe chose somebody else\./);
  assert.deepEqual(await now(), [null, false, false, loadKit(n, root).messages[0].at]);
  const log = path.join(root, 'data', 'follow-ups.md');
  const before = existsSync(log) ? readFileSync(log, 'utf8') : '| num | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n';
  writeFileSync(log, `${before.trimEnd()}\n| 900 | ${row} | ${localToday()} | ${company} | x | Email |  | Your closing note |\n`);
  assert.deepEqual(await now(), [null, false, false, null], 'it has gone out, and nothing else has to be going on for me to know');
});

test('one they closed because they took another job is not asked about', () => {
  assert.equal(whyEnded({ out_since: '2027-01-02' }, 'Discarded').reason, 'I took another job');
  assert.equal(whyEnded({ out_since: '2027-01-02', outcome: { reason: 'They never answered' } }, 'Discarded').reason, 'They never answered', 'their own words come first');
  assert.equal(whyEnded({ outcome: { reason: 'I turned the offer down' } }, 'Hired'), undefined, 'they came back with a better one, and it is over no longer');
  assert.deepEqual([whyEnded({}, 'Discarded'), whyEnded({ out_since: '2027-01-02' }, 'Rejected'), whyEnded(null, 'Discarded')], [undefined, undefined, undefined]);
});

test('how far it got is read from what happened', () => {
  const real = { kind: 'real', job: { n: '4' } };
  assert.deepEqual([stageReached({ n: '004' }), stageReached({ n: '004', test: {} }), stageReached({ n: '004', interview_on: '2026-01-01' }), stageReached({ n: '004' }, [real, real])], ['No call yet', 'Their test', 'The first call', 'The later rounds']);
  assert.deepEqual([stageReached({ interview_on: '2026-01-01', offer: {} }), stageReached({}, [], ['Applied', 'Offer', 'Offer', 'Rejected'])], ['The last round', 'The last round'], 'whoever takes an offer back had made one');
  const said = (kind, day, more) => ({ kind, at: `${day}T12:00:00Z`, kept: 'x', ...more });
  const [task, no] = [(day) => said('test', day, { test: {} }), (day) => said('rejection', day)];
  const talk = { interview_on: '2026-01-10', test: {} };
  assert.equal(stageReached({ ...talk, replies: [no('2026-01-20'), task('2026-01-12')] }), 'Their test', 'a call, then a test, then a no');
  assert.equal(stageReached({ n: '004', replies: [no('2026-01-20'), task('2026-01-12')] }, [{ ...real, date: '2026-01-10' }]), 'Their test', 'also when they only told me of the call afterwards');
  assert.equal(stageReached({ ...talk, replies: [no('2026-01-20'), task('2026-01-05')] }), 'The first call', 'the call came last');
  assert.equal(stageReached({ interview_on: '2026-01-10', replies: [no('2026-01-08')] }), 'No call yet', 'a call that a no took away');
  assert.equal(stageReached({ interview_on: '2099-01-10' }), 'No call yet', 'a call that is still ahead');
  assert.equal(stageReached({ interview_on: '2099-01-10', met: { on: '2026-01-10' } }), 'The first call', 'they never had the second one');
  assert.equal(stageReached({ interview_on: '2026-02-10', met: { on: '2026-01-10' } }), 'The later rounds');
});

test('a talk shows in their message and in the status, and the reason in their message counts until they say another', () => {
  const [{ n, row }] = loadApplications(root);
  const no = { kind: 'rejection', at: '2026-01-20T12:00:00Z', kept: 'x', ended: { talked: true, reason: 'More experience', quote: 'more recent experience with React' } };
  assert.equal(stageReached({ replies: [no] }), 'The first call', 'they thank them for the talk');
  const [silent, rang, task] = [{ ...no, ended: { talked: false } }, { at: '2026-01-10T09:00', kept: 'x', call: true, kind: 'other' }, (at) => ({ at, kept: 'x', kind: 'test', test: {} })];
  assert.deepEqual([[silent], [silent, rang], [silent, { ...rang, elsewhere: 'Larkspur' }], [silent, task('2026-01-10T15:00'), rang], [silent, rang, task('2026-01-10T08:00')]].map((replies) => stageReached({ replies })), ['No call yet', 'The first call', 'No call yet', 'Their test', 'The first call'], 'a recruiter who rang spoke to them, whatever their no says');
  const log = path.join(root, 'data', 'status-log.tsv');
  writeFileSync(log, `${existsSync(log) ? readFileSync(log, 'utf8') : ''}${row}\t2026-01-12\tApplied\tInterview\tweb\n${row}\t2026-01-20\tInterview\tRejected\tweb\n`);
  const before = statusesBefore(row, root);
  assert.equal(stageReached({}, [], before), 'The first call', 'they said it was an interview, and gave no day');
  assert.equal(stageReached({ interview_on: '2026-01-25', replies: [{ ...no, ended: null }] }, [], before), 'No call yet', 'the no came before the day');
  saveKit(n, { outcome: undefined, replies: [no] }, root);
  assert.match(lessons(root).join('\n'), /at "The first call": More experience\. They wrote: "more recent experience with React"/);
  saveKit(n, { outcome: { stage: 'The first call', reason: 'Pay', said: null, at: '2027-01-02T00:00:00Z' } }, root);
  assert.doesNotMatch(lessons(root).join('\n'), /More experience/, 'their own word comes first');
});

test('a no after both had signed does not say that nothing is left to do', () => {
  assert.equal(leftToDo(['Interview', 'Offer', 'Offer', 'Hired', 'Hired', 'Rejected']), 'You had both signed, so this may not be over. Ask an employment lawyer before you answer them.');
  assert.equal(leftToDo(['Offer', 'Hired', 'Hired', 'Offer', 'Offer', 'Rejected']), 'You have nothing to do here.', 'they had undone it before');
  assert.equal(leftToDo([]), 'You have nothing to do here.');
});

test('after a no I say what it means and who is still in play, and never make it up', () => {
  const at = (company, stage, more) => ({ company, stage, status: '', ...more });
  assert.equal(afterNo('No call yet', []), 'They never spoke to you, so it says little about how you would do the job.');
  assert.equal(afterNo('Their test', [at('Kite', 'interview'), at('Sol', 'applied'), at('Orbit', 'applied'), at('Doubt Co', 'ready', { doubt: true }), at('Second Co', 'ready', { after: {} }), at('Old Co', 'closed'), at('Fake Co', 'interview', { scam: 'They ask for money.' })]),
    'They liked what you sent, so your CV did its work. Kite is still talking to you.');
  assert.match(afterNo('Their test', [at('Kite', 'applied', { called: true }), at('Sol', 'applied')]), /\. Sol has your application\.$/, 'who only called them has none');
  assert.match(afterNo('Their test', [at('Kite', 'interview'), at('Sol', 'applied', { status: 'Responded' })]), /Kite and Sol are still talking to you\.$/, 'one that wrote back talks to them too');
  assert.deepEqual([false, true].map((offered) => reasonsFor('Discarded', offered).includes('They never answered')), [true, false]);
  assert.match(afterNo('The first call', ['A', 'B', 'C', 'D'].map((company) => at(company, 'ready'))), /4 companies are ready for you to send\.$/);
});
