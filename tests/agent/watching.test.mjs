import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { changeList, checkBoards, fixBoards, loadBoardCheck, knownCompanies, newCompanies, openSystems, watchCompanies } from '../../agent/watching.mjs';
import { loadEmployers } from '../../agent/employers.mjs';
import { saveConnections } from '../../agent/network.mjs';
import { lookWider, stepReader } from '../../agent/wider.mjs';
import { listWork } from '../../agent/work.mjs';

const PORTALS = `# mine
tracked_companies:
  - name: Moved
    careers_url: https://jobs.lever.co/moved-old
    enabled: true
  - name: Gone
    careers_url: https://job-boards.greenhouse.io/gone
    keywords:
      - agents
    enabled: true
  - name: Slow
    careers_url: https://job-boards.greenhouse.io/slow
    enabled: true
  - name: Otter Labs
    careers_url: https://job-boards.greenhouse.io/heronfoods
    enabled: true
  - name: Plover
    careers_url: https://job-boards.greenhouse.io/oldname
    enabled: true
  - name: Heron Systems
    careers_url: https://careers.smartrecruiters.com/HeronSystems
    enabled: true
job_boards:
  - name: Quiet Board
    careers_url: https://quiet.example
    enabled: true
`;
function folder(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'portals.yml'), PORTALS);
  return { root, portals: () => readFileSync(path.join(root, 'portals.yml'), 'utf8') };
}

