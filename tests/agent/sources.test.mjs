import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadSources } from '../../agent/refused.mjs';
import { boardFacts, dueSources, placesIRead, readsAfter, refusedEntry, scanList, scanSources } from '../../agent/sources.mjs';
import { buildStaffingAgencyFilter } from '../../engine/lib/staffing-agency-filter.mjs';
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

test('the best source comes first, one read today waits, and one that refused rests', () => {
  const list = { sources: [{ name: 'Feed', every: 1, quality: 2 }, { name: 'Employer', every: 3, quality: 5 }, { name: 'Thread', every: 3, quality: 4 }] };
  const due = (reads) => dueSources(TODAY, reads, 'India', list).map((source) => source.name);
  assert.deepEqual(due({}), ['Employer', 'Thread', 'Feed']);
  assert.deepEqual(due({ Employer: { day: '2026-12-22' }, Thread: { day: '2026-12-21' }, Feed: { day: '2026-12-23' } }), ['Thread', 'Feed']);
  assert.deepEqual(due({ Thread: { day: '2026-12-01', refused: '2026-12-22' } }), ['Employer', 'Feed']);
  assert.deepEqual(due({ Employer: { day: '2027-12-24' } }), ['Employer', 'Thread', 'Feed'], 'a day that has not come yet, from a wrong clock');
});

