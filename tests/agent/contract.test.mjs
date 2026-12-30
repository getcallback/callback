/** A job that ends within a year: when the reader and the words of the post agree on it, held against the job, and not for somebody who said that it is fine. With made-up posts and people, and no Claude. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { endsSoon, forContracts, unsaidEmployer } from '../../agent/contract.mjs';
import { jobId, loadReads, savePost, saveRead } from '../../agent/job-reads.mjs';
import { loadJobs } from '../../agent/jobs.mjs';
import { readPost } from '../../agent/read-jobs.mjs';
import { fitScore, mostAgainst, scoreChange, scoreParts } from '../../agent/score.mjs';

const at = '2026-12-30T10:00:00Z';
const them = { takes: false, years: 5 };
const ends = (quote, { months = null, kind = 'contract', top_worry = '', title, who = them } = {}) => endsSoon({ contract: { kind, quote, months }, top_worry }, { title, at, them: who });

test('a job ends within a year only when the months of the reading and the words it quotes agree, one more or less', () => {
  for (const [quote, months, says] of [
    ['The engagement is for 26 weeks, invoiced monthly at $7,000, while a colleague is on leave', 6, 'after 26 weeks'], ['The assignment runs for six months from the day you join', 6, 'after 6 months'], ['twelve (12) months', 12, 'after 12 months'], ['6 to 12 months', 12, 'after 6 to 12 months'], ['6 to 12 months', 6, 'after 6 to 12 months'], ['for a year', 12, 'after 1 year'],
    ['Contract: 90 days', 3, 'after 90 days'], ['1 yr contract', 12, 'after 1 year'], ['6mo contract', 6, 'after 6 months'], ['Befristet auf 12 Monate', 12, 'after 12 months'], ['befristet für sechs Monate', 6, 'after 6 months'], ['zunächst befristet auf ein Jahr', 12, 'after 1 year'], ['for half a year', 6, 'after 6 months'],
    ['The role is filled until 30 September 2027, for as long as our colleague is away', 9, 'on 30 September 2027'], ['until the end of June', 6, 'at the end of June 2027'], ['until June 2027', 5, 'in June 2027'], ['until 31.03.2027', 3, 'on 31 March 2027'], ['until 31/03/2027', 3, 'on 31 March 2027'], ['ending 06/30/2027', 6, 'on 30 June 2027'], ['until 2027-06-30', 6, 'on 30 June 2027'], ['befristet bis 31.12.2027', 12, 'on 31 December 2027'],
    ['befristet bis 31. März 2027', 3, 'on 31 March 2027'], ['Der Vertrag endet am 31. Mai 2027', 5, 'on 31 May 2027'], ['befristet bis Ende Oktober 2027', 10, 'at the end of October 2027'], ['until Q2 2027', 6, 'in June 2027'], ['until the end of Q3 2027', 9, 'at the end of September 2027'],
    ['until the end of 2027', 12, 'at the end of December 2027'], ['for two quarters, until the end of June', 6, 'at the end of June 2027'], ['6-month contract with one month of notice', 6, 'after 6 months'], ['For a period of 6 months (probation 1 month)', 6, 'after 6 months'],
  ]) assert.equal(ends(quote, { months }), says, `${quote}: ${months}`);
  for (const [quote, months] of [
    ['The assignment runs for six months', null], ['until 31.03.2027', null], ['with 4 weeks of paid vacation', null], ['with 4 weeks of paid vacation', 6], ['(Contract)', 6], ['until 30 September 2027', 3], ['six months', 9], // one of the two alone
    ['At least 12 months', 12], ['12+ months', 12], ['6 months+', 6], ['minimum 6 months', 6], ['a long-term contract, first 12 months', 12], ['Contract with six months of probation', 6], ['Contract, 3 months notice', 3], // no end
    ['Fixed term of 2 years', 24], ['until 31 March 2029', 27], ['12 to 18 months', 12], ['12 to 18 months', 18], // more than a year
  ]) assert.equal(ends(quote, { months }), null, `${quote}: ${months}`);
  assert.equal(ends('(Contract)', { top_worry: 'It is contract work with a budget only until the end of June.' }), null, 'a worry is no proof of an end');
  assert.equal(ends('six months of probation', { months: 6, kind: 'permanent' }), null);
  assert.equal(endsSoon({ summary: 'An older reading' }, { them }), null);
});

test('the months of a reading count from the day it was read, and stay in it only when its words give them', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'contract-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  let asked;
  const post = 'Alder builds search. You work with us until 30 September 2027.';
  const made = (quote, months) => readPost({ company: 'Alder', title: 'Engineer', at: '2026-01-01T00:00:00Z' }, post, { country: 'India', system: '', notes: '', them, ask: async ({ prompt }) => { asked = prompt; return { contract: { kind: 'contract', quote, months }, dealbreakers: [], fit: { work: 4, skills: 4, level: 4, place: 4, company: 4 } }; } }).then(({ read }) => [read.contract.kind, read.contract.months, read.ends]);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-03-01T10:00:00Z') });
  assert.deepEqual(await made('until 30 September 2027', 7), ['contract', 7, 'on 30 September 2027'], 'not from the day I found it');
  assert.match(asked, /\nToday: 2027-03-01\n/);
  assert.deepEqual(await made('until 30 September 2027', 2), ['contract', null, null], 'it is a contract, with an end I do not know');
});

test('an internship or a graduate programme is no trap for a new graduate, and any other job that ends still is', () => {
  const who = { takes: false, years: 0 };
  assert.deepEqual([ends('six months', { months: 6, kind: 'internship', who }), ends('for 12 months', { months: 12, title: 'Graduate Programme, Engineering', who })], [null, null]);
  assert.deepEqual([ends('for six months', { months: 6, who }), ends('six months', { months: 6, kind: 'internship' })], ['after 6 months', 'after 6 months']);
});

test('whoever said that a contract is fine loses nothing by one, and in doubt it was not said', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'contract-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['modes', 'config', 'data']) mkdirSync(path.join(root, dir));
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'candidate:\n  full_name: Noor Vale\n  years_of_experience: 5\n');
  const profile = (title, answer, question = 'What would you trade?') => writeFileSync(path.join(root, 'modes', '_profile.md'), `## ${title}\n\nAsked "${question}" They want, told on 2026-12-01: "${answer}"\n`);
  const takes = (...said) => { profile(...said); return forContracts(root).takes; };
  for (const said of [
    'a contract is fine', 'open to contracts', 'I am open to full-time and contract work', 'open to contract-to-hire', 'Contract work is OK for me', 'I am comfortable with contract roles', 'permanent or contract', 'Full-time or contract', 'Contract or full time, I am flexible', 'I only want contract work', 'C2C or W2', 'No services companies. A contract is fine',
  ]) assert.equal(takes('What They Would Trade', said), true, said);
  for (const said of [
    'no contracts please', 'only permanent', 'agents that read contracts', 'I build agents that read contracts, which is fine', 'I want to write smart contracts', 'I am open to API contract testing', 'open to C2C marketplaces', 'less pay for full remote', 'I refuse to take a contract', 'It is hard to be fine with contracts', 'I would take a contract only if nothing else works out', 'I am open to contracts only if they run for two years',
    'I am open to contracts of at least two years', 'Contracts are fine for others, I need security', 'I want to know whether it is permanent or contract', 'I am tired of contracts', 'I do not mind a contract',
  ]) assert.equal(takes('What They Would Trade', said), false, said);
  const asked = 'Would you take a contract of less than a year?';
  for (const yes of ['Yes', 'ok', 'Yep', 'Sure, for good work', 'That is fine']) assert.equal(takes('Level They Want', yes, asked), true, yes);
  for (const no of ['No', 'Yes, but only permanent after that', 'Yes, if I must', 'Sure, unless it is short', 'Dashboards']) assert.equal(takes('Level They Want', no, asked), false, no);
  assert.deepEqual([takes('Level They Want', 'Yes', 'Would you like me to leave out contracts?'), takes('Your Exit Narrative', 'A contract is fine')], [false, false]);
  for (const role of ['Contract AI Engineer', 'AI Contractor', 'Contract Lawyer']) {
    writeFileSync(path.join(root, 'config', 'profile.yml'), `candidate:\n  full_name: Noor Vale\n  years_of_experience: 5\ntarget_roles:\n  primary:\n    - ${role}\n`);
    writeFileSync(path.join(root, 'modes', '_profile.md'), `## Your Target Roles\n\n| Role | The work |\n|---|---|\n| **${role}** | Permanent or contract, for a bank |\n`);
    assert.equal(forContracts(root).takes, false, `${role} is a title`);
  }

  // The list works it out each time, so it follows what they say later.
  const url = 'https://careers.alder.com/jobs/1';
  savePost(jobId(url), 'Alder builds search.', root);
  const fit = { work: 4.5, skills: 4.5, level: 4.5, place: 4.5, company: 4.5 };
  saveRead({ id: jobId(url), url, company: 'Alder', title: 'Engineer', place: 'Pune', posted: null, at: new Date().toISOString(), state: 'read', score: 4.5, trust: { verdict: 'verified', reasons: [] }, read: { summary: 's', top_reason: 'r', top_worry: 'w', must_have: [], missing: [], dealbreakers: [], ask_first: [], fit, pay: null, contract: { kind: 'contract', quote: 'for 26 weeks', months: 6 } } }, root);
  const listed = () => { const [job] = loadJobs(root, { years: 5 }); return [job.score, job.read.ends]; };
  profile('What They Would Trade', 'less pay for full remote');
  assert.deepEqual(listed(), [4, 'after 26 weeks']);
  profile('What They Would Trade', 'a contract is fine, and less pay for full remote');
  assert.deepEqual(listed(), [4.5, null]);
  // Found long ago and read again today: the months count from today.
  profile('What They Would Trade', 'less pay for full remote');
  const entry = loadReads(root).get(jobId(url));
  const last = new Date(Date.now() + 150 * 86_400_000).toISOString().slice(0, 10);
  saveRead({ ...entry, at: '2025-01-01T08:00:00.000Z', read_at: new Date().toISOString(), read: { ...entry.read, contract: { kind: 'contract', quote: `until ${last}`, months: 5 } } }, root);
  assert.match(listed()[1], /^on \d/);
});

test('it takes half a point off, as low pay does, and the words of the score say so', () => {
  const fit_why = { work: 'w', skills: 's', level: 'l', place: 'p', company: 'c' };
  const read = { fit: { work: 5, skills: 5, level: 4.5, place: 5, company: 5 }, fit_why, dealbreakers: [], pay_below_floor: false, ends: 'after 26 weeks' };
  assert.equal(fitScore(read), 4.4);
  assert.deepEqual(scoreParts({ score: 4.4, read }, {}).off, ['It ends after 26 weeks, which takes 0.5 off.']);
  assert.deepEqual([mostAgainst(read), mostAgainst({ ...read, pay_below_floor: true }), mostAgainst({ ...read, fit: { ...read.fit, work: 3 } })], ['It ends after 26 weeks.', 'The pay is lower than you want. It ends after 26 weeks.', 'w'], 'the larger one is the catch');
  assert.equal(scoreChange({ ...read, ends: null, score: 4.9 }, { ...read, score: 4.4 }).why, 'It ends after 26 weeks.');
});

test('a post that says another company pays them has it in the worry, or is asked for again', () => {
  const about = (post, top_worry, dealbreakers = []) => unsaidEmployer({ top_worry, dealbreakers }, `You build search.\n\n${post}`);
  for (const post of ['The assignment is paid through our partner Northbeam Payroll.', 'You will be on the payroll of a staffing firm.', 'You are employed by our local partner.', 'This role is on third-party payroll.']) assert.match(about(post, 'It has only 40 employees.'), /another company would employ or pay them/, post);
  for (const post of ['You are paid monthly.', 'You work with our partner bank.', 'We hire through our own company in Pune.']) assert.equal(about(post, 'The team is small.'), null, post);
  assert.equal(about('You are employed by our local partner.', 'Another company employs you, not Alder.'), null);
  assert.equal(about('You are employed by our local partner.', 'The team is small.', [{ what: 'A staffing firm employs you.' }]), null);
});
