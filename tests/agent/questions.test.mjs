import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(tmpdir(), 'questions-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
const { applicationsNow, loadApplications } = await import('../../agent/applications.mjs');
const { loadJobs, viewOf } = await import('../../agent/jobs.mjs');
const { schedule } = await import('../../agent/morning.mjs');
const { loadKit, saveKit, writeWhole } = await import('../../agent/kits.mjs');
const { localToday } = await import('../../engine/lib/local-today.mjs');
const { loadYaml } = await import('../../engine/lib/yaml-document.mjs');
const { buildTitleFilter } = await import('../../engine/title-keywords.mjs');
const { idOf, keepAsk } = await import('../../agent/network.mjs');
const { history, houseRules, profileSections, readProfile } = await import('../../agent/person.mjs');
const { answerQuestion, applicationQuestion, leftQuestion, choose, dayNamed, degreeDone, degreeEnded, keepMeeting, linesToAsk, openQuestions, putRight, questionsNow, studyQuestion, takeBack, told, toldOnForm } = await import('../../agent/questions.mjs');
const { followByHand, formsFollow } = await import('../../agent/their-files.mjs');
const { unsaid } = await import('../../agent/unsaid.mjs');
const { bringBack, setStatus } = await import('../../agent/status.mjs');
const { leavesAnyway, saveSettle } = await import('../../agent/settle.mjs');
const { permitDay } = await import('../../agent/sponsor.mjs');
const { screenNow } = await import('../../agent/today.mjs');
const { setField, startFields } = await import('../../web/src/lib/you/notes.mjs');
const { everythingTold, toldElsewhere } = await import('../../agent/told.mjs');
const { listWork } = await import('../../agent/work.mjs');
const { saveCorrection } = await import('../../agent/corrections.mjs');
const { lookForLimits, passPatterns, wrongLimit } = await import('../../agent/habits.mjs');
const INBOX = new URL('../../web/src/lib/core/inbox-skip.mjs', import.meta.url);
const { setInboxSkip } = existsSync(INBOX) ? await import(INBOX) : {};
test.after(() => rmSync(root, { recursive: true, force: true }));

const now = async () => ({ applications: await applicationsNow(root), jobs: loadJobs(root, { years: 5 }).map((job) => ({ ...job, view: viewOf(job) })) });
const open = async () => openQuestions(await now(), root);
const file = (...names) => readFileSync(path.join(root, ...names), 'utf8');
/** Put one question on the page whatever the day's limit says, so each kind can be answered on its own. */
const show = async (id) => {
  const { applications, jobs } = await now();
  const q = openQuestions({ applications, jobs }, root).find((other) => other.id.startsWith(id));
  assert.ok(q, `${id} is asked`);
  for (let day = 1; day < 60; day += 1) if (questionsNow({ applications, jobs }, root, new Date(Date.now() + day * 86_400_000).toLocaleDateString('en-CA')).waiting.some((other) => other.id === q.id)) return q;
  throw new Error(`${q.id} never came up`);
};

test('the day of a call is read from the answer they sent, and only when it names one', () => {
  const day = (text) => dayNamed(text, '2026-12-25');
  assert.deepEqual([day('Tuesday 29 December at 10 works for me.'), day('January 5th at 4 pm, thank you.'), day('See you on the 3rd of Jan.')], ['2026-12-29', '2027-01-05', '2027-01-03']);
  assert.deepEqual([day('Tuesday 30 February.'), day('31 April at 10.')], [null, null], 'no calendar has them');
  assert.deepEqual([day('29 December or 30 December both work.'), day('Any day after 3 is fine.'), day('')], [null, null, null]);
  for (const text of ['I cannot make 29 December.', '29 December does not work for me.', '28-30 December suits me.', 'The 29th or 30th of December.', 'Dec 28 to 30', 'We run 12 marketplaces.', 'Any day except 29 December.']) assert.equal(day(text), null, text);
});

test('no more than three wait, one new a day when nothing is pressing, and each gets a week', () => {
  const q = (id, more = {}) => ({ id, weight: 10, now: false, by: null, ...more });
  const quiet = [q('a'), q('b', { weight: 20 }), q('c')];
  assert.deepEqual(choose(quiet, {}, '2026-01-01').map((x) => x.id), ['b']);
  assert.deepEqual(choose(quiet, { b: { shown: '2026-01-01' } }, '2026-01-01').map((x) => x.id), ['b'], 'one a day');
  assert.deepEqual(choose(quiet, { b: { shown: '2026-01-01', answer: {} } }, '2026-01-01'), [], 'an answer does not bring the next one');
  assert.deepEqual(choose(quiet, { b: { shown: '2026-01-01' } }, '2026-01-02').map((x) => x.id), ['b', 'a']);
  assert.deepEqual(choose([q('b')], { b: { shown: '2026-01-01' } }, '2026-01-08'), [], 'after a week I stop asking');
  const skill = (id) => q(id, { kind: 'skill' });
  assert.deepEqual(choose([skill('b')], { a: { shown: '2026-01-01', answer: {}, q: { kind: 'skill' } } }, '2026-01-05'), [], 'one skill a week, or it is a quiz');
  assert.equal(choose([skill('b')], { a: { shown: '2026-01-01', answer: {}, q: { kind: 'skill' } } }, '2026-01-08').length, 1);
  assert.deepEqual(choose([skill('b')], { a: { shown: '2026-01-01', answer: {}, q: { kind: 'result' } } }, '2026-01-05'), [], 'what came of a line counts as the same one a week');
  const pressing = ['v', 'w', 'x', 'y'].map((id) => q(id, { now: true }));
  assert.equal(choose([...quiet, ...pressing], {}, '2026-01-01').length, 3);
  assert.equal(choose([...pressing.slice(1), q('late', { by: '2026-01-02' })], {}, '2026-01-01')[0].id, 'late', 'a deadline goes first');
  const doubts = ['one', 'two', 'three'].map((id) => q(id, { kind: 'doubt', now: true }));
  assert.deepEqual(choose([...doubts, q('b')], {}, '2026-01-01').map((x) => x.id), ['one', 'b'], 'one doubt a day, beside the rest');
  assert.deepEqual(choose(doubts, { one: { shown: '2026-01-01', now: true, answer: {}, q: doubts[0] } }, '2026-01-01'), [], 'an answer does not bring the next doubt');
});

test('every kind of question can be answered and taken back, and changes the real thing', async (t) => {
  await makeDemo(root, { pdfs: false });
  const { n: written } = (await now()).applications.find((a) => a.company === 'Quillstack');
  saveKit(written, { cv: { pdf: 'output/x.pdf' } }, root); // the demo only renders its CVs when asked
  const demo = await now();
  const ready = demo.applications.find((a) => a.stage === 'ready');
  saveKit(ready.n, { answers: [{ question: 'What is your notice period?', answer: '', needs_you: true, options: [] }, { question: 'What is your nationality?', answer: '', needs_you: true, options: [] }, { question: 'Are you a person with a disability?', answer: '', needs_you: true, options: ['Yes', 'No'] }] }, root);
  const others = demo.applications.filter((a) => a.n !== ready.n);

  await t.test('a fact goes on the form, in the profile, and is never asked again', async () => {
    const notice = readProfile(root).cover_letter.notice_period_days;
    const q = await show('fact:notice-period');
    assert.equal((await open()).some((other) => /disability/i.test(other.what)), false, 'who they are stays on the form');
    await assert.rejects(answerQuestion(q.id, { value: 'typed', words: '  ' }, root), /Write something/);
    await assert.rejects(answerQuestion(q.id, { value: 'typed', words: 'x'.repeat(20_001) }, root), /too much to read at once.* I can take 20,000 characters/);
    const { answer } = await answerQuestion(q.id, { value: '60 days' }, root);
    assert.match(answer.done, /every form/);
    assert.deepEqual([loadKit(ready.n, root).answers[0].answer, readProfile(root).cover_letter.notice_period_days], ['60 days', 60]);
    assert.equal((await open()).some((other) => other.id === q.id), false);
    await answerQuestion(q.id, { value: 'typed', words: 'One month, 2 weeks if needed' }, root);
    assert.equal(loadKit(ready.n, root).answers[0].answer, 'One month, 2 weeks if needed', 'changed under You');
    assert.equal(told(root).answers[0].answer.say, 'One month, 2 weeks if needed');
    const lengths = { 'One month, 2 weeks if needed': 30, '1.5 months': 45, 'One and a half months': 45, '60 days, or now if they buy it out': 60, 'Two months': 60, '2-3 months': 90, 'half a month': 15, '45': 45, '6 weeks': 42, 'I can start now': 0, None: 0 };
    for (const [words, days] of Object.entries(lengths)) {
      await answerQuestion(q.id, { value: 'typed', words }, root);
      assert.equal(readProfile(root).cover_letter.notice_period_days, days, words);
    }
    await answerQuestion(q.id, { value: 'None' }, root);
    assert.deepEqual([q.choices[0].say, loadKit(ready.n, root).answers[0].answer, readProfile(root).cover_letter.notice_period_days], ['I have already left', 'None', 0], 'the form does not hear that they left');
    await assert.rejects(answerQuestion(q.id, { value: 'typed', words: 'from 31 February' }, root), /There is no 31 February/);
    await answerQuestion(q.id, { value: 'typed', words: 'It depends on the handover' }, root);
    await takeBack(q.id, root);
    assert.equal(loadKit(ready.n, root).answers[0].answer, '');
    saveKit(ready.n, { answers: [{ question: 'Can your notice period be bought out?', answer: '', needs_you: true, options: ['Yes', 'No'] }, { question: 'What is your notice period?', answer: '', needs_you: true, options: [] }] }, root);
    assert.deepEqual((await open()).filter((other) => other.kind === 'fact').map((other) => other.what), ['Can your notice period be bought out?', 'Do you have a notice period?'], 'two questions, not one');
    saveKit(ready.n, { answers: [] }, root);
    toldOnForm({ question: 'Notice period (days)', company: ready.company, answer: '30' }, root);
    assert.deepEqual([told(root).answers[0].answer.say, readProfile(root).cover_letter.notice_period_days], ['30', 30], 'the same number for the resign-by day');
    toldOnForm({ question: 'Notice period (days)', company: ready.company, answer: '300' }, root);
    await takeBack(q.id, root);
    assert.equal(readProfile(root).cover_letter.notice_period_days, notice, 'and what was there before they typed comes back');
  });

  await t.test('whether a permit where they live ends on a set day is asked once, and used where the advice is', async () => {
    const profile = path.join(root, 'config', 'profile.yml');
    const before = readFileSync(profile, 'utf8');
    const { country, ...rest } = readProfile(root).location;
    const live = (location) => writeFileSync(profile, JSON.stringify({ ...readProfile(root), location: { ...rest, country: 'United States', authorized_in: ['United States'], needs_visa_in: [], open_permit_in: [], ...location } }));
    const asked = async () => (await open()).find((q) => q.kind === 'permit')?.what ?? null;
    live({});
    assert.equal(await asked(), null, 'they need no permit');
    live({ country, authorized_in: [country], needs_visa_in: ['United States'] });
    assert.equal(await asked(), null, 'a permit somewhere else has no last day yet');
    live({ needs_visa_in: ['United States'], permit_ends: '2027-02-11' });
    assert.equal(await asked(), null, 'I know the day');
    live({ needs_visa_in: ['United States'], permit_ends: '' });
    assert.equal(await asked(), null, 'they said under You that it has none');
    live({ authorized_in: [], needs_visa_in: ['United States'] });
    assert.equal(await asked(), 'Do you have a permit in the US now that ends on a set day?');
    live({ open_permit_in: ['United States'] });
    assert.equal(await asked(), 'Does your work permit in the US end on a set day?', 'their own ends as well');
    live({ needs_visa_in: ['United States'] });
    const { id, why } = await show('permit:');
    assert.match(why, /what has to happen before that day/);
    const working = readFileSync(profile, 'utf8');
    writeFileSync(profile, JSON.stringify({ ...readProfile(root), cover_letter: { notice_period_days: 0 } }));
    const left = await show('permit:');
    assert.match(left.why, /up to 60 days, usually counted from the last day you were paid for.*the earlier of the two days/, 'they have no job any more');
    assert.match(left.href, /^https:\/\/www\.uscis\.gov\//);
    const approved = path.join(root, 'data', 'cv-approved.json');
    const cv = readFileSync(approved, 'utf8');
    const lived = async (experience, year) => { writeFileSync(approved, JSON.stringify({ ...JSON.parse(cv), experience, education: [{ title: 'M.Sc. Informatics', org: 'Northpier University', year }] })); return /60 days/.test((await show('permit:')).why); };
    const job = (role, dates) => ({ role, company: 'Saltmarsh', dates, bullets: [] });
    assert.deepEqual([await lived([], '2026'), await lived([job('Working Student', 'Mar 2025 - Aug 2026')], '2024 - 2026'), await lived([job('Data Engineer', '2021 - 2023')], '2026')], [false, false, false], 'a graduate lost no job, so that rule is not theirs');
    assert.deepEqual([await lived([job('Data Engineer', '2021 - 2026')], '2020'), await lived([job('Data Engineer', '2021 - 2026')], '')], [true, true]);
    const [day, month] = [(days) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA'), new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' })];
    const gave = async (ends, dates = `Mar 2022 - ${month}`) => {
      live({ needs_visa_in: ['United States'], permit_ends: ends });
      writeFileSync(approved, JSON.stringify({ ...JSON.parse(cv), experience: [job('Data Engineer', dates)], education: [] }));
      const q = await show('permit:').catch(() => null);
      return q && [q.what, q.choices.map(({ value }) => value).join(' ')];
    };
    const what = 'What is your last day in the US, now that your job has ended?';
    assert.deepEqual([await gave(day(700)), await gave(day(-40))], [[what, 'no skip'], [what, 'skip']], 'a day further off than 60 days, or from before that job, is not their last day any more');
    assert.deepEqual([await gave(day(50)), await gave(day(700), 'Mar 2022 - Now'), await gave(day(700), 'Mar 2019 - Jun 2020')], [null, null, null], 'it fits, they still work there, or it is long ago');
    const lastJob = (dates, year = '') => writeFileSync(approved, JSON.stringify({ ...JSON.parse(cv), experience: [job('Data Engineer', dates)], education: [{ title: 'MBA', org: 'Northpier University', year }] }));
    live({ needs_visa_in: ['United States'], permit_ends: day(700) });
    lastJob(`Mar 2022 - ${month}`, `2024 - ${new Date().getFullYear() + 1}`);
    assert.equal((await show('permit:')).what, what, 'a job that ended just now counts more than studies beside it');
    writeFileSync(profile, working); // with a notice to give again
    // An EU Blue Card in Germany is their own, and the office wants to hear of the end of a job all the same.
    const office = async (location, dates = `Mar 2022 - ${month}`) => { lastJob(dates); live({ country: 'Germany', authorized_in: ['Germany'], ...location }); return (await show('permit-told:').catch(() => null))?.what ?? null; };
    assert.equal(await office({ open_permit_in: ['Germany'], permit_ends: day(700) }), 'Does the immigration office know that your job has ended?');
    assert.deepEqual([await office({}), await office({ open_permit_in: ['Germany'] }, 'Mar 2022 - Now'), await office({ open_permit_in: ['Germany'] }, 'Mar 2019 - Jun 2020')], [null, null, null], 'a citizen, somebody at work, and a job from long ago');
    writeFileSync(approved, cv);
    writeFileSync(profile, working);
    await assert.rejects(answerQuestion(id, { value: '', words: '2027-02-30' }, root), /Give the day/);
    for (const value of ['skip', 'no']) {
      await answerQuestion(id, { value }, root);
      assert.deepEqual([readProfile(root).location.permit_ends, questionsNow(await now(), root).waiting.some((q) => q.id === id)], [undefined, false], 'it can be skipped, and is not asked again');
    }
    await answerQuestion(id, { value: '', words: '2027-02-11' }, root);
    assert.match(permitDay(readProfile(root).location, { today: '2026-12-27' }).title, /11 February, 46 days from now/);
    await takeBack(id, root);
    assert.equal(permitDay(readProfile(root).location, { today: '2026-12-27' }), null);
    assert.ok(await asked(), 'open again');
    writeFileSync(profile, before);
  });

  await t.test('a story or a private matter waits on the form', async () => {
    const { answers } = loadKit(ready.n, root);
    const ask = (question) => ({ question, answer: '', needs_you: true, options: [] });
    saveKit(ready.n, { answers: [ask('What was the hardest problem you solved?'), ask('Are there adjustments we can make for you?'), ask('What is your GitLab username?')] }, root);
    const { applications, jobs } = await now();
    assert.deepEqual(openQuestions({ applications, jobs }, root).filter((q) => q.kind === 'fact').map((q) => q.what), ['What is your GitLab username?']);
    saveKit(ready.n, { answers: [ask('Website')] }, root);
    const page = await show('fact:website');
    assert.deepEqual(page.choices.map(({ say }) => say), ['I have none']);
    await answerQuestion(page.id, { value: '', words: 'dont have one' }, root);
    assert.equal(loadKit(ready.n, root).answers[0].answer, 'None', 'their refusal is never put on a form as it was typed');
    saveKit(ready.n, { answers }, root);
  });

  await t.test('what a study asks them is kept with their history, and the job is weighed again', async () => {
    const { evaluation } = loadKit(ready.n, root);
    const what = 'Are your marks among the best of your year?';
    const asked = async () => studyQuestion((await now()).applications.find((a) => a.n === ready.n), root)?.what ?? null;
    assert.equal(await asked(), null);
    saveKit(ready.n, { evaluation: { ...evaluation, ask_you: what } }, root);
    assert.equal(await asked(), what, 'on the page of the job, whatever is asked on Today');
    assert.equal(studyQuestion({ ...(await now()).applications.find((x) => x.n === ready.n), signed_with: 'Brindle' }, root), null, 'there is nothing to weigh once they have signed elsewhere');
    const { cover_letter: letter } = readProfile(root);
    saveKit(ready.n, { evaluation: { ...evaluation, ask_you: 'How soon can you start full-time in the Bengaluru office?' } }, root);
    assert.equal(await asked(), Number.isInteger(letter?.notice_period_days) || letter?.start_from ? null : 'How soon can you start full-time in the Bengaluru office?', 'when they can start is known from the first meeting');
    saveKit(ready.n, { evaluation: { ...evaluation, ask_you: what } }, root);
    const [{ id }] = (await open()).filter((q) => q.kind === 'study');
    await answerQuestion(id, { value: '', words: 'In the top ten of 180' }, root);
    assert.match(history(root), /among the best of your year\?" Said by them on [\d-]+: "In the top ten of 180"/);
    assert.ok(listWork(root).some((item) => item.kind === 'evaluate' && item.subject === ready.job_id));
    assert.equal(await asked(), null, 'not asked again');
    await takeBack(id, root);
    assert.equal(await asked(), what);
    assert.doesNotMatch(history(root), /top ten of 180/);
    const { cv } = loadKit(ready.n, root);
    saveKit(ready.n, { evaluation: { ...evaluation, ask_you: what, keywords: ['React'] } }, root);
    const onCv = async (words) => { await answerQuestion(id, { value: '', words }, root); const { told = [] } = loadKit(ready.n, root).cv; await takeBack(id, root); return told.map((said) => [said.words, Boolean(said.done)]); };
    assert.deepEqual([await onCv('In the top ten of 180'), await onCv('No, I never used React'), await onCv('yes its all in react')], [[], [], [['yes its all in react', false]]], 'the page offers it for the CV only when the job asks for what it shows');
    assert.deepEqual([loadKit(ready.n, root).cv.told, listWork(root).some((item) => item.kind === 'cv' && item.subject === ready.job_id)], [[], false], 'and nothing is written before they press');
    saveKit(ready.n, { cv }, root);
    const { applications, jobs } = await now();
    const skipped = applications.map((a) => (a.n === ready.n ? { ...a, stage: 'looked', score: 3.3, doubt: true } : a));
    assert.equal(openQuestions({ applications: skipped, jobs }, root).find((q) => q.kind === 'study')?.what, what, 'one I would skip is asked about too, because the answer can save it');
    const degree = 'Have you finished your B.Tech with no pending backlogs?';
    saveKit(ready.n, { evaluation: { ...evaluation, ask_you: degree } }, root);
    const { id: last } = await show('study:have-you-finished');
    const before = file('cv.md');
    writeFileSync(path.join(root, 'cv.md'), `${before.trimEnd()}\n\n## Further studies\n\n- B.Tech in Design, Harbour College (2022 - 2026, final year), CGPA 7.1\n`);
    await answerQuestion(last, { value: '', words: 'Yes, in June' }, root);
    assert.match(file('cv.md'), /Harbour College \(2022 - 2026\), CGPA 7\.1/, 'their history says it too, so every later CV does');
    await takeBack(last, root);
    assert.match(file('cv.md'), /2022 - 2026, final year\)/);
    writeFileSync(path.join(root, 'cv.md'), before);
    assert.deepEqual(['**B.Sc. Physics**, State University (Expected May 2026)', '- B.E. in IT (pursuing), 2022 - 2026', '| B.Tech | 2022 - 2026 | Final year |', '- Won the college quiz in my final year', '- Final year project at college: a CNN model'].map((line) => degreeEnded(line)?.to ?? null),
      ['**B.Sc. Physics**, State University (May 2026)', '- B.E. in IT, 2022 - 2026', '| B.Tech | 2022 - 2026 | |', null, null]);
    assert.deepEqual([[degree, 'yes'], [degree, 'Finished in June 2026'], ['Will you have finished your degree by June?', 'Yes'], [degree, 'Yes, I will in May'], [degree, 'yes but one backlog is left'], [degree, 'One semester to go'], ['Have you finished the React course?', 'Yes']].map((said) => degreeDone(...said)), [true, true, false, false, false, false, false]);
    saveKit(ready.n, { evaluation }, root);
  });

  await t.test('a doubt is theirs: let go, or kept', async () => {
    const { evaluation } = loadKit(ready.n, root);
    saveKit(ready.n, { evaluation: { ...evaluation, decision: 'Skip', verdict: 'The team is being cut.' } }, root);
    const q = await show(`doubt:${ready.n}`);
    assert.deepEqual([q.choices[0].value, /being cut/.test(q.why)], ['skip', true]);
    saveKit(ready.n, { evaluation: { ...evaluation, decision: 'Research first', verdict: 'The post gives no pay.' } }, root);
    const { applications, jobs } = await now();
    assert.ok(!openQuestions({ applications, jobs }, root).some(({ id }) => id === q.id), 'one unknown is no reason to ask');
    saveKit(ready.n, { evaluation: { ...evaluation, decision: 'Skip', verdict: 'The team is being cut.' } }, root);
    const status = async () => (await now()).applications.find((a) => a.n === ready.n);
    await answerQuestion(q.id, { value: 'skip' }, root);
    assert.equal((await status()).stage, 'closed');
    await takeBack(q.id, root);
    assert.deepEqual([(await status()).stage, (await status()).doubt], ['ready', true]);
    await answerQuestion(q.id, { value: 'send' }, root);
    assert.deepEqual([(await status()).doubt, (await status()).next], [false, 'Ask Noor first'], 'they know somebody there');
    const tracker = path.join(root, 'data', 'applications.md');
    renameSync(tracker, `${tracker}.away`);
    await assert.rejects(answerQuestion(q.id, { value: 'skip' }, root));
    renameSync(`${tracker}.away`, tracker);
    assert.deepEqual([loadKit(ready.n, root).decided, (await status()).doubt], ['send', false], 'an answer I cannot use leaves the one before it in force');
    await takeBack(q.id, root);
    saveKit(ready.n, { evaluation }, root);
  });

  await t.test('a form that was open and that nobody said was sent is asked about, once for each time it was open', async () => {
    const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
    const yesterday = new Date(new Date().setHours(12, 0, 0, 0) - 86_400_000).toISOString();
    const asks = async () => (await open()).filter(({ kind }) => kind === 'sent').map(({ what }) => what);
    const stands = async () => { const { status, applied } = (await now()).applications.find((a) => a.n === ready.n); return [status, applied]; };
    const day = new Date().setHours(0, 0, 0, 0);
    saveKit(ready.n, { form: { at: new Date(Math.max(day, Date.now() - 60_000)).toISOString() } }, root);
    assert.deepEqual(await asks(), [], 'its window may be open still');
    saveKit(ready.n, ({ form }) => ({ form: { ...form, closed: ago(1) } }), root);
    assert.deepEqual(await asks(), [], 'they closed it a moment ago');
    saveKit(ready.n, ({ form }) => ({ form: { ...form, closed: ago(2.1) } }), root);
    assert.deepEqual(await asks(), [`Did you send your application to ${ready.company}?`]);
    saveKit(ready.n, { form: { at: yesterday } }, root);
    const q = await show(`sent:${ready.n}`);
    const before = await stands();
    await answerQuestion(q.id, { value: 'yes' }, root);
    assert.deepEqual([await stands(), await asks()], [['Applied', localToday(new Date(yesterday))], []], 'on the day the form was open');
    await takeBack(q.id, root);
    assert.deepEqual([(await stands())[0], (await asks()).length], [before[0], 1]);
    await answerQuestion(q.id, { value: 'skip' }, root);
    assert.equal((await stands())[0], 'SKIP');
    await takeBack(q.id, root);
    assert.doesNotMatch(file('data', 'applications.md'), /form was open/);
    await answerQuestion(q.id, { value: 'no' }, root);
    const waiting = async () => questionsNow(await now(), root).waiting.filter(({ kind }) => kind === 'sent').length;
    assert.equal(await waiting(), 0);
    saveKit(ready.n, { form: { at: new Date(Date.parse(yesterday) + 60_000).toISOString() } }, root);
    assert.equal(await waiting(), 1, 'they opened it again since');
    await setStatus(root, '--report', ready.n, 'Applied');
    assert.equal(await waiting(), 0, 'saved in any other way, there is nothing to ask');
    await setStatus(root, '--report', ready.n, '--undo');
    saveKit(ready.n, { form: undefined }, root);
  });

  await t.test('a job they bring back has the status it had', async () => {
    const status = async () => (await now()).applications.find((a) => a.n === ready.n).status;
    const was = await status();
    for (const before of ['Speculative', 'Evaluated']) {
      await setStatus(root, '--report', ready.n, before);
      await setStatus(root, '--report', ready.n, 'SKIP');
      await bringBack(root, ready.n);
      assert.equal(await status(), before);
    }
    // Put aside by hand, in the file: the log knows only what came before that.
    await setStatus(root, '--report', ready.n, 'Speculative');
    const tracker = path.join(root, 'data', 'applications.md');
    writeFileSync(tracker, file('data', 'applications.md').replace('| Speculative |', '| SKIP |'));
    assert.equal(await status(), 'SKIP');
    await bringBack(root, ready.n);
    assert.equal(await status(), 'Speculative');
    await setStatus(root, '--report', ready.n, was);
  });

  await t.test('someone they wrote to three days ago: what came back leads to the next message, and silence to one reminder', async () => {
    const id = 'mira stone, tidewater';
    const wrote = (daysAgo, more = {}) => keepAsk(id, { step: 'view', name: 'Mira Stone', company: 'Tidewater', message: 'Hello', sent: localToday(new Date(Date.now() - daysAgo * 86_400_000)), last: null, ...more }, root);
    const asked = async () => (await open()).find((q) => q.kind === 'asked');
    const queued = () => listWork(root).find((item) => item.kind === 'ask')?.input;
    wrote(2);
    assert.equal(await asked(), undefined);
    wrote(4);
    const q = await show('asked:');
    assert.deepEqual([q.what, q.choices[1].say], ['Did Mira at Tidewater answer?', 'Not yet']);
    await answerQuestion(q.id, { value: 'yes', words: 'They test it by hand' }, root);
    assert.equal(queued().said, 'They test it by hand');
    await answerQuestion(q.id, { value: 'no' }, root);
    assert.deepEqual([queued().remind, queued().said], [true, undefined]);
    wrote(4, { reminder: true });
    assert.equal((await asked()).choices[1].say, 'No, nothing');
    wrote(30);
    assert.equal(await asked(), undefined, 'after three weeks nobody is asked');
  });

  await t.test('a scam is let go, or it is real after all', async () => {
    const at = '2027-01-06T10:00:00Z';
    saveKit(ready.n, { replies: [{ at, text: 'x', scam: true, kept: at }] }, root);
    const held = async () => { const { scam, stage } = (await now()).applications.find((a) => a.n === ready.n); return [Boolean(scam), stage]; };
    const q = await show(`scam:${at}`);
    for (const value of ['send', 'posed']) {
      await answerQuestion(q.id, { value }, root);
      assert.deepEqual(await held(), [false, 'ready'], value);
      await takeBack(q.id, root);
      assert.deepEqual(await held(), [true, 'ready'], value);
    }
    await answerQuestion(q.id, { value: 'skip' }, root);
    assert.deepEqual(await held(), [false, 'closed']);
    const tracker = () => readFileSync(path.join(root, 'data', 'applications.md'), 'utf8');
    assert.match(tracker(), /Let go after a doubt/);
    await takeBack(q.id, root);
    assert.doesNotMatch(tracker(), /Let go/, 'the note goes with the ending');
    saveKit(ready.n, { replies: [] }, root);
  });

  await t.test('a line I put in new words is theirs to confirm', async () => {
    const { cv } = loadKit(ready.n, root);
    mkdirSync(path.join(root, 'output'), { recursive: true });
    writeFileSync(path.join(root, 'output', 'line.json'), JSON.stringify({ experience: [{ bullets: ['Ran the migration to two regions.'] }] }));
    saveKit(ready.n, { cv: { ...cv, json: 'output/line.json', new_wording: ['Ran the migration to two regions.'] } }, root);
    // The CV page can ask before Today did, and only while the CV is not sent.
    const beside = linesToAsk(ready, root);
    assert.deepEqual([beside.map(({ line }) => line), linesToAsk({ ...ready, stage: 'applied' }, root)], [['Ran the migration to two regions.'], []]);
    await answerQuestion(beside[0].id, { value: 'yes' }, root);
    assert.deepEqual(linesToAsk(ready, root), []);
    await takeBack(beside[0].id, root);
    const q = await show('line:');
    await answerQuestion(q.id, { value: 'yes' }, root);
    assert.match(history(root), /- Ran the migration to two regions\./);
    await takeBack(q.id, root);
    assert.doesNotMatch(history(root), /two regions/);
    assert.deepEqual(loadKit(ready.n, root).cv.new_wording, ['Ran the migration to two regions.']);
    await answerQuestion(q.id, { value: 'fix', words: 'Ran the migration to one new region.' }, root);
    assert.match(history(root), /to one new region/);
    assert.deepEqual(loadKit(ready.n, root).cv.untrue, [{ line: 'Ran the migration to two regions.', instead: 'Ran the migration to one new region.' }]);
    assert.ok(listWork(root).some((item) => item.kind === 'cv'));
    await takeBack(q.id, root);
    assert.deepEqual([loadKit(ready.n, root).cv.untrue, /to one new region/.test(history(root))], [[], false]);
    saveKit(ready.n, { cv }, root);
  });

  await t.test('a LinkedIn link their CV lacks is asked for once an application is ready, and goes everywhere', async () => {
    assert.equal((await open()).some((q) => q.id === 'linkedin'), false, 'their CV gives it');
    const files = ['config/profile.yml', 'cv.md'];
    const [before, { cv }] = [files.map((name) => file(name)), loadKit(written, root)];
    files.forEach((name, i) => writeFileSync(path.join(root, name), before[i].replace(/^.*linkedin.*\n/gim, '')));
    const { answers } = loadKit(written, root);
    saveKit(written, { answers: [...answers, { question: 'LinkedIn Profile URL *', answer: '', needs_you: true, options: [] }] }, root);
    assert.deepEqual((await open()).filter((one) => /linkedin/i.test(one.what)).map(({ id }) => id), ['linkedin'], 'a form that asks for it too makes no second question');
    saveKit(written, { answers }, root);
    const q = await show('linkedin');
    saveKit(written, { cv: null }, root); // the one made up above has no page to print again
    await assert.rejects(answerQuestion(q.id, { value: '', words: 'https://example.com/tara' }, root), /linkedin\.com\/in\//);
    await answerQuestion(q.id, { value: '', words: 'https://www.linkedin.com/in/tara-sample/?utm_source=share' }, root);
    assert.equal(readProfile(root).candidate.linkedin, 'https://www.linkedin.com/in/tara-sample');
    assert.match(file('cv.md'), /^\*\*LinkedIn:\*\* https:\/\/www\.linkedin\.com\/in\/tara-sample$/m);
    await takeBack(q.id, root);
    assert.doesNotMatch(files.map((name) => file(name)).join(), /tara-sample/);
    files.forEach((name, i) => writeFileSync(path.join(root, name), before[i]));
    saveKit(written, { cv }, root);
  });

  await t.test('a job with no dates is asked about first, and the answer stands on every CV from then on', async () => {
    const files = ['cv.md', 'data/cv-approved.json'];
    const before = files.map((name) => file(name));
    const job = JSON.parse(before[1]).experience[0];
    writeFileSync(path.join(root, files[0]), before[0].replace(`${job.dates}\n`, ''));
    writeFileSync(path.join(root, files[1]), JSON.stringify({ ...JSON.parse(before[1]), experience: JSON.parse(before[1]).experience.map((other, i) => (i ? other : { ...other, dates: '' })) }));
    const q = await show('dates:');
    await assert.rejects(answerQuestion(q.id, { value: '', words: 'a while ago' }, root), /cannot read dates/);
    const dates = 'Jul 2020 - Jul 2022 (part-time from Aug 2021)';
    await answerQuestion(q.id, { value: '', words: dates }, root);
    assert.deepEqual([JSON.parse(file(files[1])).experience[0].dates, file(files[0]).split('\n').filter((line) => line === dates).length], [dates, 1]);
    assert.equal((await open()).some((other) => other.id === q.id), false);
    await takeBack(q.id, root);
    assert.deepEqual([JSON.parse(file(files[1])).experience[0].dates, file(files[0]).includes(dates)], ['', false]);
    files.forEach((name, i) => writeFileSync(path.join(root, name), before[i]));
  });

  await t.test('someone who has left is asked once for their last month at a job their CV still has, and every CV follows', async () => {
    const { countOutdated } = await import('../../agent/contact.mjs'); // it makes a folder, and the demo wants an empty one
    const files = ['config/profile.yml', 'cv.md', 'data/cv-approved.json'];
    const before = files.map((name) => file(name));
    const { cv } = loadKit(written, root);
    const main = JSON.parse(before[2]);
    const [{ company, role, dates }] = main.experience;
    writeFileSync(path.join(root, 'output/unsent.json'), before[2]);
    saveKit(written, { cv: { ...cv, json: 'output/unsent.json', html: 'output/unsent.html', pdf: 'output/unsent.pdf' } }, root);
    const asked = async () => (await open()).find((q) => q.kind === 'left');
    const say = (words) => writeFileSync(path.join(root, files[0]), JSON.stringify({ ...readProfile(root), cover_letter: startFields(words) }));
    say('now');
    assert.equal(await asked(), undefined, 'they can start at once, and may still work there');
    say('I was laid off last month');
    const { id, what } = await show('left:');
    assert.equal(what, `Your CV says that you still work at ${company}. What was your last month there?`);
    const onPage = async (more = {}) => applicationQuestion({ ...(await now()).applications.find((a) => a.n === written), ...more }, root)?.id ?? null;
    assert.deepEqual([await onPage(), await onPage({ stage: 'sent' })], [id, null], 'the page of an application asks it too, for as long as the CV has not gone out');
    assert.equal(leftQuestion(root).id, id, 'and the page that waits for the first application');
    const months = leftQuestion(root).choices.slice(0, -2).map(({ value }) => value);
    assert.deepEqual([months.length, months.every((month) => /^\p{Lu}\p{L}+ \d{4}$/u.test(month)), new Set(months).size], [3, true, 3], 'the last three months can be tapped');
    for (const words of ['2026', 'Oct or Nov 2026', 'March 2199', 'May 1999']) await assert.rejects(answerQuestion(id, { value: '', words }, root), /Write the month and the year/, words);
    for (const value of ['still', 'left']) {
      await answerQuestion(id, { value }, root);
      assert.deepEqual([file('cv.md'), file(files[2]), questionsNow(await now(), root).waiting.some((q) => q.id === id), await onPage()], [before[1], before[2], false, null], 'no month is made up, and I do not ask again');
    }
    const older = countOutdated(root);
    await answerQuestion(id, { value: '', words: 'november 2026' }, root);
    const ended = dates.replace(/\w+$/, 'Nov 2026');
    assert.match(ended, /^\w{3} \d{4} [-–] Nov 2026$/);
    assert.deepEqual([file('cv.md'), JSON.parse(file(files[2])).experience[0].dates], [before[1].replace(`**${role}**\n${dates}\n`, `**${role}**\n${ended}\n`), ended]);
    assert.ok(countOutdated(root) > older && listWork(root).some((item) => item.kind === 'contact'), 'the CV that has not gone out is made again');
    assert.equal(await asked(), undefined);
    writeFileSync(path.join(root, 'output/unsent.json'), file(files[2])); // printed since
    assert.equal(countOutdated(root), older);
    await answerQuestion(id, { value: '', words: 'October 2026' }, root);
    assert.deepEqual([JSON.parse(file(files[2])).experience[0].dates, countOutdated(root)], [ended.replace('Nov', 'Oct'), older + 1], 'a month they put right reaches it too');
    await takeBack(id, root);
    assert.deepEqual([file('cv.md'), JSON.parse(file(files[2])).experience[0].dates, (await asked())?.id], [before[1], dates, id]);
    files.forEach((name, i) => writeFileSync(path.join(root, name), before[i]));
    saveKit(written, { cv }, root);
  });

  await t.test('a line they put right on their CV and call true takes the place of the old one, and can be changed and taken back', async () => {
    const [cv, page] = [file('cv.md'), JSON.parse(file('data/cv-approved.json'))];
    const bullets = () => JSON.parse(file('data/cv-approved.json')).experience.flatMap((job) => job.bullets);
    const [was] = page.experience[0].bullets.filter((line) => line.includes('14% to 3%') && cv.includes(`\n- ${line}\n`));
    const as = (share) => was.replace('14% to 3%', `14% to ${share}`);
    const said = () => told(root).answers.filter(({ kind }) => kind === 'right');
    const [{ n }] = (await now()).applications.filter(({ stage, after }) => stage === 'ready' && !after);
    const { cv: made } = loadKit(n, root);
    writeFileSync(path.join(root, 'output/says.json'), JSON.stringify(page));
    saveKit(n, { cv: { ...made, json: 'output/says.json', untrue: [] } }, root);
    await putRight({ start: '- ', was, now: as('5%') }, root);
    assert.deepEqual(loadKit(n, root).cv.untrue.map(({ line, instead }) => [line, instead]), [[was, as('5%')].map((line) => line.replaceAll('**', ''))], 'a CV that waits goes on no form with the old number');
    const loose = (share) => `Fewer wrong replies, only ${share}`;
    const marks = (...bullets) => { writeFileSync(path.join(root, 'output/says.json'), JSON.stringify({ ...page, experience: [{ ...page.experience[0], bullets }] })); saveKit(n, { cv: { ...made, json: 'output/says.json', untrue: [] } }, root); return () => loadKit(n, root).cv.untrue.map(({ line }) => line); };
    assert.equal(file('cv.md'), cv.replace(was, as('5%')), 'only that line changes, and its bold words stay');
    assert.ok(bullets().includes(as('5%')), 'the CV that others start from follows');
    await putRight({ start: '- ', was: as('5%'), now: as('4%') }, root);
    assert.deepEqual(said().map(({ what, answer }) => [what.includes('14% to 3%'), answer.say.includes('14% to 4%')]), [[true, true]], 'put right twice, it is one answer');
    const marked = marks(loose('4%'));
    await answerQuestion(said()[0].id, { value: '', words: as('6%').replaceAll('**', '') }, root);
    assert.deepEqual(marked(), [loose('4%')], 'no screen lists the lines I am not sure of here, so they wait too');
    saveKit(n, { cv: made }, root);
    assert.ok(file('cv.md').includes(`\n- ${as('6%').replaceAll('**', '')}\n`));
    await takeBack(said()[0].id, root);
    assert.deepEqual([file('cv.md'), bullets().includes(was), said()], [cv, true, []]);
    await assert.rejects(putRight({ start: '- ', was: 'Nobody wrote this', now: 'Somebody did' }, root), /not in your history any more/);
    assert.equal(file('cv.md'), cv);
    writeFileSync(path.join(root, 'data', 'cv-approved.json'), JSON.stringify(page, null, 1));
  });

  await t.test('a skill they have never written down is added, or never claimed', async () => {
    const q = await show('skill:');
    await assert.rejects(answerQuestion(q.id, { value: 'yes' }, root), /Write something/);
    await answerQuestion(q.id, { value: 'yes', words: 'Ran two services on it at Paperplane.' }, root);
    assert.match(history(root), /Ran two services on it at Paperplane/);
    await answerQuestion(q.id, { value: 'no' }, root);
    assert.doesNotMatch(history(root), /Paperplane/);
    assert.match(profileSections(['Claims To Keep Out'], root), /have not done this\. Never claim it/);
    assert.equal((await open()).some((other) => other.id === q.id), true, 'still a gap, and answered');
    assert.equal(questionsNow(await now(), root).waiting.some((other) => other.id === q.id), false);
  });

  await t.test('what came of a line on their CV goes into their history, and "I have no number" is an answer', async () => {
    const cv = path.join(root, 'cv.md');
    const before = readFileSync(cv, 'utf8');
    writeFileSync(cv, before.replace('### Fernway Systems', '- Looks after the claims API\n- Raised the accuracy of claim routing by 23%\n\n### Fernway Systems'));
    const asked = async () => (await open()).filter((q) => q.kind === 'result');
    assert.deepEqual((await asked()).slice(1).map((q) => [q.what, q.quote]), [['What changed because of this?', 'Looks after the claims API'], ['How was this measured?', 'Raised the accuracy of claim routing by 23%']]);
    const q = await show('result:looks');
    await assert.rejects(answerQuestion(q.id, { value: 'yes' }, root), /Write something/);
    await answerQuestion(q.id, { value: 'yes', words: 'three teams stopped keeping their own copy' }, root);
    assert.match(history(root), /- Looks after the claims API: three teams stopped keeping their own copy/);
    assert.equal((await asked()).some((other) => other.id === q.id), false, 'the line now says what came of it');
    await takeBack(q.id, root);
    assert.doesNotMatch(history(root), /their own copy/);
    const given = history(root);
    await answerQuestion(q.id, { value: 'none' }, root);
    assert.equal(history(root), given, 'no answer becomes no fact');
    assert.equal(questionsNow(await now(), root, '2099-01-01').waiting.some((other) => other.id === q.id), false, 'and it is never asked again');
    writeFileSync(cv, before);
  });

  await t.test('the same kind of job passed on three times becomes one rule, which hides the rest', async () => {
    const { jobs } = await now();
    const office = jobs.filter((job) => ['best', 'stretch', 'weak'].includes(job.view) && job.read?.workplace !== 'remote' && !job.tracked);
    const before = file('modes', '_profile.md');
    for (const job of office) assert.ok((await setInboxSkip(path.join(root, 'data', 'pipeline.md'), job.listing, true)).ok, job.listing);
    const rules = (await open()).filter((q) => q.kind === 'rule');
    assert.ok(rules.length, 'a pattern is found');
    const q = await show(rules[0].id);
    assert.match(q.what, /^You have said no to \w+ jobs .+\. Stop showing them\?$/);
    await answerQuestion(q.id, { value: 'yes' }, root);
    assert.match(file('modes', '_profile.md'), new RegExp(q.to.rule));
    assert.ok((await now()).jobs.some((job) => job.ruled === q.to.rule));
    assert.equal(told(root).learned.length, 1);
    await takeBack(q.id, root);
    assert.equal(file('modes', '_profile.md'), before, 'taken back whole');
    await answerQuestion(q.id, { value: 'no' }, root);
    assert.deepEqual([(await now()).jobs.some((job) => job.ruled), questionsNow(await now(), root).waiting.some((other) => other.id === q.id)], [false, false]);

    // The other way round: too little fits, and that limit is why.
    await answerQuestion(q.id, { value: 'yes' }, root);
    const [one] = jobs.filter((job) => job.view === 'best');
    const hidden = (over) => ['a', 'b', 'c'].map((id) => ({ ...one, id, ids: [id], company: `Co ${id}`, tracked: null, view: 'passed', ruled: q.to.rule, score: 4.5, trust: { verdict: 'verified' }, ...over }));
    const limits = (list) => openQuestions({ applications: [], jobs: list }, root).filter((other) => other.kind === 'limit');
    assert.deepEqual([limits(hidden({ let_go: true })), limits([...hidden(), one, one, one].map((job) => ({ ...job, tracked: null })))], [[], []], 'not for jobs they passed on themselves, nor when enough fits');
    const [limit] = limits(hidden());
    assert.match(limit.why, /^It hides three I would have shown you, such as .+ at Co a and 2 more\.$/);
    questionsNow({ applications: [], jobs: hidden() }, root, '2098-01-01');
    await answerQuestion(limit.id, { value: 'yes' }, root);
    assert.equal(file('modes', '_profile.md'), before);
    await takeBack(limit.id, root);
    assert.match(file('modes', '_profile.md'), new RegExp(q.to.rule));
    await takeBack(q.id, root);
  });

  await t.test('three reasons that say the same become one limit, and a job they explained is not guessed about', async () => {
    const { jobs } = await now();
    const passed = jobs.filter((job) => job.let_go).slice(0, 3);
    assert.ok(passPatterns(passed.map((job) => ({ ...job, company: 'Sol' }))).length, 'without a word from them, I guess from the jobs');
    for (const job of passed) saveCorrection({ kind: 'no', line: 'Too much travel', company: job.company, job }, root);
    assert.deepEqual(passPatterns(passed, new Set(passed.flatMap((job) => job.ids))), []);
    const reasons = passed.map((job) => ({ line: 'Too much travel', job, company: job.company }));
    assert.match(wrongLimit({ rule: 'No jobs that need travel', from: [1, 2, 2] }, reasons), /3 different reasons/);
    assert.match(wrongLimit({ rule: 'No jobs with over 40% travel', from: [1, 2, 3] }, reasons), /40/);
    const limit = { said: 'because of the travel', rule: 'No jobs that need regular travel', from: [1, 2, 3] };
    assert.equal((await lookForLimits(root, { ask: async ({ check }) => { assert.equal(check({ limits: [limit] }), null); return { limits: [limit] }; } })).length, 1);
    assert.deepEqual(await lookForLimits(root, { ask: () => assert.fail('nothing new to look at') }), []);
    const q = await show('rule:no-jobs-that-need');
    assert.equal(q.what, 'You have said no to three jobs because of the travel. Stop showing such jobs?');
    await answerQuestion(q.id, { value: 'yes' }, root);
    assert.match(file('modes', '_profile.md'), /No jobs that need regular travel/);
    await takeBack(q.id, root);
    assert.doesNotMatch(file('modes', '_profile.md'), /regular travel/);
  });

  await t.test('a visa is asked for one country at a time', async () => {
    const abroad = { ...demo.jobs[0], view: 'best', city: 'London', cities: ['London'], place: 'London', read: { ...demo.jobs[0].read, workplace: 'office' } };
    const visas = () => openQuestions({ applications: [], jobs: [abroad] }, root).filter((q) => q.kind === 'visa');
    const [q] = visas();
    assert.match(q.what, /the UK/);
    questionsNow({ applications: [], jobs: [abroad] }, root, '2098-03-01');
    await answerQuestion(q.id, { value: 'need' }, root);
    assert.deepEqual([readProfile(root).location.needs_visa_in, visas()], [['United Kingdom'], []]);
    await takeBack(q.id, root);
    assert.equal(visas().length, 1);
  });

  await t.test('with an offer in hand I ask once whether the others should know, and write to each that waits for nothing else', async () => {
    const offer = others.find((a) => a.stage === 'offer');
    const q = await show(`sooner:${offer.n}`);
    assert.match(q.what, /^Shall I ask .* to answer faster\?$/);
    assert.match(q.why, /says that you have an offer.*never says who made it or what it pays/s);
    assert.equal(q.to.all.some(({ company }) => company === offer.company), false);
    const asked = (over) => openQuestions({ applications: others.map((a) => (a.n === offer.n ? a : { ...a, ...over(a) })), jobs: [] }, root).find(({ kind }) => kind === 'sooner')?.to;
    const [slow] = q.to.all;
    for (const over of [{ owes: true }, { wrote: true }, { test: { hours_left: -1 } }]) {
      const { all, everyone } = asked((a) => (a.n === slow.n ? over : {}));
      assert.equal([...all, ...everyone].some(({ n }) => n === slow.n), false, 'they wait for an answer themselves');
      assert.equal(asked(() => over), undefined, 'nobody is left to ask');
    }
    saveKit(slow.n, { no_show: { on: '2027-01-05', at: '2027-01-05T10:00:00Z' } }, root);
    assert.equal(asked((a) => (a.n === slow.n ? { off: true } : {})).everyone.some(({ n }) => n === slow.n), false, 'nobody came to that talk, so they are asked for a new day first');
    saveKit(slow.n, { no_show: undefined }, root);
    for (const { company } of q.to.all.filter(({ later }) => later)) assert.ok(q.done.yes.includes(company), 'who gets no note yet is said');
    await answerQuestion(q.id, { value: 'yes' }, root);
    const { applications } = await now();
    for (const { n, company, later } of q.to.all) {
      assert.deepEqual(applications.find((a) => a.n === n).in_hand, { company: offer.company, by: offer.answer_by });
      assert.equal(listWork(root).some((item) => item.subject === n && item.input?.purpose === 'sooner'), !later, company);
    }
    const [first] = q.to.all.filter(({ n, later }) => !later && !applications.find((a) => a.n === n).test); // a test with its last hours running comes before the note
    assert.equal(applications.find((a) => a.n === first.n).next, 'Ask them to answer faster');
    assert.equal(openQuestions({ applications: applications.map((a) => (a.n === offer.n ? { ...a, status: 'Discarded' } : a)), jobs: [] }, root).some((other) => other.kind === 'sooner'), false, 'and only while there is an offer');
    await takeBack(q.id, root);
    assert.equal((await now()).applications.find((a) => a.n === first.n).in_hand, null);
    // Only those that have talked to them are in the question. The others can be chosen.
    assert.ok(q.to.all.every(({ n }) => !/^applied$/i.test(applications.find((a) => a.n === n).status)));
    const { pick } = q.choices.find(({ value }) => value === 'some').words;
    const quiet = pick.find(({ on }) => !on).name;
    assert.ok(q.to.everyone.some(({ company }) => company === quiet) && !q.what.includes(quiet));
    await answerQuestion(q.id, { value: 'some', words: quiet }, root);
    const told = async () => (await now()).applications.filter((a) => a.in_hand && a.n !== offer.n).map((a) => a.company);
    assert.deepEqual([...new Set(await told())], [quiet]);
    await takeBack(q.id, root);
    assert.deepEqual(await told(), []);
  });

  await t.test('after signing I ask for the days no paper says, one after the other', async () => {
    const signed = { ...others.find((a) => a.stage === 'offer'), status: 'Hired' };
    const asked = () => openQuestions({ applications: [signed], jobs: [] }, root).filter((q) => q.kind === 'settle' || q.id === 'fact:notice-period');
    const answer = async (q, given) => { questionsNow({ applications: [signed], jobs: [] }, root); await answerQuestion(q.id, given, root); };
    const start = asked().find((q) => q.id.endsWith('start_on'));
    assert.match(start.what, /^When do you start at Brindle\?$/);
    const inDays = (days) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA');
    await answer(start, { value: 'typed', words: inDays(5) });
    assert.deepEqual(asked().filter((q) => q.kind === 'settle').map((q) => q.id.split('-').at(-1)), ['resigned_on'], 'the notice is longer than that, and they may have resigned already');
    saveKit(signed.n, { settle: { start_on: inDays(readProfile(root).cover_letter.notice_period_days + 1) } }, root);
    const resigned = asked().find((q) => q.id.endsWith('resigned_on'));
    assert.match(resigned.what, /^Have you resigned from Kitebird Labs\?$/, 'today is the last day that leaves time for the notice');
    await answer(resigned, { value: 'today' });
    const last = asked().find((q) => q.id.endsWith('last_day'));
    await answer(last, { value: 'yes' });
    assert.deepEqual([loadKit(signed.n, root).settle.last_day, asked().filter((q) => q.kind === 'settle')], [last.to.day, []]);
    await takeBack(last.id, root);
    assert.equal(loadKit(signed.n, root).settle.last_day, null);
    const profile = path.join(root, 'config', 'profile.yml');
    const before = readFileSync(profile, 'utf8');
    const askedWith = (days) => { writeFileSync(profile, before.replace(/notice_period_days:.*/, `notice_period_days: ${days}`)); return asked().some((q) => q.kind === 'fact'); };
    assert.deepEqual([askedWith(''), askedWith(0)], [true, false], 'no notice at all is an answer');
    writeFileSync(profile, before);
  });

  await t.test('they resigned, and then the job was taken back: I ask if they still leave, and forms, Today and the CV go by it', async () => {
    const offer = others.find((a) => a.stage === 'offer');
    const lost = { ...offer, status: 'Rejected', stage: 'closed', next: 'They said no', due: null, message: null, yours: false, wrote: false, offer: null };
    const inDays = (days) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA');
    const [profile, cv, approved] = [path.join(root, 'config', 'profile.yml'), path.join(root, 'cv.md'), path.join(root, 'data', 'cv-approved.json')];
    const before = [profile, cv, approved].map((file) => readFileSync(file, 'utf8'));
    const asked = () => openQuestions({ applications: [lost], jobs: [] }, root).find((q) => q.kind === 'settle');
    const answer = async (given) => { const q = asked(); questionsNow({ applications: [lost], jobs: [] }, root); await answerQuestion(q.id, given, root); return q.id; };
    const { settle } = loadKit(lost.n, root);
    saveKit(lost.n, { settle: { start_on: inDays(40) } }, root);
    assert.equal(asked(), undefined, 'they never resigned');
    saveKit(lost.n, { settle: { start_on: inDays(40), resigned_on: inDays(-3) } }, root);
    const { off, stage, letters, papers } = leavesAnyway(lost, root);
    assert.deepEqual([off, stage, letters, papers.some(({ when }) => when === 'old'), papers.some(({ when }) => when === 'new'), leavesAnyway({ ...lost, status: 'Hired' }, root)], [true, 'notice', [], true, false, null], 'the page of the job keeps what is for leaving, and nothing for a start there');
    assert.match(asked().why, /^You resigned on .+ for the job at Brindle, and that one is off\. By your notice your last day is /);
    saveKit(lost.n, { settle: { start_on: inDays(-50), resigned_on: inDays(-90) } }, root);
    assert.deepEqual([asked().what, asked().why.replace(/ on .+, and/, ', and').replace(/was .+/, 'was then.')], ['Your CV says that you still work at Kitebird Labs. When was your last day there?', 'You resigned, and by your notice it was then.'], 'nobody is still leaving once that day has gone');
    saveKit(lost.n, { settle: { start_on: inDays(40), resigned_on: inDays(-3) } }, root);
    const id = await answer({ value: '', words: inDays(9) });
    const { notice_period_days: days, start_from: from } = readProfile(root).cover_letter;
    assert.ok(!days && /^(?:From )?\d{1,2} \p{L}+ 20\d\d$/u.test(from), `${days} ${from}`);
    const { next, waiting } = screenNow({ applications: [lost], jobs: [] }, root);
    assert.match([next, ...waiting].map((step) => `${step.title} ${step.why}`).join('\n'), /Your last day at Kitebird Labs is .+\. See to these before you go\. Relieving letter and experience letter\./);
    await takeBack(id, root);
    assert.deepEqual([loadKit(lost.n, root).settle.last_day, readProfile(root).cover_letter.notice_period_days], [null, 30]);
    await answer({ value: 'stay' });
    assert.deepEqual([loadKit(lost.n, root).settle.resigned_on, asked()], [null, undefined]);
    await takeBack(id, root);
    saveSettle(lost.n, { last_day: inDays(-1) }, root);
    await answer({ value: 'yes' });
    assert.deepEqual([readProfile(root).cover_letter.notice_period_days, asked()], [0, undefined], 'they have left, and their CV says so');
    [profile, cv, approved].forEach((file, i) => writeFileSync(file, before[i]));
    saveKit(lost.n, { settle }, root);
  });

  await t.test('what the first meeting left open comes days later: the morning switch, and why they would move', { skip: process.platform !== 'darwin' }, async (t) => {
    // A home of its own, and a launchctl that does nothing: the morning run of this Mac is never touched.
    const home = path.join(root, 'home');
    const was = [process.env.HOME, process.env.PATH];
    t.after(() => { [process.env.HOME, process.env.PATH] = was; rmSync(path.join(root, 'data', 'first-meeting.json')); });
    for (const dir of ['bin', 'Library/LaunchAgents']) mkdirSync(path.join(home, dir), { recursive: true });
    writeFileSync(path.join(home, 'bin', 'launchctl'), '#!/bin/sh\n', { mode: 0o755 });
    [process.env.HOME, process.env.PATH] = [home, path.join(home, 'bin')];
    const met = (days) => writeFileSync(path.join(root, 'data', 'first-meeting.json'), JSON.stringify({ done: new Date(Date.now() - days * 86_400_000).toISOString(), intro: { questions: [{ kind: 'leaving', ask: 'What would make you move?', options: ['More ownership'] }, { kind: 'gap', ask: 'What happened in 2023?', options: [] }, { kind: 'proof', ask: 'How much faster?', options: [] }] } }));
    const mine = async () => (await open()).filter((q) => /^(morning|why)$/.test(q.kind)).map((q) => q.id);
    assert.deepEqual(await mine(), ['why:leaving'], 'whoever has a job is asked why they leave, also without a meeting, and the morning run waits for one');
    met(0);
    assert.deepEqual(await mine(), ['morning'], 'at once, so that the second day has new jobs; why they would move can wait');
    met(4);
    assert.ok((await mine()).includes('morning'));
    const urgent = (stage) => openQuestions({ applications: stage ? [{ ...ready, stage }] : [], jobs: [] }, root).find((q) => q.id === 'morning').now;
    assert.deepEqual([urgent(null), urgent('ready'), urgent('applied')], [false, false, true], 'the first one they send brings it at once, beside the question of that day');

    await show('morning');
    await answerQuestion('morning', { value: 'yes' }, root);
    assert.equal(schedule(root).installed, true, 'the switch in Settings is on');
    assert.ok(!(await mine()).includes('morning'));
    await takeBack('morning', root);
    assert.equal(schedule(root).installed, false);
    await answerQuestion('morning', { value: 'no' }, root);
    assert.equal(schedule(root).installed, false);



    assert.deepEqual(await mine(), ['morning', 'why:what-would-make-you-move', 'why:what-happened-in-2023']);
    const before = profileSections(['Your Exit Narrative'], root).trim();
    await show('why:what-happened');
    await answerQuestion('why:what-happened-in-2023', { value: '', words: 'I travelled' }, root);
    assert.match(profileSections(['Your Exit Narrative'], root), /Never invent a reason for leaving\.\nAsked "What happened in 2023\?".*"I travelled"/);
    await takeBack('why:what-happened-in-2023', root);
    const gap = openQuestions({ applications: [], jobs: [] }, root).find((q) => q.id === 'why:what-happened-in-2023');
    assert.equal(gap.choices.at(-1).say, 'Leave it out');
    assert.match(gap.done.other, /It is not on your CV/);
    await answerQuestion('why:what-happened-in-2023', { value: 'Leave it out' }, root);
    assert.match(profileSections(['Your Exit Narrative'], root), /"Leave it out" Never bring it up/);
    await show('why:what-would');
    await answerQuestion('why:what-would-make-you-move', { value: '', words: 'I want to own a product' }, root);
    assert.match(profileSections(['Your Exit Narrative'], root), /Asked "What would make you move\?" Said by them on [\d-]+: "I want to own a product"/);
    assert.equal(readProfile(root).narrative.exit_story, 'I want to own a product');
    assert.deepEqual(await mine(), ['morning', 'why:what-happened-in-2023'], 'the other keeps its name, so it is not asked again');
    await takeBack('why:what-would-make-you-move', root);
    const profile = path.join(root, 'config', 'profile.yml');
    const employed = readFileSync(profile, 'utf8');
    writeFileSync(profile, employed.replace(/notice_period_days:.*/, 'notice_period_days: 0'));
    const left = openQuestions({ applications: [], jobs: [] }, root).find((q) => q.id === 'why:what-would-make-you-move');
    assert.deepEqual([left.what, left.choices.at(0).say, left.choices.at(-1).say], ['What should I say when an employer asks why you are looking for a job?', 'My job was cut', 'Leave it out'], 'someone who has left is not asked what would make them leave');
    await show('why:what-would');
    await answerQuestion('why:what-would-make-you-move', { value: 'Leave it out' }, root);
    assert.match(profileSections(['Your Exit Narrative'], root), /"Leave it out" Never bring it up/);
    assert.ok(!readProfile(root).narrative.exit_story);
    await takeBack('why:what-would-make-you-move', root);
    writeFileSync(profile, employed);
    await takeBack('why:what-happened-in-2023', root);
    assert.equal(profileSections(['Your Exit Narrative'], root).trim(), before);
    assert.ok(!readProfile(root).narrative.exit_story);
  });

  await t.test('why they leave is asked of whoever has a job and never said it, and stands in one more part of their notes', async (t) => {
    const met = path.join(root, 'data', 'first-meeting.json');
    t.after(() => rmSync(met, { force: true }));
    writeFileSync(met, JSON.stringify({ done: new Date(Date.now() - 4 * 86_400_000).toISOString(), intro: {} }));
    const { 'why:leaving': _, ...state } = JSON.parse(file('data', 'questions.json')); // it had its week in the tests before this one
    writeFileSync(path.join(root, 'data', 'questions.json'), JSON.stringify(state));
    const before = file('modes', '_profile.md');
    const q = await show('why:leaving');
    assert.match(q.what, /^What should your next job have that the one at .+ does not\?$/);
    assert.equal(q.choices.length, 4);
    await assert.rejects(answerQuestion(q.id, { value: '', words: 'I earn 26 and they pay 40 elsewhere' }, root), /Say it without the figure/);
    await answerQuestion(q.id, { value: '', words: 'A product I can own. I earn 26 now.' }, root);
    assert.match(profileSections(['Your Exit Narrative'], root), /Said by them on [\d-]+: "A product I can own\."/);
    assert.equal(readProfile(root).narrative.exit_story, 'A product I can own.');
    await takeBack(q.id, root);
    assert.equal(file('modes', '_profile.md').trim(), before.trim());
    writeFileSync(met, JSON.stringify({ done: new Date().toISOString(), intro: {} }));
    assert.ok(!(await open()).some(({ kind }) => kind === 'why'), 'not on the day we met');
  });

  await t.test('after two weeks I ask once how the search has gone, and whoever reads jobs hears it, without a pay', async (t) => {
    const met = path.join(root, 'data', 'first-meeting.json');
    t.after(() => rmSync(met, { force: true }));
    const days = (n) => writeFileSync(met, JSON.stringify({ done: new Date(Date.now() - n * 86_400_000).toISOString(), intro: {} }));
    const mine = async () => (await open()).filter(({ kind }) => kind === 'lately').length;
    days(13);
    assert.equal(await mine(), 0);
    days(14);
    assert.equal(await mine(), 1);
    const before = file('modes', '_profile.md');
    await show('lately');
    await assert.rejects(answerQuestion('lately', { value: '', words: 'I would go down to 38.' }, root), /stays out of my notes/);
    await answerQuestion('lately', { value: '', words: 'Slow. I would take the search job at a small team. For that I would go down to ₹38 lakh.' }, root);
    const heard = profileSections(['Your Natural Level & Company-Stage Calibration'], root);
    assert.match(heard, /in their words on [\d-]+: "Slow\. I would take the search job at a small team\."/);
    assert.doesNotMatch(heard, /38 lakh/);
    await takeBack('lately', root);
    assert.equal(file('modes', '_profile.md').trim(), before.trim());
  });

  await t.test('which of two close jobs at one company goes first is theirs, and a clear winner is mine', async () => {
    const other = { ...ready, n: others[0].n, title: 'Another job', score: ready.score - 0.1, after: { n: ready.n } };
    const ask = (list) => openQuestions({ applications: list, jobs: [] }, root).find((q) => q.kind === 'which');
    assert.equal(ask([ready, { ...other, score: ready.score - 0.5 }]), undefined);
    const q = ask([ready, other]);
    assert.deepEqual([q.choices.map((c) => c.say), q.choices[0].best], [[ready.title, 'Another job'], true]);
    questionsNow({ applications: [ready, other], jobs: [] }, root, '2098-02-01'); // one new question a day
    await answerQuestion(q.id, { value: other.n }, root);
    assert.deepEqual([loadKit(other.n, root).first, loadKit(ready.n, root).first], [true, undefined]);
    await takeBack(q.id, root);
    assert.equal(loadKit(other.n, root).first, undefined);
  });

  await t.test('the day of an interview only they were told', async () => {
    const meets = others.find((a) => a.interview_on);
    saveKit(meets.n, { interview_on: null, interview: null }, root);
    const q = await show(`when:${meets.n}`);
    await assert.rejects(answerQuestion(q.id, { value: 'typed', words: 'Tuesday' }, root), /Give the day/);
    await answerQuestion(q.id, { value: 'typed', words: '2099-01-05' }, root);
    assert.equal(loadKit(meets.n, root).interview_on, '2099-01-05');
    await takeBack(q.id, root);
    assert.equal(loadKit(meets.n, root).interview_on, null);
    const at = new Date().toISOString();
    const { replies: before } = loadKit(meets.n, root);
    saveKit(meets.n, { replies: [{ at, kept: at, kind: 'interview', interview: { none: true, times: [] } }, ...(before ?? [])] }, root);
    assert.ok(!(await open()).some(({ id }) => id === `when:${meets.n}`), 'they asked for other times, so there is no day yet');
    saveKit(meets.n, { replies: before }, root);
    saveKit(meets.n, ({ replies }) => ({ replies: [{ at, kept: at, kind: 'interview', interview: { off: true } }, ...(replies ?? [])] }), root);
    assert.ok(!(await open()).some(({ id }) => id === `when:${meets.n}`), 'one they took off has no day to ask for');
    const invited = { at, kept: at, kind: 'interview', interview: { on: null, times: [] } };
    saveKit(meets.n, { replies: [invited, invited] }, root);
    assert.ok((await open()).some(({ id }) => id === `when:${meets.n}-2`), 'the day of the first round answers nothing about the second');
  });
});

test('lines that do not say what they did are one question, and each answer changes its own line', async (t) => {
  const own = mkdtempSync(path.join(tmpdir(), 'unsaid-'));
  t.after(() => rmSync(own, { recursive: true, force: true }));
  mkdirSync(path.join(own, 'data'));
  const cv = '# CV -- Ira Sample\n\n## Work Experience\n\n### Old Mill -- Pune\n\n**Engineer**\n2018 - 2020\n\n- Websites for hotels and an insurance broker\n\n### Mock Metals -- Pune\n\n**ML Engineer**\n2021 - Present\n\n- REST API for the presses, used in 3 plants\n- Intake of the scan events over Kafka\n- Led the audit for the line\n';
  writeFileSync(path.join(own, 'cv.md'), cv);
  const ask = (day) => questionsNow({ applications: [], jobs: [] }, own, day).waiting.filter(({ kind }) => kind === 'unsaid');
  const [q, ...more] = ask('2026-01-01');
  assert.deepEqual([more, q.what, q.lines.map(({ quote }) => quote.split(' ')[0])], [[], 'These 3 lines do not say what you did.', ['REST', 'Intake', 'Websites']], 'the newest job first');
  assert.equal(readFileSync(path.join(own, 'cv.md'), 'utf8'), cv, 'asking changes nothing');
  const [api, intake, sites] = q.lines;
  await answerQuestion(api.id, { value: 'ran' }, own);
  await answerQuestion(intake.id, { value: 'leave' }, own);
  await answerQuestion(sites.id, { value: '', words: 'Made four hotel websites' }, own);
  assert.equal(readFileSync(path.join(own, 'cv.md'), 'utf8'), cv.replace('- REST API for', '- Maintained a REST API for').replace('Websites for hotels and an insurance broker', 'Made four hotel websites'));
  assert.deepEqual(ask('2026-01-02'), [], 'asked once');
  await takeBack(sites.id, own);
  await takeBack(api.id, own);
  assert.equal(readFileSync(path.join(own, 'cv.md'), 'utf8'), cv);
});

test('a line is only asked about when it names a thing and nothing in it says what they did', () => {
  const asked = (line) => unsaid(`## Work Experience\n\n### Mock Metals\n\n**Engineer**\n2020 - 2022\n\n- ${line}\n`)[0]?.ways[0].line.slice(2) ?? null;
  for (const [line, built] of [
    ['REST APIs that the shops use to ask for a price', 'Built REST APIs that the shops use to ask for a price'], ['API gateway for 12 services with rate limits', 'Built an API gateway for 12 services with rate limits'],
    ['Small command line tool in Go to replay events, still in use when I left', 'Built a small command line tool in Go to replay events, still in use when I left'], ['Intake of the scan events over Kafka: consumers in Kotlin', 'Built the intake of the scan events over Kafka: consumers in Kotlin'],
    ['Websites and booking forms for hotels in Java', 'Built websites and booking forms for hotels in Java'], ['Android app for field engineers, offline first', 'Built an Android app for field engineers, offline first'],
  ]) assert.equal(asked(line), built);
  for (const line of [
    'Docker, Kubernetes (as a user, not admin), GitLab CI, Grafana', 'Java, Spring Boot, REST APIs for banking clients', 'Member of the hiring panel, around 120 interviews', 'Responsible for the backend of the web app', 'On call every fifth week, wrote the runbooks for the service',
    'Overnight reports: from about 5 hours to 40 minutes', 'Latency of the API from 400 ms to 80 ms', 'Design system for internal apps used by 5 teams', 'Automated pipeline for 12 services', 'Split the order service from one monolith into 5 services', 'Website for a hotel, built with PHP', 'Tech lead for the ledger platform of the bank',
    'Written SQL queries for backend data validation', 'Drawn screens for the booking app of a hotel',
    'Webservices in Java für Banken und Versicherungen', 'Outil en ligne de commande pour rejouer les messages', 'API REST para el portal de clientes de la tienda',
  ]) assert.equal(asked(line), null, line);
});

test('every question says why, what I do without an answer, and ends in a button or a box', async () => {
  for (const q of await open()) {
    assert.ok(q.what && q.why && q.otherwise && (q.choices.length || q.words), q.id);
    assert.doesNotMatch(`${q.what} ${q.why} ${q.otherwise}`, /undefined|null|—|!/, q.id);
  }
});

test('a new leader at a company they want is said once, with the open job there or else the job to propose, and a no holds', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'questions-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const put = (name, text) => writeWhole(path.join(folder, name), typeof text === 'string' ? text : JSON.stringify(text));
  const day = (days) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA');
  const lead = (company, name, days, more) => put(`data/research/${company.toLowerCase()}.json`, { company, at: `${day(-1)}T09:00:00Z`, new_there: [{ fact: 'They have an office in Pune now.', when: day(-2), kind: 'growth', who: null }, { fact: `${name} leads data.`, when: day(days), kind: 'leader', who: { name, role: 'Head of Data' }, ...more }] });
  put('data/companies.json', [{ name: 'Fernbank', fit: 5 }, { name: 'Mosslight', fit: 4 }, { name: 'Halden', fit: 3 }, { name: 'Orrery', fit: 5 }]);
  lead('Fernbank', 'Tessa Orme', -20);
  lead('Mosslight', 'Ravi Lund', -59);
  lead('Halden', 'Noor Vale', -20); // no company they want
  lead('Orrery', 'Ines Falk', -61); // no longer new
  const job = { id: 'a1', ids: ['a1'], company: 'Fernbank', title: 'Data Engineer', view: 'best', tracked: null, score: 4.4, read: null, known: [], trust: { verdict: 'verified' } };
  const asks = (now = {}) => openQuestions({ applications: [], jobs: [job], ...now }, folder).filter(({ kind }) => kind === 'leader').map(({ company, what, choices: [first] }) => { assert.ok(first.told, 'going there is the answer'); return [company, what, first.say, first.href]; });
  const said = (iso) => new Date(`${iso}T00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
  const [fernbank, mosslight] = [['Fernbank', `Tessa Orme has been Head of Data at Fernbank since ${said(day(-20))}. Shall we look at the job they have open?`, 'See the job', '/jobs?job=a1'], ['Mosslight', `Ravi Lund has been Head of Data at Mosslight since ${said(day(-59))}. Shall we propose a job to them?`, 'Propose a job', '/companies?company=Mosslight']];
  assert.deepEqual(asks(), [fernbank, mosslight]);
  assert.deepEqual(asks({ applications: [{ n: '1', company: 'Fernbank', stage: 'applied' }] }), [mosslight], 'they are in touch there already');
  assert.deepEqual(asks({ applications: [{ n: '1', company: 'Sol', stage: 'offer' }] }), [], 'an offer comes first');
  put('data/pitches/mosslight.json', { conviction: 4.5 });
  assert.equal(asks()[1][2], 'Read the proposal');
  put('data/pitches/mosslight.json', { conviction: 2 });
  assert.deepEqual(asks(), [fernbank], 'a proposal that I would not send is no next step');
  const waits = (days) => questionsNow({ applications: [], jobs: [job] }, folder, day(days)).waiting.filter(({ kind }) => kind === 'leader').map(({ company }) => company);
  let on = 0;
  while (!waits(on).length) assert.ok((on += 1) < 20);
  await answerQuestion('leader:fernbank', { value: 'no' }, folder);
  assert.deepEqual([waits(on), waits(on + 8)], [[], []]);
  assert.deepEqual(told(folder).answers.filter(({ kind }) => kind === 'leader'), [], 'and it is no fact about them');
});

test('after five quiet days I ask once whether to look wider, with what I counted, and an answer can be taken back', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'wider-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const put = (name, text) => { mkdirSync(path.dirname(path.join(folder, name)), { recursive: true }); writeFileSync(path.join(folder, name), text); };
  const portals = () => readFileSync(path.join(folder, 'portals.yml'), 'utf8');
  const [ago, day] = [(days) => new Date(Date.now() - days * 86_400_000).toISOString(), (days) => localToday(new Date(Date.now() - days * 86_400_000))];
  const before = 'title_filter:\n  positive:\n    - Backend\n  negative:\n    - Manager\nlocation_filter:\n  allow:\n    - Bengaluru\ntracked_companies:\n  - name: Mine\n    careers_url: https://jobs.lever.co/mine\n    enabled: true\n';
  put('portals.yml', before);
  put('config/profile.yml', 'location:\n  country: India\n  city: Bengaluru\n');
  put('data/first-meeting.json', JSON.stringify({ done: ago(9) }));
  put('data/morning.json', JSON.stringify({ at: ago(0), looked_at: ago(0) }));
  const row = (title, company, place = 'Bengaluru, India', when = day(2)) => ['https://x.example', when, 'x', title, company, 'skipped_title', place].join('\t');
  put('data/scan-history.tsv', ['url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation', row('Software Engineer', 'A'), row('Software Engineer', 'A'), row('Senior Software Engineer', 'B'), row('Software Engineer II', 'C'), row('Software Engineer Manager', 'D'), row('Software Engineer', 'E', 'Berlin'), row('Software Engineer', 'F', 'Bengaluru', day(30))].join('\n'));
  const weak = { id: 'w', ids: ['w'], company: 'Weak Co', title: 'Backend Engineer', view: 'weak', score: 3.2, foundAt: ago(1), read: null };
  const ask = (jobs = [weak]) => openQuestions({ applications: [], jobs }, folder).find((q) => q.kind === 'wider');
  const q = ask();
  assert.match(q.why, /no new job with 4\.0 or more for five days\. In the last two weeks I skipped 3 posts in your places for “Software Engineer”.* I also know 40 more companies/);
  assert.equal(ask([weak, { ...weak, id: 'b', view: 'best', score: 4.3, foundAt: ago(2) }]), undefined, 'a good job two days ago is no quiet spell');
  put('data/morning.json', JSON.stringify({ at: ago(4), looked_at: ago(4) }));
  assert.equal(ask(), undefined, 'nothing found means nothing when I have not looked');
  put('data/morning.json', JSON.stringify({ at: ago(0), looked_at: ago(0) }));

  for (let days = 0; !questionsNow({ applications: [], jobs: [weak] }, folder, day(-days)).waiting.some(({ id }) => id === 'wider'); days += 1) assert.ok(days < 60);
  await answerQuestion('wider', { value: 'companies' }, folder);
  assert.equal(new Set(portals().match(/(?<=^ {2}- name: ).+/gm)).size, 41);
  await takeBack('wider', folder);
  assert.equal(portals(), before);
  await answerQuestion('wider', { value: 'title' }, folder);
  assert.match(portals(), /positive:\n +- "Backend"\n +- "Software Engineer"\n/);
  await answerQuestion('wider', { value: 'no' }, folder);
  assert.doesNotMatch(portals(), /Software Engineer/);
});

test('someone who set up with version 1.8 is asked once about all the newer names for their work, and a yes adds only those', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'names-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const put = (name, text) => { mkdirSync(path.dirname(path.join(folder, name)), { recursive: true }); writeFileSync(path.join(folder, name), text); };
  const portals = () => readFileSync(path.join(folder, 'portals.yml'), 'utf8');
  const day = (days) => localToday(new Date(Date.now() - days * 86_400_000));
  // They took "Software Developer" out themselves, and "SRE" is theirs.
  const before = '# my list\ntitle_filter:\n  positive:\n    # what I do\n    - "Backend"\n    - "Software Engineer"\n    - "SRE"\n  negative:\n    - "Manager"\nlocation_filter:\n  allow:\n    - "India"\nadded_by_hand:\n  titles:\n    - "SRE"\n';
  put('portals.yml', before);
  put('cv.md', '# Asha Rao\n\n- Python services for a made-up bank');
  put('config/profile.yml', 'candidate:\n  years_of_experience: 6\nlocation:\n  country: India\n');
  put('data/first-meeting.json', JSON.stringify({ done: new Date(Date.now() - 9 * 86_400_000).toISOString() }));
  const ask = () => openQuestions({ applications: [], jobs: [] }, folder).find((q) => q.kind === 'names');
  const onToday = (days) => questionsNow({ applications: [], jobs: [] }, folder, day(days)).waiting.some(({ id }) => id === 'names');
  const titles = () => loadYaml(portals()).title_filter.positive;

  const q = ask();
  assert.equal(q.what, 'I know more names for your kind of work now, such as “Software Architect” and “Python”. Shall I look for those too?');
  const waitForIt = () => { for (let days = 0; !onToday(-days); days += 1) assert.ok(days < 60); };
  waitForIt();
  await answerQuestion('names', { value: 'yes' }, folder);
  assert.deepEqual(titles().slice(0, 3), ['Backend', 'Software Engineer', 'SRE']);
  assert.ok(['SWE', 'Staff Engineer', 'Python'].every((name) => titles().includes(name)));
  assert.ok(!titles().includes('Software Developer'), 'a name from before that they do not have may be one they took out');
  assert.deepEqual(['Senior Engineer', 'Senior Engineer - Piping'].map(buildTitleFilter(loadYaml(portals()).title_filter)), [true, false]);
  assert.match(portals(), /^# my list\n[\s\S]*# what I do\n[\s\S]*added_by_hand:\n {2}titles:\n {4}- "SRE"\n$/);
  assert.equal(ask(), undefined);

  await takeBack('names', folder);
  assert.equal(portals(), before);
  await answerQuestion('names', { value: 'no' }, folder);
  assert.equal(portals(), before);
  assert.equal(onToday(-60), false, 'a no is for good');

  rmSync(path.join(folder, 'data', 'questions.json'));
  put('data/first-meeting.json', JSON.stringify({ done: new Date(Date.now() - 9 * 86_400_000).toISOString(), names: true }));
  assert.equal(ask(), undefined, 'a set-up of today has them all, so one that is missing they took out');

  // With two years, a junior job is theirs too, and version 1.8 skipped it.
  const skips = before.replace('- "Manager"', '- "Manager"\n    - "Junior"');
  put('portals.yml', skips);
  put('config/profile.yml', 'candidate:\n  years_of_experience: 2\nlocation:\n  country: India\n');
  put('data/first-meeting.json', JSON.stringify({ done: new Date(Date.now() - 9 * 86_400_000).toISOString() }));
  waitForIt();
  await answerQuestion('names', { value: 'yes' }, folder);
  assert.ok(buildTitleFilter(loadYaml(portals()).title_filter)('Junior Backend Engineer'));
  await takeBack('names', folder);
  assert.equal(portals(), skips);
});

test('after twenty applications without a call I propose one change, from their own files, once for each stretch of silence', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'silence-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const put = (name, text) => { mkdirSync(path.dirname(path.join(folder, name)), { recursive: true }); writeFileSync(path.join(folder, name), typeof text === 'string' ? text : JSON.stringify(text)); };
  const own = (name) => readFileSync(path.join(folder, name), 'utf8');
  const day = (days) => localToday(new Date(Date.now() - days * 86_400_000));
  /** Applications by status and by how many days ago they went out, newest last. */
  const track = (rows) => put('data/applications.md', `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n${rows.map(([status, days], i) => `| ${i + 1} | ${day(days)} | Demo ${i + 1} | Engineer | 4.5/5 | ${status} | ❌ | [${String(i + 1).padStart(3, '0')}](../reports/${i + 1}.md) | |`).join('\n')}\n`);
  const some = (n, status, days) => Array.from({ length: n }, () => [status, days]);
  const ask = (more = {}) => openQuestions({ applications: loadApplications(folder, { jobs: [] }).map((a) => ({ ...a, ...more[a.n] })), jobs: [] }, folder).find((q) => q.kind === 'silence');
  const page = (days) => questionsNow({ applications: loadApplications(folder, { jobs: [] }), jobs: [] }, folder, day(days)).waiting.find((q) => q.id.startsWith('silence'));

  track([...some(15, 'Applied', 40), ...some(4, 'Rejected', 20), ...some(9, 'Applied', 5)]);
  assert.equal(ask(), undefined, 'nineteen is too few, and one sent this week has not been silent yet');
  track([...some(14, 'Applied', 40), ...some(4, 'Rejected', 20), ...some(2, 'Interview', 20)]);
  assert.equal(ask(), undefined, 'two of twenty talked to them');
  track([...some(30, 'Interview', 90), ...some(16, 'Applied', 40), ...some(4, 'Rejected', 20)]);
  assert.match(ask().why, /^None of your last 20 applications led to a call or a test so far\. That happens to many people\. I know of no note from you to a person for any of them\./, 'what went well before says nothing about now');
  assert.equal(ask({ 1: { interview_on: day(-1) } }), undefined, 'not the day before an interview');
  assert.equal(ask({ 1: { interview_on: day(0) } }), undefined, 'and not on its day');
  assert.equal(ask({ 1: { status: 'Offer', stage: 'offer' } }), undefined, 'not beside an open offer');
  const saidNo = (days) => put('data/status-log.tsv', `50\t${day(days)}\tApplied\tRejected\tset-status\t\n`);
  saidNo(1);
  assert.equal(ask(), undefined, 'not while a no is new');
  saidNo(2);
  assert.ok(ask());
  put('data/status-log.tsv', '');
  put('data/applications.md', own('data/applications.md').replace('Interview', 'Hired'));
  assert.equal(ask(), undefined, 'not once they have signed');

  track([...some(20, 'Applied', 40), ['Evaluated', 1]]);
  saveKit(21, { cv: { pdf: 'x.pdf' }, letter: { body: 'x' }, people: { at: null, found: [{ name: 'Noor Demo', title: 'Lead' }] } }, folder);
  const first = () => loadApplications(folder, { jobs: [] }).find((a) => a.n === '21').write_first;
  assert.equal(page(0).id, 'silence:1');
  assert.equal(first(), null);
  await answerQuestion('silence:1', { value: 'yes' }, folder);
  assert.deepEqual(first(), { name: 'Noor Demo', say: 'Write to Noor first', written: false }, 'the one that is ready names who to write to first');
  put('data/companies.json', [{ name: 'Demo 21', client: true }]);
  assert.equal(first(), null, 'at a client of their employer a note can reach their manager');
  put('data/companies.json', []);
  keepAsk(idOf('Imran Demo', 'Demo 21', folder), { name: 'Imran Demo', company: 'Demo 21', sent: day(9) }, folder);
  assert.equal(first(), null, 'and nobody once someone there has had a note');
  put('data/referrals.json', {});
  assert.equal(ask(), undefined, 'one answer holds for the whole stretch');
  await takeBack('silence:1', folder);
  assert.deepEqual([first(), ask().id], [null, 'silence:1']);

  // Another title comes first when their own search passes over it, unless they were asked about it already.
  put('portals.yml', 'title_filter:\n  positive:\n    - Backend\nlocation_filter:\n  allow:\n    - Bengaluru\n');
  put('data/scan-history.tsv', ['url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation', ...['A', 'B', 'C'].map((company) => ['https://x.example', day(2), 'x', 'Software Engineer', company, 'skipped_title', 'Bengaluru'].join('\t'))].join('\n'));
  assert.equal(page(0).what, 'Shall I also look for “Software Engineer”?');
  await answerQuestion('silence:1', { value: 'yes' }, folder);
  assert.match(own('portals.yml'), /Software Engineer/);
  await takeBack('silence:1', folder);
  assert.doesNotMatch(own('portals.yml'), /Software Engineer/);
  put('data/questions.json', { ...JSON.parse(own('data/questions.json')), wider: { shown: day(9), q: { id: 'wider', kind: 'wider', to: {} } } });
  assert.equal(ask().to.change, 'person');

  // The CVs that went out start with a line without a number, and have a better one below it.
  const [plain, strong] = ['Built the search for claims.', 'Cut wrong answers from 14% to 3% on 1,800 questions.'];
  put('output/cv.json', { experience: [{ role: 'Engineer', company: 'Old Demo', bullets: [plain, strong] }] });
  for (let n = 1; n <= 9; n += 1) saveKit(n, { cv: { json: 'output/cv.json' } }, folder);
  assert.equal(ask().to.change, 'person', 'nine of twenty is not most of them');
  saveKit(10, { cv: { json: 'output/cv.json' } }, folder);
  assert.deepEqual([page(0).quote, ask().why.includes('On ten of those CVs, the first line under your newest job has no number')], [strong, true]);
  await answerQuestion('silence:1', { value: 'yes' }, folder);
  assert.match(houseRules(folder), /the first line under the newest job is the one with the strongest result/);
  await takeBack('silence:1', folder);
  assert.doesNotMatch(houseRules(folder), /the first line under the newest job/);
  await answerQuestion('silence:1', { value: 'no' }, folder);
  assert.doesNotMatch(houseRules(folder), /the first line under the newest job/);

  // A no holds until as many more have gone the same way, and then I propose something else.
  const state = JSON.parse(own('data/questions.json'));
  put('data/questions.json', { 'silence:1': { ...state['silence:1'], shown: day(60) } });
  track([...some(20, 'Applied', 90), ...some(19, 'Applied', 40)]);
  assert.equal(ask(), undefined);
  track([...some(20, 'Applied', 90), ...some(20, 'Applied', 40)]);
  assert.deepEqual([ask().id, ask().to.change], ['silence:2', 'title']);
});

test('the talk about their work is offered while it would change something, and one "not now" holds for a good while', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'callback-ten-'));
  mkdirSync(path.join(folder, 'data'));
  const day = (from) => new Date(Date.now() + from * 86_400_000).toLocaleDateString('en-CA');
  const save = (name, value) => writeFileSync(path.join(folder, name), typeof value === 'string' ? value : JSON.stringify(value));
  const offered = () => openQuestions({ applications: [], jobs: [] }, folder).find(({ kind }) => kind === 'ten');
  const talk = (more) => ({ shown: day(0), q: { kind: 'talk', id: 'talk:who-used-it', what: 'Who used it?' }, turn: 1, round: 1, ...more });
  const line = '- Built the internal screens for the billing team of the company';
  save('cv.md', `# CV -- Mira\n\n## Work Experience\n\n### Northwind -- Pune\n\n**Engineer**\n2024 - Now\n\n${line}\n`);
  assert.deepEqual([offered().choices[0].href, offered().choices[1].say], ['/you/talk', 'Not now']);
  save('data/first-meeting.json', { done: new Date().toISOString() });
  assert.equal(offered(), undefined, 'not the moment they have finished the first meeting');
  save('data/first-meeting.json', { done: `${day(-4)}T10:00:00Z` });
  save('data/questions.json', { 'talk:who-used-it': talk({ passed: day(0) }) });
  assert.equal(offered(), undefined, 'they have been through it');
  save('data/questions.json', { a: talk({ answer: { value: 'typed', words: 'Three teams' } }), b: talk({ q: { kind: 'talk', id: 'b', what: 'How many screens?' }, turn: 2 }) });
  assert.match(offered().what, /finish our talk.* One question is left/);
  const onToday = (more) => choose([offered()], { a: { shown: day(0), turn: 1, q: { kind: 'result' } }, ...more }, day(1)).length;
  assert.deepEqual([onToday(), onToday({ c: { shown: day(0), q: { kind: 'result' } } })], [1, 0], 'the day after they stopped partway, and still never two of a kind in a week');
  const no = (days) => save('data/questions.json', { b: talk({}), 'ten:0': { q: { kind: 'ten', id: 'ten:0' }, answer: { value: 'no', at: `${day(-days)}T10:00:00Z` } } });
  no(59);
  assert.equal(offered(), undefined);
  no(61);
  assert.ok(offered());
  const asked = (more, input = {}) => openQuestions({ applications: more, jobs: [], ...input }, folder).some(({ kind }) => kind === 'ten');
  assert.deepEqual([0, 1, 2].map((days) => asked([{ interview_on: day(days) }])), [false, false, true], 'not on the day of an interview or the day before, when Today says to rest');
  assert.equal(asked([{ interview_on: day(1), status: 'Rejected' }]), true, 'one that is off holds nothing back');
  assert.equal(asked([], { held: true }), false, 'nor while I wait for Claude, because it could not begin');
});

test('a star is asked for on one day only, from the day after their first application, and either answer ends it', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'callback-star-'));
  mkdirSync(path.join(folder, 'data'));
  writeFileSync(path.join(folder, 'voice-dna.md'), 'Short sentences.'); // or how they write is asked first
  const day = (from) => new Date(Date.now() + from * 86_400_000).toLocaleDateString('en-CA');
  const sent = (days, stage = 'applied') => [{ n: '1', stage, applied: day(-days), company: 'Lumen Labs' }];
  const asked = (applications) => openQuestions({ applications, jobs: [] }, folder).find(({ kind }) => kind === 'star');
  const onToday = (days, on = day(0)) => questionsNow({ applications: sent(days), jobs: [] }, folder, on).waiting.some(({ id }) => id === 'star');
  assert.deepEqual([asked([]), asked(sent(3, 'ready')), asked(sent(0))], [undefined, undefined, undefined], 'not before they have applied, and not on that day');
  const q = asked(sent(1));
  assert.deepEqual([q.choices[0].href, q.choices[1].say, q.otherwise], ['https://github.com/getcallback/callback', 'No thanks', 'I do not ask again.']);
  for (const value of ['yes', 'no']) {
    assert.ok(onToday(1));
    await answerQuestion('star', { value }, folder);
    assert.equal(onToday(31, day(30)), false, `${value} ends it`);
    await takeBack('star', folder);
  }
  assert.equal(openQuestions({ applications: sent(1), jobs: [], quiet: true }, folder).some(({ kind }) => kind === 'star'), false, 'a day off stays a day off');
  assert.deepEqual([onToday(1), onToday(1), onToday(2, day(1)), onToday(9, day(8))], [true, true, false, false], 'left alone, it stays for that day and does not come back');
  rmSync(folder, { recursive: true, force: true });
});

