import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { localToday } from '../../engine/lib/local-today.mjs';
import { awayIn, ClaudeLimitError } from '../../agent/claude.mjs';
import { loadEmployers } from '../../agent/employers.mjs';
import { keepEdit } from '../../agent/habits.mjs';
import { saveKit, writeWhole } from '../../agent/kits.mjs';
import { alertArgs, alertText, draftMessages, findMissingPeople, install, isDue, isUntold, lastLook, launchdPlist, lookOutside, morning, online, renew, researchWanted, rootIn, runsNow, schedule, systemdUnits, throughQueue, uninstall, wentQuiet } from '../../agent/morning.mjs';
import { jobId, savePost } from '../../agent/job-reads.mjs';
import { NO_LINE } from '../../agent/online.mjs';
import { keepForLater } from '../../agent/later.mjs';
import { askedFor, isStarted, onePerCompanyFirst, prepareBest } from '../../agent/prepare-best.mjs';
import { dueForRecheck } from '../../agent/recheck.mjs';
import { partOf, readsAfter } from '../../agent/sources.mjs';
import { setPause } from '../../agent/today.mjs';
import { addWork, listWork, runQueue } from '../../agent/work.mjs';

test('the alert is one sentence, about the most urgent thing', () => {
  const [ready, newJobs] = [[{ company: 'Orbit' }, { company: 'Kite' }], [{ company: 'Sol' }]];
  const interview = { kind: 'interview', title: "You are interviewing with Sol." };
  const quiet = { kind: 'quiet', title: 'Nothing needs you today.' };
  assert.equal(alertText({ next: interview, ready }), interview.title);
  assert.equal(alertText({ next: { kind: 'ready', title: 'Lumen is ready.' }, ready, newJobs }), '2 new jobs are ready for you to send, starting with Orbit.');
  assert.equal(alertText({ next: quiet, newJobs }), 'One new job is worth your time: Sol.');
  assert.equal(alertText({ next: { kind: 'ready', title: 'Lumen closes tomorrow.', closing: 'Closes tomorrow' } }), 'Lumen closes tomorrow.');
  const waiting = [{ kind: 'ready', title: 'Kite closes on Friday.', closing: 'Closes on Friday' }, { kind: 'ready', title: 'Lumen closes today.', closing: 'Closes today' }];
  assert.deepEqual([alertText({ next: interview, waiting, newJobs }), alertText({ next: interview, waiting, newJobs, said: [interview.title] })], [interview.title, 'Lumen closes today.'], 'what they know of on top does not hide a last day');
  for (const next of [quiet, { kind: 'ready', title: 'Lumen is ready.' }, { kind: 'follow-up', title: 'Your follow-up to Sol is ready.' }, { kind: 'person', title: 'Write to Asha at Sol.' }]) assert.equal(alertText({ next }), null, `${next.kind} can wait until they look`);
  assert.equal(alertText({ next: interview, newJobs, said: [interview.title] }), 'One new job is worth your time: Sol.', 'said once is enough');
  assert.deepEqual(['You are waiting for Sol.', 'Sol wants your answer today.'].map((title) => alertText({ next: { kind: 'offer', title } })), [null, 'Sol wants your answer today.'], 'nobody is interrupted to wait');
  assert.deepEqual([alertText({ next: quiet, ready, away: true }), alertText({ next: interview, ready, away: true })], [null, interview.title], 'a break is left alone');
  const out = alertText({ next: quiet, newJobs, signedOut: true });
  assert.equal(alertText({ next: { kind: 'first', title: 'Lumen waits for Claude.' }, signedOut: true }), out, 'work half done does not hide that they have to sign in');
  assert.match(out, /signed out/);
  assert.equal(alertText({ next: quiet, signedOut: true, said: [out] }), null, 'and that is said once too');
});

test('a Mac that has just woken up gets time to come online, and one that stays offline says so', async (t) => {
  let tries = 0;
  const reach = async () => { tries += 1; return tries >= 3; };
  await online({ reach, everyMs: 1 });
  assert.equal(tries, 3);
  await assert.rejects(online({ reach: async () => false, everyMs: 1, forMs: 5 }), /cannot reach Claude/);
  // Asleep between two tries: the clock is hours on, and it waited for a moment.
  let clock = Date.now();
  t.mock.method(Date, 'now', () => (clock += 5 * 3_600_000));
  tries = 0;
  await online({ reach, everyMs: 1 });
});

test('without internet nothing else is looked for, so nothing is kept as not found', async () => {
  const begun = [];
  const part = async (name, work) => { begun.push(name); return work().catch(() => null); };
  const how = { asked: () => assert.fail('there is no line to look with'), reach: async () => false };
  assert.deepEqual([await lookOutside('/nowhere', part, how), begun], [{ looked: false, closed: 0, quiet: [] }, ['Finding and reading jobs']]);
});

test('the places that stopped giving jobs are worth a line, one that did not answer once is not', () => {
  const lines = ['Acme did not answer. I try again next time.', ...readsAfter({ board_counts: [{ company: 'Big Feed', jobs: 0 }] }, { 'Big Feed': { jobs: [900, 900, 0] } }, localToday()).warnings];
  assert.deepEqual(wentQuiet(lines, null), ['I get fewer jobs than before, or none, from Big Feed (none, usually 900). You can switch a place off in Settings.']);
});

test('a page read in part is worth a line when they added it themselves, and not when it is one of the employers on my list', () => {
  const [employer] = loadEmployers();
  const lines = ['Acme', 'Their Board', employer.name, 'My Feed'].map(partOf);
  assert.deepEqual(wentQuiet(lines, { tracked_companies: [{ name: 'Acme' }, { name: employer.name }], job_boards: [{ name: 'Their Board' }] }), lines.slice(0, 2));
});

