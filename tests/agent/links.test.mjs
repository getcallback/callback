// Jobs on sites that keep software out. Every person, company and job here is made up. The names of the sites are real, because the list of them is.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { localToday } from '../../engine/lib/local-today.mjs';
import { SYSTEMS } from '../../engine/providers/stapply.mjs';
import { jobId, saveRead } from '../../agent/job-reads.mjs';
import { writeWhole } from '../../agent/kits.mjs';
import { linksNow, linksPage, lookForLinks, PARTS, passLink } from '../../agent/links.mjs';
import { loadSources, refusesSoftware } from '../../engine/lib/refused.mjs';

const ago = (days) => Date.now() - days * 86_400_000;
const day = (days) => new Date(ago(days)).toISOString().slice(0, 10);
let made = 0;
/** A row as the index gives it. Unless `more` says otherwise, it fits, and it is on a site that keeps software out. */
const row = (title, more = {}) => ({ title, company: `Umbra ${made += 1}`, location: 'Pune, MH, in, India', url: `https://umbra.bamboohr.com/careers/${made}`, postedAt: ago(3), seenAt: ago(1), ...more });

function person(t, portals = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-links-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.mock.method(globalThis, 'fetch', (url) => assert.fail(`${url} was opened`));
  process.env.CALLBACK_ROOT = root;
  mkdirSync(path.join(root, 'data'));
  const put = (file, text) => writeWhole(path.join(root, file), text);
  put('portals.yml', JSON.stringify({ title_filter: { positive: ['Engineer', 'Developer'], negative: ['Sales'] }, location_filter: { allow: ['India', 'Remote'] }, ...portals }));
  put('config/profile.yml', JSON.stringify({ target_roles: { primary: ['Backend Engineer'] }, location: { country: 'India', city: 'Pune' } }));
  put('cv.md', '# Tara Quill\n\nPune, India | tara@example.com\n');
  return { root, put, look: (...rows) => lookForLinks({ root, read: async () => rows }), partly: (truncated, ...rows) => lookForLinks({ root, read: async () => Object.assign(rows, { truncated: { away: [], ...truncated } }) }), titles: () => linksNow(root).map(({ title }) => title) };
}

test('only jobs that fit, on a site that I may link to and not read, are listed, and no page is opened for it', async (t) => {
  const { root, look, titles } = person(t, { max_posting_age_days: 20, staffing_agency_filter: { mode: 'skip', agencies: ['Grindstone Staffing'] } });
  let asked;
  await lookForLinks({ root, read: async (entry, ctx) => { asked = [entry, ctx.titleWanted('Backend Engineer'), ctx.titleWanted('Sales Engineer')]; return []; } });
  assert.deepEqual(asked, [{ systems: PARTS, seen: true }, true, false]);
  const fits = row('Backend Engineer', { company: 'Fernhill', location: 'Pune, NULL, in, India', url: 'https://jobs.smartrecruiters.com/Fernhill/1' });
  await look(fits, row('Engineer I can read', { url: 'https://jobs.lever.co/umbra/1' }), row('Engineer in Brazil', { url: 'https://umbra.gupy.io/jobs/1' }), row('Engineer in Singapore', { url: 'https://www.mycareersfuture.gov.sg/job/1' }),
    row('Engineer Abroad', { location: 'Berlin, Germany' }), row('Old Engineer', { postedAt: ago(25) }), row('Lost Engineer', { seenAt: ago(15) }), row('Agency Engineer', { company: 'Grindstone Staffing' }));
  assert.deepEqual(linksNow(root), [{ id: jobId(fits.url), url: fits.url, site: 'SmartRecruiters', title: 'Backend Engineer', company: 'Fernhill', place: 'Pune, India', posted: day(3), seen: null }]);
  assert.equal(JSON.parse(readFileSync(path.join(root, 'data', 'links.json'), 'utf8')).jobs.length, 1, 'the others take no place in what is kept');
  await look();
  assert.deepEqual(titles(), [], 'the index no longer has it');
});

test('the day the index last saw a job is given when that is a while ago, and no job is from tomorrow', async (t) => {
  const { root, look } = person(t);
  await look(...[1, 4].map((days) => row('Backend Engineer', { seenAt: ago(days) })), row('Backend Engineer', { postedAt: ago(-1) }));
  const [newest, ...others] = linksNow(root);
  assert.ok(newest.posted <= localToday(), newest.posted);
  assert.deepEqual(others.map(({ seen }) => seen).sort(), [day(4), null].sort());
});

