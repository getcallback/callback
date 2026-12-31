import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { jobId } from '../../agent/job-reads.mjs';
import { findLogo, findLogos, get, iconsOn, loadLogos, logoKey, pictureKind, siteNamed, siteOnBoard } from '../../agent/logos.mjs';
import { cpuMs } from '../helpers/cpu-ms.mjs';

const png = (width, height) => {
  const bytes = Buffer.alloc(200);
  bytes.write('\x89PNG\r\n\x1a\n', 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
};

test('a picture is a logo only when its own bytes say so and it is square and large enough', () => {
  assert.equal(pictureKind(png(180, 180)), 'png');
  assert.equal(pictureKind(png(32, 32)), null);
  assert.equal(pictureKind(png(900, 300)), null, 'a banner');
  assert.equal(pictureKind(Buffer.from(`<!DOCTYPE html><html>${' '.repeat(200)}`)), null, 'an error page');
  assert.equal(pictureKind(Buffer.from(`<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg">${' '.repeat(200)}</svg>`)), 'svg');
  assert.equal(pictureKind(Buffer.alloc(0)), null);
});

test('a touch icon comes before a small one, and a site with neither is still asked for the usual files', () => {
  const icons = iconsOn('<link rel="icon" sizes="16x16" href="/s.png"><link rel="icon" sizes="192x192" href="/b.png"><link rel="apple-touch-icon" href="https://cdn.acme.com/t.png?a=1&amp;b=2"><link rel="mask-icon" href="/m.svg">', 'https://acme.com');
  assert.deepEqual(icons.map(({ url }) => url), ['https://cdn.acme.com/t.png?a=1&b=2', 'https://acme.com/b.png', 'https://acme.com/apple-touch-icon.png', 'https://acme.com/favicon.ico']);
});

test('the site is the company\'s own, never the job board or a namesake', () => {
  assert.equal(siteOnBoard('{"publicWebsite":"https://acme.com/"}'), 'https://acme.com');
  assert.equal(siteOnBoard('<a href="https://acme.io/">Acme Home Page</a>'), 'https://acme.io');
  assert.equal(siteOnBoard('<a href="https://boards.greenhouse.io/acme" class="logo">'), null);
  assert.equal(siteNamed('Read more at https://www.acme.ai/careers.', 'Acme AI'), 'https://acme.ai');
  assert.equal(siteNamed('Write to jobs@notacme.com', 'Acme'), null);
  assert.equal(siteNamed('Our site is acme.com.evil.example', 'Acme'), null);
});

test('it follows the board to the site to the icon, and gives up quietly', async () => {
  const pages = { 'https://jobs.ashbyhq.com/acme': '{"publicWebsite":"https://careers.acme.com"}', 'https://acme.com': '<link rel="apple-touch-icon" href="/t.png">', 'https://acme.com/t.png': png(180, 180) };
  const get = async (url) => {
    if (!pages[url]) throw new Error('HTTP 404');
    return { bytes: Buffer.from(pages[url]), url };
  };
  assert.equal((await findLogo({ name: 'Acme', url: 'https://jobs.ashbyhq.com/acme/1234' }, get)).kind, 'png');
  assert.equal(await findLogo({ name: 'Zeta', url: 'https://jobs.example.org/1' }, get), null);
});

test('a large company is found through the name in its Workday address, and a name that is not its own is left alone', async () => {
  const asked = [];
  const get = async (url) => { asked.push(url); if (url === 'https://acme.com') return { bytes: Buffer.from('<link rel="apple-touch-icon" href="/a.png">'), url }; if (url === 'https://acme.com/a.png') return { bytes: png(180, 180), url }; throw new Error('HTTP 404'); };
  assert.equal((await findLogo({ name: 'Acme India', url: 'https://acme.wd5.myworkdayjobs.com/jobs/1' }, get)).kind, 'png');
  assert.equal(await findLogo({ name: 'Zeta', url: 'https://acme.wd5.myworkdayjobs.com/jobs/1' }, get), null);
  assert.ok(asked.every((url) => url.startsWith('https://acme.com')));
});

test('a miss is remembered, so the same site is not asked every morning', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'logos-'));
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'companies.json'), JSON.stringify([{ id: 'a', name: 'Acme', url: 'https://jobs.lever.co/acme' }, { id: 'z', name: 'Zeta', url: 'https://jobs.lever.co/zeta' }]));
  const asked = [];
  const find = async ({ name }) => { asked.push(name); return name === 'Acme' ? { picture: png(180, 180), kind: 'png' } : null; };
  const reach = async () => true;
  assert.deepEqual(await findLogos(root, { find: async () => null, reach: async () => false }), { looked: 2, found: 0, have: 0 }, 'without internet nothing is a miss');
  assert.deepEqual(await findLogos(root, { find, reach }), { looked: 2, found: 1, have: 1 });
  assert.deepEqual(loadLogos(root), { [logoKey('Acme')]: 'acme.png' });
  assert.equal((await findLogos(root, { find, reach })).looked, 0);
  assert.equal((await findLogos(root, { find, reach, now: Date.now() + 31 * 86_400_000 })).looked, 1);
  assert.deepEqual(asked, ['Acme', 'Zeta', 'Zeta']);
});