test('old settings in their files are said once, and again when they change', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  // What the Activity page shows under "I looked for jobs at", from what the scan wrote down.
  const shownAfter = async (...names) => {
    const not_sites = names.filter((name) => name === 'Northwind');
    const old = names.filter((name) => name !== 'Northwind');
    const { warnings } = readsAfter({ retired_settings: old.length ? { 'portals.yml': old } : undefined, not_sites }, {}, localToday());
    await morning(root, { asked: true, start: () => {}, ask: async () => ({ habits: [], limits: [] }), look: async () => ({ looked: true, quiet: wentQuiet([...warnings, partOf('Acme')], { job_boards: [{ name: 'Acme' }] }) }) });
    return JSON.parse(readFileSync(path.join(root, 'data', 'morning.json'), 'utf8')).quiet;
  };
  const line = 'I do not use some of your settings any more. You can delete visa_filter from portals.yml.';
  assert.deepEqual(await shownAfter('visa_filter'), [line, partOf('Acme')]);
  assert.deepEqual(await shownAfter('visa_filter'), [partOf('Acme')], 'once is enough');
  assert.deepEqual(await shownAfter(), [partOf('Acme')]);
  assert.deepEqual(await shownAfter('visa_filter'), [partOf('Acme')], 'also after a look that could not tell');
  assert.deepEqual(await shownAfter('visa_filter', 'salary_filter'), [line.replace('visa_filter', 'visa_filter, salary_filter'), partOf('Acme')]);
  assert.match((await shownAfter('visa_filter', 'salary_filter', 'Northwind'))[0], /^“Northwind” in data\/blacklist\.md is not the address/);
  assert.deepEqual(await shownAfter('visa_filter', 'salary_filter', 'Northwind'), [partOf('Acme')], 'both are said by now');
});

test('a row of the list that cannot be read is named after the morning', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'applications.md'), '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 2 | 2026-01-02 | Globex | Analyst | 4.1/5 | Applied |\n');
  const { quiet } = await morning(root, { asked: true, start: () => {}, ask: async () => ({ habits: [], limits: [] }), look: async () => ({ looked: true, quiet: [] }) });
  assert.equal(quiet.length, 1);
  assert.match(quiet[0], /^I cannot read one row of data\/applications\.md\. Row #2 is not written like the others: "\| 2 \| 2026-01-02 \| Globex \| Analyst \| 4\.1\/5 \| Applied \|"/);
});

test('messages are written the day before, and never twice', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const due = (n, on, over) => ({ n, company: `Co ${n}`, drafted: false, message: { purpose: 'follow_up', on }, ...over });
  assert.equal(draftMessages([due('1', '2026-01-02'), due('2', '2026-01-03'), due('3', '2026-01-01', { drafted: true }), due('4', '2026-01-01', { message: { purpose: 'reply', on: '2026-01-01' } }), due('5', '2026-01-01', { message: { stop: 'Enough.' } }), due('8', '2026-01-01', { owes: true }), { n: '6', message: null }, { n: '7', company: 'Sol', message: null, meets: true, drafted: false }], root, '2026-01-02'), 2);
  assert.deepEqual(listWork(root).map((item) => [item.subject, item.input.purpose, item.input.auto]).sort(), [['1', 'follow_up', true], ['7', 'thank_you', true]]);
});

test('the day before is the day before, also on the night when the clocks change', (t) => {
  const [root, zone] = [mkdtempSync(path.join(tmpdir(), 'morning-')), process.env.TZ];
  t.after(() => { rmSync(root, { recursive: true, force: true }); if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  process.env.TZ = 'Europe/Berlin';
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 9, 25, 0, 30) });
  assert.equal(draftMessages([{ n: '1', company: 'Sol', drafted: false, message: { purpose: 'follow_up', on: '2026-10-26' } }], root), 1);
});

test('what is ready to send and has nobody to write to gets somebody, a few each morning', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ready = (n, over) => ({ n, company: `Co ${n}`, stage: 'ready', doubt: false, after: null, ...over });
  saveKit('3', { people: { at: '2026-01-01T09:00:00Z', found: [] } }, root);
  assert.equal(findMissingPeople([ready('1'), ready('2', { doubt: true }), ready('3'), ready('4', { stage: 'applied' }), ready('5'), ready('6')], root, 2), 2);
  assert.deepEqual(listWork(root).map((item) => [item.kind, item.subject, item.input.auto]).sort(), [['people', '1', true], ['people', '5', true]]);
  const one = listWork(root).find((item) => item.subject === '1');
  writeFileSync(path.join(root, 'data', 'work', `${one.id}.json`), JSON.stringify({ ...one, status: 'failed', stopped: true }));
  assert.equal(findMissingPeople([ready('1')], root), 0, 'what they stopped stays stopped');
});

test('each day I read about two companies they want at most, the ones they named first, and none I read about in the last month', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (file, text) => writeWhole(path.join(root, file), typeof text === 'string' ? text : JSON.stringify(text));
  const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
  put('cv.md', '# CV -- Ira Sample\n\n## Work Experience\n\n### Copperleaf -- Pune\n\n**Engineer**\nMar 2022 - Now\n\n- Built the search\n');
  put('data/companies.json', [['Fernbank', 5], ['Orrery', 5], ['Halden', 4], ['Mosslight', 2], ['Pennant', 3], ['Copperleaf', 5], ['Grindstone', 5], ['Brindle', 5, true], ['Larkspur', 5, 'maybe']].map(([name, fit, client]) => ({ name, fit, client })));
  put('data/blacklist.md', '| Company | Since | Scope | Reason |\n|---|---|---|---|\n| Grindstone | 2026-01-01 | company | |\n');
  put('modes/_profile.md', '## Companies They Want\n\nAsked "Anywhere?" Said by them on 2026-12-01: "Mosslight, or Kestrel Maps"\n');
  put('data/research/fernbank.json', { company: 'Fernbank', at: ago(10), stage: [] });
  put('data/research/orrery.json', { company: 'Orrery', at: ago(40), stage: [{ fact: 'Public.', source: 'https://orrery.example' }] });
  const queued = () => listWork(root).filter(({ kind }) => kind === 'research').map(({ subject, input }) => [subject, input.auto]).sort();
  assert.deepEqual([researchWanted([], root), queued()], [2, [['Mosslight', true], ['Orrery', true]]], 'the one they named, and the best of the rest without fresh research');
  assert.equal(researchWanted([], root), 0, 'two a day');
  const change = (subject, more) => { const one = listWork(root).find((item) => item.subject === subject); put(`data/work/${one.id}.json`, { ...one, ...more }); };
  change('Mosslight', { status: 'failed', stopped: true, addedAt: ago(1) });
  change('Orrery', { status: 'waiting', addedAt: ago(1) });
  assert.equal(researchWanted([], root), 0, 'their plan is used up, so what waits goes first');
  put('data/research/orrery.json', { company: 'Orrery', at: ago(0), stage: [] });
  change('Orrery', { status: 'done' });
  assert.deepEqual([researchWanted([], root), queued()], [1, [['Halden', true], ['Mosslight', true], ['Orrery', true]]], 'the next day only what is left, and not what they stopped');
  put('data/companies.json', [...JSON.parse(readFileSync(path.join(root, 'data', 'companies.json'), 'utf8')), { name: 'Pinwheel', fit: 4 }, { name: 'Sol', fit: 4 }]);
  assert.equal(researchWanted([], root), 1, 'one was read about today, so one more');

  const clear = () => rmSync(path.join(root, 'data', 'work'), { recursive: true, force: true });
  const whole = async (how) => { clear(); await morning(root, { look: async () => ({}), start: () => { for (const item of listWork(root)) if (item.status === 'queued') put(`data/work/${item.id}.json`, { ...item, status: 'done' }); }, alert: () => {}, everyMs: 1, ask: async () => ({ habits: [], limits: [] }), ...how }); return queued().map(([name]) => name); };
  assert.deepEqual(await whole(), ['Halden', 'Mosslight'], 'by itself in the morning');
  assert.deepEqual(await whole({ asked: async () => ({}) }), [], 'and not when they press the button for new jobs');
  assert.deepEqual(await whole({ look: (_root, part) => part('Finding and reading jobs', () => { throw new ClaudeLimitError("You've hit your Opus limit · resets 3:45pm"); }).then(() => ({})) }), [], 'nor when their plan is used up');
  put('data/today.json', { last: ago(30).slice(0, 10) });
  assert.deepEqual(await whole(), [], 'nor while they are away');
  put('data/today.json', { last: localToday(), pause: { from: localToday(), until: new Date(Date.now() + 9 * 86_400_000).toLocaleDateString('en-CA') } });
  assert.deepEqual(await whole(), [], 'nor on a break');
});