test('the best titles come first, then the ones near them and the newest, each opening once and each company once before any has a second', async (t) => {
  const { look, titles } = person(t);
  await look(row('Hardware Engineer', { postedAt: ago(0) }), row('Backend Engineer, Remote', { location: 'Remote', postedAt: ago(0) }), row('Principal Backend Engineer'), row('Backend Developer', { location: 'Delhi, India', postedAt: ago(1) }),
    row('Senior Backend Engineer', { postedAt: ago(9) }), row('Backend Engineer, Ledger', { company: 'Cisco', url: 'https://careers.cisco.com/job/1', postedAt: ago(5) }), row('Backend Engineer, Ledger', { company: 'Cisco', url: 'https://cisco.wd5.myworkdayjobs.com/job/1', postedAt: ago(6) }),
    row('Backend Engineer, Search', { company: 'Cisco', url: 'https://careers.cisco.com/job/2', postedAt: ago(4) }));
  assert.deepEqual(titles(), ['Backend Engineer, Search', 'Senior Backend Engineer', 'Backend Developer', 'Principal Backend Engineer', 'Backend Engineer, Remote', 'Hardware Engineer', 'Backend Engineer, Ledger']);
});

test('a job they said no to stays off the list, and the next one takes its place', async (t) => {
  const { root, look, titles } = person(t);
  const rows = Array.from({ length: 14 }, (_, i) => row(`Backend Engineer ${String.fromCharCode(65 + i)}x`, { postedAt: ago(i) }));
  await look(...rows);
  assert.equal(titles().length, 10);
  assert.equal(passLink(jobId(rows[0].url), true, root), true);
  assert.deepEqual([titles()[0], titles().at(-1)], [rows[1].title, rows[10].title]);
  await look(...rows);
  assert.equal(titles()[0], rows[1].title, 'also after the next look');
  passLink(jobId(rows[0].url), false, root);
  assert.equal(titles()[0], rows[0].title);
  assert.equal(passLink('nobody', true, root), false);
});

test('however many they said no to, the next look finds the ones after those', async (t) => {
  const { root, look } = person(t);
  const rows = Array.from({ length: 130 }, () => row('Backend Engineer'));
  const shown = new Set();
  for (let day = 0; day < 13; day += 1) {
    await look(...rows);
    for (const { id } of linksNow(root)) { shown.add(id); passLink(id, true, root); }
  }
  assert.equal(shown.size, 130);
});

test('a no is to the opening, on every site it stands on, and it can be taken back later', async (t) => {
  const { root, look, titles } = person(t);
  const at = (url, days) => row('Backend Engineer', { company: 'Fernhill', url, postedAt: ago(days) });
  const [one, two, other] = [at('https://wellfound.com/jobs/1', 1), at('https://jobs.smartrecruiters.com/Fernhill/1', 5), row('Data Engineer')];
  await look(one, two, other);
  passLink(jobId(one.url), true, root);
  await look(two, other);
  assert.deepEqual([titles(), linksPage(root).passed.map(({ url }) => url)], [['Data Engineer'], [one.url]]);
  assert.equal(passLink(jobId(one.url), false, root), true);
  assert.deepEqual([linksNow(root).map(({ url }) => url), linksPage(root).passed], [[one.url, other.url], []]);
});

test('a job they have already, or do not want, is not listed a second time', async (t) => {
  const { root, put, look, titles } = person(t);
  const [pasted, sorted, applied, ticked, avoided, closed] = ['Read', 'Dropped', 'Applied', 'Ticked', 'Avoided', 'Closed'].map((company) => row('Backend Engineer', { company: `${company} Labs` }));
  await look(pasted, sorted, applied, ticked, avoided, closed);
  assert.equal(titles().length, 6);
  const read = ({ company, title }, state, url = `https://jobs.lever.co/${company}`) => saveRead({ id: jobId(url), url, company, title, place: 'Pune', posted: null, at: day(1), state }, root);
  read({ company: 'Read', title: 'Ledger Engineer' }, 'read', pasted.url); // they pasted its post, which names both in its own way
  read(sorted, 'dropped');
  read(closed, 'closed'); // that one is over, and this can be a new opening
  put('data/pipeline.md', `- [x] ${ticked.url} | Ticked Labs | Backend Engineer\n`);
  put('data/applications.md', `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-01 | Applied Labs | Backend Engineer | 4.2/5 | Applied | | | | https://jobs.applied.example/1 |\n`);
  put('data/blacklist.md', '| Company | Since | Scope | Reason |\n|---|---|---|---|\n| Avoided Labs | 2026-12-01 | company | |\n');
  assert.deepEqual(linksNow(root).map(({ company }) => company), ['Closed Labs']);
});

