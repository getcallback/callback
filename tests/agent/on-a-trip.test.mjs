/** A made-up person from India whose computer goes with them: what was saved at home, on the clock of the place they are in. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';

process.env.TZ = 'Asia/Kolkata';
const root = mkdtempSync(path.join(tmpdir(), 'on-a-trip-'));
process.env.CALLBACK_ROOT = root;
test.after(() => rmSync(root, { recursive: true, force: true }));
const { isBooked, loadApplications } = await import('../../agent/applications.mjs');
const { makeDemo } = await import('../../agent/demo.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { interviewCalendar, keepReply, momentOf, setInterview, undoReply } = await import('../../agent/reply.mjs');
const { setStatus } = await import('../../agent/status.mjs');
const { addTest } = await import('../../agent/test-task.mjs');
const { today } = await import('../../agent/today.mjs');
await makeDemo(root, { pdfs: false });
mock.timers.enable({ apis: ['Date'], now: Date.parse('2031-01-06T06:30Z') }); // a Monday, at noon in India

const application = (company) => loadApplications(root).find((entry) => entry.company === company);
const [{ n: meets, row }, { n: tested, row: other }] = ['Saltmarsh', 'Kestrel Maps'].map(application);
/** What Today says of these two on a computer in `zone`. */
function says(zone, now = Date.now()) {
  process.env.TZ = zone;
  mock.timers.setTime(typeof now === 'string' ? Date.parse(now) : now);
  const { next, waiting } = today({ jobs: [], applications: loadApplications(root).filter(({ n }) => n === meets || n === tested) });
  return [next, ...waiting].map(({ title }) => title);
}
const at = (zone, act) => { process.env.TZ = zone; return act(); };
const saved = () => readFileSync(path.join(root, 'data', 'applications', `${meets.padStart(3, '0')}.json`), 'utf8');

test('an interview and a test stand on the clock of the computer, and the clock at home stands beside the interview', async () => {
  for (const n of [meets, tested]) saveKit(n, { replies: [], messages: [], interview: null, interview_on: null, hear_by: null, test: null }, root);
  await setStatus(root, row, 'Interview', '--force');
  await setStatus(root, other, 'Assessment', '--force');
  setInterview(meets, { date: '2031-01-08', time: '10:00' }, root);
  await addTest(tested, { what: 'Build a small search service', hand_in: 'link', ...momentOf({ date: '2031-01-07', time: '18:00' }) }, root);
  const file = saved();
  const moment = '2031-01-07T05:00Z';
  assert.deepEqual(says('Asia/Kolkata', moment), ["Kestrel Maps's test is due in 7 hours, today at 6 pm.", 'Saltmarsh interviews you tomorrow at 10 am.'], 'nobody who stays at home reads anything new');
  assert.deepEqual(says('Europe/Berlin', moment), ["Kestrel Maps's test is due in 7 hours, today at 1:30 pm.", 'Saltmarsh interviews you tomorrow at 5:30 am your time (10:00 in Kolkata).']);
  assert.deepEqual(says('America/Los_Angeles', moment), ["Kestrel Maps's test is due in 7 hours, on Tuesday at 4:30 am.", 'Saltmarsh interviews you tomorrow at 8:30 pm your time (10:00 on Wednesday 8 January in Kolkata).'], 'on the evening before');
  assert.equal(application('Saltmarsh').interview_on, '2031-01-07');
  assert.equal(says('America/Los_Angeles', '2031-01-08T01:00Z')[0], 'Saltmarsh interviews you today at 8:30 pm your time (10:00 on Wednesday 8 January in Kolkata).');
  assert.equal(saved(), file, 'looking at it writes nothing');
  const calendar = ['Asia/Kolkata', 'America/Los_Angeles'].map((zone) => at(zone, () => interviewCalendar(loadKit(meets, root)).match(/DTSTART.*/)[0]));
  assert.deepEqual(calendar, ['DTSTART:20310108T043000Z', 'DTSTART:20310108T043000Z']);
});

