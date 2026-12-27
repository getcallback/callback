import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-record-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
const { checkEvaluation, evaluateJob, recordJob, recordTalk, reportMarkdown, saveReport, talksOfInput, workAuth } = await import('../../agent/evaluate.mjs');
const { loadApplications } = await import('../../agent/applications.mjs');
const { loadJobs } = await import('../../agent/jobs.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

test('a job applied to without the agent becomes an application with its post kept', async () => {
  await makeDemo(root, { pdfs: false });
  const job = loadJobs(root).find((entry) => entry.company === 'Lumen Labs');
  const n = await recordJob({ job, post: 'We need an engineer who has built assistants before. '.repeat(5) }, root);
  const made = loadApplications(root).find((entry) => entry.company === 'Lumen Labs');
  assert.deepEqual([made.n, made.status, made.job_id, made.score], [String(Number(n)), 'Evaluated', job.id, job.score]);
  const report = readFileSync(path.join(root, 'reports', readdirSync(path.join(root, 'reports')).find((file) => file.startsWith(n))), 'utf8');
  assert.match(report, /\*\*URL:\*\* https:\/\/jobs\.example\.com/);
  assert.match(report, /## Job Description \(archived verbatim\)\n\nWe need an engineer/);
  assert.equal(loadJobs(root).find((entry) => entry.company === 'Lumen Labs').tracked.report, String(Number(n)));
});

test('a company I never heard of becomes an application from its name and a title, once', async () => {
  const n = await recordTalk({ company: 'Pebble & Pine', title: 'Backend Engineer' }, root);
  assert.equal(await recordTalk({ company: 'pebble & pine', title: 'backend engineer' }, root), n);
  const [made, ...more] = loadApplications(root).filter((entry) => entry.company === 'Pebble & Pine');
  assert.deepEqual([made.n, made.title, made.status, made.url, made.score, more], [n, 'Backend Engineer', 'Applied', '', null, []]);
});

test('a second role at one company takes a line of its own when no link tells the two apart', async () => {
  const pasted = (title, id) => ({ id, url: `local:jds/${id}.md`, company: 'Fern & Co', title, score: 4.2, trust: { verdict: 'verified' } });
  const first = await recordTalk({ company: 'Fern & Co', title: 'Machine Learning Engineer' }, root);
  saveKit(first, { replies: [{ text: 'We would like to talk to you.' }] }, root);
  const second = String(Number(await recordJob({ job: pasted('Senior Machine Learning Engineer', 'fern-senior'), post: 'A post.' }, root)));
  const lines = () => loadApplications(root).filter((entry) => entry.company === 'Fern & Co').map(({ n, title, status }) => [n, title, status]).sort();
  assert.deepEqual(lines(), [[first, 'Machine Learning Engineer', 'Applied'], [second, 'Senior Machine Learning Engineer', 'Evaluated']].sort());
  await recordJob({ job: pasted('Sr. Machine Learning Engineer', 'fern-again'), post: 'A post.' }, root);
  assert.equal(lines().length, 2, 'the same title in another spelling is the same job');
  await recordTalk({ company: 'Fern & Co', title: 'Senior Machine Learning Engineer' }, root);
  assert.deepEqual(lines().map(([, , status]) => status), ['Applied', 'Applied'], 'a company writes to people who applied, also when I only studied the job');
});

test('a post that names no employer is in the list with a question mark, and a second one does not take its line', async () => {
  const pasted = (title, id) => ({ id, url: `local:jds/${id}.md`, company: '', title, score: 4.2, trust: { verdict: 'check' } });
  const unnamed = () => loadApplications(root).filter((entry) => entry.company === '?').map(({ n, title, after }) => [n, title, after ?? null]).sort();
  const add = async (id) => String(Number(await recordJob({ job: pasted('Senior Data Engineer', id), post: 'A post.' }, root)));
  const first = await add('bank');
  assert.deepEqual(unnamed(), [[first, 'Senior Data Engineer', null]]);
  const second = await add('hospital');
  assert.deepEqual(unnamed(), [[first, 'Senior Data Engineer', null], [second, 'Senior Data Engineer', null]].sort());
  for (const n of [first, second]) saveKit(n, { cv: { json: 'output/x.json' }, letter: 'Hi' }, root);
  assert.ok(unnamed().every(([, , after]) => after === null), 'one does not wait for the other, as two jobs at one company do');
  await assert.rejects(recordJob({ job: pasted('', 'no-title'), post: 'A post.' }, root), /could not add this job to your list, because its post gives no job title/);
  assert.deepEqual(readdirSync(path.join(root, 'batch', 'tracker-additions')).filter((file) => file.endsWith('.tsv')), []);
});

test('a job studied again keeps its number, its place in the tracker and how far it got', async () => {
  const applied = loadApplications(root).find((entry) => entry.status === 'Applied' && loadKit(entry.n, root)?.evaluation);
  const job = loadJobs(root).find((entry) => entry.id === applied.job_id);
  const { evaluation, research } = loadKit(applied.n, root);
  const before = loadApplications(root).length;
  const n = await saveReport({ job, evaluation: { ...evaluation, score: 3.1 }, research, post: 'The post, read again.', number: job.tracked.report }, root);
  const again = loadApplications(root).find((entry) => entry.n === applied.n);
  assert.equal(String(Number(n)), applied.n);
  assert.equal(loadApplications(root).length, before);
  assert.deepEqual([again.status, again.score, again.date], ['Applied', 3.1, applied.date]);
});

test('a job the research found closed is never a plain yes, and every problem comes back at once', () => {
  const five = { work: 5, skills: 5, level: 5, place: 5, company: 5 };
  const data = { needs: [{ need: 'Go', quote: 'you know Go', proof: 'Built 3 services' }], dealbreakers: [], fit: five, decision: 'Apply', closes_on: null, where: { quote: null, permission_quote: null }, legitimacy: { tier: 'High Confidence', doubt: null } };
  const given = { post: 'You know Go.', about: 'Built 3 services in Go' };
  assert.equal(checkEvaluation(data, given), null);
  for (const tier of ['High Confidence', 'Proceed with Caution']) assert.match(checkEvaluation({ ...data, legitimacy: { tier, doubt: { about: 'closed', what: 'Their careers page no longer lists it.' } } }, given), /names a doubt/);
  assert.match(checkEvaluation({ ...data, closes_on: 'soon', needs: [{ need: 'Rust', quote: 'you know Rust', match: 'none', proof: null }] }, given), /YYYY-MM-DD.*you know Rust/s);
});

test('a need is a strong match only with the work that proves it', () => {
  const needs = (match, proof) => checkEvaluation({ needs: [{ need: 'Go', quote: 'you know Go', match, proof }], dealbreakers: [], fit: { work: 5, skills: 5, level: 5, place: 5, company: 5 }, decision: 'Apply', closes_on: null, where: { quote: null, permission_quote: null }, legitimacy: { tier: 'High Confidence', doubt: null } }, { post: 'You know Go.', about: 'Built 3 services in Go' });
  assert.match(needs('strong', null), /"Go" has the match "strong" and no `proof`/);
  assert.deepEqual([needs('strong', 'Built 3 services in Go'), needs('none', null)], [null, null]);
});

test('"Apply" under 4.0 becomes "Consider" with the marks as they were given, and nothing is asked again', async () => {
  const fit = { work: 4, skills: 3.5, level: 4, place: 4, company: 4 }; // comes to 3.9
  const fit_why = { work: 'They build search.', skills: 'They want four years of Go, and I found none in your history.', level: 'Senior, as you are.', place: 'In your city.', company: 'A small product team.' };
  const made = { fit, fit_why, needs: [], dealbreakers: [], decision: 'Apply', verdict: 'Apply: the work is what you want.', closes_on: null, where: { quote: null, permission_quote: null, countries: [], permission: null }, legitimacy: { tier: 'High Confidence', signals: [], doubt: null }, gaps: [], strengths: [], level_plan: '', risks: [], ask_first: [], ask_you: null, pay: { stated: null, market: 'I found no figures.', ask: 'Ask for the budget first.', found: null, more: null } };
  const study = (changes) => evaluateJob({ job: { company: 'Sol', title: 'Engineer', url: 'https://sol.example', place: 'Pune' }, post: 'We build search.', research: {}, ask: async ({ check }) => { const answer = { ...made, ...changes }; assert.equal(check(answer, 0, ''), null); return answer; } });
  const under = await study({});
  assert.deepEqual([under.score, under.decision, under.fit], [3.9, 'Consider', fit]);
  assert.equal(under.verdict, 'I would apply to better matches first. They want four years of Go, and I found none in your history.');
  const skipped = await study({ decision: 'Skip' });
  const good = await study({ fit: { ...fit, skills: 4 } });
  assert.deepEqual([skipped.decision, skipped.verdict, good.score, good.decision, good.verdict], ['Skip', made.verdict, 4, 'Apply', made.verdict]);
});

test('a study that talks about its own request is sent back, and the same words about their work are not', () => {
  const study = { verdict: 'Apply.', gaps: [], strengths: [], level_plan: 'Yours.', pay: { market: 'I found no figures.', ask: 'Ask for 30 lakh.' }, legitimacy: { signals: ['I opened the post on 24 December.'], doubt: null }, risks: [], ask_first: [] };
  assert.equal(talksOfInput(study), null);
  for (const words of ['The research is empty.', 'There was no pay research to compare with.', 'Our program saw no closing notice.']) assert.match(talksOfInput({ ...study, risks: [words] }), /your own request/);
  assert.equal(talksOfInput({ ...study, gaps: [{ gap: 'Papers', answer: 'Show the research you led and the research team you built.' }] }), null);
});

test('every amount in a study is one it was given, and what to ask for stays near what the post pays', () => {
  const five = { work: 5, skills: 5, level: 5, place: 5, company: 5 };
  const study = (pay) => ({ needs: [], dealbreakers: [], fit: five, decision: 'Apply', closes_on: null, where: { quote: null, permission_quote: null, countries: ['India'] }, legitimacy: { tier: 'High Confidence', doubt: null }, pay: { stated: null, market: 'Not known.', ask: 'Ask for their budget.', more: null, ...pay } });
  const given = { post: 'We pay ₹30 to 40 lakh, fixed.', about: 'Target: ₹65 LPA. Never ₹3 crore.', found: 'People there report ₹35L to ₹50L.' };
  assert.equal(checkEvaluation(study({ stated: '₹30 to 40 lakh fixed', market: 'Others report ₹35 to 50 lakh.', ask: 'Ask for ₹50 lakh.' }), given), null, 'a comma less is the same amount');
  assert.match(checkEvaluation(study({ stated: '₹35 to 50 lakh' }), given), /`stated` says ₹35 to 50 lakh/, 'pay from the research is not in the post');
  assert.match(checkEvaluation(study({ stated: '₹30 to 40 lakh', ask: 'Ask for ₹65 lakh.' }), given), /more than one and a half times the most the post pays/);
  assert.match(checkEvaluation(study({ market: 'About ₹4.5 crore.' }), given), /`market` says ₹4\.5 crore/);
});

test('permission to work comes from their country and the post, by the rule Callback uses', () => {
  const mine = { authorized_in: ['India'], needs_sponsorship: false };
  const at = (countries, permission = null) => workAuth({ countries, permission }, mine);
  assert.deepEqual([at(['India', 'Singapore']), at([]), at(['Germany']), at(['Germany'], 'offered'), at(['The USA'], 'refused')], ['not_needed', 'not_needed', 'unstated', 'sponsors', 'no_sponsorship']);
  assert.equal(at(['india'], 'refused'), 'not_needed');
  assert.equal(workAuth({ countries: ['US'], permission: 'refused' }, { authorized_in: ['United States'] }), 'not_needed');
  assert.equal(workAuth({ countries: ['India'] }, {}), 'unstated');
  const card = { authorized_in: ['Germany'], needs_visa_in: ['Germany'] };
  assert.deepEqual([workAuth({ countries: ['Germany'] }, card), workAuth({ countries: ['Germany'], permission: 'refused' }, card)], ['unstated', 'no_sponsorship'], 'a permit that goes with the employer has to be sponsored again');
  assert.equal(workAuth({ countries: [] }, { ...card, country: 'Germany' }), 'unstated', 'a remote job that names no country is done from where they live');
});

test('the report says what the post says about the place and the visa', () => {
  const entry = loadApplications(root).find((a) => loadKit(a.n, root)?.evaluation);
  const { evaluation, research } = loadKit(entry.n, root);
  const report = reportMarkdown({ job: { company: 'A', title: 'B', url: 'https://a.example', place: 'Berlin, DE' }, research, post: 'x', evaluation: { ...evaluation, work_auth: 'no_sponsorship', where: { quote: 'On site in Berlin', countries: ['Germany'], permission: 'refused', permission_quote: 'We do not sponsor visas' } } });
  assert.match(report, /\*\*Work Auth:\*\* ⛔ No sponsorship \("We do not sponsor visas"\)/);
  assert.match(report, /\nwork_auth: no_sponsorship\n/);
  assert.match(report, /\nposting_location: On site in Berlin\n/);
  assert.match(report, /hard_stops:\n {2}- 'No sponsorship: "We do not sponsor visas"'/);
});
