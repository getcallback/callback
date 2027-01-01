import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { KEEP_OUT, refusesSoftware } from '../../engine/lib/refused.mjs';
import { get } from '../../agent/logos.mjs';
import { fetchPost } from '../../agent/read-jobs.mjs';
import { verifyCompanies } from '../../engine/verify-portals.mjs';

test('one list says who keeps software out, by address', async (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('a refused site was opened'));
  const says = {
    'https://in.linkedin.com/jobs/view/1': 'LinkedIn', 'https://lnkd.in/abc': 'LinkedIn', 'https://WWW.LINKEDIN.COM./jobs': 'LinkedIn', 'https://linkedin.com.evil.example/1': false, 'https://www.naukri.com/job-1': 'Naukri', 'https://hiringcafe.com/job/1': 'HiringCafe',
    'https://in.indeed.com/viewjob?jk=1': 'Indeed', 'https://www.glassdoor.co.in/Salary/x.htm': 'Glassdoor', 'https://wellfound.com/jobs/1': 'Wellfound', 'https://careers.smartrecruiters.com/Acme/1': 'SmartRecruiters',
    'https://acme.bamboohr.com/careers/1': 'BambooHR', 'https://micron.eightfold.ai/careers/job/1': 'Micron', 'https://www.ycombinator.com/companies/acme/jobs/1': 'Y Combinator', 'https://www.workatastartup.com/jobs/1': 'Y Combinator', 'https://jobs.a16z.com/jobs/1': 'a16z',
    'https://www.metacareers.com/jobs/1': 'Meta', 'https://ats.rippling.com/acme/jobs/1': 'Rippling', 'https://acme.darwinbox.in/ms/candidatev2/main/careers/jobDetails/a1': 'Darwinbox',
    'https://germantechjobs.de/jobs/acme-1': 'GermanTechJobs and DevITjobs', 'https://devitjobs.uk/jobs/acme-1': 'GermanTechJobs and DevITjobs', 'https://swissdevjobs.ch/rss': 'GermanTechJobs and DevITjobs',
    'https://justjoin.it/job-offer/acme-1': 'JustJoin', 'https://nofluffjobs.com/pl/job/acme-1': 'NoFluffJobs', 'https://acme.notion.site/Careers-1': 'Notion Sites', 'https://www.notion.com/careers': false,
    'https://news.ycombinator.com/item?id=1': false, 'https://acme.eightfold.ai/careers/job/1': false, 'https://notlinkedin.com/jobs': false, 'https://indeed.example.com/1': false, 'not a link': false,
  };
  for (const [url, name] of Object.entries(says)) assert.equal(refusesSoftware(url), name, url);
  for (const url of Object.keys(says).filter((link) => says[link])) {
    assert.deepEqual(await fetchPost(url, '', () => assert.fail(`${url} was opened`)), { refused: true });
    await assert.rejects(get(url), /refuses software/, 'nor for a logo or a pay page');
  }
});

test('a script that is sent on to one of them finds no address for it', async () => {
  const code = `import dns from 'node:dns'; import '${new URL('../../engine/providers/_dns-cache.mjs', import.meta.url).href}';
    const told = (err) => console.log(err?.message ?? 'reached');
    dns.lookup('www.linkedin.com', { all: true }, (err) => told(err)); dns.promises.lookup('acme.bamboohr.com').then(() => told(), told); dns.lookup('localhost', (err) => told(err));`;
  const { stdout } = await promisify(execFile)(process.execPath, [...KEEP_OUT, '--input-type=module', '-e', code]);
  assert.deepEqual(stdout.trim().split('\n').sort(), ['acme.bamboohr.com lets no software in', 'reached', 'www.linkedin.com lets no software in']);
});

test('the check of the list opens no refused site, also when a page sends it on to one', async (t) => {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => { asked.push(new URL(url).hostname); return new Response('', { status: 301, headers: { location: 'https://acme.bamboohr.com/careers' } }); });
  const rows = await verifyCompanies([{ name: 'Acme', careers_url: 'https://acme.bamboohr.com/careers' }, { name: 'Beta', careers_url: 'https://jobs.beta.example', provider: 'icims' }, { name: 'Gamma', careers_url: 'https://jobs.lever.co/gamma' }]);
  assert.deepEqual(rows.map(({ status }) => status), ['skipped', 'skipped', 'missing']);
  assert.deepEqual([...new Set(asked)].filter((host) => refusesSoftware(`https://${host}`)), []);
  assert.ok(asked.includes('api.lever.co'), 'the open one was asked');
});

test('a scan that somebody starts by hand is held to the list too', async () => {
  const watch = `import dns from 'node:dns'; let asked = 'kept out'; dns.lookup = () => { asked = 'reached'; }; process.on('exit', () => { dns.lookup('www.linkedin.com', () => {}); console.log(asked); });`;
  for (const script of ['scan', 'scan-ats-full', 'discover-ats']) {
    const { stdout } = await promisify(execFile)(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(watch)}`, fileURLToPath(new URL(`../../engine/${script}.mjs`, import.meta.url)), '--help']);
    assert.match(stdout, /\nkept out\n$/, script);
  }
});

test('a scan of an old list says which boards I may not read, and leaves out every job on such a site', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-'));
  mkdirSync(path.join(root, 'data'));
  const boards = {
    'Kite Freight': { careers_url: 'https://www.paycomonline.net/v4/ats/web.php/portal/0123456789ABCDEF0123456789ABCDEF/career-page' },
    'Harbour Mills': { provider: 'ukg-ready', careers_url: 'https://secure6.saashr.com/ta/HARBOUR.careers' },
    'Lantern Tools': { provider: 'ultipro', careers_url: 'https://jobs.lantern.example' },
    'Example Database': { careers_url: 'https://eeho.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_45001/jobs' },
  };
  const theirs = Object.entries(boards).map(([name, board]) => ({ name, ...board }));
  const portals = path.join(root, 'portals.yml');
  writeFileSync(portals, JSON.stringify({ title_filter: { positive: ['Engineer'] }, tracked_companies: [...theirs, { name: 'Fixture Labs', careers_url: 'https://example.invalid/jobs', parser: { command: 'node', script: 'tests/fixtures/refused-hosts-board.mjs' } }] }));
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('../../engine/scan.mjs', import.meta.url)), '--json'], { cwd: root, env: { ...process.env, CALLBACK_ROOT: root, CALLBACK_PORTALS: portals } });
  assert.match(stderr, new RegExp(`I do not read these, because their sites keep software out: ${Object.keys(boards).join(', ')}\\.`));
  const { errors, found, filtered, added } = JSON.parse(stdout);
  assert.deepEqual({ errors, found, filtered, added }, { errors: [], found: 6, filtered: 4, added: 2 });
  const pipeline = readFileSync(path.join(root, 'data', 'pipeline.md'), 'utf8');
  assert.deepEqual([...pipeline.matchAll(/^- \[ \] (\S+)/gm)].map(([, url]) => new URL(url).hostname), ['acme.fa.us2.oraclecloud.com', 'news.ycombinator.com']);
});

test('the agent works with the engine, and the engine never with the agent', () => {
  const engine = fileURLToPath(new URL('../../engine/', import.meta.url));
  const upward = readdirSync(engine, { recursive: true }).filter((file) => file.endsWith('.mjs') && /(?:from|import\()\s*'(?:\.\.\/)+agent\//.test(readFileSync(path.join(engine, file), 'utf8')));
  assert.deepEqual(upward, [], 'what both need belongs in engine/lib');
});