test('the Mac is told to run it at 7, with awkward paths escaped', () => {
  const plist = launchdPlist({ node: '/opt/n/bin/node', script: '/opt/a & b/morning.mjs', workDir: '/w', log: '/l' });
  assert.match(plist, /<key>Hour<\/key><integer>7<\/integer>/);
  assert.match(plist, /\/opt\/a &amp; b\/morning\.mjs/);
  assert.match(plist, /<string>\/opt\/n\/bin:/);
  assert.match(plist, /<key>CALLBACK_ROOT<\/key><string>\/w<\/string>/);
  assert.match(plist, /<key>ProcessType<\/key><string>Interactive</);
  assert.match(plist, /morning\.mjs<\/string><string>due<\/string><\/array>[^]*<key>RunAtLoad<\/key><true\/>/, 'and at every login, when it is still due');
  assert.match(launchdPlist({ node: '/n', script: '/s', workDir: '/w', log: '/l', more: [['HTTPS_PROXY', 'http://proxy.example:8080/?a&b']] }), /<\/string><key>HTTPS_PROXY<\/key><string>http:\/\/proxy\.example:8080\/\?a&amp;b<\/string><\/dict>/, 'it reaches Claude the way the app does');
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'plist-')), 'morning.plist');
  writeFileSync(file, plist);
  if (process.platform === 'darwin') execFileSync('plutil', ['-lint', file]);
});

test('a Mac that was off at 7 catches up at the login, once, and not on the day it was switched on after 7', () => {
  const at = (hour, minute = 0, day = 5) => new Date(2026, 10, day, hour, minute);
  const due = (now, { last = at(7, 40, 4), on = at(12, 0, 1) } = {}) => isDue({ last: +last, on: +on }, now);
  assert.deepEqual([due(at(6, 30)), due(at(7)), due(at(9, 15)), due(at(23, 50))], [false, true, true, true]);
  assert.equal(due(at(9, 15), { last: at(7, 40) }), false, 'it ran at 7');
  assert.equal(due(at(7), { last: at(6, 50) }), true, 'they looked before 7');
  assert.equal(due(at(9, 15), { on: at(9, 15) }), false);
  assert.equal(due(at(7), { on: at(6, 50) }), true);
  assert.equal(due(at(9, 15), { last: at(7, 40, 9) }), true, 'a day still to come is from a wrong clock');
  assert.equal(isDue({ last: NaN, on: undefined }, at(9)), true, 'it never ran');
});

test('Linux is told the same, and reads the folder back whatever is in its name', (t) => {
  const work = '/home/tara/100% "mine"';
  const { service, timer } = systemdUnits({ node: '/opt/n/bin/node', script: `${work}/agent/morning.mjs`, workDir: work, log: `${work}/log` });
  assert.match(timer, /OnCalendar=\*-\*-\* 07:00:00\nPersistent=true/);
  assert.match(service, /ExecStart="\/opt\/n\/bin\/node" "\/home\/tara\/100%% \\"mine\\"\/agent\/morning\.mjs"/);
  assert.equal(rootIn(service), work);
  assert.match(systemdUnits({ node: '/n', script: '/s', workDir: '/w', log: '/l', more: [['HTTPS_PROXY', 'http://proxy.example/%20']] }).service, /"CALLBACK_ROOT=\/w" "HTTPS_PROXY=http:\/\/proxy\.example\/%%20"\nExecStart/);
  if (process.platform !== 'linux') return t.diagnostic('systemd reads the files itself only on Linux');
  const dir = mkdtempSync(path.join(tmpdir(), 'units-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const mine = systemdUnits({ node: process.execPath, script: path.join(dir, 'a b.mjs'), workDir: dir, log: path.join(dir, 'log') });
  for (const kind of ['service', 'timer']) writeFileSync(path.join(dir, `callback-morning.${kind}`), mine[kind]);
  const { status, stderr, error } = spawnSync('systemd-analyze', ['--user', 'verify', path.join(dir, 'callback-morning.timer')], { encoding: 'utf8' });
  if (!error) assert.equal(status, 0, stderr);
});

test('on Linux it goes on and off, and what systemd refuses is not shown as on', { skip: !existsSync('/run/systemd/system') }, async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'morning-home-'));
  const { HOME, PATH, XDG_CONFIG_HOME } = process.env;
  t.after(() => { Object.assign(process.env, { HOME, PATH }); if (XDG_CONFIG_HOME) process.env.XDG_CONFIG_HOME = XDG_CONFIG_HOME; rmSync(home, { recursive: true, force: true }); });
  delete process.env.XDG_CONFIG_HOME;
  const systemctl = (code) => writeFileSync(path.join(home, 'systemctl'), `#!/bin/sh\nexit ${code}\n`, { mode: 0o755 });
  Object.assign(process.env, { HOME: home, PATH: home });
  const root = path.join(home, 'callback');
  systemctl(0);
  await install(root);
  assert.equal(schedule(root).installed, true);
  await uninstall(root);
  assert.equal(schedule(root).installed, false);
  systemctl(1);
  await assert.rejects(install(root), /still off/);
  assert.equal(schedule(root).installed, false);
});

