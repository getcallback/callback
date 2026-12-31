import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { jobId } from '../../agent/job-reads.mjs';
import { loadJobs } from '../../agent/jobs.mjs';
import { loadSources, refusedEntry } from '../../engine/lib/refused.mjs';
import { boardFacts, dueSources, givesLess, isOnIndex, placesIRead, readsAfter, scanList, scanSources } from '../../agent/sources.mjs';
import { loadYaml } from '../../engine/lib/yaml-document.mjs';
import { fetchText } from '../../engine/providers/_http.mjs';
import { loadProviders } from '../../engine/providers/_registry.mjs';

const TODAY = '2026-12-24';

test('every source says what it is for, how often and how good, and none uses a refused connector', async () => {
  const { sources, refused } = loadSources();
  const providers = await loadProviders(path.join(import.meta.dirname, '..', '..', 'engine', 'providers'));
  const no = new Set(refused.map((entry) => entry.provider).filter(Boolean));
  assert.equal(new Set(sources.map((source) => source.name)).size, sources.length);
  for (const { name, for: use, every, quality, read } of sources) {
    assert.ok(use && every >= 1 && quality >= 1 && quality <= 5, name);
    assert.ok(providers.has(read.provider), `${name}: no connector called ${read.provider}`);
    assert.ok(!no.has(read.provider), `${name}: ${read.provider} is refused`);
  }
  for (const { name, hosts, why } of refused) assert.ok(name && hosts.length && why, name);
});

test('the page of job boards names every refused provider, with the reason the list gives', () => {
  const page = readFileSync(path.join(import.meta.dirname, '..', '..', 'docs', 'SUPPORTED_JOB_BOARDS.md'), 'utf8');
  const named = loadSources().refused.filter((entry) => entry.provider);
  assert.ok(named.length >= 18);
  for (const { name, provider, why } of named) assert.ok(page.includes(`| ${name} | \`${provider}\` | ${why} |`), `docs/SUPPORTED_JOB_BOARDS.md does not say this about ${name}: ${why}`);
});