test('a dead page is found once a week and put right only when asked', async (t) => {
  const { root, portals } = folder(t);
  let checks = 0;
  const verify = async (file) => {
    checks += 1;
    const opened = readFileSync(file, 'utf8');
    assert.ok(opened.includes('Otter Labs') && !opened.includes('HeronSystems'), 'a page that keeps software out is not opened');
    return { found: true, results: [
      { name: 'Moved', ats: 'lever', slug: 'moved-old', status: 'missing', errorKind: 'slug_gone', suggested: { ats: 'ashby', slug: 'moved', status: 'live' } },
      { name: 'Gone', ats: 'greenhouse', status: 'missing', errorKind: 'slug_gone', suggested: { rejectedAlternate: { ats: 'lever', slug: 'gone' } } },
      { name: 'Slow', status: 'missing', errorKind: 'network' }, { name: 'Otter Labs', status: 'live' }, { name: 'Plover', status: 'live' },
      { name: 'Quiet Board', status: 'skipped' },
    ] };
  };
  const ownerOf = async (url) => (url.endsWith('heronfoods') ? 'Heron Foods' : 'Plover');
  const now = new Date('2026-12-24T07:00Z');
  const reach = async () => true;
  await checkBoards({ root, now, verify: async () => ({ results: [] }), ownerOf: async () => null, reach: async () => false });
  assert.equal(loadBoardCheck(root), null, 'without internet it does not count as the look of this week');
  const { broken } = await checkBoards({ root, now, verify, ownerOf, reach });
  assert.deepEqual(broken.map(({ name, kind, owner }) => [name, kind, owner]), [['Moved', 'moved', undefined], ['Gone', 'gone', undefined], ['Quiet Board', 'unreadable', undefined], ['Otter Labs', 'other', 'Heron Foods']]);
  assert.equal(portals(), PORTALS);

  await fixBoards(['Moved', 'Gone', 'Quiet Board'], root);
  const text = portals();
  assert.match(text, /^# mine/);
  assert.match(text, /name: Moved\n {4}careers_url: https:\/\/jobs\.ashbyhq\.com\/moved\n[\s\S]*?enabled: true\n {2}- name: Gone/);
  assert.match(text, /- agents\n {4}enabled: false/);
  assert.match(text, /quiet\.example\n {4}enabled: false/);
  assert.match(text, /heronfoods\n {4}enabled: true/);
  assert.deepEqual(loadBoardCheck(root).broken, []);

  await checkBoards({ root, now: new Date('2026-12-26T07:00Z'), verify, ownerOf, reach });
  assert.equal(checks, 1);
  const later = await checkBoards({ root, now: new Date('2027-01-01T07:00Z'), verify, ownerOf, reach });
  assert.ok(!later.broken.some(({ name }) => name === 'Otter Labs'), 'left as it was, so not brought up again');
});

test('the new board of a company that moved is found among the jobs I met, and one that I put on the list moves by itself', async (t) => {
  const { root, portals } = folder(t);
  const mine = loadEmployers().find(({ boards }) => boards.length === 1 && boards[0].provider === 'greenhouse');
  const slug = mine.name.toLowerCase().replace(/[^a-z0-9]/g, '');
  writeFileSync(path.join(root, 'portals.yml'), PORTALS.replace('job_boards:', `  - name: ${mine.name}\n    careers_url: ${mine.boards[0].careers_url}\n    provider: greenhouse\n    enabled: true\njob_boards:`));
  const row = (company, url) => [url, '2026-12-20', 'stapply-api', 'Engineer', company, 'added', ''].join('\t');
  writeFileSync(path.join(root, 'data', 'scan-history.tsv'), ['url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation', row('Gone', 'https://gone.recruitee.com/o/engineer'), row('Slow', 'https://jobs.ashbyhq.com/somebody-else/1'), row(mine.name, `https://jobs.ashbyhq.com/${slug}/1`)].join('\n'));
  const missing = (name) => ({ name, list: 'tracked_companies', ats: 'greenhouse', slug: 'x', status: 'missing', errorKind: 'slug_gone' });
  const check = async (day) => (await checkBoards({ root, now: new Date(`${day}T07:00Z`), ownerOf: async () => null, reach: async () => true, verify: async () => ({ results: ['Gone', 'Slow', mine.name].map(missing) }) })).broken.map(({ name, kind }) => [name, kind]);
  assert.deepEqual(await check('2026-12-24'), [['Gone', 'moved'], ['Slow', 'gone'], [mine.name, 'moved']], 'a board under another name is no proof');
  assert.match(portals(), new RegExp(`${mine.boards[0].careers_url}\\n`), 'one bad day moves nobody');
  assert.deepEqual(await check('2026-12-31'), [['Gone', 'moved'], ['Slow', 'gone']]);
  assert.match(portals(), new RegExp(`careers_url: https://jobs\\.ashbyhq\\.com/${slug}\\n(?: {4}notes: .*\\n)? {4}provider: ashby\\n`));
  assert.match(portals(), /careers_url: https:\/\/job-boards\.greenhouse\.io\/gone\n/, 'what they added waits for their yes');
  await fixBoards(['Gone'], root);
  assert.match(portals(), /name: Gone\n {4}careers_url: https:\/\/gone\.recruitee\.com\/?\n/);
});

test('a fix that would damage the list is not saved, and one of two with the same name is found by its list', async (t) => {
  const { root, portals } = folder(t);
  const broken = (...list) => writeFileSync(path.join(root, 'data', 'board-check.json'), JSON.stringify({ at: '2026-12-24T07:00:00Z', left: [], broken: list }));
  const moved = { name: 'Moved', kind: 'moved', row: { name: 'Moved', list: 'tracked_companies', ats: 'lever', slug: 'moved-old', status: 'missing', suggested: { ats: 'ashby', slug: 'moved' } } };
  // A note over two lines, as a person writes it.
  const byHand = PORTALS.replace('moved-old\n', 'moved-old\n    notes: Met their recruiter at a fair,\n      she said to write in May\n');
  writeFileSync(path.join(root, 'portals.yml'), byHand);
  broken(moved);
  await assert.rejects(fixBoards(['Moved'], root), /^Error: I could not change your list without damaging it, so it is as it was: .*by hand\.$/);
  assert.deepEqual([portals(), loadBoardCheck(root).broken.length], [byHand, 1], 'nothing is saved, and it stays on the list of what is wrong');

  const twice = PORTALS.replace('Quiet Board', 'Slow');
  writeFileSync(path.join(root, 'portals.yml'), twice);
  broken({ name: 'Slow', kind: 'unreadable', row: { name: 'Slow', list: 'job_boards', status: 'skipped' } });
  await fixBoards(['Slow'], root);
  assert.equal(portals(), twice.replace(/(quiet\.example\n {4}enabled: )true/, '$1false'));

  await assert.rejects(changeList(root, (text) => text.replace(/ {2}- name: Gone[^]*?enabled: true\n/, '')), /could not change your list/, 'an entry that got lost');
});

test('a company to watch is looked for on the systems that let software in', () => {
  assert.equal(openSystems(), 'gh,ashby,lever,workable,recruitee,breezy,join,workday');
});

test('only a company proven to own its page, with a job that fits, is offered for the list', async (t) => {
  const { root, portals } = folder(t);
  const job = (company, url, over = {}) => ({ company, url, title: 'AI Engineer', view: 'best', score: 4.2, own: true, trust: { verdict: 'verified' }, ...over });
  const jobs = [
    job('Heron', 'https://jobs.ashbyhq.com/heron/11111111-1111-4111-8111-111111111111'), job('Heron', 'https://jobs.ashbyhq.com/heron/22222222-2222-4222-8222-222222222222', { score: 4.6 }),
    job('Gone', 'https://job-boards.greenhouse.io/gone/jobs/1'), job('Fakery', 'https://jobs.ashbyhq.com/fakery/33333333-3333-4333-8333-333333333333', { own: false, trust: { verdict: 'check' } }),
    job('Wren', 'https://jobs.lever.co/wren/44444444-4444-4444-8444-444444444444', { view: 'weak' }), job('Egret', 'https://egret.example/jobs/ai-engineer'),
  ];
  assert.deepEqual(await newCompanies(jobs, root), []);
  const today = new Date().toISOString().slice(0, 10);
  writeFileSync(path.join(root, 'data', 'scan-history.tsv'), `url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation\n${jobs.map(({ url, company, title }) => [url, today, 'x', title, company, 'added', ''].join('\t')).join('\n')}\n`);
  const found = await newCompanies(jobs, root);
  assert.deepEqual(found, [{ name: 'Heron', url: 'https://jobs.ashbyhq.com/heron', score: 4.6, jobs: 2 }]);
  await watchCompanies(found, root);
  await watchCompanies(found, root);
  assert.equal(portals().match(/ashbyhq\.com\/heron\n/g).length, 1);
  assert.deepEqual(await newCompanies(jobs, root), []);
});

test('companies where they know three people are offered: with their pages when they are on my own list, and without a guess when they are not', async (t) => {
  const { root, portals } = folder(t);
  mkdirSync(path.join(root, 'config'), { recursive: true });
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'location:\n  country: India\n  city: Bengaluru\n');
  const onMyList = loadEmployers().find(({ india }) => india.includes('Bengaluru')).name;
  const at = (company, titles) => titles.map((title, i) => `P${i},${company.replace(/\W/g, '')},https://www.linkedin.com/in/x,,"${company}",${title},01 Feb 2020`);
  const work = ['Engineer', 'Designer', 'Data Scientist'];
  saveConnections(`First Name,Last Name,URL,Email Address,Company,Position,Connected On\n${[...at(onMyList, work), ...at('Wrenfield Tools', work), ...at('Wrenfield Tools Pvt Ltd', ['Lead Engineer']), ...at('Slow Inc.', work), ...at('Two Friends', work.slice(1)), ...at('Shut Out', work),
    ...at('Bakers', ['Baker', 'Baker', 'Baker']), ...at('Freelance', work)].join('\n')}\n`, root);
  writeFileSync(path.join(root, 'data', 'blacklist.md'), '| Company | Since | Scope | Reason |\n|---|---|---|---|\n| Shut Out | 2026-01-01 | company |  |\n');
  const found = await knownCompanies(root);
  assert.deepEqual(found.map(({ name, people, entries }) => [name, people, Boolean(entries)]), [['Wrenfield Tools', 4, false], [onMyList, 3, true]]);
  await watchCompanies(found, root);
  assert.ok(portals().includes(found[1].entries[0].careers_url));
  assert.deepEqual((await knownCompanies(root)).map(({ name }) => name), ['Wrenfield Tools']);
});