test('what I could not read keeps its jobs until nobody has seen them for long, and an index that turned me away is left alone', async (t) => {
  const { root, look, partly, titles } = person(t);
  const refused = () => { try { return JSON.parse(readFileSync(path.join(root, 'data', 'source-reads.json'), 'utf8'))['Open job index'].refused; } catch { return null; } };
  const [old, gone, moved] = [row('Backend Engineer Ax', { seenAt: ago(13) }), row('Backend Engineer Bx'), row('Backend Engineer Cx')];
  await look(old, gone, moved);
  await partly({ reason: 'could not read wellfound (network)' }, { ...moved, location: 'Berlin, Germany' }, row('Backend Engineer Dx', { postedAt: ago(4) }));
  assert.deepEqual([titles(), refused()], [['Backend Engineer Ax', 'Backend Engineer Bx', 'Backend Engineer Dx'], null]);
  t.mock.timers.enable({ apis: ['Date'], now: ago(-2) });
  await partly({ reason: 'could not read wellfound (network)' });
  assert.deepEqual(titles(), ['Backend Engineer Bx', 'Backend Engineer Dx']);
  await partly({ reason: 'old' }, row('Backend Engineer Ex'));
  assert.deepEqual([titles(), refused()], [['Backend Engineer Ex'], null], 'an old file was read whole');
  await partly({ reason: 'rate-limited' });
  assert.deepEqual([titles(), refused()], [['Backend Engineer Ex'], localToday()]);
  rmSync(path.join(root, 'data', 'source-reads.json'));
  await assert.rejects(lookForLinks({ root, read: async () => { throw Object.assign(new Error('stapply: nothing could be read'), { status: 429 }); } }));
  assert.equal(refused(), localToday());
});

test('a list of agencies that names nobody does not stop the look', async (t) => {
  const { look, titles } = person(t, { staffing_agency_filter: { mode: 'flag', agencies: [] } });
  await look(row('Backend Engineer'));
  assert.deepEqual(titles(), ['Backend Engineer']);
});

test('an age limit that is no number of days leaves nothing out, as in the search', async (t) => {
  const { look, titles } = person(t, { max_posting_age_days: -20 });
  await look(row('Backend Engineer'));
  assert.deepEqual(titles(), ['Backend Engineer']);
});

test('a job that is in their country only because it is remote is listed, and stays when a look misses it', async (t) => {
  const { look, partly, titles } = person(t, { location_filter: { allow: ['United States'] } });
  await look(row('Backend Engineer', { location: 'US', workplaceType: 'remote' }), row('Backend Engineer, Office', { location: 'US' }));
  assert.deepEqual(titles(), ['Backend Engineer']);
  await partly({ reason: 'could not read wellfound (network)' });
  assert.deepEqual(titles(), ['Backend Engineer']);
});

test('without a title to look for nothing is listed, because every title would pass, and the page says why it is empty', async (t) => {
  const { root, put, look } = person(t);
  await look(row('Backend Engineer'), row('Nurse'));
  assert.deepEqual([linksNow(root).map(({ title }) => title), linksPage(root).none], [['Backend Engineer'], null]);
  const none = async (portals) => { put('portals.yml', JSON.stringify(portals)); await lookForLinks({ root, read: () => assert.fail('the index was asked') }); return [linksPage(root).links, linksPage(root).none]; };
  assert.deepEqual([await none({ title_filter: { negative: ['Sales'] } }), await none({ title_filter: { positive: ['Engineer'] }, job_boards: [{ name: 'Open job index', enabled: false }] })], [[[], 'titles'], [[], 'off']]);
  put('portals.yml', JSON.stringify({ title_filter: { positive: ['Engineer'] } }));
  assert.equal(linksPage(root).none, 'yet');
});

test('a look that fails keeps the list, one without the index empties it, and an index that turned me away is not asked', async (t) => {
  const { root, put, look, titles } = person(t);
  await look(row('Backend Engineer'));
  await assert.rejects(lookForLinks({ root, read: async () => { throw new Error('stapply: nothing could be read'); } }), /nothing could be read/);
  assert.deepEqual(titles(), ['Backend Engineer']);
  put('data/source-reads.json', JSON.stringify({ 'Open job index': { day: day(0), refused: day(0) } }));
  const never = () => assert.fail('the index was asked');
  await lookForLinks({ root, read: never });
  assert.deepEqual(titles(), ['Backend Engineer']);
  put('portals.yml', JSON.stringify({ job_boards: [{ name: 'Open job index', enabled: false }] }));
  await lookForLinks({ root, read: never });
  assert.deepEqual([titles(), JSON.parse(readFileSync(path.join(root, 'data', 'links.json'), 'utf8')).jobs], [[], []]);
});

test('every site whose rules forbid a link says so in the list, and every other one of the index is looked at', () => {
  const { refused } = loadSources();
  for (const { name, why, links } of refused) assert.equal(/\blink\b/.test(why), links === false, name);
  const mine = refused.filter(({ provider, links }) => SYSTEMS.includes(provider) && links !== false).map(({ provider }) => provider);
  assert.deepEqual([...mine, 'ukg', 'paycom'].filter((part) => !PARTS.includes(part)), []); // nobody else reads these two
  assert.deepEqual(refused.filter(({ provider, links }) => links === false && PARTS.includes(provider)), []);
  assert.equal(refusesSoftware('https://umbra.gupy.io/jobs/1'), 'Gupy', 'and nobody opens one of those either');
});