test('the page of job boards can be read: no row is a page of its own, and each name leads to its details', () => {
  const page = readFileSync(path.join(import.meta.dirname, '..', '..', 'docs', 'SUPPORTED_JOB_BOARDS.md'), 'utf8');
  const at = new Set([...page.matchAll(/^#+ (.+)$/gm)].map(([, title]) => title.toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-')));
  assert.deepEqual([...page.matchAll(/\]\(#([^)]+)\)/g)].map(([, to]) => to).filter((to) => !at.has(to)), []);
  assert.deepEqual(page.split('\n').filter((line) => line.startsWith('|') && line.length > 320).map((line) => line.slice(0, 40)), []);
});

test('the best source comes first, one read today waits, and one that refused rests', () => {
  const list = { sources: [{ name: 'Feed', every: 1, quality: 2 }, { name: 'Employer', every: 3, quality: 5 }, { name: 'Thread', every: 3, quality: 4 }] };
  const due = (reads) => dueSources(TODAY, reads, 'India', list).map((source) => source.name);
  assert.deepEqual(due({}), ['Employer', 'Thread', 'Feed']);
  assert.deepEqual(due({ Employer: { day: '2026-12-22' }, Thread: { day: '2026-12-21' }, Feed: { day: '2026-12-23' } }), ['Thread', 'Feed']);
  assert.deepEqual(due({ Thread: { day: '2026-12-01', refused: '2026-12-22' } }), ['Employer', 'Feed']);
  assert.deepEqual(due({ Employer: { day: '2027-12-24' } }), ['Employer', 'Thread', 'Feed'], 'a day that has not come yet, from a wrong clock');
});

test("the person's own list wins, also where they turned a feed off", () => {
  const due = [{ name: 'Himalayas', read: { provider: 'himalayas', q: 'Software Engineer' } }, { name: 'NoDesk', read: { provider: 'nodesk' } }, { name: 'Jobicy', read: { provider: 'jobicy' } }];
  const portals = { title_filter: { positive: ['Engineer'] }, tracked_companies: [{ name: 'Acme' }], job_boards: [{ name: 'My search', provider: 'himalayas', q: 'LLM' }, { name: 'Jobicy', provider: 'jobicy', enabled: false }] };
  assert.deepEqual(scanList(portals, due), { ...portals, job_boards: [{ name: 'NoDesk', provider: 'nodesk', enabled: true }, ...portals.job_boards] });
  assert.deepEqual(scanList({}, []), { job_boards: [] });
  const [index] = scanList({ job_boards: [{ name: 'Index', provider: 'stapply', enabled: true }] }, []).job_boards;
  assert.deepEqual(['greenhouse', 'icims', 'apple', 'meta', 'rippling', 'uber', 'ycombinator'].filter((name) => index.systems.includes(name)), ['greenhouse']);
});

test('a list of agencies that names nobody, or only marks and cannot be read, never reaches the scan, which would stop at it', () => {
  const left = (block) => scanList({ staffing_agency_filter: block }, []).staffing_agency_filter;
  for (const block of [{ mode: 'flag', agencies: [], hosts: [] }, { mode: 'flag' }, { mode: 'skip', agencies: [] }, {}, ['Grindstone Staffing'], 'Grindstone Staffing', { mode: 'flag', agencies: [2026] }]) assert.equal(left(block), undefined, JSON.stringify(block));
  for (const block of [{ agencies: ['Grindstone Staffing'] }, { mode: 'skip', hosts: ['grindstone.example'] }]) assert.equal(left(block), block);
  const mistake = { mode: 'skip', agencies: ['Grindstone Staffing', 2026] };
  assert.equal(left(mistake), mistake, 'a mistake among names they never want to see is said, not passed over');
});

test('Settings hears which places are on their list and keep software out', async () => {
  const portals = { tracked_companies: [{ name: 'Acme', careers_url: 'https://jobs.lever.co/acme' }, { name: 'Oracle', careers_url: 'https://careers.oracle.com' }, { name: 'Kite Freight', careers_url: 'https://www.paycomonline.net/v4/ats/web.php/portal/1/career-page' }, { name: 'Hooli', provider: 'no-such-reader' }], job_boards: [{ name: 'Investors', provider: 'getro' }] };
  const { tracked_companies: companies, closed } = await placesIRead(portals, mkdtempSync(path.join(tmpdir(), 'callback-')));
  assert.deepEqual([companies.map(({ name }) => name), closed], [['Acme'], [{ name: 'Oracle', site: 'Oracle' }, { name: 'Kite Freight', site: 'Paycom' }, { name: 'Investors', site: 'Getro' }]]);
});

test('Settings counts and offers only the places there is a reader for', async () => {
  const portals = { tracked_companies: [{ name: 'Acme', careers_url: 'https://jobs.lever.co/acme' }, { name: 'Globex', careers_url: 'https://careers.globex.example', scan_method: 'websearch' }, { name: 'Hooli', provider: 'no-such-reader' }] };
  const { tracked_companies: companies, job_boards: boards } = await placesIRead(portals, mkdtempSync(path.join(tmpdir(), 'callback-')));
  assert.deepEqual(companies.map(({ name }) => name), ['Acme']);
  assert.ok(boards.some(({ name }) => name === 'Open job index'));
});

test('switching off one of our feeds leaves the other feed that uses the same connector', () => {
  const { sources } = loadSources();
  const [one, two] = sources.filter(({ read }) => read.provider === 'a16z-speedrun-talent');
  const names = (portals) => scanList(portals, sources).job_boards.filter((board) => board.enabled).map((board) => board.name);
  assert.ok(names({}).includes(one.name) && names({}).includes(two.name));
  const after = names({ job_boards: [{ name: one.name, ...one.read, enabled: false }] });
  assert.ok(!after.includes(one.name) && after.includes(two.name));
});

test('one of our feeds they switched off and on again still looks where they live now', () => {
  const himalayas = (enabled, country) => scanList({ job_boards: [{ name: 'Himalayas', enabled }] }, dueSources(TODAY, {}, country)).job_boards.filter(({ name }) => name === 'Himalayas');
  assert.deepEqual(himalayas(true, 'Germany'), [{ name: 'Himalayas', provider: 'himalayas', q: 'Software Engineer', sort: 'recent', country: 'DE', enabled: true }]);
  assert.deepEqual(himalayas(false, 'India').map(({ enabled, country }) => [enabled, country]), [[false, 'IN']]);
  assert.deepEqual(scanList({ job_boards: [{ name: 'Himalayas', enabled: true }] }, []).job_boards, [], 'and rests on a day it is not due');
});

test("a feed for one country is only read for someone who lives there", () => {
  const names = (country) => dueSources(TODAY, {}, country).map((feed) => feed.name);
  assert.ok(names('india').includes('a16z network: India'));
  assert.ok(!names('Germany').some((name) => /India/.test(name)) && names('Germany').includes('Open job index'));
});

test('a feed for several countries is read for someone who lives in any of them, however they write it', () => {
  const list = { sources: [{ name: 'Example jobs', country: ['Austria', 'United States', 'Netherlands'], every: 1, quality: 3, read: { provider: 'nodesk' } }] };
  assert.deepEqual(['austria', 'USA', 'the Netherlands', 'India', 'Atlantis', ''].map((country) => dueSources(TODAY, {}, country, list).length), [1, 1, 1, 0, 0, 0]);
});

test('Himalayas is read for the country they live in, the newest first, and for the whole world when I do not know the country', () => {
  const read = (country) => dueSources(TODAY, {}, country).find((feed) => feed.name === 'Himalayas').read;
  for (const [country, code] of [['Germany', 'DE'], ['the Netherlands', 'NL'], ['UK', 'GB'], ['Hong Kong', 'HK']]) assert.deepEqual(read(country), { provider: 'himalayas', q: 'Software Engineer', sort: 'recent', country: code });
  for (const country of ['', 'Atlantis']) assert.deepEqual(read(country), { provider: 'himalayas', q: 'Software Engineer', sort: 'recent', worldwide: true });
  const [board] = scanList({ job_boards: [{ name: 'Himalayas India', provider: 'himalayas', country: 'IN', enabled: false }] }, [{ name: 'Himalayas', read: read('India') }]).job_boards;
  assert.equal(board.enabled, false, 'who switched it off under its old name keeps it off');
});

test('a place whose rules keep software out is never scanned, even from their own list', () => {
  const ours = { name: 'Acme', careers_url: 'https://boards.greenhouse.io/acme' };
  const list = scanList({ tracked_companies: [ours, { name: 'Bosch', provider: 'custom', api: 'https://careers.smartrecruiters.com/BoschGroup' }, { name: 'Beta', careers_url: 'https://careers.smartrecruiters.com/Beta' }, { name: 'Amazon', careers_url: 'https://www.amazon.jobs/en' }, { name: 'Cisco', careers_url: 'https://cisco.wd5.myworkdayjobs.com/x' }],
    job_boards: [{ name: 'Investors', provider: 'getro' }, { name: 'NoDesk', provider: 'nodesk' }] }, []);
  assert.deepEqual(list, { tracked_companies: [ours], job_boards: [{ name: 'NoDesk', provider: 'nodesk' }] });
  assert.equal(refusedEntry({ name: 'Ciscope', careers_url: 'https://jobs.lever.co/ciscope' }), false);
  assert.deepEqual([{ name: 'Kite Freight', provider: 'paycom' }, { name: 'Lantern Tools', api: 'https://recruiting.ultipro.com/LAN1000' }, { name: 'Oracle' }].map((entry) => refusedEntry(entry)), ['Paycom', 'UKG', 'Oracle'], 'and says whose rules they are');
});

test('a board that refused, did not answer or broke off is a warning', () => {
  const before = { Acme: { day: '2026-12-23', jobs: 50, fails: 2 }, Shut: { day: '2026-12-23', jobs: 9 } };
  const { reads, warnings } = readsAfter({
    board_counts: [{ company: 'Acme', jobs: 0 }, { company: 'New', jobs: 7 }],
    failed_boards: [{ company: 'Shut', kind: 'rate_limited' }, { company: 'Down', kind: 'network' }, { company: 'Gone', kind: 'slug_gone' }],
    partial: [{ company: 'Big', reason: 'page-cap' }, { company: 'Long', reason: 'time-budget' }, { company: 'Half', reason: 'fetch-error' }, { company: 'Odd', reason: 'repeated-page' }, { company: 'New one', reason: 'a reason I do not know' }, { company: 'New', reason: 'rate-limited' }],
  }, before, TODAY);
  assert.deepEqual(warnings, [
    'Shut turned software away, so I left it alone.',
    "Down did not answer. I try again next time.",
    'Gone has no job board at the address I have.',
    'I could read only part of Half this time.',
    'I could read only part of Odd this time.',
    'I could read only part of New one this time.',
    'I could read only part of New this time.',
  ]);
  assert.deepEqual(reads, { Acme: { day: TODAY, jobs: [50, 0], whole: TODAY }, New: { day: TODAY, jobs: [], cut: TODAY, refused: TODAY }, Shut: { day: '2026-12-23', jobs: 9, fails: 1, refused: TODAY }, Down: { fails: 1 }, Gone: { fails: 1 } });
});

/** What is said after each of these looks at one place: a number of jobs, or null when it did not answer. */
function saidOf(looks, more = {}) {
  let reads = {};
  return looks.map((jobs) => {
    const read = [{ company: 'Other', jobs: 5 }, ...(jobs === null ? [] : [{ company: 'Acme', jobs, ...more.count }])];
    const after = readsAfter({ board_counts: read, ...(jobs === null && { failed_boards: [{ company: 'Acme', kind: 'network' }] }), ...more.receipt }, reads, TODAY);
    reads = after.reads;
    return after.warnings.filter(givesLess).map((line) => line.replace(/^.* from (.*)\. You .*$/, '$1')).join();
  });
}

test('a place that gives far fewer jobs than usual is said after two looks, and not when it is small or gives only new ones', () => {
  assert.deepEqual(saidOf([120, 90, 130, 23, 3, 0]), ['', '', '', '', 'Acme (3, usually 120)', 'Acme (none, usually 90)']);
  assert.deepEqual(saidOf([120, 3, 110, 3]), ['', '', '', ''], 'one odd look');
  assert.deepEqual(saidOf([19, 0, 0]), ['', '', '']);
  const count = { only_new: true };
  assert.deepEqual([saidOf([300, 4, 6], { count }), saidOf([300, 0, 0], { count })], [['', '', ''], ['', '', 'Acme (none, usually 300)']]);
  assert.deepEqual(saidOf([120, 3, 3], { receipt: { partial: [{ company: 'Acme', reason: 'fetch-error' }] } }), ['', '', ''], 'part of a board is not its number of jobs');
  assert.deepEqual(readsAfter({ partial: Array(2).fill({ company: 'Acme', reason: 'fetch-error' }) }, {}, '2026-12-20').warnings, ['I could read only part of Acme this time.'], 'two boards of one name are said once');
  assert.deepEqual([...saidOf([50, 0, 0, 0, 0, 0])].slice(3), ['', '', ''], 'after a while the new number is the usual one');
});

test('a place that fails three times in a row is said, and a day without a connection is not a failure', () => {
  assert.deepEqual(saidOf([50, null, null, null, null, 50, null]), ['', '', '', 'Acme (could not be read the last 3 times)', 'Acme (could not be read the last 4 times)', '', '']);
  assert.deepEqual(saidOf([null, null, null, null], { receipt: { no_connection: true } }), ['', '', '', '']);
  assert.deepEqual(saidOf([0, 0, 0], { receipt: { unverified_zero: ['Acme'] } }), ['', '', 'Acme (could not be read the last 3 times)']);
});

test('the places that give less are one line, the largest first', () => {
  const before = Object.fromEntries(['Ash', 'Birch', 'Cedar', 'Elm', 'Fir'].map((name, n) => [name, { jobs: [20 + n, 20 + n, 0] }]));
  const { warnings } = readsAfter({ board_counts: Object.keys(before).map((company) => ({ company, jobs: 0 })) }, before, TODAY);
  assert.deepEqual(warnings, ['I get fewer jobs than before, or none, from Fir (none, usually 24), Elm (none, usually 23), Cedar (none, usually 22) and 2 more. You can switch a place off in Settings.']);
});

test('settings of an older version are one warning, with the file each one is in', () => {
  const said = (retired_settings) => readsAfter({ retired_settings }, {}, TODAY).warnings;
  assert.deepEqual(said({ 'portals.yml': ['visa_filter', 'skip_tiers'] }), ['I do not use some of your settings any more. You can delete visa_filter, skip_tiers from portals.yml.']);
  assert.deepEqual(said({ 'portals.yml': ['visa_filter'], 'config/profile.yml': ['re_apply_windows'] }), ['I do not use some of your settings any more. You can delete visa_filter from portals.yml and re_apply_windows from config/profile.yml.']);
});

test('a scan reads the merged list, leaves portals.yml alone and says when nothing answered', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'sources-'));
  mkdirSync(path.join(root, 'data'));
  const portals = '# mine\ntracked_companies:\n  - name: Acme\n';
  writeFileSync(path.join(root, 'portals.yml'), portals);
  let scanned;
  const scan = async (_root, file) => {
    const list = loadYaml(readFileSync(file, 'utf8'));
    scanned = { names: [...list.tracked_companies, ...list.job_boards].map((entry) => entry.name) };
    return { scanned: 2, added: 3, board_counts: [{ company: 'NoDesk', jobs: 10 }] };
  };
  assert.deepEqual(await scanSources({ root, today: TODAY, scan }), { added: 3, warnings: [] });
  assert.ok(scanned.names.includes('Acme') && scanned.names.includes('NoDesk'));
  assert.equal(readFileSync(path.join(root, 'portals.yml'), 'utf8'), portals);
  await scanSources({ root, today: TODAY, scan });
  assert.ok(!scanned.names.includes('NoDesk'), 'NoDesk was read today already');
  await scanSources({ root, today: TODAY, scan: async () => ({ scanned: 1, added: 0, failed_boards: [{ company: 'Acme', kind: 'rate_limited' }], board_counts: [{ company: 'NoDesk', jobs: 1 }] }) });
  await scanSources({ root, today: '2026-12-25', scan });
  assert.ok(!scanned.names.includes('Acme'), 'Acme turned software away yesterday');
  await scanSources({ root, today: '2026-12-28', scan });
  assert.ok(scanned.names.includes('Acme'), 'and is asked again after a few days');
  await assert.rejects(scanSources({ root, today: TODAY, scan: async () => ({ scanned: 9, added: 0, board_counts: [] }) }), /No job board could be read/);
  await assert.rejects(scanSources({ root, today: TODAY, scan: async () => ({ scanned: 20, added: 0, no_connection: true, board_counts: [{ company: 'Acme', jobs: 1 }] }) }), /Nearly no job board could be read. Check the internet connection/);
});

test('each place is looked at back to the last time it was read to its end, and in full once after a change', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'sources-'));
  mkdirSync(path.join(root, 'data'));
  const want = (title, more = '') => writeFileSync(path.join(root, 'portals.yml'), `title_filter:\n  positive: [${title}]\n${more}tracked_companies:\n  - name: Acme\n  - name: Globex\n`);
  let names;
  const read = (company, jobs = 10) => ({ company, jobs });
  const look = async (today, receipt = {}) => {
    let since;
    await scanSources({ root, today, scan: async (_root, file) => {
      const { tracked_companies: companies, job_boards: boards } = loadYaml(readFileSync(file, 'utf8'));
      since = companies.map((entry) => entry.since ?? 'all');
      names = boards.map(({ name }) => name);
      return { scanned: 8, added: 0, board_counts: [read('Acme'), read('Globex'), read('NoDesk')], ...receipt };
    } }).catch((err) => assert.match(err.message, /job board could be read/));
    return since;
  };
  want('Engineer');
  assert.deepEqual(await look('2026-11-01', { board_counts: [read('Acme')], failed_boards: [{ company: 'Globex', kind: 'network' }] }), ['all', 'all'], 'the first look');
  assert.deepEqual(await look('2026-11-02'), ['2026-10-19', 'all'], 'one that was never read is still looked at in full');
  const down = { board_counts: [read('Acme')], failed_boards: [{ company: 'Globex', kind: 'server' }] };
  for (const day of ['2026-11-03', '2026-11-12', '2026-11-21']) await look(day, down);
  assert.deepEqual(await look('2026-11-22'), ['2026-11-08', '2026-11-01'], 'Globex did not answer for 20 days');
  assert.deepEqual(await look('2026-11-23', { board_counts: [] }), ['2026-11-09', '2026-11-09']);
  assert.deepEqual(await look('2026-12-20', { partial: [{ company: 'Acme', reason: 'fetch-error' }], unverified_zero: ['Globex'] }), ['2026-11-21', '2026-11-21'], 'the look before read nothing, so it does not count');
  assert.deepEqual(await look('2026-12-21', { partial: [{ company: 'Acme', reason: 'page-cap' }] }), ['2026-11-21', '2026-11-21'], 'and neither does one that read only a part');
  assert.deepEqual(await look('2026-12-22'), ['2026-12-08', '2026-12-08'], 'a board cut at a limit of its reader was read');
  for (const [what, ...search] of [['a title', 'Designer'], ['a place', 'Designer', 'location_filter:\n  allow: [Pune]\n']]) {
    want(...search);
    assert.deepEqual(await look('2026-12-22', down), ['all', 'all'], `after ${what} changed`);
    assert.ok(names.includes('NoDesk'), 'also in a feed that was read today');
    assert.deepEqual(await look('2026-12-22'), ['2026-12-08', 'all'], 'until it was read once');
  }
});

