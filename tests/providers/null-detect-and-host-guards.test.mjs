import { test } from 'node:test';
import assert from 'node:assert/strict';
import atlassian from '../../engine/providers/atlassian.mjs';
import avature, { parseArticles as parseAvatureArticles } from '../../engine/providers/avature.mjs';
import breezy, { parseBreezyResponse } from '../../engine/providers/breezy.mjs';

const PROVIDERS = [atlassian, avature, breezy];

test('all hardened providers return null safely when detect() receives null, undefined, or primitives', () => {
  for (const provider of PROVIDERS) {
    for (const bad of [null, undefined, 'https://example.com', 42, true]) {
      assert.doesNotThrow(() => {
        assert.equal(provider.detect(bad), null, `${provider.id}.detect(${JSON.stringify(bad)}) should return null`);
      });
    }
  }
});

test('providers reject embedded URL credentials and non-HTTP(S) schemes in detect()', () => {
  assert.equal(atlassian.detect({ careers_url: 'http://www.atlassian.com/company/careers' }), null);
  assert.equal(atlassian.detect({ careers_url: 'https://user@www.atlassian.com/company/careers' }), null);
  assert.equal(avature.detect({ careers_url: 'ftp://acme.avature.net/careers/SearchJobs' }), null);
  assert.equal(avature.detect({ careers_url: 'https://user@acme.avature.net/careers/SearchJobs' }), null);
  assert.equal(breezy.detect({ careers_url: 'https://user:pass@acme.breezy.hr/' }), null);
});

test('providers normalize trailing dots on allowed hostnames in detect() and resolveConfig()', () => {
  assert.ok(atlassian.detect({ careers_url: 'https://www.atlassian.com./company/careers' }));
  assert.ok(avature.detect({ careers_url: 'https://acme.avature.net./careers/SearchJobs' }));
  assert.deepEqual(breezy.detect({ careers_url: 'https://acme.breezy.hr./' }), { url: 'https://acme.breezy.hr/json' });
});

test('avature and breezy drop malformed or credential-bearing items without crashing', () => {
  const av = parseAvatureArticles(
    '<article class="article article--result"><a class="link" href="https://user@acme.avature.net/careers/JobDetail/X/1">Userinfo</a></article>' +
    '<article class="article article--result"><a class="link" href="https://[bad/careers/JobDetail/Y/2">BadURL</a></article>' +
    '<article class="article article--result"><a class="link" href="https://acme.avature.net/careers/JobDetail/Ok/3">Ok Role</a></article>',
    'https://acme.avature.net',
  );
  assert.deepEqual(av.map((r) => r.title), ['Ok Role']);

  const brz = parseBreezyResponse([
    { name: 'Userinfo', url: 'https://u@acme.breezy.hr/p/1' },
    { name: 'ArrayDate', url: 'https://acme.breezy.hr/p/2', published_date: [2026] },
  ], 'Acme');
  assert.equal(brz.length, 1);
  assert.equal(brz[0].title, 'ArrayDate');
  assert.equal('postedAt' in brz[0], false);
});

test('avature: cards whose links were all rejected are skipped, not read as a markup failure', async () => {
  const card = (href) => `<article class="article article--result"><a class="link" href="${href}">Role</a></article>`;
  const rejectedOnly = `<html><body><div class="list">${card('https://u@acme.avature.net/careers/JobDetail/X/1')}${card('https://acme.avature.net/careers/JobDetail/Y/2').replace('https://acme', 'ftp://acme')}</div></body></html>`;
  const ctx = { sleep: async () => {}, fetchText: async () => rejectedOnly };
  const jobs = await avature.fetch({ name: 'Acme', careers_url: 'https://acme.avature.net/careers/SearchJobs' }, ctx);
  assert.deepEqual(jobs, []);
  // A page with JobDetail links but no card the selector recognises is still a markup failure.
  const broken = '<html><body><div class="jobs"><a href="/careers/JobDetail/Z/9">Role</a></div></body></html>';
  await assert.rejects(avature.fetch({ name: 'Acme', careers_url: 'https://acme.avature.net/careers/SearchJobs' }, { sleep: async () => {}, fetchText: async () => broken }));
});

test('avature: repeated rejected cards still trigger the offset fallback', async () => {
  const card = (href) => `<article class="article article--result"><a class="link" href="${href}">Role</a></article>`;
  const wrap = (cards) => `<html><body><div class="list-controls"></div>${cards}</body></html>`;
  const bad = (n) => card(`https://u@acme.avature.net/careers/JobDetail/Bad/${n}`);
  const rejectedPage = wrap([1, 2, 3, 4, 5, 6].map(bad).join(''));
  const validPage = wrap(card('https://acme.avature.net/careers/JobDetail/Good/77'));
  const urls = [];
  const fetchText = async (url) => {
    urls.push(url);
    const u = new URL(url);
    if (u.searchParams.has('offset')) return validPage;
    return rejectedPage; // jobOffset is inert: every page repeats the same rejected cards
  };
  const jobs = await avature.fetch(
    { name: 'Acme', careers_url: 'https://acme.avature.net/careers/SearchJobs' },
    { sleep: async () => {}, fetchText },
  );
  assert.deepEqual(jobs.map((j) => j.url), ['https://acme.avature.net/careers/JobDetail/Good/77']);
  assert.ok(urls.some((u) => new URL(u).searchParams.has('offset')), 'the fallback key was tried');
});

test('avature: a repeated accepted article with fresh rejected cards is progress, not a stall', async () => {
  const card = (href) => `<article class="article article--result"><a class="link" href="${href}">Role</a></article>`;
  const wrap = (cards) => `<html><body><div class="list-controls"></div>${cards}</body></html>`;
  const bad = (n) => card(`https://u@acme.avature.net/careers/JobDetail/Bad/${n}`);
  const good = (n) => card(`https://acme.avature.net/careers/JobDetail/Good/${n}`);
  const pages = [
    wrap(good(1) + [1, 2, 3, 4, 5].map(bad).join('')),
    wrap(good(1) + [6, 7, 8, 9, 10].map(bad).join('')), // repeated accepted card, five new rejected ones
    wrap(good(2)),
  ];
  const seenPages = [];
  const fetchText = async (url) => {
    const u = new URL(url);
    const offset = Number(u.searchParams.get('jobOffset') ?? u.searchParams.get('offset') ?? 0);
    const page = offset / 6;
    seenPages.push([...u.searchParams.keys()].filter((k) => /offset/i.test(k)).join() + ':' + page);
    return pages[page] ?? wrap('');
  };
  const jobs = await avature.fetch(
    { name: 'Acme', careers_url: 'https://acme.avature.net/careers/SearchJobs' },
    { sleep: async () => {}, fetchText },
  );
  assert.deepEqual(jobs.map((j) => j.url).sort(), [
    'https://acme.avature.net/careers/JobDetail/Good/1',
    'https://acme.avature.net/careers/JobDetail/Good/2',
  ]);
});
