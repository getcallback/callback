/** What I tell them by myself: only what a good agent would phone for, at hours that people keep, and never twice. A made-up person, made-up companies and a screen that only writes down what it was given. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

// A home of its own, and a launchctl that does nothing: the morning run of this Mac is never touched.
const home = mkdtempSync(path.join(os.tmpdir(), 'callback-alerts-'));
for (const dir of ['bin', 'Library/LaunchAgents', 'data']) mkdirSync(path.join(home, dir), { recursive: true });
for (const name of ['launchctl', 'systemctl']) writeFileSync(path.join(home, 'bin', name), '#!/bin/sh\n', { mode: 0o755 });
Object.assign(process.env, { HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), LOCALAPPDATA: path.join(home, 'local'), PATH: `${path.join(home, 'bin')}${path.delimiter}${process.env.PATH}`, CALLBACK_ROOT: home });
const { areRefused, morningMaySay, sayInMorning, sees, toTell } = await import('../../agent/alerts.mjs');
const { applicationsNow } = await import('../../agent/applications.mjs');
const { look } = await import('../../agent/follows.mjs');
const { saveKit, writeWhole } = await import('../../agent/kits.mjs');
const { install, isMissed, morning, schedule, uninstall } = await import('../../agent/morning.mjs');
const { startReal } = await import('../../agent/interview.mjs');
test.after(() => rmSync(home, { recursive: true, force: true }));

const root = home;
const file = (...names) => path.join(root, 'data', ...names);
const put = (name, value) => writeWhole(file(name), JSON.stringify(value));
/** "10:30" on a day of February 2027. The 10th is a Wednesday. */
const at = (time, day = 10) => new Date(`2027-02-${day}T${time}`);
let mock;
let searches = 0;
const seen = (when) => { mkdirSync(file('work'), { recursive: true }); writeFileSync(file('work', 'seen'), ''); utimesSync(file('work', 'seen'), when, when); };
/** Start anew: these applications, each as [company, status, what I know of it], and Callback last in front of them the day before. */
function begin(t, ...rows) {
  mock = t.mock.timers;
  mock.reset();
  mock.enable({ apis: ['Date'], now: at('10:00') });
  for (const name of ['told.json', 'morning.json', 'work', 'applications', 'interviews', 'first-meeting.json', 'today.json']) rmSync(file(name), { recursive: true, force: true });
  writeWhole(file('applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n${rows.map(([company, status], i) => `| ${i + 1} | 2027-02-01 | ${company} | AI Engineer | 4.4/5 | ${status} | x | [00${i + 1}](reports/00${i + 1}-x.md) | | https://a.example/${i + 1} |\n`).join('')}`);
  rows.forEach(([company, , kit], i) => saveKit(String(i + 1), { company, title: 'AI Engineer', ...kit }, root));
  seen(at('18:00', '09'));
}
/** One look of the app at that moment. What it put on the screen, as sentences or with the page. */
async function told(when, { show = () => {}, page = false } = {}) {
  mock.setTime(when.getTime());
  const heard = [];
  await look(root, { app: true, start: () => {}, search: () => { searches += 1; }, now: new Date(), show: async (text, place) => { await show(); heard.push(page ? [text, place] : text); } });
  return heard;
}
const wrote = (kind, when, over = {}) => ({ replies: [{ at: when.toISOString(), kind, text: 'Hello Tara', ...over }] });
const talk = (time, over = {}) => ({ interview_on: '2027-02-10', interview: { on: '2027-02-10', at: time, starts: at(time).toISOString(), minutes: null, round: 'coding', ...over } });
const onlyWithMornings = { skip: !schedule(root).can && 'this computer cannot start a morning by itself' };

test('what a company wrote at night is said at eight, once, and a no never is', onlyWithMornings, async (t) => {
  begin(t, ['Kitebird', 'Applied', wrote('offer', at('22:40'))], ['Oakline', 'Applied', wrote('rejection', at('22:41'))], ['Lumen', 'Applied', wrote('test', at('22:42'), { test: { what: 'A search box', on: '2027-02-12', at: '18:00' } })], ['Harbour', 'Applied', wrote('interview', at('22:43'), { interview: { on: '2027-02-11', at: '15:00', round: 'coding' } })]);
  await install(root);
  t.after(() => uninstall(root));
  assert.deepEqual([await told(at('22:46')), await told(at('07:59', 11))], [[], []]);
  assert.deepEqual(await told(at('08:00', 11), { page: true }), [['Kitebird made you an offer.', '/applications/1#offer'], ['Lumen sent you a test. It is due tomorrow at 6 pm.', '/applications/3#next'], ['Harbour wants to talk to you today at 3 pm.', '/applications/4#next']]);
  assert.deepEqual(await told(at('08:01', 11)), []);
  await uninstall(root);
});

test('no more than three a day, and the one before an interview comes on top, at any hour', onlyWithMornings, async (t) => {
  const offers = ['Kitebird', 'Oakline', 'Lumen', 'Harbour'];
  begin(t, ...offers.map((name) => [name, 'Applied', {}]), ['Newton', 'Interview', talk('22:30')], ['Sol', 'Interview', talk('11:30', { round: 'recruiter' })]);
  await install(root);
  assert.deepEqual(await told(at('10:29')), []);
  assert.deepEqual(await told(at('10:30'), { page: true }), [['Your call with Sol begins at 11:30 am.', '/applications/call?n=6']]);
  offers.forEach((_, i) => saveKit(String(i + 1), wrote('offer', at('10:40')), root));
  assert.deepEqual(await told(at('10:41')), ['Kitebird made you an offer.', 'Oakline made you an offer.', 'Lumen made you an offer.']);
  assert.deepEqual(await told(at('21:30'), { page: true }), [['Your interview at Newton begins at 10:30 pm.', '/interviews?application=5']]);
  assert.deepEqual(await told(at('21:40')), [], 'said once');
  assert.deepEqual(await told(at('08:00', 11)), ['Harbour made you an offer.', 'How did it go at Newton?', 'How did it go at Sol?'], 'and the next day has three of its own');
  await uninstall(root);
});

test('nothing while Callback is in front of them, and nothing that they have seen there since', onlyWithMornings, async (t) => {
  begin(t, ['Kitebird', 'Applied', wrote('offer', at('09:00'))], ['Newton', 'Interview', talk('11:00')]);
  await install(root);
  seen(at('10:09'));
  assert.deepEqual(await told(at('10:09')), []);
  assert.deepEqual(await told(at('10:11')), ['Your interview at Newton begins at 11 am.'], 'the offer they have read, and the interview they can still forget');
  rmSync(file('work', 'seen'));
  saveKit('1', wrote('offer', at('10:12')), root);
  assert.deepEqual([await told(at('10:13')), existsSync(file('work', 'seen'))], [[], true], 'after an update nothing old is told');
  t.mock.timers.reset();
  const old = new Date(Date.now() - 60_000);
  utimesSync(file('work', 'seen'), old, old);
  sees(root);
  assert.ok(Date.now() - statSync(file('work', 'seen')).mtimeMs < 5_000, 'the page says that it is in front');
  await uninstall(root);
});

test('after a talk I ask how it went, unless they said so or it did not happen', onlyWithMornings, async (t) => {
  begin(t, ['Newton', 'Interview', talk('10:00')], ['Sol', 'Interview', talk('10:00', { round: 'recruiter' })], ['Kitebird', 'Interview', talk('10:00', { minutes: 20 })], ['Oakline', 'Interview', { ...talk('10:00', { minutes: 10 }), interview_on: null, no_show: { on: '2027-02-10', at: at('10:20').toISOString() } }], ['Lumen', 'Rejected', talk('10:00', { minutes: 10 })], ['Harbour', 'Interview', talk('10:00', { minutes: 10 })]);
  await install(root);
  startReal({ n: '6', round: 'coding', date: '2027-02-10', told: 'It went well.' }, root);
  assert.deepEqual(await told(at('10:19')), []);
  assert.deepEqual(await told(at('10:20'), { page: true }), [['How did it go at Kitebird?', '/interviews?open=real&job=3']]);
  assert.deepEqual([await told(at('10:44')), await told(at('10:45'))], [[], ['How did it go at Sol?']]);
  assert.deepEqual([await told(at('11:14')), await told(at('11:15'))], [[], ['How did it go at Newton?']]);
  await uninstall(root);
});

test('an alert that could not be shown is not kept as said, and comes again half an hour later', onlyWithMornings, async (t) => {
  const said = t.mock.method(console, 'error', () => {});
  begin(t, ['Kitebird', 'Applied', wrote('offer', at('09:00'))]);
  await install(root);
  let tries = 0;
  const refuse = () => { tries += 1; throw Object.assign(new Error('no'), { refused: true }); };
  assert.deepEqual([await told(at('10:00'), { show: refuse }), await told(at('10:01'), { show: refuse }), tries], [[], [], 1]);
  assert.equal(said.mock.callCount(), 1);
  assert.equal(await areRefused(root, { app: null }), true, 'during an update the window is of the version before, and Settings still opens');
  assert.deepEqual([await areRefused(root, { ask: async () => 3 }), await areRefused(root, { ask: async () => 0 }), await areRefused(root, { ask: () => assert.fail('they allowed it') })], [true, false, false], 'Settings says so until they allow it');
  assert.deepEqual([await told(at('10:02'), { show: refuse }), await told(at('10:33'))], [[], ['Kitebird made you an offer.']]);
  await uninstall(root);
});

test('the first job of the first meeting, and the days after signing that have one', onlyWithMornings, async (t) => {
  begin(t, ['Kitebird', 'Evaluated', { cv: {}, letter: 'Dear team', url: 'https://a.example/1' }]);
  const [{ job_id: id }] = await applicationsNow(root);
  put('first-meeting.json', { first: { id, ready: true } });
  put('work/a.json', { id: 'a', kind: 'first', subject: 'all', status: 'done', addedAt: at('09:00').toISOString(), endedAt: at('09:10').toISOString() });
  assert.deepEqual(await told(at('10:00')), [], 'nobody gave me their yes to alerts yet');
  await install(root);
  assert.deepEqual(await told(at('10:00'), { page: true }), [['Your first application is ready: AI Engineer at Kitebird.', '/start']]);

  begin(t, ['Kitebird', 'Hired', { settle: { start_on: '2027-02-10' } }]);
  assert.deepEqual(await told(at('08:00')), ['Your first day at Kitebird is today.']);
  assert.deepEqual(await told(at('12:00')), []);
  await uninstall(root);
});

test('what the morning found waits for eight while the app runs, and without the app the morning says it itself', onlyWithMornings, async (t) => {
  begin(t);
  await install(root);
  mock.setTime(at('07:20').getTime());
  const heard = [];
  const found = { text: 'One application is ready for you to send: Sol.', place: '/jobs' };
  await sayInMorning(root, found, { show: (text) => heard.push(text), running: async () => true });
  assert.deepEqual([heard, morningMaySay(root)], [[], false], 'one thing each morning');
  assert.deepEqual([await told(at('07:59')), await told(at('08:00'), { page: true }), await told(at('08:01'))], [[], [[found.text, found.place]], []]);
  mock.setTime(at('07:20', 11).getTime());
  assert.equal(morningMaySay(root), true);
  await sayInMorning(root, found, { show: (text) => heard.push(text), running: async () => false });
  assert.deepEqual(heard, [found.text]);
  put('morning.json', { said: [{ on: '2027-02-12', text: 'Sol wrote.' }] });
  assert.equal(morningMaySay(root, '2027-02-12'), false, 'what an older version said still counts');
  await uninstall(root);
});

test('without the app the morning says what a company wants, and never that it said no', async (t) => {
  const run = async (kind, show = () => {}) => {
    begin(t, ['Kitebird', 'Applied', wrote(kind, at('09:00'))]);
    const heard = [];
    await morning(root, { look: async () => ({ looked: true }), start: () => rmSync(file('work'), { recursive: true, force: true }), everyMs: 1, alert: async (text) => { show(); heard.push(text); }, ask: async () => ({ habits: [], limits: [] }) });
    return heard;
  };
  t.mock.method(console, 'error', () => {});
  assert.deepEqual(await run('offer'), ['Kitebird made you an offer.']);
  assert.deepEqual(await run('rejection'), []);
  assert.deepEqual(await run('offer', () => { throw new Error('no screen'); }), []);
  assert.ok(JSON.parse(readFileSync(file('morning.json'), 'utf8')).untold, 'one that could not be shown is said by the next start');
});

test('a morning that did not begin by a quarter to eight is begun by the app, once', onlyWithMornings, async (t) => {
  begin(t);
  assert.equal(isMissed(root, at('09:00')), false, 'they never asked for it');
  await install(root);
  const plist = [path.join(home, 'Library', 'LaunchAgents', 'app.callback.morning.plist'), path.join(home, '.config', 'systemd', 'user', 'callback-morning.timer'), path.join(home, 'local', 'Callback', 'morning.json')].find((name) => existsSync(name));
  utimesSync(plist, at('12:00', '09'), at('12:00', '09'));
  put('work/a.json', { id: 'a', kind: 'find', subject: 'all', status: 'running', addedAt: at('07:44').toISOString() });
  assert.equal(isMissed(root, at('07:46')), false, 'it is running');
  rmSync(file('work', 'a.json'));
  put('morning.json', { at: at('07:40').toISOString(), problems: [] });
  assert.equal(isMissed(root, at('07:46')), false, 'it is done');
  put('morning.json', { at: at('07:40', '09').toISOString(), problems: [] });
  searches = 0;
  const begun = async (when) => { await told(when); return searches; };
  assert.deepEqual([await begun(at('07:45')), await begun(at('07:46')), await begun(at('07:47')), await begun(at('07:46', 11))], [0, 1, 1, 2]);
  utimesSync(plist, at('07:30', 12), at('07:30', 12));
  assert.equal(await begun(at('09:00', 12)), 2, 'switched on after seven, it begins tomorrow');
  await uninstall(root);
});
