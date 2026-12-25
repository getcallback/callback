// tests/portal-entries.test.mjs: what a company is compared with before it is added to portals.yml.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backupStamp, portalEntriesForDedupe } from '../engine/lib/portal-entries.mjs';
import { dedupeAgainstPortals } from '../engine/discover-ats.mjs';

const isThere = (entry, careers_url) => dedupeAgainstPortals([{ name: 'Another name', careers_url }], portalEntriesForDedupe({ tracked_companies: [entry] })).fresh.length === 0;

test('a board is known by any address it goes by', () => {
  for (const [entry, board] of [
    [{ careers_url: 'https://boards.greenhouse.io/acme' }, 'https://job-boards.greenhouse.io/acme'],
    [{ api: 'https://boards-api.greenhouse.io/v1/boards/acme/jobs' }, 'https://job-boards.greenhouse.io/acme'],
    [{ api: 'https://boards-api.eu.greenhouse.io/v1/boards/acme/jobs' }, 'https://job-boards.eu.greenhouse.io/acme'],
    [{ api: 'https://api.lever.co/v0/postings/acme?mode=json' }, 'https://jobs.lever.co/acme'],
    [{ api: 'https://api.eu.lever.co/v0/postings/acme' }, 'https://jobs.eu.lever.co/acme'],
    [{ api: 'https://api.ashbyhq.com/posting-api/job-board/Acme' }, 'https://jobs.ashbyhq.com/Acme'],
    [{ api: 'https://apply.workable.com/api/v1/widget/accounts/acme' }, 'https://apply.workable.com/acme'],
    [{ api: 'https://api.smartrecruiters.com/v1/companies/Acme/postings' }, 'https://careers.smartrecruiters.com/Acme'],
  ]) assert.equal(isThere({ name: 'Acme', ...entry }, board), true, JSON.stringify(entry));
  assert.equal(isThere({ name: 'Acme', careers_url: 'https://boards.greenhouse.io/acme' }, 'https://jobs.lever.co/acme'), false);
});

test('job boards count too, and what is not an entry is passed over', () => {
  assert.deepEqual(portalEntriesForDedupe({ tracked_companies: [null, 'Acme'], job_boards: [{ name: 'Board', careers_url: 'https://example.com/jobs' }] }), [{ name: 'Board', careers_url: 'https://example.com/jobs' }]);
  assert.deepEqual(portalEntriesForDedupe(null), []);
});

test('the time in the name of a copy sorts, and has nothing a file name cannot have', () => {
  assert.equal(backupStamp(new Date('2026-12-11T10:20:30.456Z')), '2026-12-11T102030456Z');
});