test('a job on the company\'s own site is where its logo is looked for, before one on a hiring system', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'logos-'));
  mkdirSync(path.join(root, 'data'));
  const job = (url, title, score) => JSON.stringify({ id: jobId(url), url, company: 'Acme', title, score, state: 'read', trust: { verdict: 'verified' }, at: '2026-01-02T00:00:00Z' });
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), [job('https://acme.wd3.myworkdayjobs.com/jobs/1', 'AI Engineer', 4.5), job('https://careers.acmegroup.com/jobs/2', 'AI Engineer', 4)].join('\n'));
  const asked = [];
  await findLogos(root, { find: async ({ url }) => { asked.push(url); return null; }, reach: async () => true });
  assert.deepEqual(asked, ['https://careers.acmegroup.com/jobs/2']);
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), job('https://job-boards.greenhouse.io/gitlab/jobs/1', 'AI Engineer', 4.5).replace('Acme', 'GitLab'));
  await findLogos(root, { find: async ({ own }) => { asked.push(own); return null; }, reach: async () => true });
  assert.match(asked[1], /^https:\/\/(?:about\.)?gitlab\.com/, 'one of the best employers has a site I know already');
  assert.equal(await findLogo({ name: 'Acme', url: 'https://acme.applytojob.com/apply/1' }, async () => assert.fail('not their site')), null);
});

test('one picture for two companies is the logo of neither, and a third one does not get it later', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'logos-'));
  mkdirSync(path.join(root, 'data'));
  const follow = (...names) => writeFileSync(path.join(root, 'data', 'companies.json'), JSON.stringify(names.map((name) => ({ id: name, name, url: `https://jobs.lever.co/${logoKey(name)}` }))));
  const own = png(200, 200);
  const find = async ({ name }) => ({ picture: /Brindle/.test(name) ? own : png(180, 180), kind: 'png' });
  follow('Quillstack', 'Saltmarsh', 'Brindle', 'Brindle Health');
  await findLogos(root, { find });
  assert.deepEqual(Object.keys(loadLogos(root)).sort(), [logoKey('Brindle'), logoKey('Brindle Health')].sort(), 'two names of one company may share theirs');
  follow('Quillstack', 'Saltmarsh', 'Brindle', 'Tidewell');
  await findLogos(root, { find });
  assert.equal(loadLogos(root)[logoKey('Tidewell')], undefined);
  assert.equal(await findLogo({ name: 'Saltmarsh', url: 'https://4dayweek.io/job/engineer-at-saltmarsh-1' }, async () => assert.fail('not their site')), null);
});

test('a hiring system is never the company, and a damaged index costs a second look, not a screen', async () => {
  const asked = [];
  const get = async (url) => { asked.push(url); throw new Error('HTTP 404'); };
  for (const url of ['https://careers.kula.ai/acme/1', 'https://join.com/companies/acme/1', 'https://acme.avature.net/jobs/1']) assert.equal(await findLogo({ name: 'Acme', url }, get), null);
  assert.deepEqual(asked, []);
  const root = mkdtempSync(path.join(tmpdir(), 'logos-'));
  mkdirSync(path.join(root, 'data', 'logos'), { recursive: true });
  writeFileSync(path.join(root, 'data', 'logos', 'index.json'), '{"acme": {"fi');
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), JSON.stringify({ id: 'a', url: 'https://jobs.example.org/1', company: 'Constructor', title: 'AI Engineer', state: 'read', score: 4, trust: { verdict: 'verified', reasons: [] }, read: {} }));
  assert.deepEqual(loadLogos(root), {});
  assert.equal((await findLogos(root, { find: async () => ({ picture: png(180, 180), kind: 'png' }) })).found, 1);
  assert.deepEqual(loadLogos(root), { constructor: 'constructor.png' });
});

test('a page built to be slow to read is read quickly', () => {
  const from = cpuMs();
  iconsOn('<link '.repeat(80_000), 'https://acme.com');
  assert.ok(cpuMs() - from < 1000);
});

test('a picture built to be slow to read is read quickly', () => {
  const from = cpuMs();
  assert.equal(pictureKind(Buffer.from(`<!--${'--><!--'.repeat(30)}`)), null);
  assert.ok(cpuMs() - from < 1000);
  assert.equal(pictureKind(Buffer.from(`<!-- one --><!-- two -->\n<svg xmlns="http://www.w3.org/2000/svg">${' '.repeat(200)}</svg>`)), 'svg');
});

test('a site that refuses software is never opened, even when another site sends us there', async (t) => {
  const [sends, says] = ['https://8.8.8.8', 'https://8.8.4.4']; // numbers, so that no name has to be looked up on the internet
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const closed = String(url).startsWith(says);
    if (String(url).endsWith('/robots.txt')) return new Response(closed ? 'User-agent: *\nDisallow: /' : null, { status: closed ? 200 : 404 });
    asked.push(url);
    return new Response(null, { status: 302, headers: { location: 'https://www.linkedin.com/company/acme' } });
  });
  await assert.rejects(get('https://www.naukri.com/acme', 1000), /refuses software/);
  await assert.rejects(get(sends, 1000), /refuses software/);
  await assert.rejects(get(says, 1000), /refuses software/, 'its robots.txt says no');
  assert.deepEqual(asked, [sends]);
});