test('a job I studied and never wrote for is written in the morning, and one I advised against is not', () => {
  const study = { score: 4.4, decision: 'Apply' };
  assert.deepEqual([null, { evaluation: study }, { evaluation: study, cv: {} }, { evaluation: { ...study, decision: 'Skip' } }, { cv: {} }].map(isStarted), [false, false, true, true, true]);
});

test('a demo can neither take over nor switch off the morning run of the real folder', { skip: process.platform !== 'darwin' }, async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'morning & home-'));
  const was = process.env.HOME;
  t.after(() => { process.env.HOME = was; rmSync(home, { recursive: true, force: true }); });
  process.env.HOME = home;
  const [mine, demo, file] = [path.join(home, 'mine'), path.join(home, 'demo'), path.join(home, 'Library', 'LaunchAgents', 'app.callback.morning.plist')];
  for (const dir of [mine, demo, path.dirname(file)]) mkdirSync(dir, { recursive: true });
  writeFileSync(file, launchdPlist({ node: '/n', script: '/s', workDir: '/w', root: mine, log: '/l' }));
  assert.equal(rootIn(readFileSync(file, 'utf8')), mine);
  assert.deepEqual([schedule(mine).installed, schedule(demo).installed], [true, false]);
  await assert.rejects(install(demo), /belongs to .*mine/);
  await uninstall(demo);
  assert.ok(existsSync(file));
});

test('a new Mac account has no LaunchAgents folder yet, and the morning run makes it', { skip: process.platform !== 'darwin' }, async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'morning-home-'));
  const { HOME, PATH } = process.env;
  t.after(() => { Object.assign(process.env, { HOME, PATH }); rmSync(home, { recursive: true, force: true }); });
  writeFileSync(path.join(home, 'launchctl'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  Object.assign(process.env, { HOME: home, PATH: home }); // only the stand-in can be found, never this Mac's own
  await install(path.join(home, 'callback'));
  assert.equal(schedule(path.join(home, 'callback')).installed, true);
  writeFileSync(path.join(home, 'launchctl'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  await assert.rejects(install(path.join(home, 'callback')), /still off\. Restart your Mac/, 'said in words, and not as the command that failed');
  assert.equal(schedule(path.join(home, 'callback')).installed, false, 'what the Mac refused is not shown as on');
});

test('an update writes the morning run again with the Node and the folder of today, and only when one of them changed', { skip: process.platform !== 'darwin' }, async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'morning-home-'));
  const { HOME, PATH } = process.env;
  t.after(() => { Object.assign(process.env, { HOME, PATH }); rmSync(home, { recursive: true, force: true }); });
  const [root, log, file] = [path.join(home, 'mine'), path.join(home, 'log'), path.join(home, 'Library', 'LaunchAgents', 'app.callback.morning.plist')];
  const launchctl = (code) => { writeFileSync(path.join(home, 'launchctl'), `#!/bin/sh\necho "$1" >> '${log}'\nexit ${code}\n`, { mode: 0o755 }); writeFileSync(log, ''); };
  const asked = () => readFileSync(log, 'utf8').trim();
  const now = () => readFileSync(file, 'utf8');
  launchctl(0);
  Object.assign(process.env, { HOME: home, PATH: home });
  mkdirSync(root);
  await renew(root);
  assert.equal(existsSync(file), false, 'it was off');

  await install(root);
  const right = now();
  launchctl(0);
  await renew(root);
  assert.equal(asked(), '', 'nothing changed, so one that runs now goes on');

  const old = right.replaceAll(path.dirname(right.match(/<array><string>([^<]*)/)[1]), '/old/node/bin');
  writeFileSync(file, old);
  launchctl(1);
  await assert.rejects(renew(root), /did not accept/);
  assert.equal(now(), old, 'it was on, and stays on');
  launchctl(0);
  await renew(root);
  assert.deepEqual([now(), asked()], [right, 'bootout\nbootstrap']);

  // The whole folder moved, and the run with it.
  const moved = launchdPlist({ node: process.execPath, script: '/nowhere/agent/morning.mjs', workDir: '/nowhere', log: '/nowhere/log' });
  writeFileSync(file, moved);
  await renew(root);
  assert.equal(now(), right);
  writeFileSync(file, moved.replace('/nowhere/agent/morning.mjs', path.join(home, 'launchctl')));
  await renew(root);
  assert.notEqual(now(), right, 'a demo that was deleted is not a folder that moved');
});

test('the last run is read back', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(schedule(root).last, null);
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'morning.json'), '{"good":2}');
  assert.equal(schedule(root).last.good, 2);
});