test('a board that breaks off each time is asked for its new jobs, and for all of it again after two weeks', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'sources-'));
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'portals.yml'), 'tracked_companies:\n  - name: Lumenfield\n');
  const look = async (today, breaksOff) => {
    let since;
    await scanSources({ root, today, scan: async (_root, file) => {
      since = loadYaml(readFileSync(file, 'utf8')).tracked_companies[0].since ?? 'all';
      return { scanned: 1, added: 0, board_counts: [{ company: 'Lumenfield', jobs: 40 }], partial: breaksOff && since === 'all' ? [{ company: 'Lumenfield', reason: 'fetch-error' }] : [] };
    } });
    return since;
  };
  const looks = [];
  for (const day of ['01', '02', '03', '14', '15', '16', '17']) looks.push(await look(`2026-11-${day}`, true));
  assert.deepEqual(looks, ['all', 'all', '2026-10-20', '2026-10-31', 'all', 'all', '2026-11-03']);
  assert.deepEqual([await look('2026-11-28', true), await look('2026-11-29'), await look('2026-11-30')], ['2026-11-14', 'all', '2026-11-16'], 'and once it was read to its end, as any other');
});

test('when the open index is away, the employers it showed me before are read on their own boards, once a day', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'sources-'));
  mkdirSync(path.join(root, 'data'));
  mkdirSync(path.join(root, 'config'));
  writeFileSync(path.join(root, 'config/profile.yml'), 'location:\n  country: India\n');
  writeFileSync(path.join(root, 'portals.yml'), 'tracked_companies:\n  - name: Acme\n    careers_url: https://jobs.ashbyhq.com/acme\n');
  const row = (url, company, { on = '2026-12-20', from = 'stapply-api', status = 'added' } = {}) => [url, on, from, 'Engineer', company, status, 'Pune'].join('\t');
  writeFileSync(path.join(root, 'data/scan-history.tsv'), ['url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation',
    row('https://jobs.ashbyhq.com/heron/1', 'Heron'), row('https://otter.wd3.myworkdayjobs.com/en-US/careers/job/Pune/Engineer_R-1', 'Otter'), row('https://otter.wd3.myworkdayjobs.com/careers/job/Pune/Engineer_R-2', 'Otter'),
    row('https://jobs.ashbyhq.com/acme/1', 'Acme'), row('https://jobs.lever.co/wren/1', 'Wren', { from: 'nodesk-api' }), row('https://jobs.lever.co/egret/1', 'Egret', { on: '2026-08-01' }), row('https://jobs.lever.co/plover/1', 'Plover', { status: 'skipped_title' }),
    row('https://careers.smartrecruiters.com/Rook/1', 'Rook'), row('https://jobs.example.com/1', 'Unknown')].join('\n'));
  const look = async (today, index, own = {}) => {
    const lists = [];
    const { added, warnings } = await scanSources({ root, today, scan: async (_root, file) => {
      lists.push(loadYaml(readFileSync(file, 'utf8')));
      return lists.length === 1 ? { scanned: 2, added: 1, board_counts: [{ company: 'Acme', jobs: 1 }], ...index } : { scanned: 2, added: 2, board_counts: [{ company: 'Otter', jobs: 5 }, { company: 'Heron', jobs: 5 }], ...own };
    } });
    return { added, said: warnings.filter(isOnIndex), own: lists[1]?.tracked_companies.map(({ name, careers_url: url, since, keywords }) => [name, url, since, ...(keywords ?? [])]), feeds: lists[1]?.job_boards };
  };
  const INDEX = 'Open job index';
  const works = { board_counts: [{ company: 'Acme', jobs: 1 }, { company: INDEX, jobs: 50 }] };
  const down = { failed_boards: [{ company: INDEX, kind: 'server' }] };
  const says = (what) => [`My largest source, the open job index, ${what} I try it again on the next search.`];
  assert.deepEqual(await look('2026-12-21', works), { added: 1, said: [], own: undefined, feeds: undefined });
  assert.deepEqual(await look('2026-12-22', down), { added: 3, feeds: [], said: says('did not answer. So I looked at 2 employers from it on their own pages.'),
    own: [['Otter', 'https://otter.wd3.myworkdayjobs.com/careers', '2026-12-08', 'India'], ['Heron', 'https://jobs.ashbyhq.com/heron', '2026-12-08']] });
  assert.deepEqual(await look('2026-12-22', down), { added: 1, own: undefined, feeds: undefined, said: says('did not answer. Today I looked at its employers on their own pages already.') });
  assert.equal((await look('2026-12-23', { failed_boards: [{ company: INDEX, kind: 'rate_limited' }] }, { board_counts: [], failed_boards: [{ company: 'Heron', kind: 'rate_limited' }] })).own.length, 2);
  const rest = await look('2026-12-24', {});
  assert.deepEqual([rest.own.map(([name]) => name), rest.said], [['Otter'], ['My largest source, the open job index, turned software away. So I looked at 2 employers from it on their own pages. I try it again in a few days.']], 'while the index rests, and without a board that turned me away');
  assert.ok(!readsAfter({ ...down, board_counts: [{ company: 'Acme', jobs: 1 }] }, { [INDEX]: { fails: 5, jobs: [50] } }, '2026-12-25', INDEX).warnings.some(givesLess), 'it is said once, and not with the advice to switch it off');
  // One hiring system of the index is missing, or all of it is some days old.
  const part = (reason, away) => ({ ...works, partial: [{ company: INDEX, reason, away }] });
  assert.deepEqual(await look('2026-12-27', part('could not read ashby (HTTP 404)', ['ashby'])).then(({ own, said }) => [own.map(([name]) => name), said]), [['Heron'], []]);
  const { said } = await look('2026-12-28', part('old', everyIndexSystem()));
  assert.deepEqual(said, says('is some days old. So I looked at 2 employers from it on their own pages.'));
  writeFileSync(path.join(root, 'portals.yml'), 'tracked_companies:\n  - name: Acme\njob_boards:\n  - name: Open job index\n    enabled: false\n');
  assert.equal((await look('2026-12-29', {})).own, undefined, 'they switched the index off');
});
const everyIndexSystem = () => scanList({}, loadSources().sources).job_boards.find(({ provider }) => provider === 'stapply').systems;

