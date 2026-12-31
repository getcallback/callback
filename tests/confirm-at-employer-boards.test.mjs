import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { boardOfPosting, knownBoards } from '../engine/confirm-at-employer.mjs';
import { loadProviders, resolveProvider } from '../engine/providers/_registry.mjs';

const HEADER = 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation\tfingerprint\tposted_at\ttrust_score\ttrust_flags\tnormalized_company\n';

test('boardOfPosting maps myworkdaysite.com postings to their /recruiting/ board URL', () => {
  assert.equal(
    boardOfPosting('https://wd5.myworkdaysite.com/recruiting/guidewire/external/job/India---Bangalore/Staff-Product-Security-Engineer_JR_15441'),
    'https://wd5.myworkdaysite.com/recruiting/guidewire/external',
  );
  assert.equal(
    boardOfPosting('https://wd5.myworkdaysite.com/en-US/recruiting/Guidewire/external/job/Remote/Engineer_R1'),
    'https://wd5.myworkdaysite.com/recruiting/guidewire/external',
  );
  assert.equal(
    boardOfPosting('https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote/Engineer_R1'),
    'https://acme.wd5.myworkdayjobs.com/External',
  );
});

test('boardOfPosting resolves Breezy, HiBob, HireHive and Zoho Recruit boards', async () => {
  const cases = [
    ['https://acme.breezy.hr/p/abc123-engineer', 'https://acme.breezy.hr', 'breezy'],
    ['https://acme.careers.hibob.com/jobs/11111111-2222-3333-4444-555555555555', 'https://acme.careers.hibob.com/jobs', 'hibob'],
    ['https://acme.hirehive.com/senior-engineer-abc123', 'https://acme.hirehive.com', 'hirehive'],
    ['https://acme.zohorecruit.eu/jobs/Careers/100000000001853029', 'https://acme.zohorecruit.eu/jobs/Careers', 'zoho-recruit'],
  ];

  const providers = await loadProviders(fileURLToPath(new URL('../engine/providers', import.meta.url)));
  for (const [postingUrl, expectedBoard, expectedProvider] of cases) {
    const board = boardOfPosting(postingUrl);
    assert.equal(board, expectedBoard, postingUrl);
    const resolved = resolveProvider({ name: 'Acme', careers_url: board }, providers, { skipIds: ['local-parser'] });
    assert.equal(resolved?.provider?.id, expectedProvider, `board ${board} should resolve to ${expectedProvider}`);
  }
});

test('a hiring system Callback may not read gives no board to look on', () => {
  for (const url of ['https://acme.bamboohr.com/careers/42', 'https://ats.rippling.com/acme/jobs/123', 'https://jobs.smartrecruiters.com/Acme/744000132780759-x', 'https://careers-acme.icims.com/jobs/1234/engineer/job']) assert.equal(boardOfPosting(url), '', url);
});

test('boardOfPosting rejects vendor non-tenant hosts, nested subdomains, and non-HTTPS fallback URLs', () => {
  for (const url of [
    'https://www.recruitee.com/pricing',
    'https://app.recruitee.com/dashboard',
    'https://foo.bar.recruitee.com/o/pm',
    'ftp://acme.recruitee.com/o/pm',
    'https://www.breezy.hr/pricing',
    'http://acme.jobs.personio.de/job/123',
    'ftp://join.com/companies/acme/1',
  ]) {
    assert.equal(boardOfPosting(url), '', url);
  }
});

test('knownBoards recovers myworkdaysite.com and Breezy boards from scan history', () => {
  const historyText = HEADER
    + 'https://wd5.myworkdaysite.com/recruiting/guidewire/external/job/Remote/Engineer_R1\t2026-11-01\tworkday\tEngineer\tGuidewire\tadded\t\t\t\t\t\tguidewire\n'
    + 'https://acme.breezy.hr/p/abc123-pm\t2026-11-01\tbreezy\tPM\tAcme\tadded\t\t\t\t\t\tacme\n';

  assert.deepEqual(
    knownBoards('Guidewire', { historyText }),
    ['https://wd5.myworkdaysite.com/recruiting/guidewire/external'],
  );
  assert.deepEqual(
    knownBoards('Acme', { historyText }),
    ['https://acme.breezy.hr'],
  );
});

test('the careers page I know is used however a post writes the legal form', () => {
  const portalsText = 'tracked_companies:\n  - name: Acme\n    careers_url: https://jobs.ashbyhq.com/acme\n';
  for (const name of ['Acme Limited', 'Acme Pvt Ltd', 'Acme Pvt. Ltd.', 'Acme Private Limited', 'Acme Pte. Ltd.']) {
    assert.deepEqual(knownBoards(name, { portalsText }), ['https://jobs.ashbyhq.com/acme'], name);
  }
  assert.deepEqual(knownBoards('Acme Private Bank Ltd', { portalsText }), []);
});