test('a look they ask for is the whole morning, said step by step and without an alert', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  assert.equal(lastLook(root), null);
  const steps = [];
  const with_ = { step: (text) => steps.push(text), start: () => {}, alert: () => assert.fail('they are at the screen'), ask: async () => ({ habits: [], limits: [] }) };
  const job = (id, state) => appendFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${JSON.stringify({ id, state, url: `https://jobs.example.com/${id}`, company: 'Kitebird Labs', title: 'AI Engineer', at: new Date().toISOString(), trust: { verdict: 'closed', reasons: ['It has closed'] } })}\n`);
  job('old', 'closed');
  writeFileSync(path.join(root, 'data', 'pipeline.md'), '- [ ] https://jobs.example.com/waits | Kitebird Labs | AI Engineer | Pune\n');
  // A post I can no longer read takes nothing away from the ones I found.
  const look = async (_root, part, { asked }) => { const found = await part('Finding and reading jobs', asked); job('old', 'unread'); job('new', 'closed'); return { looked: found !== null, closed: 1 }; };
  const result = await morning(root, { ...with_, look, asked: async () => ({ warnings: [] }) });
  assert.deepEqual([result.looked_at, result.closed, result.problems, lastLook(root)], [result.at, 1, [], { at: result.at, left: 1, found: 1, good: 0 }]);
  assert.deepEqual(steps.slice(0, 2), ['Finding and reading jobs', 'Getting jobs ready']);
  await assert.rejects(morning(root, { ...with_, look, asked: async () => { throw new ClaudeLimitError('resets 5pm'); } }), ClaudeLimitError, 'the queue carries on when the account is back');
  const later = await morning(root, { ...with_, since: result.looked_at, look: async () => { job('newer', 'closed'); return { looked: true }; } });
  const whole = await morning(root, { ...with_, since: new Date(Date.parse(result.at) - 60_000).toISOString(), look: async () => ({ looked: true }) });
  assert.deepEqual([later.found, whole.found], [1, 2], 'what I read before a wait is found by the same morning');
  writeFileSync(path.join(root, 'data', 'morning.json'), JSON.stringify(result));
  await assert.rejects(morning(root, { ...with_, look, asked: async () => { throw new Error('No network'); } }), /No network/, 'the rest is not what they asked for');
  await morning(root, { ...with_, alert: () => {}, look: (_root, part) => part('Finding and reading jobs', () => { throw new Error('No network'); }).then(() => ({})) });
  assert.deepEqual(lastLook(root), { at: result.at, left: 1 }, 'it could not look, so the time before stands');
});

test('what I learn last never holds up a search they asked for', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.mock.method(console, 'error', () => {});
  for (const n of [1, 2, 3]) keepEdit({ key: `${n}:letter`, what: 'a cover letter', company: `Company ${n}`, before: 'I am extremely excited to apply for this role.', after: 'I would like to apply for this role.' }, root);
  const { at, problems } = await morning(root, { asked: async () => ({}), look: async () => ({ looked: true }), start: () => {}, ask: async () => { throw new ClaudeLimitError("You've hit your Opus limit · resets 3:45pm"); } });
  assert.deepEqual([problems, lastLook(root)?.at], [['Learning how you write: Your Claude plan is used up for Opus until 3:45 pm.'], at]);
});

test('a morning without internet is made up for, also while something else waits for Claude', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.mock.method(console, 'error', () => {});
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'morning.json'), JSON.stringify({ said: [{ on: localToday(), text: 'One job is new.' }] })); // nothing more is said today
  /** What the queue holds after a morning without internet, when this waited already. */
  const after = async (kind) => {
    rmSync(path.join(root, 'data', 'work'), { recursive: true, force: true });
    addWork({ kind, subject: 'all' }, root);
    await runQueue(async () => { throw new ClaudeLimitError("You've hit your session limit · resets 3:45pm"); }, root, { idleMs: 1 });
    await morning(root, { look: (_root, part) => part('Finding and reading jobs', () => { throw awayIn(NO_LINE); }).then(() => ({})), start: () => {}, alert: () => {} });
    return listWork(root).map((item) => item.kind).sort();
  };
  assert.deepEqual([await after('cv'), await after('find')], [['cv', 'morning'], ['morning']]);
});

test('when the search waits for Claude, all that comes after it waits with it, so no older job is written for before the new ones', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.mock.method(console, 'error', () => {});
  mkdirSync(path.join(root, 'data'));
  const url = 'https://careers.harbour.com/jobs/1';
  savePost(jobId(url), 'Build a search box.', root);
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${JSON.stringify({ id: jobId(url), url, posted: localToday(), company: 'Harbour', title: 'AI Engineer', at: new Date().toISOString(), state: 'read', score: 4.4, trust: { verdict: 'verified', reasons: [] }, read: { company: 'Harbour', title: 'AI Engineer', workplace: 'remote' } })}\n`);
  const pages = { at: '2026-12-30T07:00:00.000Z' };
  const usedUp = async (_item, step) => { step('Reading the new jobs', { pages }); throw new ClaudeLimitError("You've hit your session limit · resets 3:45pm"); };
  const start = (work) => () => void runQueue(work, root, { idleMs: 1 });
  const after = async (search, work = usedUp) => {
    rmSync(path.join(root, 'data', 'work'), { recursive: true, force: true });
    await morning(root, { look: (_root, part) => part('Finding and reading jobs', search).then(() => ({})), start: start(work), everyMs: 1, alert: () => {}, ask: async () => ({ habits: [], limits: [] }) });
    return listWork(root).map(({ kind, status, kept }) => [kind, status, kept?.pages]);
  };
  assert.deepEqual(await after(() => { throw awayIn(NO_LINE); }), [['morning', 'waiting', pages]]);
  assert.deepEqual(await after(() => throughQueue({ kind: 'find', subject: 'all', input: { auto: true } }, root, { start: start(usedUp), everyMs: 1 })), [['morning', 'waiting', pages]], 'and the pages are not read twice');
  assert.deepEqual(await after(() => { throw new Error('It broke.'); }, async () => ({ report: '1' })), [['prepare', 'done', undefined]], 'a search that failed holds nothing up');
});

test('a morning that still waits for Claude is taken over by the next one, so nothing is looked for or written twice', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.mock.method(console, 'error', () => {});
  mkdirSync(path.join(root, 'data'));
  const did = [];
  let back = false;
  const work = async ({ kind }) => { did.push(kind); if (!back) throw new ClaudeLimitError("You've hit your weekly limit · resets Dec 28 at 3:30am"); };
  const start = () => void runQueue(work, root, { idleMs: 1 });
  const once = async () => {
    await morning(root, { look: (_root, part) => part('Finding and reading jobs', () => throughQueue({ kind: 'find', subject: 'all', input: { auto: true } }, root, { start, everyMs: 1 })).then((found) => ({ looked: found !== null })), start, everyMs: 1, alert: () => {}, ask: async () => ({ habits: [], limits: [] }) });
    while (listWork(root).some(({ status }) => /^(queued|running)$/.test(status))) await new Promise((resolve) => setTimeout(resolve, 5));
    return listWork(root).filter(({ status }) => status === 'waiting').map(({ kind, addedAt }) => [kind, addedAt]);
  };
  const [first] = await once();
  assert.equal(first[0], 'morning');
  assert.deepEqual(await once(), [first], 'one of them waits, and it still knows when the first began: what that one read is new');
  back = true;
  did.length = 0;
  assert.deepEqual([await once(), did], [[], ['find']]);
});