test('a short answer from the first meeting changes only where it stands in quotes, and not every line with that word', async () => {
  const own = mkdtempSync(path.join(root, 'met-'));
  const lines = (words) => `# Notes\n\n| **Backend Engineer** | Services |\n\n- Remote, open to people living in India: score **5.0**.\n\nSaid by them on 2026-12-01: "${words}"\n`;
  mkdirSync(path.join(own, 'modes'));
  for (const name of ['_profile.md', '_brief.md']) writeFileSync(path.join(own, 'modes', name), lines('Remote'));
  keepMeeting([{ ask: 'Where do you want to work?', words: 'Remote' }], own);
  const notes = () => ['_profile.md', '_brief.md'].map((name) => readFileSync(path.join(own, 'modes', name), 'utf8'));
  const id = 'met:where-do-you-want-to-work';
  await answerQuestion(id, { value: '', words: 'Remote, or two days in Pune' }, own);
  assert.deepEqual(notes(), Array(2).fill(lines('Remote, or two days in Pune')));
  await takeBack(id, own);
  assert.deepEqual(notes(), Array(2).fill(lines('[taken back: Where do you want to work?]')));
});

test('a form that has not gone out says what the You page says now, and what they wrote to one employer stays', async () => {
  const own = mkdtempSync(path.join(root, 'follow-'));
  await makeDemo(own, { pdfs: false });
  const [n, sent] = ['Quillstack', 'Saltmarsh'].map((name) => loadApplications(own).find(({ company }) => company === name).n);
  const profile = path.join(own, 'config', 'profile.yml');
  const before = readFileSync(profile, 'utf8');
  const pay = readProfile(own).compensation.target_range;
  const answers = [
    { question: 'What is your expected salary?', answer: pay, needs_you: false },
    { question: 'What is your notice period?', answer: '30 days', needs_you: true, from_you: true },
    { question: 'Notice period (in days)', answer: '30', needs_you: false },
    { question: 'Desired compensation', answer: pay, needs_you: true, from_you: true },
    { question: 'Why us?', answer: 'I like maps.', needs_you: false },
  ];
  for (const one of [n, sent]) saveKit(one, { answers, cv: { pdf: 'output/x.pdf' } }, own); // with a CV it is ready
  writeFileSync(profile, setField(setField(before, 'compensation', 'target_range', '₹65 lakh fixed'), 'cover_letter', 'notice_period_days', 90));
  assert.deepEqual(formsFollow(before, own), [{ company: 'Quillstack', says: '₹65 lakh fixed' }], 'who changed it hears which form says it now, and nothing of the one that was sent');
  assert.deepEqual(formsFollow(readFileSync(profile, 'utf8'), own), [], 'nothing changed, so nothing is said');
  assert.deepEqual(loadKit(n, own).answers.map(({ answer }) => answer), ['₹65 lakh fixed', '90 days', '90', pay, 'I like maps.']);
  assert.deepEqual(loadKit(sent, own).answers, answers, 'what was sent stays as it was sent');
  // What I wrote is the same figure in other words, and they live in another city now.
  const written = [['Expected CTC', '₹65,00,000 a year'], ['Expected salary', 'About ₹40 lakh to start with'], ['Which city do you currently live in?', 'Bengaluru'], ['Why us?', 'I like the maps of Bengaluru.']];
  const now = readFileSync(profile, 'utf8');
  saveKit(n, { answers: written.map(([question, answer]) => ({ question, answer, needs_you: false })) }, own);
  writeFileSync(profile, setField(now, 'candidate', 'location', 'Bengaluru, India'));
  followByHand(own);
  // Changed in the file itself, where no page sees it.
  writeFileSync(profile, setField(setField(now, 'compensation', 'target_range', '₹70 lakh'), 'candidate', 'location', 'Pune, India'));
  followByHand(own);
  assert.deepEqual(loadKit(n, own).answers.map(({ answer }) => answer), ['₹70 lakh', 'About ₹40 lakh to start with', 'Pune', 'I like the maps of Bengaluru.']);
  rmSync(profile);
  followByHand(own);
  assert.equal(loadKit(n, own).answers[0].answer, '₹70 lakh', 'a profile that is gone empties no form');
  writeFileSync(profile, now);
  // "Address" is the street alone where the form asks for the postcode too, and what they typed for one employer stays.
  const lives = (street, text = now) => setField(setField(text, 'location', 'street', street), 'location', 'postcode', '411001');
  saveKit(n, { answers: [['Address', '12 Example Road'], ['Postcode', '411001'], ['Home address', '99 Typed Lane', true]].map(([question, answer, from_you]) => ({ question, answer, needs_you: false, from_you })) }, own);
  writeFileSync(profile, lives('12 Example Road'));
  followByHand(own);
  writeFileSync(profile, lives('3 New Street'));
  assert.deepEqual(formsFollow(lives('12 Example Road'), own), [{ company: 'Quillstack', says: '3 New Street' }]);
  assert.deepEqual(loadKit(n, own).answers.map(({ answer }) => answer), ['3 New Street', '411001', '99 Typed Lane']);
  assert.doesNotMatch(everythingTold(own), /Typed Lane|New Street/, 'no question to Claude has an address in it');
  saveKit(n, { answers: answers.map((a) => ({ ...a })) }, own);
  toldOnForm({ question: 'What is your notice period?', company: 'Lumen Labs', answer: '60 days' }, own);
  assert.deepEqual(loadKit(n, own).answers.slice(1, 3).map(({ answer }) => answer), ['60 days', '60'], 'also when they said it on another form');
});