test('a job that was never seen is not dropped for its age, up to the oldest the person wants', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'sources-'));
  mkdirSync(path.join(root, 'local'));
  const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const board = [2, 21, 80].map((days) => ({ title: `Engineer ${days}`, url: `https://boards.example.com/lumenfield/${days}`, company: 'Lumenfield', location: 'Berlin', postedAt: ago(days) }));
  writeFileSync(path.join(root, 'local/board.mjs'), `console.log(${JSON.stringify(JSON.stringify(board))});`);
  writeFileSync(path.join(root, 'portals.yml'), JSON.stringify({ max_posting_age_days: 45, title_filter: { positive: ['Engineer'] }, tracked_companies: [{ name: 'Lumenfield', since: ago(14), careers_url: 'https://boards.example.com/lumenfield', parser: { command: 'node', script: 'local/board.mjs' } }] }));
  const { added_urls: added } = JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, '../../engine/scan.mjs'), '--json'], { cwd: root, env: { ...process.env, CALLBACK_ROOT: root, CALLBACK_PORTALS: path.join(root, 'portals.yml') }, stdio: ['ignore', 'pipe', 'ignore'] }));
  assert.deepEqual(added.map((url) => url.split('/').at(-1)), ['2', '21']);
});

test('the board says whose it is and when the job was first posted', async () => {
  const page = (html) => ({ fetchText: async () => html });
  const ld = (org) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Engineer', datePosted: '2026-04-09', hiringOrganization: org })}</script>`;
  const ashby = 'https://jobs.ashbyhq.com/acme/bf036b23-cd23-46d0-a02f-4b1483f4698a';
  assert.deepEqual(await boardFacts(ashby, page(ld({ name: 'Acme Labs' }))), { company: 'Acme Labs', posted: '2026-04-09' });
  assert.deepEqual(await boardFacts('https://job-boards.greenhouse.io/acme/jobs/12', { fetchJson: async () => ({ company_name: 'Acme Corporation', first_published: '2026-04-03T10:00:00-04:00', updated_at: '2026-12-20T10:00:00-04:00' }) }), { company: 'Acme Corporation', posted: '2026-04-03' });
  const marked = (type) => page(`<div itemscope itemtype="http://schema.org/${type}"><meta itemprop="datePosted" content="Thu Dec 24 08:00:00 UTC 2026"><meta itemprop="hiringOrganization" content="acmesons"><h1 itemprop="title">Engineer</h1></div>`);
  assert.deepEqual(await boardFacts('https://jobs.acme.example/job/Pune-Engineer/1234567800/', marked('JobPosting')), { company: null, posted: '2026-12-24' }, 'SuccessFactors marks the day in the page itself');
  assert.deepEqual(await boardFacts('https://blog.example.com/jobs/5', marked('Article')), { company: null, posted: null });
  const header = (name) => page(`<meta property="og:site_name" content="${name}">`);
  assert.deepEqual(await boardFacts('https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/4', header('Acme &amp; Sons')), { company: 'Acme & Sons', posted: null });
  assert.equal((await boardFacts('https://apply.workable.com/acme/j/0A1B2C3D4E', header('Workable Recruiting'))).company, null, "the hiring system's own name is not the employer's");
  assert.equal((await boardFacts('https://blog.example.com/jobs/4', header('Some Blog'))).company, null);
  assert.equal(await boardFacts('https://himalayas.app/companies/acme/jobs/engineer', page(ld({ name: 'Acme' }))), null);
  assert.equal(await boardFacts(ashby, { fetchText: async () => { throw new Error('HTTP 403'); } }), null);
});