test('what has its day today is said before the search starts, and it is the only alert of that day', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const day = (from) => new Date(Date.now() + from * 86_400_000).toLocaleDateString('en-CA');
  writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | ${day(-9)} | Kitebird Labs | AI Engineer | 4.4/5 | Interview | x | [001](reports/001-k.md) | | https://a.example/1 |\n`);
  const meet = (on) => saveKit('1', { company: 'Kitebird Labs', title: 'AI Engineer', interview_on: on, interview: { on, at: '23:59', starts: new Date(`${on}T23:59`).toISOString(), minutes: 45 } }, root);
  const file = path.join(root, 'data', 'morning.json');
  const before = { at: `${day(-1)}T07:00:00Z`, looked_at: `${day(-1)}T07:00:00Z`, problems: [], said: [] };
  const run = async (searching = () => {}) => {
    const heard = [];
    await morning(root, { start: () => rmSync(path.join(root, 'data', 'work'), { recursive: true, force: true }), ask: async () => ({ habits: [], limits: [] }), alert: async (text) => { heard.push(text); }, look: async () => {
      heard.push('search');
      searching();
      return { looked: true };
    } });
    return heard;
  };
  meet(day(3));
  const [first, later] = await run();
  assert.equal(first, 'search', 'an interview on another day can wait for the search');
  assert.match(later, /^Kitebird Labs interviews you on /);

  meet(day(0));
  writeFileSync(file, JSON.stringify(before));
  assert.deepEqual(await run(() => assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { ...before, said: [{ on: day(0), text: 'Kitebird Labs interviews you today at 11:59 pm.' }] })), ['Kitebird Labs interviews you today at 11:59 pm.', 'search']);
  assert.deepEqual(await run(), ['search'], 'and never twice, also when the morning starts again');

  appendFileSync(path.join(root, 'data', 'applications.md'), `| 2 | ${day(-9)} | Oakline | AI Engineer | 4.4/5 | Offer | x | [002](reports/002-o.md) | | https://b.example/2 |\n`);
  saveKit('2', { company: 'Oakline', title: 'AI Engineer', replies: [{ at: `${day(-3)}T09:00:00Z`, kept: true, answer_by: day(0) }] }, root);
  writeFileSync(file, JSON.stringify({ ...before, said: [{ on: day(-3), text: 'Oakline made you an offer.' }] }));
  assert.deepEqual(await run(), ['Oakline wants your answer today. Kitebird Labs interviews you today at 11:59 pm.', 'search'], 'all that is today, in one alert, also an offer they heard of before');

  setPause(day(5), root);
  writeFileSync(file, JSON.stringify(before));
  assert.deepEqual(await run(), ['Oakline wants your answer today. Kitebird Labs interviews you today at 11:59 pm.'], 'on a break nothing is searched, and what has its day is still said');
  assert.equal(schedule(root).pause.until, day(5));
  setPause(null, root);

  writeFileSync(path.join(root, 'data', 'applications.md'), '');
  writeFileSync(file, JSON.stringify(before));
  const find = () => appendFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${JSON.stringify({ id: jobId('https://jobs.example.com/1'), url: 'https://jobs.example.com/1', company: 'Harbourline', title: 'AI Engineer', at: new Date().toISOString(), state: 'read', score: 4.4, trust: { verdict: 'verified', reasons: [] }, read: { company: 'Harbourline', title: 'AI Engineer', workplace: 'remote' } })}\n`);
  assert.deepEqual(await run(find), ['search', 'One new job is worth your time: Harbourline.'], 'with nothing said early, new jobs are still said');
});

test('nothing new is written by itself on top of six that wait to be sent, or while they are away', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const day = (from) => new Date(Date.now() + from * 86_400_000).toLocaleDateString('en-CA');
  for (const n of [1, 2, 3, 4]) {
    const url = `https://careers.harbour${n}.com/jobs/${n}`; // on the company's own address and new, so nothing speaks against it
    savePost(jobId(url), 'Build a search box.', root);
    appendFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${JSON.stringify({ id: jobId(url), url, posted: day(0), company: `Harbour ${n}`, title: 'AI Engineer', at: new Date().toISOString(), state: 'read', score: 4.4, trust: { verdict: 'verified', reasons: [] }, read: { company: `Harbour ${n}`, title: 'AI Engineer', workplace: 'remote' } })}\n`);
  }
  /** How many it begins on, with this many written and not sent. */
  const begins = async (ready, { visit = 0, busy = 0, ...how } = {}) => {
    rmSync(path.join(root, 'data', 'work'), { recursive: true, force: true });
    for (let n = 1; n <= ready; n += 1) saveKit(String(n), { company: `Kite ${n}`, title: 'AI Engineer', cv: {}, letter: 'Dear team' }, root);
    for (let n = 0; n < busy; n += 1) addWork({ kind: 'prepare', subject: `busy-${n}`, input: { auto: true } }, root);
    writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n${Array.from({ length: ready }, (_, i) => `| ${i + 1} | ${day(-1)} | Kite ${i + 1} | AI Engineer | 4.4/5 | Evaluated | x | [00${i + 1}](reports/00${i + 1}.md) | | https://a.example/${i + 1} |\n`).join('')}`);
    writeFileSync(path.join(root, 'data', 'today.json'), JSON.stringify({ last: day(-visit) }));
    writeFileSync(path.join(root, 'data', 'morning.json'), JSON.stringify({ said: [{ on: day(0), text: 'x' }] }));
    let worker;
    await morning(root, { start: () => { worker = runQueue(async () => null, root, { idleMs: 1 }); }, everyMs: 1, ask: async () => ({ habits: [], limits: [] }), look: async () => ({ looked: true }), ...how });
    await worker;
    return listWork(root).filter((item) => item.kind === 'prepare').length - busy;
  };
  assert.deepEqual([await begins(0), await begins(4), await begins(6), await begins(7)], [3, 2, 0, 0]);
  for (const file of ['README.md', 'web/src/components/settings/morning.tsx']) assert.doesNotMatch(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'), /best few ready(?!, until six are waiting)/, `${file} says the limit`);
  assert.equal(await begins(3, { busy: 2 }), 1, 'what I am still writing counts');
  const press = { asked: async () => ({}) };
  assert.deepEqual([await begins(0, { visit: 3 }), await begins(0, { visit: 4 }), await begins(0, { visit: 4, ...press }), await begins(0, { visit: 4, ...press, auto: true })], [3, 0, 3, 0], 'three whole days without a visit, unless they pressed the button');
});

