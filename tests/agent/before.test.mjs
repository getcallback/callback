import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

// Some engine modules look the folder up as they load.
const root = process.env.CALLBACK_ROOT = mkdtempSync(path.join(tmpdir(), 'callback-before-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
const put = (name, text) => { mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); writeFileSync(path.join(root, name), text); };
const { beforeThere, toWriters, wroteFirst } = await import('../../agent/before.mjs');
const { evaluateJob } = await import('../../agent/evaluate.mjs');
const { saveKit } = await import('../../agent/kits.mjs');
const { idOf, keepAsk } = await import('../../agent/network.mjs');

/** `rows`: company, status and the day it went out, or null when only the day of the study is known. */
function track(rows) {
  rmSync(path.join(root, 'data'), { recursive: true, force: true });
  put('data/applications.md', `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n${rows.map(([company, status], i) => `| ${i + 1} | 2026-02-01 | ${company} | Engineer ${i + 1} | 4.5/5 | ${status} | x | [${String(i + 1).padStart(3, '0')}](../reports/x.md) | | https://${i + 1}.example/job |`).join('\n')}\n`);
  put('data/status-log.tsv', rows.flatMap(([, status, on], i) => (on ? [`${i + 1}\t${on}\tEvaluated\tApplied\tweb`, ...(status === 'Applied' ? [] : [`${i + 1}\t2026-04-01\tApplied\t${status}\tweb`])] : [])).join('\n'));
}
const says = (company, not) => beforeThere(company, root, not)?.says ?? null;

test('says what they had with this company before, and never more than I know', () => {
  track([['Kite Ltd', 'Rejected', '2026-03-04'], ['Quill', 'Rejected', '2026-03-04'], ['Sol', 'Applied', '2026-03-04'], ['Lumen Labs', 'Evaluated', null], ['Oak', 'Discarded', null], ['Kestrel', 'Interview', '2026-03-04'], ['?', 'Rejected', '2026-03-04']]);
  saveKit('1', { company: 'Kite Ltd', met: { on: '2026-03-20' }, replies: [{ kind: 'rejection', kept: 'x', at: '2026-03-30T10:00:00Z' }] }, root);
  saveKit('5', { company: 'Oak', outcome: { stage: null, reason: 'I turned the offer down', said: null, at: '2026-03-30T10:00:00Z' } }, root);
  assert.equal(says('Kite'), 'You applied there in March 2026, for Engineer 1. They said no after the first call.', 'the same company under another spelling');
  assert.equal(says('Quill'), 'You applied there in March 2026, for Engineer 2. They said no before any call.');
  assert.equal(says('Sol'), 'You applied there in March 2026, for Engineer 3. They never answered.');
  assert.equal(says('Lumen Labs'), null, 'one that never went out is no history');
  assert.equal(says('Oak'), 'You applied there before, for Engineer 5. You turned their offer down.', 'no day when only the day of the study is known');
  assert.equal(says('Kestrel'), 'You applied there in March 2026, for Engineer 6. It is still open, and they have answered you.');
  assert.deepEqual([says('?'), says('Brindle'), says('Kite', { n: '1' })], [null, null, null], 'an employer without a name, a new one, and the application itself');
  track([['Kite', 'Rejected', '2025-05-04'], ['Kite', 'Rejected', '2026-03-04']]);
  assert.match(says('Kite'), /^You applied there 2 times before\. The last time was in March 2026, for Engineer 2\./);
});

test('a job they only talked about on the phone is not said to have gone out', async () => {
  const { applicationsNow } = await import('../../agent/applications.mjs');
  track([['Kite', 'Responded', null], ['Quill', 'Responded', '2026-03-04'], ['Sol', 'Applied', null]]);
  assert.deepEqual((await applicationsNow(root)).map(({ company, unsent }) => [company, unsent]).sort(), [['Kite', true], ['Quill', false], ['Sol', false]]);
});

test('the study and whoever writes to the company are told, and a company new to them changes nothing', async () => {
  track([['Kite', 'Rejected', '2026-03-04']]);
  const made = { fit: { work: 4, skills: 4, level: 4, place: 4, company: 4 }, fit_why: { work: 'w', skills: 's', level: 'l', place: 'p', company: 'You applied there in March 2026.' }, needs: [], dealbreakers: [], decision: 'Consider', closes_on: null, where: { quote: null, permission_quote: null, countries: [] }, legitimacy: { tier: 'High Confidence', signals: [], doubt: null }, pay: { stated: null, market: '', found: null, more: null } };
  const asked = async (company) => { let seen; await evaluateJob({ job: { company, title: 'Engineer', url: 'https://sol.example', place: 'Leeds' }, post: 'We build search.', research: {}, ask: async ({ prompt, check }) => { seen = [prompt, check(made, 0)]; return made; } }); return seen; };
  const [prompt, wrong] = await asked('Kite');
  assert.match(prompt, /<with_this_employer_before>\nYou applied there in March 2026/);
  assert.equal(wrong, null, 'the study may name that day');
  assert.doesNotMatch((await asked('Sol'))[0], /before>/);
  assert.match(toWriters('Kite', root), /in March 2026[\s\S]*not new/);
  assert.equal(toWriters('Sol', root), '');
});

test('compares writing first with only applying from five of each, by the day, and calls a small gap none', () => {
  const rows = (n, from, status) => Array.from({ length: n }, (_, i) => [`Demo ${from + i}`, status, '2026-03-10']);
  track([...rows(3, 1, 'Interview'), ...rows(2, 4, 'Rejected'), ...rows(1, 6, 'Interview'), ...rows(5, 7, 'Rejected'), ['Late', 'Interview', '2026-03-10'], ['Same day', 'Interview', '2026-03-10'], ['No day', 'Interview', null]]);
  const wrote = (company, sent) => keepAsk(idOf('Noor Ashby', company, root), { company, name: 'Noor Ashby', step: 'thanks', sent: '2026-03-30', last: { step: 'ask', sent } }, root);
  for (const n of [1, 2, 3, 4]) wrote(`Demo ${n}`, '2026-03-05');
  wrote('Late', '2026-03-12');
  wrote('Same day', '2026-03-10');
  wrote('No day', '2026-03-05');
  assert.equal(wroteFirst(root), null, 'four are too few to say');
  saveKit('5', { people: { found: [{ name: 'Omar Finch', message: { body: 'x', sent: '2026-03-08' } }] } }, root);
  assert.deepEqual(wroteFirst(root), { first: { sent: 5, interviews: 3 }, only: { sent: 6, interviews: 1 }, better: 'first' });
  track([...rows(5, 1, 'Rejected'), ...rows(5, 6, 'Rejected')]);
  for (const n of [1, 2, 3, 4, 5]) wrote(`Demo ${n}`, '2026-03-05');
  assert.equal(wroteFirst(root).better, null);
});