test("the person's own list wins, also where they turned a feed off", () => {
  const due = [{ name: 'Himalayas India', read: { provider: 'himalayas', q: 'Software Engineer' } }, { name: 'NoDesk', read: { provider: 'nodesk' } }, { name: 'Jobicy', read: { provider: 'jobicy' } }];
  const portals = { title_filter: { positive: ['Engineer'] }, tracked_companies: [{ name: 'Acme' }], job_boards: [{ name: 'My search', provider: 'himalayas', q: 'LLM' }, { name: 'Jobicy', provider: 'jobicy', enabled: false }] };
  const lists = (portals, due) => { const { staffing_agency_filter: _, ...list } = scanList(portals, due); return list; };
  assert.deepEqual(lists(portals, due), { ...portals, job_boards: [{ name: 'NoDesk', provider: 'nodesk', enabled: true }, ...portals.job_boards] });
  assert.deepEqual(lists({}, []), { job_boards: [] });
  const [index] = scanList({ job_boards: [{ name: 'Index', provider: 'stapply', enabled: true }] }, []).job_boards;
  assert.deepEqual(['greenhouse', 'icims', 'apple', 'meta', 'rippling', 'uber', 'ycombinator'].filter((name) => index.systems.includes(name)), ['greenhouse']);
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

test("a feed for one country is only read for someone who lives there", () => {
  const names = (country) => dueSources(TODAY, {}, country).map((feed) => feed.name);
  assert.ok(names('india').includes('Himalayas India'));
  assert.ok(!names('Germany').some((name) => /India/.test(name)) && names('Germany').includes('Open job index'));
});

test('a place whose rules keep software out is never scanned, even from their own list', () => {
  const ours = { name: 'Acme', careers_url: 'https://boards.greenhouse.io/acme' };
  const { staffing_agency_filter: filter, ...list } = scanList({ tracked_companies: [ours, { name: 'Bosch', provider: 'custom', api: 'https://careers.smartrecruiters.com/BoschGroup' }, { name: 'Beta', careers_url: 'https://careers.smartrecruiters.com/Beta' }, { name: 'Amazon', careers_url: 'https://www.amazon.jobs/en' }, { name: 'Cisco', careers_url: 'https://cisco.wd5.myworkdayjobs.com/x' }],
    job_boards: [{ name: 'Investors', provider: 'getro' }, { name: 'NoDesk', provider: 'nodesk' }] }, []);
  assert.deepEqual(list, { tracked_companies: [ours], job_boards: [{ name: 'NoDesk', provider: 'nodesk' }] });
  assert.equal(refusedEntry({ name: 'Ciscope', careers_url: 'https://jobs.lever.co/ciscope' }), false);
  // The open index has their jobs too. The engine drops those by address, before it writes them down for me to open.
  const drops = (url, block = filter) => buildStaffingAgencyFilter(block)({ company: 'x', url })?.mode === 'skip';
  assert.deepEqual(['https://careers.qualcomm.com/careers/job/1', 'https://jpmc.fa.oraclecloud.com/hcmUI/job/1', 'https://acme.fa.oraclecloud.com/hcmUI/job/1'].map((url) => drops(url)), [true, true, false]);
  const both = scanList({ staffing_agency_filter: { mode: 'skip', hosts: ['agency.example'] } }, []).staffing_agency_filter;
  assert.ok(drops('https://agency.example/1', both) && drops('https://careers.qualcomm.com/1', both), 'the agencies they skip stay skipped');
});

test('a board that went quiet, refused or broke off is a warning, and a small one that emptied is not', () => {
  const before = { Acme: { day: '2026-12-23', jobs: 50 }, Tiny: { day: '2026-12-23', jobs: 2 }, Shut: { day: '2026-12-23', jobs: 9 } };
  const { reads, warnings } = readsAfter({
    board_counts: [{ company: 'Acme', jobs: 0 }, { company: 'Tiny', jobs: 0 }, { company: 'New', jobs: 7 }],
    failed_boards: [{ company: 'Shut', kind: 'rate_limited' }, { company: 'Down', kind: 'network' }, { company: 'Gone', kind: 'slug_gone' }],
    partial: [{ company: 'Big', reason: 'page-cap' }, { company: 'Long', reason: 'time-budget' }, { company: 'Half', reason: 'fetch-error' }, { company: 'Odd', reason: 'repeated-page' }, { company: 'New one', reason: 'a reason I do not know' }, { company: 'New', reason: 'rate-limited' }],
  }, before, TODAY);
  assert.deepEqual(warnings, [
    'Acme had 50 openings on 23 December and shows none now. Its page may have changed.',
    'Shut turned software away, so I left it alone.',
    "Down did not answer. I try again next time.",
    'Gone has no job board at the address I have.',
    'I could read only part of Half this time.',
    'I could read only part of Odd this time.',
    'I could read only part of New one this time.',
    'I could read only part of New this time.',
  ]);
  assert.deepEqual(reads, { Acme: { day: TODAY, jobs: 0 }, Tiny: { day: TODAY, jobs: 0 }, New: { day: TODAY, jobs: 7, refused: TODAY }, Shut: { day: '2026-12-23', jobs: 9, refused: TODAY }, Down: {}, Gone: {} });
});

test('a scan reads the merged list, leaves portals.yml alone and says when nothing answered', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'sources-'));
  mkdirSync(path.join(root, 'data'));
  const portals = '# mine\ntracked_companies:\n  - name: Acme\n';
  writeFileSync(path.join(root, 'portals.yml'), portals);
  let scanned;
  const scan = async (args, _root, file) => {
    const list = loadYaml(readFileSync(file, 'utf8'));
    scanned = { args, names: [...list.tracked_companies, ...list.job_boards].map((entry) => entry.name) };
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

test('a look goes back to the last one that finished, and over the full time once after a change', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'sources-'));
  mkdirSync(path.join(root, 'data'));
  const want = (text) => writeFileSync(path.join(root, 'portals.yml'), text);
  let scanned;
  const look = async (today, boards = [{ company: 'Acme', jobs: 10 }], failed = []) => {
    await scanSources({ root, today, scan: async (args, _root, file) => {
      scanned = { args, names: loadYaml(readFileSync(file, 'utf8')).job_boards.map(({ name }) => name) };
      return { scanned: 8, added: 0, board_counts: boards, failed_boards: failed.map((kind, i) => ({ company: `Down ${i}`, kind })) };
    } }).catch((err) => assert.match(err.message, /No job board could be read/));
    return scanned.args;
  };
  want('title_filter:\n  positive: [Engineer]\ntracked_companies:\n  - name: Acme\n');
  assert.deepEqual(await look('2026-11-01'), [], 'the first look has the full time');
  assert.deepEqual(await look('2026-11-02'), ['--since', '14'], 'a normal day');
  assert.deepEqual(await look('2026-11-23', []), ['--since', '22'], 'a break of three weeks');
  assert.deepEqual(await look('2026-11-24'), ['--since', '23'], 'the look before read nothing, so it does not count');
  assert.deepEqual(await look('2026-11-25', [{ company: 'NoDesk', jobs: 5 }]), ['--since', '14']);
  assert.deepEqual(await look('2026-12-20', undefined, ['network', 'server', 'unknown']), ['--since', '26'], 'three of eight did not answer');
  assert.deepEqual(await look('2026-12-21', undefined, ['network', 'network', 'auth', 'slug_gone']), ['--since', '27'], 'so the next look goes back as far');
  assert.deepEqual(await look('2026-12-22'), ['--since', '14'], 'a quarter may be missing, and one that is gone or turned me away does not count');
  for (const [what, text] of [['a title', 'title_filter:\n  positive: [Designer]\ntracked_companies:\n  - name: Acme\n'], ['a place', 'title_filter:\n  positive: [Designer]\nlocation_filter:\n  allow: [Pune]\ntracked_companies:\n  - name: Acme\n'], ['a company', 'title_filter:\n  positive: [Designer]\nlocation_filter:\n  allow: [Pune]\ntracked_companies:\n  - name: Acme\n  - name: Globex\n']]) {
    want(text);
    assert.deepEqual(await look('2026-11-25'), [], `after ${what} changed`);
    assert.ok(scanned.names.includes('NoDesk'), 'also in a feed that was read today');
    assert.deepEqual(await look('2026-11-25'), ['--since', '14'], 'once');
  }
});

test('the board says whose it is and when the job was first posted', async () => {
  const page = (html) => ({ fetchText: async () => html });
  const ld = (org) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Engineer', datePosted: '2026-04-09', hiringOrganization: org })}</script>`;
  const ashby = 'https://jobs.ashbyhq.com/acme/bf036b23-cd23-46d0-a02f-4b1483f4698a';
  assert.deepEqual(await boardFacts(ashby, page(ld({ name: 'Acme Labs' }))), { company: 'Acme Labs', posted: '2026-04-09' });
  assert.deepEqual(await boardFacts('https://job-boards.greenhouse.io/acme/jobs/12', { fetchJson: async () => ({ company_name: 'Acme Corporation', first_published: '2026-04-03T10:00:00-04:00', updated_at: '2026-12-20T10:00:00-04:00' }) }), { company: 'Acme Corporation', posted: '2026-04-03' });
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