test('the best new job is prepared before the old ones are checked, and the morning still makes three', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const find = (name, score) => {
    const url = `https://careers.${name}.com/jobs/1`;
    savePost(jobId(url), 'Build a search box.', root);
    appendFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${JSON.stringify({ id: jobId(url), url, posted: localToday(), company: name, title: 'AI Engineer', at: new Date().toISOString(), state: 'read', score, trust: { verdict: 'verified', reasons: [] }, read: { company: name, title: 'AI Engineer', workplace: 'remote' } })}\n`);
  };
  for (const name of ['oldford', 'oldham', 'oldbury']) find(name, 4.9);
  let checked;
  const queued = () => listWork(root).map(({ label }) => label.split(':')[0]).sort();
  const look = (_root, part, how) => lookOutside(root, async (name, work) => {
    if (name === 'Checking they are still open') checked = queued();
    return name === 'Finding and reading jobs' ? part(name, work) : null;
  }, { ...how, reach: async () => true });
  await morning(root, { look, asked: async () => { find('newton', 4.2); find('newport', 4.4); return { warnings: [] }; }, start: () => {}, ask: async () => ({ habits: [], limits: [] }) });
  assert.deepEqual(checked, ['newport']);
  assert.equal(queued().length, 3);
});

test('good jobs are written for in the order of the list, and one I chose is none they asked for', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [days, score] of [[20, 4.9], [2, 4.1], [6, 4.3], [9, 4.5]]) {
    const url = `https://careers.harbour${score * 10}.com/jobs/1`;
    savePost(jobId(url), 'Build a search box.', root);
    appendFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${JSON.stringify({ id: jobId(url), url, posted: new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10), company: `Harbour ${score * 10}`, title: 'AI Engineer', at: new Date().toISOString(), state: 'read', score, trust: { verdict: 'verified', reasons: [] }, read: { company: `Harbour ${score * 10}`, title: 'AI Engineer', workplace: 'remote' } })}\n`);
  }
  const picked = prepareBest({ root, start: () => {} });
  const [first] = picked;
  assert.deepEqual(picked.map(({ score }) => score), [4.9, 4.5, 4.3, 4.1]);
  assert.equal(askedFor(first.ids, root), false, 'I chose it, so they can still say no to it');
  addWork({ kind: 'prepare', subject: first.id, label: first.company }, root);
  assert.equal(askedFor(['another-link', first.id], root), true);
});

test('I do not write for a job they keep for later', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const url = 'https://careers.harbour.com/jobs/1';
  savePost(jobId(url), 'Build a search box.', root);
  appendFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${JSON.stringify({ id: jobId(url), url, posted: localToday(), company: 'Harbour', title: 'AI Engineer', at: new Date().toISOString(), state: 'read', score: 4.6, trust: { verdict: 'verified', reasons: [] }, read: { company: 'Harbour', title: 'AI Engineer', employer_named: true, dealbreakers: [], fit: { work: 5, skills: 5, level: 5, place: 5, company: 5 } } })}\n`);
  const pick = () => prepareBest({ root, start: () => {} }).length;
  keepForLater([jobId(url)], true, root);
  assert.equal(pick(), 0);
  keepForLater([jobId(url)], false, root);
  assert.equal(pick(), 1);
});

test('a job that failed for good makes room for the next one, until its post changes or they ask for it', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.mock.method(console, 'error', () => {});
  const [refused, next] = [5, 4.5].map((score, n) => {
    const url = `https://careers.harbour${n}.com/jobs/${n}`;
    savePost(jobId(url), 'Build a search box.', root);
    appendFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${JSON.stringify({ id: jobId(url), url, posted: localToday(), company: `Harbour ${n}`, title: 'AI Engineer', at: new Date().toISOString(), state: 'read', score, trust: { verdict: 'verified', reasons: [] }, read: { company: `Harbour ${n}`, title: 'AI Engineer', workplace: 'remote' } })}\n`);
    return jobId(url);
  });
  const file = path.join(root, 'data', 'job-posts', `${refused}.txt`);
  const pick = () => prepareBest({ limit: 1, root, start: () => {} }).map(({ id }) => id);
  const fail = () => runQueue(async ({ subject }) => { if (subject === refused) throw Object.assign(new Error('Claude stopped this one.'), { final: true }); }, root, { idleMs: 1 });
  const ago = (minutes) => new Date(Date.now() - minutes * 60_000);
  utimesSync(file, ago(5), ago(5));
  assert.deepEqual(pick(), [refused]);
  await fail();
  savePost(refused, 'Build a search box.', root); // the same words, read once more
  assert.deepEqual(pick(), [next]);
  await fail();
  assert.deepEqual(pick(), []);

  addWork({ kind: 'prepare', subject: refused }, root);
  assert.equal(listWork(root).find(({ subject }) => subject === refused).status, 'queued', 'they asked');
  await fail();
  assert.deepEqual(pick(), []);
  savePost(refused, 'Build a search box and its index.', root);
  utimesSync(file, ago(-1), ago(-1));
  assert.deepEqual(pick(), [refused], 'it is another post now');
});

test('a morning that was cut off goes on from when it began, so what it had read is still told', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(runsNow(root), undefined, 'nothing was cut off');
  const began = new Date(Date.now() - 3_600_000);
  utimesSync(path.join(root, 'data', 'work', 'morning.pid'), began, began);
  const url = 'https://careers.newton.com/jobs/1';
  savePost(jobId(url), 'Build a search box.', root);
  appendFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${JSON.stringify({ id: jobId(url), url, posted: localToday(), company: 'Newton', title: 'AI Engineer', at: new Date(Date.now() - 1_800_000).toISOString(), state: 'read', score: 4.5, trust: { verdict: 'verified', reasons: [] }, read: { company: 'Newton', title: 'AI Engineer' } })}\n`);
  assert.deepEqual([runsNow(root), runsNow(root)], [began.toISOString(), began.toISOString()], 'also when it is cut off twice');
  const alerts = [];
  const { found, good } = await morning(root, { since: runsNow(root), look: async () => ({ looked: true }), start: () => rmSync(path.join(root, 'data', 'work'), { recursive: true, force: true }), alert: async (text) => alerts.push(text), ask: async () => ({ habits: [], limits: [] }) });
  assert.deepEqual([found, good, alerts], [1, 1, ['One new job is worth your time: Newton.']]);
  mkdirSync(path.join(root, 'data', 'work'), { recursive: true });
  writeFileSync(path.join(root, 'data', 'morning.json'), JSON.stringify({ at: began.toISOString(), untold: { since: began.toISOString() } }));
  addWork({ kind: 'morning', subject: 'all', input: { auto: true } }, root);
  let waits;
  await morning(root, { look: async () => { waits = listWork(root).some(({ kind }) => kind === 'morning'); return { looked: true }; }, start: () => rmSync(path.join(root, 'data', 'work'), { recursive: true, force: true }), alert: async () => {}, ask: async () => ({ habits: [], limits: [] }) });
  assert.equal(waits, false, 'an alert that is still to be told does not leave the same day to be searched twice');
  mkdirSync(path.join(root, 'data', 'work'), { recursive: true });
  writeFileSync(path.join(root, 'data', 'work', 'morning.pid'), '1');
  utimesSync(path.join(root, 'data', 'work', 'morning.pid'), began, began);
  assert.equal(runsNow(root), undefined, 'a whole morning ended since');
});