test('the long search says how far it is, and an internet that went away is said', async (t) => {
  const said = [];
  const read = stepReader((line) => said.push(line));
  for (const line of ['⚙  greenhouse — 8333 companies', '  40/8333 scanned, 1 total matches', '  done (24 unreachable boards)', '⚙  ashby — 3161 companies', '  1200/3161 scanned, 12 total matches']) read(line);
  assert.deepEqual(said, ['Checked 40 of 8,333 companies on Greenhouse, 1 new job so far', 'Checked 1,200 of 3,161 companies on Ashby, 12 new jobs so far']);
  const { root } = folder(t);
  const script = path.join(root, 'sweep.mjs');
  const sweep = (body) => { writeFileSync(script, body); return lookWider(() => {}, { script, root }); };
  const reading = () => listWork(root).filter(({ kind }) => kind === 'read').length;
  const ends = (summary) => sweep(`console.log(${JSON.stringify(JSON.stringify(summary))})`);
  assert.deepEqual([await ends({ postingsKept: 0, parkedSources: [] }), reading()], [{ found: 0 }, 0]);
  await assert.rejects(ends({ postingsKept: 1, stoppedByOutage: true }), /internet connection was lost/);
  assert.equal(reading(), 1, 'what was found before the connection went is read');
  const { found, note } = await ends({ postingsKept: 12, parkedSources: ['greenhouse', 'lever'] });
  assert.deepEqual([found, note], [12, 'Greenhouse and Lever asked for a break, so I did not get to all the companies there. Look again within two days, and I continue from there.']);
  await assert.rejects(sweep('process.exitCode = 1'), /continue from there/);
});
