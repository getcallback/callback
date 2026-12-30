import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-record-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
const { checkEvaluation, evaluateJob, recordJob, recordTalk, reportMarkdown, saveReport, talksOfInput } = await import('../../agent/evaluate.mjs');
const { setStatus } = await import('../../agent/status.mjs');
const { workAuth } = await import('../../agent/sponsor.mjs');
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

test('a company they work for now is known as such when it writes', async () => {
  const kept = async (company) => loadKit(await recordTalk({ company, title: 'Lead AI Engineer' }, root), root).keeps;
  assert.deepEqual([await kept('Kitebird Labs'), await kept('Copperleaf')], [true, undefined]);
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

test('a row with a "|" in its title is named when its job cannot be added', async () => {
  const tracker = path.join(root, 'data', 'applications.md');
  const before = readFileSync(tracker, 'utf8');
  const url = 'https://jobs.example.com/heron-1';
  const typed = `${before.trimEnd()}\n| 90 | 2026-10-01 | Heron Health | Data Engineer | Remote | 4.2/5 | Applied | ❌ | — | nice team | ${url} |\n`;
  writeFileSync(tracker, typed);
  await assert.rejects(recordJob({ job: { id: 'heron-1', url, company: 'Heron Health', title: 'Data Engineer', score: 4.3, trust: { verdict: 'verified' } }, post: 'A post.' }, root),
    /could not add this job to your list\. Row #90 has "4\.2\/5" under Status, where a status should be\. .* What I found is in reports\//);
  assert.equal(readFileSync(tracker, 'utf8'), typed);
  writeFileSync(tracker, before);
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

test('the post of an interview they told me of is studied in the row they already have', async () => {
  const n = await recordTalk({ company: 'Fern Robotics', title: 'Speech Engineer' }, root);
  await setStatus(root, '--report', n, 'Interview');
  const before = loadApplications(root).length;
  const { evaluation, research } = loadKit(loadApplications(root).find((entry) => loadKit(entry.n, root)?.evaluation).n, root);
  const job = { id: 'fern-1', url: 'https://jobs.example.com/fern-1', company: 'Fern Robotics', title: 'Senior Engineer, Audio (all levels)', trust: { verdict: 'verified' } };
  await saveReport({ job, evaluation, research, post: 'The post.', number: n }, root);
  const row = loadApplications(root).find((entry) => entry.n === n);
  assert.deepEqual([loadApplications(root).length, row.status, row.company], [before, 'Interview', 'Fern Robotics']);
});

test('a job the research found closed is never a plain yes, and every problem comes back at once', () => {
  const five = { work: 5, skills: 5, level: 5, place: 5, company: 5 };
  const data = { needs: [{ need: 'Go', quote: 'you know Go', proof: 'Built 3 services' }], dealbreakers: [], fit: five, decision: 'Apply', closes_on: null, where: { quote: null, permission_quote: null }, legitimacy: { tier: 'High Confidence', doubt: null } };
  const given = { post: 'You know Go.', about: 'Built 3 services in Go' };
  assert.equal(checkEvaluation(data, given), null);
  for (const tier of ['High Confidence', 'Proceed with Caution']) assert.match(checkEvaluation({ ...data, legitimacy: { tier, doubt: { about: 'closed', what: 'Their careers page no longer lists it.' } } }, given), /names a doubt/);
  assert.match(checkEvaluation({ ...data, closes_on: 'soon', needs: [{ need: 'Rust', quote: 'you know Rust', match: 'none', proof: null }] }, given), /YYYY-MM-DD.*you know Rust/s);
  assert.match(checkEvaluation({ ...data, closes_on: '2027-02-29' }, given), /real day/);
});

test('a need that is still not in the words of the post after the last try is left out, and the study stays', async () => {
  const need = (name, quote) => ({ need: name, quote, importance: 'must', match: 'none', proof: null });
  const made = { fit: { work: 4, skills: 4, level: 4, place: 4, company: 4 }, fit_why: { work: 'w', skills: 's', level: 'l', place: 'p', company: 'c' }, needs: [need('Go', 'you know Go'), need('Rust', 'you love Rust'), need('Zig', 'you like Zig')], dealbreakers: [], decision: 'Consider', closes_on: null, where: { quote: null, permission_quote: null, countries: [] }, legitimacy: { tier: 'High Confidence', signals: [], doubt: null }, pay: { stated: null, market: '', found: null, more: null } };
  const { needs } = await evaluateJob({ job: { company: 'Sol', title: 'Engineer', url: 'https://sol.example', place: 'Leeds' }, post: 'You know Go.', research: {}, ask: async ({ check }) => {
    assert.match(check(made, 0), /"you love Rust", and the quote "you like Zig" is not in the post/);
    assert.equal(check(made, 2), null);
    assert.match(check({ ...made, where: { ...made.where, permission: 'offered', permission_quote: 'We sponsor visas' } }, 2), /"We sponsor visas" is not in the post/, 'a visa nobody offered is never let through');
    return made;
  } });
  assert.deepEqual(needs.map((one) => one.need), ['Go']);
});

test('what the work is for needs the words of the post, and something small to try needs a page they published and a job worth applying to', async () => {
  const docs = 'https://docs.sol.example/api';
  const [lately, old] = [30, 200].map((days) => new Date(Date.now() - days * 86_400_000).toLocaleDateString('en-CA'));
  const research = { at: lately, ai_work: [{ fact: 'Their search has a public API.', source: docs }, { fact: 'They sell search.', source: 'https://sol.example/' }], new_there: [{ fact: 'Tessa Orme leads data now.', source: 'https://sol.example/news', when: lately, kind: 'leader' }, { fact: 'They opened an office.', source: 'https://sol.example/news', when: old, kind: 'growth' }] };
  const base = { fit: { work: 5, skills: 5, level: 5, place: 5, company: 5 }, fit_why: { work: 'w', skills: 's', level: 'l', place: 'p', company: `Tessa Orme leads data since ${new Date(`${lately}T00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}.` }, needs: [], dealbreakers: [], decision: 'Apply', verdict: 'Apply.', closes_on: null, where: { quote: null, permission_quote: null, countries: [] }, legitimacy: { tier: 'High Confidence', signals: [], doubt: null }, pay: { stated: null, market: '', found: null, more: null } };
  const [near, first] = [{ what: 'sells', quote: 'the search our customers pay for' }, { what: 'Send ten of your own questions to it, and see where it ranks badly.', where: docs }];
  const study = async (more) => {
    const said = [];
    const made = await evaluateJob({ job: { company: 'Sol', title: 'Engineer', url: 'https://sol.example', place: 'Leeds' }, post: 'You build the search our customers pay for.', research, ask: async ({ check, prompt }) => {
      assert.ok(prompt.includes(`- Tessa Orme leads data now. (${lately}, https://sol.example/news)`) && !prompt.includes('They opened an office'), 'with its day, and only while it is new');
      const answer = { ...structuredClone(base), ...more };
      said.push(check(answer, 0), check(answer, 2));
      return answer;
    } });
    return { said, kept: [made.close_to, made.try_first], decision: made.decision };
  };
  assert.deepEqual(await study({ close_to: near, try_first: first }), { said: [null, null], kept: [near, first], decision: 'Apply' });
  assert.deepEqual(await study({}), { said: [null, null], kept: [null, null], decision: 'Apply' }, 'a study without them is whole');
  for (const [wrong, why, kept] of [
    [{ close_to: { what: 'runs', quote: 'our internal tools' }, try_first: first }, /"our internal tools" is not in the post/, [null, first]],
    [{ close_to: near, try_first: { ...first, where: 'https://docs.sol.example/other' } }, /not public code, documentation or an API/, [near, null]],
    [{ close_to: near, try_first: { ...first, where: 'https://sol.example/' } }, /not public code, documentation or an API/, [near, null]],
    [{ close_to: near, try_first: { ...first, what: 'Beat its 71% on their test.' } }, /`try_first` uses the number 71/, [near, null]],
  ]) {
    const made = await study(wrong);
    assert.match(made.said[0], why);
    assert.deepEqual([made.said[1], made.kept], [null, kept], 'after the last try only the wrong one goes');
  }
  for (const [decision, kept] of [['Research first', first], ['Consider', null], ['Skip', null]]) assert.deepEqual((await study({ decision, close_to: near, try_first: first })).kept, [near, kept], decision);
  assert.deepEqual([(await study({ fit: { ...base.fit, skills: 1 }, try_first: first })).kept[1]], [null], 'nor for one whose marks say no');
});

test('a suspicious employer without a reason is asked about twice, and the study is not lost for it', async () => {
  const made = { fit: { work: 4, skills: 4, level: 4, place: 4, company: 4 }, fit_why: { work: 'w', skills: 's', level: 'l', place: 'p', company: 'c' }, needs: [], dealbreakers: [], decision: 'Skip', closes_on: null, where: { quote: null, permission_quote: null, countries: [] }, legitimacy: { tier: 'Suspicious', signals: ['It asks for money.'], doubt: null }, pay: { stated: null, market: '', found: null, more: null } };
  await evaluateJob({ job: { company: 'Sol', title: 'Engineer', url: 'https://sol.example', place: 'Leeds' }, post: 'We build search.', research: {}, ask: async ({ check }) => {
    for (const attempt of [0, 1]) assert.match(check(made, attempt), /"Suspicious" and no `doubt`/);
    assert.equal(check(made, 2), null);
    assert.equal(check({ ...made, legitimacy: { ...made.legitimacy, doubt: { about: 'employer', what: 'It asks for money.' } } }, 0), null);
    return made;
  } });
});

test('a post that asks for money ends in "Skip", whatever the study made of it', async () => {
  const made = { fit: { work: 5, skills: 5, level: 5, place: 5, company: 5 }, fit_why: { work: 'w', skills: 's', level: 'l', place: 'p', company: 'c' }, needs: [], dealbreakers: [], decision: 'Consider', verdict: 'Only you can weigh the fee.', closes_on: null, where: { quote: null, permission_quote: null, countries: [] }, legitimacy: { tier: 'Proceed with Caution', signals: [], doubt: null }, pay: { stated: null, market: '', found: null, more: null } };
  const { decision, score, legitimacy, verdict } = await evaluateJob({ job: { company: 'Sol', title: 'Engineer', url: 'https://sol.example', place: 'Leeds', signs: [{ kind: 'money', quote: 'Pay £59' }] }, post: 'Pay £59.', research: {}, ask: async () => structuredClone(made) });
  assert.deepEqual([decision, score, legitimacy.tier, verdict], ['Skip', 2.5, 'Suspicious', 'Skip it. The post asks you for money, and a real employer never does.']);
});

test('a study can leave out the mark for a company it found nothing about, and a job that ends counts as it did for the reader', async () => {
  const made = { fit: { work: 4, skills: 4.5, level: 4, place: 4.5, company: null }, fit_why: { work: 'w', skills: 's', level: 'l', place: 'p', company: 'I found nothing about them.' }, needs: [], dealbreakers: [], decision: 'Apply', verdict: 'Apply.', closes_on: null, where: { quote: null, permission_quote: null, countries: [] }, legitimacy: { tier: 'High Confidence', signals: [], doubt: null }, pay: { stated: null, market: '', found: null, more: null } };
  const study = (read) => { let asked; return evaluateJob({ job: { company: 'Sol', title: 'Engineer', url: 'https://sol.example', place: 'Leeds', read }, post: 'We build search.', research: {}, ask: async ({ prompt, schema }) => { asked = prompt; assert.deepEqual([schema.properties.fit.properties.company.type, schema.properties.fit.properties.work.type], [['number', 'null'], 'number']); return structuredClone(made); } }).then((one) => [one.score, one.decision, one.ends, /The job ends after 26 weeks/.test(asked), one.verdict]); };
  assert.deepEqual(await study({}), [4.3, 'Apply', null, false, 'Apply.'], 'the other parts share its weight');
  assert.deepEqual(await study({ ends: 'after 26 weeks' }), [3.8, 'Consider', 'after 26 weeks', true, 'I would apply to better matches first. It ends after 26 weeks.']);
});

test('why it fits may say what the visa record, the title and the date of the listing say, and no other number', async () => {
  const fit = { work: 4, skills: 4, level: 4, place: 4, company: 4 };
  const about = (company, level = 'The title says Engineer 2, and it was posted on 23 October 2025.') => ({ fit, fit_why: { work: 'w', skills: 's', level, place: 'p', company }, needs: [], dealbreakers: [], decision: 'Apply', closes_on: null, where: { quote: null, permission_quote: null, countries: [] }, legitimacy: { tier: 'High Confidence', signals: [], doubt: null }, pay: { stated: null, market: '', found: null, more: null } });
  const wrong = [];
  await evaluateJob({ job: { company: 'Sol', title: 'Engineer 2', url: 'https://sol.example', place: 'Leeds', posted: '2025-10-23' }, post: 'We build search.', research: {}, sponsor: { says: 'It had 142 approvals in 2025.', next: '' }, ask: async ({ check }) => {
    wrong.push(...[about('It had 142 approvals in 2025.'), about('It had 152 approvals in 2025.'), about('c', 'They want 23 years.')].map((made) => check(made, 2)));
    return about('c');
  } });
  assert.equal(wrong[0], null);
  assert.match(wrong[1], /`fit_why` for company uses the number 152/);
  assert.match(wrong[2], /`fit_why` for level uses the number 23/, 'the 23rd of October is no 23 years');
});

test('the length of a job comes from its dates, and is no time with a tool', () => {
  const about = '# Their history\n\n# Ola Brandt\n\n## Work Experience\n\n### Tidewater Ferries\n\n**Software Developer**\nSeptember 2015 - November 2020\n\n- Worked on their booking system, mostly in Java and JavaScript\n\n### Papermoon Web\n\n**Software Developer**\nJune 2008 - August 2015\n\n- Made websites for little shops in PHP\n\n## Skills\n\n- Java, PHP, Docker\n';
  const wrong = (proof) => checkEvaluation({ needs: [{ need: 'Java', quote: 'you know Java', match: 'strong', proof }], dealbreakers: [], fit: { work: 5, skills: 5, level: 5, place: 5, company: 5 }, decision: 'Apply', closes_on: null, where: { quote: null, permission_quote: null }, legitimacy: { tier: 'High Confidence', doubt: null } }, { post: 'You know Java.', about });
  for (const proof of ['Worked for 5 years on a ferry booking system written mostly in Java and JavaScript.', 'Worked for 5 years on a booking system, mostly in Java.', 'Worked at Tidewater Ferries for about 5 years.', 'Worked for 7 years on websites for shops.']) assert.equal(wrong(proof), null, proof);
  for (const proof of ['5 years of Java.', 'Used Java for 5 years.', 'Worked in Java for 5 years.', 'Worked for 7 years on a ferry booking system.', 'Worked for 9 years on a booking system.', 'Worked for 5 years on a booking system with Docker.', 'Worked for 5 years on a warehouse robot.']) assert.match(wrong(proof) ?? '', /uses the number \d/, proof);
});

test('a need is a strong match only with the work that proves it', () => {
  const needs = (match, proof) => checkEvaluation({ needs: [{ need: 'Go', quote: 'you know Go', match, proof }], dealbreakers: [], fit: { work: 5, skills: 5, level: 5, place: 5, company: 5 }, decision: 'Apply', closes_on: null, where: { quote: null, permission_quote: null }, legitimacy: { tier: 'High Confidence', doubt: null } }, { post: 'You know Go.', about: 'Built 3 services in Go' });
  assert.match(needs('strong', null), /"Go" has the match "strong" and no `proof`/);
  assert.deepEqual([needs('strong', 'Built 3 services in Go'), needs('none', null)], [null, null]);
});

test('"Apply" under 4.0 becomes "Consider" with the marks as they were given, and nothing is asked again', async () => {
  const fit = { work: 4, skills: 3.5, level: 4, place: 4, company: 4 }; // comes to 3.9
  const fit_why = { work: 'They build search.', skills: 'They want four years of Go, and I found none in your history.', level: 'Senior, as you are.', place: 'In your city.', company: 'A small product team.' };
  const made = { fit, fit_why, needs: [], dealbreakers: [], decision: 'Apply', verdict: 'Apply: the work is what you want.', closes_on: null, where: { quote: null, permission_quote: null, countries: [], permission: null }, legitimacy: { tier: 'High Confidence', signals: [], doubt: null }, gaps: [], strengths: [], level_plan: '', risks: [], ask_first: [], ask_you: null, pay: { stated: null, market: 'I found no figures.', found: null, more: null } };
  const study = (changes) => evaluateJob({ job: { company: 'Sol', title: 'Engineer', url: 'https://sol.example', place: 'Pune' }, post: 'We build search.', research: {}, ask: async ({ check }) => { const answer = { ...made, ...changes }; assert.equal(check(answer, 0, ''), null); return answer; } });
  const under = await study({});
  assert.deepEqual([under.score, under.decision, under.fit], [3.9, 'Consider', fit]);
  assert.equal(under.verdict, 'I would apply to better matches first. They want four years of Go, and I found none in your history.');
  const level = 'It is one level below yours.';
  assert.match((await study({ fit: { work: 4, skills: 4, level: 3, place: 4, company: 4 }, fit_why: { ...fit_why, level } })).verdict, /first\. It is one level below yours\.$/, 'a part that is good enough is no reason against');
  const skipped = await study({ decision: 'Skip' });
  const good = await study({ fit: { ...fit, skills: 4 } });
  assert.deepEqual([skipped.decision, skipped.verdict, good.score, good.decision, good.verdict], ['Skip', made.verdict, 4, 'Apply', made.verdict]);
});

test('a hard no is "Skip" whatever Claude says, and only a pay I am sure of counts as one', async (t) => {
  const file = path.join(root, 'config', 'profile.yml');
  const before = readFileSync(file, 'utf8');
  t.after(() => writeFileSync(file, before));
  const home = (minimum, currency) => writeFileSync(file, JSON.stringify({ candidate: { full_name: 'Ines Falk' }, location: { country: 'India', authorized_in: ['India'] }, compensation: { minimum, currency } }));
  const five = { work: 5, skills: 5, level: 4, place: 5, company: 5 };
  const study = async (changes, { pay = null, read = null, beside = '' } = {}) => {
    const answer = { fit: five, needs: [], dealbreakers: [], decision: 'Consider', verdict: 'The work fits.', closes_on: null, where: { quote: null, permission_quote: null, countries: ['India'], permission: null }, legitimacy: { tier: 'High Confidence', signals: [], doubt: null }, gaps: [], strengths: [], level_plan: '', risks: [], ask_first: [], ask_you: null, pay: { stated: pay, market: 'Not known.', found: null, more: null }, ...changes };
    const { decision, verdict } = await evaluateJob({ job: { company: 'Sol', title: 'Engineer', url: 'https://sol.example', place: 'Pune', read }, post: `Berlin. We do not sponsor visas. ${pay ?? ''}\n${beside}`, research: {}, ask: async ({ check }) => { check(answer, 0, ''); return answer; } });
    return `${decision}: ${verdict}`;
  };
  const [low, kept] = ['Skip: Skip it. The pay is lower than you want.', 'Consider: The work fits.'];
  home('₹30 lakh', 'INR');
  assert.equal(await study({ decision: 'Apply', where: { quote: 'Berlin', permission_quote: 'We do not sponsor visas', countries: ['Germany'], permission: 'refused' } }), 'Skip: Skip it. You would need a work visa through them, and the post rules that out.');
  assert.equal(await study({ dealbreakers: [{ what: 'It asks for six days a week', quote: null }] }), 'Skip: Skip it. It asks for six days a week.');
  assert.deepEqual([await study({ decision: 'Apply' }, { pay: '₹13 to 16 lakh fixed' }), await study({ decision: 'Research first' }, { pay: '₹1,50,000 per month' })], [low, low]);
  assert.equal(await study({ decision: 'Skip', verdict: 'Skip it: themes are not your work.' }, { pay: '₹13 lakh' }), 'Skip: Skip it: themes are not your work.');
  assert.equal(await study({}, { pay: '₹13 lakh', read: { pay: '₹45 lakh', pay_below_floor: false } }), kept, 'they told me what it really pays');
  for (const pay of ['From ₹20 lakh', '₹20 lakh and up', '₹16 to 32 lakh', '$20,000', '₹20,000, period not given', '₹20 lakh fixed plus ₹20 lakh stock']) assert.equal(await study({}, { pay }), kept, pay);
  home('$120,000', 'USD');
  assert.equal(await study({}, { pay: '$80,000 to $110,000 base, OTE $200,000' }), kept, 'the total can be enough');
  assert.equal(await study({}, { pay: '$80,000 to $110,000 base', beside: 'With the bonus you can reach $200,000.' }), kept, 'also when nobody copied it');
  assert.equal(await study({}, { pay: '$80,000 to $110,000 base', beside: 'We raised $40 million.' }), low);
});

test('a "strong" that still has no proof on the last try becomes "partial", and the study is kept', async () => {
  const answer = { fit: { work: 5, skills: 5, level: 5, place: 5, company: 5 }, needs: [{ need: 'Go', quote: 'you know Go', match: 'strong', proof: null }], dealbreakers: [], decision: 'Apply', verdict: 'Apply.', closes_on: null, where: { quote: null, permission_quote: null, countries: [], permission: null }, legitimacy: { tier: 'High Confidence', signals: [], doubt: null }, gaps: [], strengths: [], level_plan: '', risks: [], ask_first: [], ask_you: null, pay: { stated: null, market: 'Not known.', found: null, more: null } };
  const said = [];
  const { needs } = await evaluateJob({ job: { company: 'Sol', title: 'Engineer', url: 'https://sol.example', place: 'Pune' }, post: 'You know Go.', research: {}, ask: async ({ check }) => { for (const attempt of [0, 1, 2]) said.push(Boolean(check(answer, attempt, ''))); return answer; } });
  assert.deepEqual([said, needs[0].match], [[true, true, false], 'partial']);
});

test('a study that talks about its own request is sent back, and the same words about their work are not', () => {
  const study = { verdict: 'Apply.', gaps: [], strengths: [], level_plan: 'Yours.', pay: { market: 'I found no figures.' }, legitimacy: { signals: ['I opened the post on 24 December.'], doubt: null }, risks: [], ask_first: [] };
  assert.equal(talksOfInput(study), null);
  for (const words of ['The research is empty.', 'There was no pay research to compare with.', 'Our program saw no closing notice.']) assert.match(talksOfInput({ ...study, risks: [words] }), /your own request/);
  assert.equal(talksOfInput({ ...study, gaps: [{ gap: 'Papers', answer: 'Show the research you led and the research team you built.' }] }), null);
});

test('every amount in a study is one it was given', () => {
  const five = { work: 5, skills: 5, level: 5, place: 5, company: 5 };
  const study = (pay) => ({ needs: [], dealbreakers: [], fit: five, decision: 'Apply', closes_on: null, where: { quote: null, permission_quote: null, countries: ['India'] }, legitimacy: { tier: 'High Confidence', doubt: null }, pay: { stated: null, market: 'Not known.', more: null, ...pay } });
  const given = { post: 'We pay ₹30 to 40 lakh, fixed.', about: 'Target: ₹65 LPA. Never ₹3 crore.', found: 'People there report ₹35L to ₹50L.' };
  assert.equal(checkEvaluation(study({ stated: '₹30 to 40 lakh fixed', market: 'Others report ₹35 to 50 lakh.' }), given), null, 'a comma less is the same amount');
  assert.match(checkEvaluation(study({ stated: '₹35 to 50 lakh' }), given), /`stated` says ₹35 to 50 lakh/, 'pay from the research is not in the post');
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
  const graduate = { country: 'Germany', authorized_in: [], needs_visa_in: ['Germany'] };
  assert.deepEqual(['offered', 'refused', null].map((permission) => workAuth({ countries: ['Germany'], permission }, graduate)), ['sponsors', 'no_sponsorship', 'unstated'], 'somebody who may work nowhere yet hears what the post says too');
  assert.equal(workAuth({ countries: ['Spain'], permission: 'refused' }, graduate), 'unstated', 'they told me nothing about Spain');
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
