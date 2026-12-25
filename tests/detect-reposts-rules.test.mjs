// The rules of detect-reposts.mjs: the same job put up again is a repost; the same job in
// two cities, on two sites or twice on one day is not.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { detectReposts, loadAggregatorCompanies, sourceHost, titleIdentityKey } from '../engine/detect-reposts.mjs';
import { parseDate } from '../engine/lib/parse-date.mjs';

const seen = (url, dateStr, title, company = 'Acme') => ({ url: `https://${url}`, date: parseDate(dateStr), dateStr, title, company, status: 'added', portal: 'x', location: '' });
const count = (rows, ...rest) => detectReposts(rows, 90, ...rest).length;
const again = [seen('jobs.example.com/1', '2026-01-08', 'Data Engineer', 'Acme Inc.'), seen('jobs.example.com/2', '2026-02-11', 'Data Engineer', 'ACME, INC')];

test('the same job under a new link is a repost, with its real dates', () => {
  const [cluster, ...more] = detectReposts([...again, seen('jobs.example.com/3', '2026-02-11', 'Data Engineer', 'Acme Inc.')], 90);
  assert.deepEqual([more.length, cluster.repostCount, cluster.daysSpan], [0, 3, 34]);
  assert.equal(count([seen('jobs.example.com/a', '2026-01-28', 'Engineer - Sweden'), seen('jobs.example.com/b', '2026-02-11', 'Engineer, Sweden')]), 1);
});

test('jobs that only look alike are not reposts', () => {
  const day = '2026-01-10';
  for (const [label, rows] of [
    ['one title in three cities', ['Munich', 'Berlin', 'EMEA'].map((city, i) => seen(`jobs.example.com/${i}`, day, `Solutions Engineer - ${city}`))],
    ['two places for one job on one day', [seen('jobs.example.com/1', day, 'Sales Engineer'), seen('jobs.example.com/2', day, 'Sales Engineer')]],
    ['two countries', [seen('jobs.example.com/1', day, 'Account Manager'), seen('jobs.example.com/2', '2026-01-20', 'Account Manager - Spain')]],
    ['one job on two sites', [seen('jobs.ashbyhq.com/acme/1', day, 'Product Manager'), seen('www.jobboard.example/pm-77', '2026-01-14', 'Product Manager')]],
    ['a year apart', [seen('jobs.example.com/1', '2025-01-10', 'Data Engineer'), seen('jobs.example.com/2', day, 'Data Engineer')]],
  ]) assert.equal(count(rows), 0, label);
  const back = [seen('jobs.ashbyhq.com/acme/1', day, 'Product Manager'), seen('www.jobboard.example/pm-77', '2026-01-14', 'Product Manager'), seen('jobs.ashbyhq.com/acme/2', '2026-02-20', 'Product Manager')];
  assert.equal(count(back), 1, 'the same site puts it up again');
});

test('a site has one name for all its addresses', () => {
  const host = (url) => sourceHost(`https://${url}/jobs/1`);
  assert.equal(host('de.linkedin.com'), host('www.linkedin.com'));
  assert.deepEqual(['boards.greenhouse.io', 'job-boards.greenhouse.io', 'job-boards.eu.greenhouse.io'].map(host), Array(3).fill('greenhouse.io'));
  assert.notEqual(host('ca.example.com'), host('www.example.com'));
});

test('a title is the same without its marks, its order and its accents, and not without its level or its country', () => {
  for (const [a, b] of [['Senior Backend Engineer', 'Backend Engineer, Senior'], ['Ingénieur Données', 'Ingenieur Donnees']]) assert.equal(titleIdentityKey(a), titleIdentityKey(b));
  for (const [a, b] of [['Engineer - UK', 'Engineer - US'], ['Manager', 'Senior Manager'], ['シニアエンジニア', 'データアナリスト']]) assert.notEqual(titleIdentityKey(a), titleIdentityKey(b));
  assert.equal(titleIdentityKey('—'), '—');
});

test('a company marked as a job board is left out, and only a real mark counts', () => {
  assert.equal(count(again, undefined, new Set(['acme'])), 0);
  for (const other of [new Set(['someoneelse']), new Set(), null]) assert.equal(count(again, undefined, other), 1);
  const dir = mkdtempSync(join(tmpdir(), 'reposts-'));
  const read = (text) => { writeFileSync(join(dir, 'portals.yml'), text); return [...loadAggregatorCompanies(join(dir, 'portals.yml')).keys()]; };
  try {
    assert.equal(read('tracked_companies:\n  - name: Plain Co\n  - name: Board Two Inc.\n    aggregator: true\n  - name: Stringy\n    aggregator: "true"\n  - name: Not One\n    aggregator: false\njob_boards:\n  - name: Third Board\n    aggregator: true\n').length, 2);
    assert.deepEqual(read('tracked_companies: [unclosed\n'), []);
    assert.equal(loadAggregatorCompanies(join(dir, 'missing.yml')).size, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