test('a notice or a link they changed further up on the You page takes the place of what they told me before', async () => {
  const own = mkdtempSync(path.join(root, 'force-'));
  mkdirSync(path.join(own, 'config'));
  const profile = path.join(own, 'config', 'profile.yml');
  writeFileSync(profile, 'candidate:\n  full_name: Asha Rao\n');
  const change = (section, name, value) => writeFileSync(profile, setField(readFileSync(profile, 'utf8'), section, name, value));
  toldOnForm({ question: 'What is your notice period?', company: 'Lumen Labs', answer: '30 days' }, own);
  mkdirSync(path.join(own, 'data'), { recursive: true });
  const listed = () => told(own).answers.map(({ answer }) => answer.say);
  assert.deepEqual([listed(), toldElsewhere(own)], [['30 days'], ''], 'the profile says it to whoever writes');
  change('cover_letter', 'notice_period_days', 90);
  assert.deepEqual([listed(), toldElsewhere(own)], [[], '']);
  change('cover_letter', 'notice_period_days', 30);
  assert.deepEqual(listed(), ['30 days']);

  const state = path.join(own, 'data', 'questions.json');
  writeFileSync(state, JSON.stringify({ linkedin: { q: { id: 'linkedin', kind: 'linkedin', what: 'Your link?', choices: [], done: '', to: {} }, answer: { value: 'linkedin.com/in/asha', say: 'linkedin.com/in/asha', at: '2026-12-01' }, undo: { set: 'linkedin.com/in/asha' } } }));
  change('candidate', 'linkedin', 'linkedin.com/in/asha');
  assert.deepEqual(listed(), ['linkedin.com/in/asha']);
  change('candidate', 'linkedin', 'linkedin.com/in/asha-rao');
  assert.deepEqual(listed(), []);
  await takeBack('linkedin', own);
  assert.equal(readProfile(own).candidate.linkedin, 'linkedin.com/in/asha-rao', 'and taking the old one back does not lose the new one');
});