test('an alert that was not sent before the computer went off is sent at the next start, once', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const url = 'https://careers.newton.com/jobs/1';
  const look = async () => {
    savePost(jobId(url), 'Build a search box.', root);
    appendFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${JSON.stringify({ id: jobId(url), url, posted: localToday(), company: 'Newton', title: 'AI Engineer', at: new Date().toISOString(), state: 'read', score: 4.5, trust: { verdict: 'verified', reasons: [] }, read: { company: 'Newton', title: 'AI Engineer' } })}\n`);
    return { looked: true };
  };
  const last = () => JSON.parse(readFileSync(path.join(root, 'data', 'morning.json'), 'utf8'));
  const alerts = [];
  const emptied = () => rmSync(path.join(root, 'data', 'work'), { recursive: true, force: true });
  const how = { everyMs: 1, start: emptied, alert: async (text) => alerts.push(text), ask: async () => ({ habits: [], limits: [] }) };
  let kept;
  await morning(root, { ...how, look, alert: async () => { kept = readFileSync(path.join(root, 'data', 'morning.json')); } });
  assert.equal(isUntold(last()), false, 'told, so nothing is left to tell');
  writeFileSync(path.join(root, 'data', 'morning.json'), kept); // as it stood when the computer went off
  assert.deepEqual([isUntold(last()), isUntold(last(), new Date(Date.now() + 86_400_000))], [true, false]);
  await morning(root, { ...how, tellOnly: true, look: () => assert.fail('it does not look for jobs again') });
  assert.deepEqual([alerts, isUntold(last()), last().good], [['One new job is worth your time: Newton.'], false, 1]);
  writeFileSync(path.join(root, 'data', 'morning.json'), kept);
  await morning(root, { ...how, look: async () => ({ looked: true }) });
  assert.equal(alerts.length, 2, 'the next morning still tells it, when that is the next start');
});

test('a job I have read does not become new when I meet a second page for it', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const good = (url, title, at = new Date().toISOString()) => appendFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${JSON.stringify({ id: jobId(url), url, company: 'Kitebird Labs', title, at, state: 'read', score: 4.4, trust: { verdict: 'verified', reasons: [] }, read: { company: 'Kitebird Labs', title, workplace: 'remote' } })}\n`);
  good('https://board.example.com/7', 'AI Engineer', '2026-01-02T00:00:00Z');
  const look = async () => { good('https://jobs.lever.co/kitebird/7', 'AI Engineer'); good('https://jobs.lever.co/kitebird/8', 'Data Engineer'); return { looked: true }; };
  const { good: count } = await morning(root, { look, asked: async () => ({}), start: () => {}, alert: () => {}, ask: async () => ({ habits: [], limits: [] }) });
  assert.equal(count, 1, 'only the one they have not seen');
});

test('each company gets its best job prepared before any gets a second', () => {
  assert.deepEqual(onePerCompanyFirst([{ id: 1, company: 'A' }, { id: 2, company: 'A' }, { id: 3, company: 'B' }]).map((j) => j.id), [1, 3, 2]);
});

test('every job on show is opened again: the good ones first, then the longest unopened', () => {
  const now = Date.parse('2026-01-02T12:00Z');
  const job = (id, score) => ({ id, company: id, title: 't', url: 'https://acme.com/1', score, state: 'read', trust: { verdict: 'verified' }, read: { min_years: 3 } });
  const reads = new Map([['old', { at: '2026-01-01T01:00Z' }], ['fresh', { at: '2025-12-01T01:00Z', checked: '2026-01-02T11:00Z' }], ['weak', { at: '2025-12-02T01:00Z' }], ['older', { at: '2025-12-01T01:00Z' }], ['tried', { at: '2025-11-01T01:00Z', tried: '2026-01-02T11:00Z' }], ['gone', { at: '2025-11-01T01:00Z' }], ['ahead', { at: '2026-12-01T01:00Z' }]]);
  assert.deepEqual(dueForRecheck([job('ahead', 4.4)], reads, { now }).length, 1, 'opened on a day that has not come yet, by a clock that was wrong');
  assert.deepEqual(dueForRecheck([job('weak', 3.6), job('older', 3.2), job('old', 4.5), job('fresh', 4.5), job('tried', 3), { ...job('gone', 4), trust: { verdict: 'closed' } }, { ...job('old', 4.6), url: 'https://www.linkedin.com/jobs/view/1' }], reads, { now }).map((j) => j.id), ['old', 'older', 'weak']);
});

test('the morning waits for its turn in the queue, and passes on why it failed', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'morning-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // One function for both, as in the app: a worker still finishing the first may take the second as well.
  let online = true;
  const work = async () => { if (!online) throw new Error('No network'); };
  const workers = [];
  const ask = () => throughQueue({ kind: 'find', subject: 'all', input: { since: 14 } }, root, { start: () => void workers.push(runQueue(work, root, { idleMs: 1 })), everyMs: 5 });
  await ask();
  online = false;
  await assert.rejects(ask(), /No network/);
  await Promise.all(workers); // or one of them could take the next one too

  // A laptop that slept while the work ran: the clock is hours on, and the wait was a moment.
  const now = Date.now;
  const sleep = () => { t.mock.method(Date, 'now', () => now() + 5 * 3_600_000); return runQueue(async () => {}, root, { idleMs: 1 }); };
  await throughQueue({ kind: 'find', subject: 'all' }, root, { start: () => void setTimeout(sleep, 20), everyMs: 5 });
});

test('the name of a company in an alert is only ever words', { skip: process.platform !== 'darwin' }, () => {
  const said = (text) => execFileSync('osascript', alertArgs(text).map((arg) => arg.replace('display notification (item 1 of argv) with title "Callback"', 'return item 1 of argv')), { encoding: 'utf8' }).trimEnd();
  for (const name of ['-eproperty x : do shell script "exit 1" --', '-eLabs: the offer runs out today', '--', 'Harbourline']) assert.equal(said(name), name);
});