test('a link that a hiring system sends on is followed, but only to another page of the web', async (t) => {
  const sentOn = { 'https://apply.workable.com/j/1': '/acme/j/1', 'https://apply.workable.com/j/2': 'http://127.0.0.1:8080/', 'https://apply.workable.com/j/3': 'http://[::ffff:192.168.0.1]/', 'https://apply.workable.com/j/4': 'data:text/html,<title>Engineer - Other</title>', 'https://apply.workable.com/gone': 'https://apply.workable.com/' };
  const asked = [];
  // As fetch does it: 'follow' goes on by itself, 'manual' hands back the new address.
  const open = async (url, { redirect }) => {
    asked.push(url);
    if (!sentOn[url]) return new Response('<title>Engineer - Acme</title>');
    return redirect === 'follow' ? open(new URL(sentOn[url], url).href, { redirect }) : new Response(null, { status: url.endsWith('/gone') ? 404 : 302, headers: { location: sentOn[url] } });
  };
  t.mock.method(globalThis, 'fetch', open);
  const [good, ...others] = await Promise.all(Object.keys(sentOn).map((url) => boardFacts(url, { fetchText })));
  assert.equal(good?.company, 'Acme');
  assert.deepEqual(others, [null, null, null, null]);
  assert.deepEqual(asked.sort(), [...Object.keys(sentOn), 'https://apply.workable.com/acme/j/1'].sort(), 'only a web address that the hiring system sends the link on to is asked');
});

test('a mistake in portals.yml stops the search with what to mend, and every screen still has the jobs', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'sources-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const url = 'https://careers.harbourline.com/jobs/1';
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${JSON.stringify({ id: jobId(url), url, company: 'Harbourline', title: 'AI Engineer', at: new Date().toISOString(), state: 'read', score: 4.4, trust: { verdict: 'verified', reasons: [] }, read: { company: 'Harbourline', title: 'AI Engineer', workplace: 'remote' } })}\n`);
  writeFileSync(path.join(root, 'portals.yml'), 'title_filter:\n\tpositive: [AI]\n');
  assert.deepEqual(loadJobs(root).map(({ company }) => company), ['Harbourline']);
  await assert.rejects(scanSources({ root, scan: () => assert.fail('nothing is searched') }), /portals\.yml in your Callback folder.*line 2/);
});
