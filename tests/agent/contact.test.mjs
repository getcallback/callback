import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(tmpdir(), 'contact-'));
process.env.CALLBACK_ROOT = root;
test.after(() => rmSync(root, { recursive: true, force: true }));
const { countOutdated, inHistory, mayLeave, onCv, refreshCvs, whyKept, withDetails, writing } = await import('../../agent/contact.mjs');
const { withDates } = await import('../../agent/grow.mjs');
const { makeDemo } = await import('../../agent/demo.mjs');
const { loadApplications } = await import('../../agent/applications.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { approvedCv, readProfile } = await import('../../agent/person.mjs');
const { answerVisa } = await import('../../agent/sponsor.mjs');
const { writeApplication } = await import('../../agent/application.mjs');
const { printAgain } = await import('../../agent/their-files.mjs');
const { listWork } = await import('../../agent/work.mjs');
const { getProfilePath } = await import('../../engine/path-resolver.mjs');

const CV = '# CV -- Tara Quill\n\n**Email:** tara@example.com\n**LinkedIn:** linkedin.com/in/example\n\n## Experience\n\n**Email:** is not a contact line down here\n';

test('a contact detail is changed, added and removed at the top of the history only', () => {
  assert.match(inHistory(CV, 'email', 'new@example.com'), /^\*\*Email:\*\* new@example\.com\n\*\*LinkedIn/m);
  assert.match(inHistory(CV, 'email', 'new@example.com'), /is not a contact line down here/);
  assert.match(inHistory(CV, 'phone', '+91 90000 00000'), /example\n\*\*Phone:\*\* \+91 90000 00000\n\n## Experience/);
  assert.doesNotMatch(inHistory(CV, 'linkedin', ''), /LinkedIn/);
  assert.match(inHistory(CV, 'name', 'T. Quill'), /^# CV -- T\. Quill\n/);
  assert.match(inHistory('# CV -- Tara\n\n## Experience\n', 'email', 'a@b.co'), /^# CV -- Tara\n\n\*\*Email:\*\* a@b\.co\n\n## Experience/);
});

test('a link on the CV keeps its address and a short name, and goes when it is emptied', () => {
  const cv = { candidate: { name: 'Tara Quill', title: 'Engineer', github: { url: 'x', display: 'x' } }, projects: [] };
  assert.deepEqual(onCv(cv, 'github', 'https://github.com/tara/?tab=repositories').candidate.github, { url: 'https://github.com/tara', display: 'github.com/tara' });
  assert.equal('github' in onCv(cv, 'github', '').candidate, false);
  assert.equal(onCv(cv, 'phone', '123').candidate.title, 'Engineer');
});

test('a contact detail they gave one CV alone stays on it, and the others follow the main one', () => {
  const main = { candidate: { name: 'Tara Quill', email: 'new@example.com', phone: '1' }, experience: [] };
  const made = (own) => withDetails({ candidate: { name: 'Tara Quill', email: 'old@example.com', phone: '1', ...own && { own } }, experience: [] }, main, { where: {} }, root).candidate;
  assert.deepEqual([made().email, made({ phone: '2' }).phone, made({ phone: '2' }).email], ['new@example.com', '2', 'new@example.com']);
});

test('a CV made from what they told me gets the place they live in and a phone number in groups, and never a city they only want to work in', (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'callback-place-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  for (const folder of ['config', 'data']) mkdirSync(path.join(home, folder));
  const put = (name, data) => writeFileSync(path.join(home, name), JSON.stringify(data));
  const page = (intro, { file = 'what you told me', place = 'Berlin, Germany', country = 'India', kept = '' } = {}) => {
    put('data/first-meeting.json', { file, intro, done: '2026-12-01T10:00:00.000Z' });
    put('config/profile.yml', { candidate: { full_name: 'Nour Example', email: 'nour@example.com', phone: '+919000000001', location: place }, location: { country, city: 'Berlin' } });
    put('data/cv-approved.json', { candidate: { name: 'Nour Example', email: 'nour@example.com', phone: '+919000000001', location: kept }, experience: [] });
    return approvedCv(home).candidate;
  };
  const pune = { country: 'India', city: 'Pune' };
  assert.deepEqual([page(pune), page({ country: 'India', city: null }), page({ country: 'Canada', city: 'Toronto' }), page(pune, { place: '' }), page(pune, { file: 'cv.pdf' }), page(pune, { kept: 'Goa, India' })].map(({ location }) => location),
    ['Pune, India', 'India', 'India', '', '', 'Goa, India'], 'the country alone when they put it right, and nothing when they took it off or gave a CV without it');
  assert.equal(page(pune).phone, '+91 90000 00001');
  assert.equal(readProfile(home).candidate.phone, '+919000000001', 'a form is filled in with the number as they gave it');
});

test('a phone number in groups prints a CV again, and is nothing that was not true', async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'callback-phone-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  await makeDemo(home, { pdfs: false });
  const main = path.join(home, 'data', 'cv-approved.json');
  const cv = JSON.parse(readFileSync(main, 'utf8'));
  const old = { ...cv, candidate: { ...cv.candidate, phone: '4165550142' } };
  writeFileSync(main, JSON.stringify(old));
  const { n } = loadApplications(home).find(({ stage, after }) => stage === 'looked' && !after);
  mkdirSync(path.join(home, 'output'), { recursive: true });
  const made = withDetails(withDates(old, readFileSync(path.join(home, 'cv.md'), 'utf8')), withDates(old, readFileSync(path.join(home, 'cv.md'), 'utf8')), loadKit(n, home).evaluation, home);
  writeFileSync(path.join(home, 'output', 'cv.json'), JSON.stringify(made));
  saveKit(n, (kit) => ({ cv: { ...kit.cv, json: 'output/cv.json', html: 'output/cv.html', pdf: 'output/cv.pdf' } }), home);
  const before = countOutdated(home);
  // While Claude writes this page, it is not printed beside it: the writer would take that for an edit of theirs, and stop.
  const tried = async () => { const steps = []; await refreshCvs((step) => steps.push(step), home).catch(() => {}); return steps.length > 0; };
  writing.add(n);
  const beside = await tried();
  writing.delete(n);
  assert.deepEqual([beside, await tried()], [false, true]);
  writeFileSync(path.join(home, 'output', 'cv.json'), JSON.stringify(made));
  // This page does not pass my checks, so it is not printed again, and all that is left is what I say of the old one.
  writeFileSync(path.join(home, 'output', 'cv.json'), JSON.stringify({ ...made, summary: 'Saved $9,999,999 for 77 banks.' }));
  assert.deepEqual([before > 0, await whyKept(n, home)], [true, null]);
  // The PDF of their own CV is newer than what they approved, and still has the number in one row.
  writeFileSync(path.join(home, 'output', 'approved-cv.pdf'), '');
  assert.equal(countOutdated(home), before + 1);
});

test('a detail they save in the moment I begin to print is not put back to the older one', async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'callback-moment-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  await makeDemo(home, { pdfs: false });
  mkdirSync(path.join(home, 'output'), { recursive: true });
  writeFileSync(path.join(home, 'output', 'approved-cv.pdf'), '');
  const main = path.join(home, 'data', 'cv-approved.json');
  const cv = JSON.parse(readFileSync(main, 'utf8'));
  const save = (phone) => writeFileSync(main, JSON.stringify({ ...cv, candidate: { ...cv.candidate, phone } }));
  save('+91 90000 00001');
  utimesSync(path.join(home, 'output', 'approved-cv.pdf'), 1, 1); // printed long before, or both files can have the same time
  const numbers = ['+91 90000 00002'];
  await refreshCvs(() => { if (numbers.length) save(numbers.pop()); }, home);
  assert.equal(JSON.parse(readFileSync(main, 'utf8')).candidate.phone, '+91 90000 00002');
});

test('a new CV with a career break, dated like the jobs around it, is not old at once', async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'callback-break-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  await makeDemo(home, { pdfs: false });
  mkdirSync(path.join(home, 'output'), { recursive: true });
  const main = path.join(home, 'data', 'cv-approved.json');
  const cv = JSON.parse(readFileSync(main, 'utf8'));
  const approved = { ...cv, experience: [{ ...cv.experience[0], dates: '10/2021 - Present' }, { role: 'Career break', company: 'Family care leave', dates: 'August 2020 - September 2021', bullets: [] }] };
  writeFileSync(main, JSON.stringify(approved));
  const { n } = loadApplications(home).find(({ stage, after }) => stage === 'looked' && !after);
  writeFileSync(path.join(home, 'output', 'cv.json'), JSON.stringify(withDetails(withDates(approved, ''), withDates(approved, ''), loadKit(n, home).evaluation, home)));
  const before = countOutdated(home);
  saveKit(n, (kit) => ({ cv: { ...kit.cv, json: 'output/cv.json', html: 'output/cv.html', pdf: 'output/cv.pdf' } }), home);
  assert.equal(countOutdated(home), before);
});

test('an answer about a work permit reaches every CV and letter that has not gone out, both ways', async () => {
  rmSync(path.join(root, 'output'), { recursive: true, force: true }); // made when the modules load, and the demo wants an empty folder
  await makeDemo(root, { pdfs: false });
  mkdirSync(path.join(root, 'output'), { recursive: true });
  const { n } = loadApplications(root).find(({ stage, after }) => stage === 'looked' && !after);
  const [json, main] = ['output/cv.json', 'data/cv-approved.json'].map((name) => path.join(root, name));
  writeFileSync(json, readFileSync(main));
  saveKit(n, (kit) => ({ cv: { ...kit.cv, json: 'output/cv.json', html: 'output/cv.html', pdf: 'output/cv.pdf' }, evaluation: { ...kit.evaluation, where: { countries: ['Germany'], permission: null } }, letter: 'I built it.', letter_before: { letter: 'I made it.' }, letter_permit: null }), root);
  const letters = () => { const kit = loadKit(n, root); return [kit.letter, kit.letter_before.letter]; };
  const permit = () => JSON.parse(readFileSync(json, 'utf8')).candidate.permit;
  const answer = (right) => writeFileSync(getProfilePath(root), JSON.stringify({ ...readProfile(root), location: { ...readProfile(root).location, ...answerVisa(readProfile(root).location, 'Germany', right) } }));
  const before = countOutdated(root);
  answer('free');
  assert.equal(countOutdated(root), before + 1);
  await refreshCvs(() => {}, root);
  assert.deepEqual([permit(), countOutdated(root)], ['Right to work in Germany', 0]);
  const said = 'I have the right to work in Germany.';
  saveKit(n, { letter: `I built it.\n\n${said}`, letter_before: { letter: `I made it.\n\n${said}` }, letter_permit: permit() }, root);
  // The page is right already, and the letter is not.
  answer('need');
  writeFileSync(json, JSON.stringify({ ...JSON.parse(readFileSync(json, 'utf8')), candidate: { ...JSON.parse(readFileSync(json, 'utf8')).candidate, permit: undefined } }));
  assert.equal(countOutdated(root), 1);
  await refreshCvs(() => {}, root);
  assert.deepEqual([permit(), ...letters(), countOutdated(root)], [undefined, 'I built it.', 'I made it.', 0], 'the letter they can go back to is put right too');

  // A new letter keeps quiet about it too, unless the employer asked.
  const { job_id: _, letter: __, ...study } = loadKit(n, root);
  const write = async (asked, said, wish = null) => {
    let wrong;
    const made = await writeApplication({ job: { company: 'Lumen Labs', title: 'Engineer', place: 'Berlin', url: 'https://jobs.example.com/lumen' }, post: asked, evaluation: { ...study.evaluation, to_answer: [asked] }, research: null, wish, ask: async ({ prompt, check }) => {
      const answers = prompt.match(/<questions>\n([\s\S]*?)\n<\/questions>/)[1].match(/^\d+\./gm).map(() => ({ question: 'x', answer: '', needs_you: true }));
      wrong = check({ letter: said, answers });
      return { letter: said, answers, left_out: [] };
    } });
    return [made, wrong ?? ''];
  };
  const [need, speaks] = ['I built it. I would need a visa for Germany.', /the letter speaks of a work permit or a sponsor: "need a visa"/];
  assert.match((await write('Why us?', need))[1], speaks);
  for (const quiet of [write('Do you need visa sponsorship?', need), write('Why us?', need, 'Say that I would need a visa.'), write('Why us?', 'I built it.')]) assert.doesNotMatch((await quiet)[1], speaks);

  const german = 'Bei Kitebird habe ich den Suchdienst gebaut, und das Team nutzt ihn jeden Tag.';
  assert.match((await write('Why us?', german))[1], /another language than the post/);
  for (const [asked, wish] of [['Warum möchten Sie zu uns? Wir bauen Software für Schulen und das Team ist klein.', null], ['Why us?', 'Write it in German.']]) assert.doesNotMatch((await write(asked, german, wish))[1], /another language/, asked);

  // A CV from before the update, or an answer given while I wrote: the next morning finds it.
  answer('free');
  await printAgain(root);
  assert.deepEqual(listWork(root).filter(({ kind }) => kind === 'contact').map(({ status }) => status), ['queued']);
  const [made] = await write('Why us?', 'I built it.');
  assert.deepEqual([made.letter, made.letter_permit], [`I built it.\n\n${said}`, 'Right to work in Germany']);
});

test('a date put right is on every CV that has not gone out, and one that cannot be printed again goes on no form', async (t) => {
  t.mock.method(console, 'error', () => {});
  const [waits, gone] = ['looked', 'applied'].map((at) => loadApplications(root).find(({ stage, after }) => stage === at && !after).n);
  const file = (name) => path.join(root, name);
  const main = JSON.parse(readFileSync(file('data/cv-approved.json'), 'utf8'));
  const [job] = main.experience;
  for (const n of [waits, gone]) {
    writeFileSync(file(`output/${n}.json`), JSON.stringify(main));
    saveKit(n, (kit) => ({ cv: { ...kit.cv, json: `output/${n}.json`, html: `output/${n}.html`, pdf: `output/${n}.pdf`, untrue: [] } }), root);
  }
  const dates = (n) => JSON.parse(readFileSync(file(`output/${n}.json`), 'utf8')).experience[0].dates;
  const own = readFileSync(file('cv.md'), 'utf8');
  const putRight = (to) => {
    writeFileSync(file('cv.md'), own.replace(`**${job.role}**\n${job.dates}`, `**${job.role}**\n${to}`));
    writeFileSync(file('data/cv-approved.json'), JSON.stringify({ ...main, experience: [{ ...job, dates: to }, ...main.experience.slice(1)] }));
  };
  putRight('Feb 2015 - Present');
  assert.equal(await mayLeave(waits, root), true);
  assert.deepEqual([dates(waits), dates(gone)], ['Feb 2015 - Present', job.dates], 'a start put right is still that job, and what was sent stays');
  assert.match(readFileSync(file(`output/${waits}.html`), 'utf8'), /Feb 2015/);

  writeFileSync(file(`output/${waits}.json`), JSON.stringify({ ...main, experience: [{ ...job, dates: 'Feb 2015 - Present', bullets: Array(90).fill(job.bullets[0]) }] }));
  putRight('Mar 2015 - Present');
  assert.match(await whyKept(waits, root), /no longer fits .* take a line out/, 'and the page of the form says so');
  assert.equal(await mayLeave(waits, root), false);
  assert.deepEqual(loadKit(waits, root).cv.untrue, [{ line: 'Feb 2015 - Present', instead: 'Mar 2015 - Present' }]);

  // The same month in another form: the page that could not be printed again is still true.
  saveKit(waits, (kit) => ({ cv: { ...kit.cv, untrue: [] } }), root);
  putRight('02/2015 – Present');
  assert.deepEqual([await mayLeave(waits, root), loadKit(waits, root).cv.untrue], [true, []]);
  putRight('Mar 2015 - Present');

  // They shorten that CV themselves while I find out that it does not fit.
  saveKit(waits, (kit) => ({ cv: { ...kit.cv, untrue: [] } }), root);
  const going = mayLeave(waits, root);
  writeFileSync(file(`output/${waits}.json`), JSON.stringify(main));
  assert.deepEqual([await going, dates(waits), loadKit(waits, root).cv.untrue], [true, 'Mar 2015 - Present', []], 'what they saved is right, so nothing is marked');
});

test('of two jobs with one name, the one whose start they put right gets it', () => {
  const job = (dates) => ({ company: 'Kitebird Labs', role: 'Engineer', dates, bullets: [] });
  const cv = (...dates) => ({ candidate: {}, experience: dates.map(job) });
  const dates = (page, approved) => withDetails(page, approved, null, root).experience.map((one) => one.dates);
  assert.deepEqual(dates(cv('2022 - Present', '2018 - 2019'), cv('2022 - Present', '2017 - 2019')), ['2022 - Present', '2017 - 2019']);
  assert.deepEqual(dates(cv('2022 - Present', '2018 - 2019'), cv('2021 - Present', '2017 - 2019')), ['2022 - Present', '2018 - 2019'], 'with both changed, I cannot tell which is which');
});

test('a new name never takes the place of the title of a section', () => {
  const cv = 'Tara Quill\ntara@example.com\n\n# Work Experience\n\n### Kite\n\n# Education\n\n- B.Tech\n';
  assert.equal(inHistory(cv, 'name', 'T. Quill'), cv);
  assert.equal(inHistory(cv, 'phone', '+91 90000 00000'), `\n**Phone:** +91 90000 00000\n${cv}`);
  assert.match(inHistory(`# Tara Quill\n\n${cv}`, 'name', 'T. Quill'), /^# CV -- T\. Quill\n\nTara/);
});