test('what they change on the trip is of the clock they look at, and Undo gives back what stood', async () => {
  const [when, now] = [() => { const { interview_on: on, interview_at: hour, interview_there: there } = application('Saltmarsh'); return [on, hour, there]; }, Date.parse('2031-01-07T05:00Z')];
  mock.timers.setTime(now);
  saveKit(meets, { replies: [{ at: '2031-01-07T04:00:00.000Z', text: 'x', kind: 'interview', status: 'Interview', meaning: '', quote: '', asks: [], answer: false, kept: null, test: null, hear_by: null, interview: { ...at('Asia/Kolkata', () => momentOf({ date: '2031-01-09', time: '02:00' })), with: [], notes: [], round: null } }] }, root);
  await at('Asia/Kolkata', () => keepReply(meets, '2031-01-07T04:00:00.000Z', {}, root));
  assert.deepEqual(at('America/Los_Angeles', when), ['2031-01-08', '12:30', '02:00 on Thursday 9 January in Kolkata']);
  await undoReply(meets, '2031-01-07T04:00:00.000Z', root);
  assert.deepEqual([when(), at('Asia/Kolkata', when)], [['2031-01-07', '20:30', '10:00 on Wednesday 8 January in Kolkata'], ['2031-01-08', '10:00', null]]);
  at('Europe/Berlin', () => setInterview(meets, { date: '2031-01-08', time: '09:00' }, root));
  assert.deepEqual([when(), at('Asia/Kolkata', when)], [['2031-01-08', '09:00', null], ['2031-01-08', '13:30', '09:00 in Berlin']]);
});

test('a day without an hour, an older file and a talk that is over', () => {
  const see = (interview, zone = 'America/Los_Angeles') => { saveKit(meets, { interview, interview_on: interview.on }, root); return at(zone, () => { const { on, at: hour, there } = loadKit(meets, root).interview; return [loadKit(meets, root).interview_on, on, hour, there]; }); };
  mock.timers.setTime(Date.parse('2031-01-07T05:00Z'));
  const call = { on: '2031-01-08', at: '10:00', starts: '2031-01-08T04:30:00.000Z' };
  assert.deepEqual(see({ on: '2031-01-08', at: null, starts: null, there: null }), ['2031-01-08', '2031-01-08', null, null]);
  assert.deepEqual(see(call), ['2031-01-07', '2031-01-07', '20:30', '10:00 on Wednesday 8 January UTC+05:30'], 'saved before I kept the zone');
  assert.deepEqual(see(call, 'Asia/Kolkata'), ['2031-01-08', '2031-01-08', '10:00', undefined]);
  assert.deepEqual(see({ ...call, there: '04:30 in London' }, 'Europe/Berlin'), ['2031-01-08', '2031-01-08', '05:30', '04:30 in London']);
  saveKit(meets, { interview: null, interview_on: null, replies: [{ at: '2031-01-07T04:00:00.000Z', interview: { on: null, at: null, starts: null, times: [{ ...call, zone: 'Asia/Calcutta', there: null }] } }] }, root);
  assert.deepEqual(at('Europe/Berlin', () => loadKit(meets, root).replies[0].interview.times.map(({ at: hour, there }) => [hour, there])), [['05:30', '10:00 in Kolkata']], 'a time they can choose, and a city by its name of today');
  // They had it in Los Angeles on Tuesday evening and I saved something after it. Back in India it was still on Tuesday.
  at('America/Los_Angeles', () => setInterview(meets, { date: '2031-01-07', time: '20:30' }, root));
  mock.timers.setTime(Date.parse('2031-01-08T06:00Z'));
  saveKit(meets, { replies: [] }, root);
  assert.deepEqual(at('Asia/Kolkata', () => [loadKit(meets, root).interview_on, isBooked(loadKit(meets, root))]), ['2031-01-07', false]);
});

test('summer time begins between the day it was saved and the interview', () => {
  mock.timers.setTime(Date.parse('2031-03-24T09:00Z'));
  at('Europe/Berlin', () => setInterview(meets, { date: '2031-03-31', time: '10:00' }, root));
  assert.equal(loadKit(meets, root).interview.starts, '2031-03-31T08:00:00.000Z');
  const said = (zone, now) => says(zone, now).find((title) => title.startsWith('Saltmarsh'));
  assert.deepEqual([said('Europe/Berlin'), said('Europe/Berlin', '2031-03-31T06:00Z'), said('Asia/Kolkata')], ['Saltmarsh interviews you on Monday 31 March at 10 am.', 'Saltmarsh interviews you today at 10 am.', 'Saltmarsh interviews you today at 1:30 pm your time (10:00 in Berlin).']);
});
