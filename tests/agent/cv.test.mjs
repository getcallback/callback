import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { awardsForRoom, buildCv, changesWork, countedThere, cvPayload, cvSchema, draftFiles, factFixes, headlineProblem, isMade, joined, largerType, longHeadline, lookOf, mixed, notProven, overTwoLines, publishCv, roomFor, roomForMore, saidInAnswer, saidTwice, sameNeeds, sameOpening, toldAfter, unheldTitles, withLinks, unproven, unprovenVerbs, whyNoCv, withAwards, withoutLines, withoutLong, withTold, workLeft, writeCv, yearsOfTools } from '../../agent/cv.mjs';
import { historyParts, inOnePart, newNames, unknownName } from '../../agent/grounding.mjs';
import { firstCv, sectionOrder, withDates } from '../../agent/grow.mjs';
import { approvedCv, pagesFor, pagesOf } from '../../agent/person.mjs';
import { datedJob, goesOn, jobsOf, pageText } from '../../agent/cv-text.mjs';
import { plainLines } from '../../agent/untrue.mjs';

const approved = {
  candidate: { name: 'Asha Rao', title: 'AI Engineer' }, education: [{ title: 'BSc' }],
  experience: [
    { company: 'Lumen Labs', role: 'Senior Engineer', dates: '2024 - Present', bullets: ['a'] },
    { company: 'Lumen Labs', role: 'Engineer', dates: '2022 - 2024', bullets: ['b'] },
  ],
};
const written = { headline: 'AI Engineer who ships', experience: [{ job: 'Senior Engineer, Lumen Labs', bullets: ['new'] }], projects: [], skills: [], awards: [], certifications: [] };

test('two jobs at one company stay two jobs', () => {
  const names = cvSchema(approved).properties.experience.items.properties.job.enum;
  assert.equal(new Set(names).size, 2);
});

test('the writer picks bullets, and cannot change dates, titles or education', () => {
  const payload = cvPayload(approved, written);
  assert.deepEqual(payload.experience, [{ ...approved.experience[0], bullets: ['new'] }]);
  assert.equal(payload.candidate.title, 'AI Engineer who ships');
  assert.deepEqual(payload.education, approved.education);
  const skills = [{ category: 'Skills', items: 'Go | SQL' }, { category: 'Tools', items: 'Docker' }];
  assert.deepEqual(cvPayload(approved, { ...written, skills }).skills.map((group) => group.category), ['', 'Tools'], 'the section already says Skills');
});

test('two jobs at the same time stay in their order, and jobs in an order that hides the newest are put newest first', () => {
  const [phd, internship] = [{ company: 'Pine Lab', role: 'Research Assistant', dates: 'July 2021 to present', bullets: ['a'] }, { company: 'Kitebird Labs', role: 'Intern', dates: 'May 2024 to August 2024', bullets: ['b'] }];
  const page = (experience) => cvPayload({ ...approved, experience }, { ...written, experience: experience.map((job) => ({ job: `${job.role}, ${job.company}`, bullets: job.bullets })) }).experience.map((job) => job.role);
  assert.deepEqual(page([phd, internship]), ['Research Assistant', 'Intern']);
  assert.deepEqual(page([internship, { ...phd, dates: 'Sep 2024 to present' }]), ['Research Assistant', 'Intern']);
});

test('a career break keeps its row and is no job: the writer cannot fill it, and it is no title', () => {
  const away = { company: 'Full-time care for a parent', role: 'Career break', dates: '2023 - 2024', bullets: [] };
  const paused = { ...approved, experience: [approved.experience[0], away] };
  assert.deepEqual(cvSchema(paused).properties.experience.items.properties.job.enum, ['Senior Engineer, Lumen Labs']);
  assert.deepEqual(cvPayload(paused, written).experience.at(-1), away);
  assert.match(headlineProblem('Career break', paused), /one of: Senior Engineer\./);
});

test('a line copied from their history goes on the page in full words, and a name stays as it is', () => {
  const { experience: [job], projects } = cvPayload(approved, { ...written, experience: [{ job: 'Senior Engineer, Lumen Labs', bullets: ["Built a search that doesn't guess"] }], projects: [{ name: "What's Next", badge: '', description: "A planner that isn't noisy" }] });
  assert.deepEqual([job.bullets, projects], [['Built a search that does not guess'], [{ name: "What's Next", badge: '', description: 'A planner that is not noisy' }]]);
});

test('the name of a line of work that their history shows is no new claim', () => {
  const given = { ...approved, projects: [], awards: [], certifications: [] };
  const lines = 'Built the payout service for 40 banks. Rewrote the claims import for two insurers. Took turns on the pager.';
  const check = (facts) => { const { wrong, fresh } = unproven(cvPayload(given, { headline: 'Senior Engineer', experience: [], projects: [], skills: [{ category: 'Fields', items: 'Fintech | Insurance | On-call' }], awards: [], certifications: [] }), given, facts); return [wrong, fresh]; };
  assert.deepEqual(check(`# Work\n- ${lines.replaceAll('. ', '\n- ')}`), [null, []]);
  assert.deepEqual(check('# Work\n- Built the seating plan of a theatre')[1], ['Fintech', 'Insurance', 'On-call'], 'without a line that shows it, it is theirs to check');
  assert.deepEqual([unknownName(['Fields: Fintech, Insurance'], lines), Boolean(unknownName(['Fields: Fintech, Insurance'], 'Built a seating plan'))], [null, true]);
  assert.deepEqual(['Built question answering with LangChain and GPT models', 'Wrote the tests with ChatGPT'].map((own) => newNames('I built an AI assistant', own)), [[], ['AI']], 'who builds with models works in AI, and who only used one is asked');
});

test('a CV cannot claim a rank, an employer, a tool, a project or a clearance their history lacks', () => {
  const facts = '# Projects\n- **Pine Search**: a search tool in Go for\n  library catalogues, with [a demo](https://pine.example)\n\n# Work\n- Built the billing service in Go, used by 40 people\n- Tools: OpenSSL, Postgres';
  const given = { ...approved, projects: [], awards: [], certifications: [] };
  const page = { headline: 'AI Engineer', experience: [{ job: 'Senior Engineer, Lumen Labs', bullets: ['Built the billing service in Go'] }], projects: [], skills: [], awards: [], certifications: [] };
  const check = (change) => unproven(cvPayload(given, { ...page, headline: 'Senior Engineer, billing', ...change }), given, facts);
  assert.deepEqual(check({}), { wrong: null, fresh: [] });
  assert.match(check({ headline: 'Billing and Go' }).wrong, /names no job title.*Senior Engineer, Engineer\./);
  assert.match(check({ headline: 'Engineer since 2019' }).wrong, /has a year/);
  assert.match(check({ headline: 'Principal Engineer' }).wrong, /says "principal"/);
  assert.match(check({ headline: 'Engineer, PhD' }).wrong, /says "PhD"/);
  assert.match(check({ headline: 'Engineer, ex-Google' }).wrong, /names "Google", where they have not worked/);
  const as = (role, headline) => { const one = { ...approved, experience: [{ ...approved.experience[0], role }] }; return longHeadline(headline, one) ?? headlineProblem(headline, one); };
  assert.equal(as('Senior Software Engineer / Technical Lead - Payments Platform', 'Senior Software Engineer building payment APIs'), null, 'the whole title is longer than a headline may be');
  assert.equal(as('Data Scientist / ML Engineer II', 'ML Engineer building search'), null);
  assert.match(as('Software Engineer / Designer', 'Web Designer building shops'), /names no job title/);
  assert.match(as('UI/UX Designer', 'UI specialist for banks'), /names no job title.*UI\/UX Designer\./);
  const graduate = { ...approved, experience: [] };
  assert.equal(headlineProblem('Computer science graduate, Python and Go', graduate), null);
  assert.match(headlineProblem('Senior Engineer', graduate), /calls them "Engineer", and they have not had such a job/);
  const intern = { ...graduate, experience: [{ company: 'Kite', role: 'Internship (unpaid)', dates: '2026', bullets: ['Made pages in React'] }] };
  assert.deepEqual([headlineProblem('Computer science graduate, Python and Go', intern), headlineProblem('Computer science graduate and intern', intern)], [null, null], 'an internship with no other name is no title to lead with');
  assert.match(headlineProblem('Software Developer, Python', intern), /calls them "Developer"/);
  const headed = (post) => unproven(cvPayload(given, { ...page, headline: 'Senior Engineer Building Reliable Payments with Temporal' }), given, facts, post);
  assert.match(headed('You know Temporal.').wrong, /never names "Temporal"/, 'the post has that name, and they do not');
  assert.deepEqual([headed('').wrong, headed('').fresh.length], [null, 1], 'a capital in a headline proves nothing, so they look at it');
  const bullets = (...lines) => ({ experience: [{ job: 'Senior Engineer, Lumen Labs', bullets: lines }] });
  assert.match(check(bullets('Built the **billing service** in Go with Kubernetes and COBOL')).wrong, /never names "Kubernetes", "COBOL"/);
  assert.deepEqual(check(bullets('Built the billing service in Go. Holds an active government security clearance.')).fresh, ['Holds an active government security clearance.']);
  assert.match(check({ projects: [{ name: 'OpenSSL', badge: '', description: 'Created and maintains the library' }] }).wrong, /"OpenSSL" is not a project/);
  assert.equal(check({ projects: [{ name: '[Pine Search](https://pine.example)', badge: '', description: 'A search tool in Go for library catalogues' }] }).wrong, null);
});

test('a summary is offered only to someone whose last job, or most of whose years, were another kind of work', () => {
  const after = (...roles) => ({ experience: roles.map((role, i) => ({ role, company: 'Fern', dates: `${2020 - i} - ${2021 - i}`, bullets: [] })) });
  const changes = (title, ...roles) => changesWork(after(...roles), title);
  assert.deepEqual([changes('Software Developer', 'Physics Teacher'), changes('AI Engineer', 'Data Analyst'), changes('Backend Engineer', 'Career break', 'Physics Teacher')], [true, true, true]);
  assert.deepEqual([changes('Backend Engineer', 'Software Developer', 'Physics Teacher'), changes('Senior AI Engineer', 'ML Engineer'), changes('Software Developer', 'Internship'), changes('Software Developer')], [false, false, false, false]);
  const teacher = (from) => ({ experience: [{ role: 'Junior Web Developer', company: 'Harbour', dates: `${from} - 2026`, bullets: [] }, { role: 'Physics Teacher', company: 'Fern', dates: '2016 - 2020', bullets: [] }] });
  assert.deepEqual([changesWork(teacher(2025), 'Junior Frontend Engineer'), changesWork(teacher(2020), 'Junior Frontend Engineer')], [true, false], 'a first year as a developer does not explain the years before');
  assert.ok(!('summary' in cvSchema(approved).properties) && 'summary' in cvSchema(approved, [], null, true).properties);
});

test('a summary is held to their history like every other line, and leaves the page when it says more', () => {
  const summary = 'Teacher who built a **timetable tool** in Python for 25 teachers';
  const facts = '- Built a timetable tool in Python for 25 teachers';
  const page = (says) => cvPayload(approved, { ...written, headline: 'Senior Engineer', experience: [], summary: says });
  assert.equal(page(summary).summary, summary);
  assert.ok(!('summary' in page(null)));
  const wrong = (says) => unproven(page(says), approved, facts).wrong;
  assert.equal(wrong(summary), null);
  assert.match(wrong('Teacher who built a timetable tool in Python for 90 teachers'), /90/);
  assert.match(wrong('Teacher who built a timetable tool in Kubernetes'), /never names "Kubernetes"/);
  const helped = `${facts}\n- Helped migrate the school records to PostgreSQL`;
  assert.match(unproven(page('Teacher who built a timetable tool for **25 teachers.** Migrated the school records to PostgreSQL.'), approved, helped).wrong, /"Migrated the school records to PostgreSQL\." leaves out "Helped"/, 'each sentence is held to its own line');
  assert.match(pageText(page(summary)), /^Teacher who built a timetable tool in Python/m, 'the letter and the reader of the page see it');
  const draft = { ...written, summary, asks: [], left_out: [] };
  assert.deepEqual([withoutLines(draft, ['25 teachers'], approved).summary, withoutLines(draft, ['90 people'], approved).summary], [null, summary]);
  const long = overTwoLines('Line check: "Teacher who built a timetable…" runs to 4 lines (limit 3)', draft);
  assert.deepEqual([long, withoutLong(draft, long).summary, withoutLong(draft, long).left_out], [[summary], null, []]);
});

test('where they may work stands under their name, for whoever reads the page', () => {
  const permit = 'May work in Germany without a sponsor';
  assert.match(pageText(cvPayload(approved, written, { permit })), /^May work in Germany without a sponsor$/m);
  assert.ok(!('permit' in cvPayload(approved, written).candidate));
});

test('someone new to work opens on what they studied, and a researcher has papers right after the jobs', () => {
  const start = (person, role = 'Backend Engineer', awards = 'Publications & Talks') => sectionOrder({ sections: { awards } }, { candidate: person, target_roles: { primary: [role] } }).slice(0, 4).join(' ');
  const usual = 'experience projects skills awards';
  assert.deepEqual([start({ years_of_experience: 6 }), start({}), start({ years_of_experience: 1.5 })], [usual, usual, usual], 'years I do not know are not zero years');
  assert.deepEqual([start({ years_of_experience: 0 }), start({ years_of_experience: 1 })], Array(2).fill('education experience projects skills'));
  assert.deepEqual([start({ years_of_experience: 6 }, 'Research Scientist'), start({ years_of_experience: 0, doctoral_years: 5 })], Array(2).fill('experience awards projects skills'));
  assert.equal(start({ years_of_experience: 0 }, 'Research Scientist'), 'education experience awards projects');
  assert.equal(start({ years_of_experience: 6 }, 'Research Scientist', 'Awards'), usual, 'awards alone are no papers');
  const first = (...jobs) => sectionOrder({ experience: jobs.map(([role, dates]) => ({ role, dates })) }, { candidate: { years_of_experience: 0 } })[0];
  for (const jobs of [[['Physics Teacher', 'Jun 2018 - Present']], [['Physics Teacher', '2 years']], [['Physics Teacher', "Jun'18 - till date"]], [['Teacher', '2017 - 2018'], ['Tutor', '2018 - 2019']]]) assert.equal(first(...jobs), 'experience', 'years in other work');
  for (const jobs of [[], [['Software Engineer', 'Jan 2026 - Aug 2026']], [['Data Science Intern', '2022 - 2024'], ['Career break', '2024 - 2026']], [['Tutor', '']]]) assert.equal(first(...jobs), 'education', JSON.stringify(jobs));
});

test('the words of a page come in the order it was saved with, or in the usual one', () => {
  const page = (order) => pageText(cvPayload({ ...approved, awards: [] }, { ...written, awards: [{ title: 'A paper', org: 'A journal' }] }, { look: { order } }));
  const found = (text) => ['BSc', 'new', 'A paper'].sort((a, b) => text.indexOf(a) - text.indexOf(b));
  assert.deepEqual([found(page(['education', 'experience'])), found(page(['experience', 'awards'])), found(page())], [['BSc', 'new', 'A paper'], ['new', 'A paper', 'BSc'], ['new', 'A paper', 'BSc']]);
});

test('a new CV takes the look of the main one, and a page I change keeps its own', () => {
  const look = { sections: { skills: 'Tools' }, hidden: ['awards'], more: [{ id: 'own1', name: 'Outside work', lines: ['Rows **a boat**'] }], design: { size: 8.8 } };
  const main = { ...approved, ...look, moved: true, order: ['own1', 'experience', 'projects'] };
  const made = cvPayload(main, { ...written, awards: [{ title: 'A paper', org: 'A journal' }] }, { look: lookOf(main) });
  assert.deepEqual([made.design, made.order], [look.design, main.order], 'they put the sections in this order themselves');
  const text = pageText(made);
  assert.deepEqual([text.indexOf('Outside work\n- Rows a boat') < text.indexOf('Senior Engineer,'), text.includes('A paper')], [true, false], 'their own section is on the page, and a hidden one is not');
  const now = { ...made, design: undefined, order: ['experience', 'own1'], candidate: { ...made.candidate, own: { phone: '123' } } };
  const again = cvPayload(main, written, { look: lookOf(main, now) });
  assert.deepEqual([again.design, again.order, again.candidate.phone], [undefined, now.order, '123']);
  assert.ok(roomFor(main) < roomFor(approved), 'their own section takes its room');
});

test('a school they took off a page stays off when I change that page, until they ask for it', () => {
  const [degree, tenth, twelfth] = [{ title: 'B.E. Computer Engineering', org: 'Deccan Hills', year: '2016 - 2020' }, { title: '10th (SSC), 2014' }, { title: '12th (HSC), 2016' }];
  const main = { ...approved, education: [degree, twelfth, tenth] };
  const on = (education, asked) => cvPayload(main, written, { look: lookOf(main, { ...approved, education }, asked) }).education;
  assert.deepEqual(on([degree]), [degree]);
  assert.deepEqual(on([degree], 'Put my 10th marks back'), [degree, tenth]);
  assert.deepEqual(on([{ ...degree, title: 'B.E. Computers' }]), main.education, 'a title put right in their history takes them all as they are now');
  assert.deepEqual(cvPayload(main, written, { look: lookOf(main) }).education, main.education, 'a new page has them all');
});

test('what they told me beside the CV reaches the writer, once, and what they took back comes out', () => {
  const said = (fact, more) => ({ about: 'Terraform', words: fact, fact, ...more });
  assert.match(withTold([said('moved two regions'), said('ran it alone', { gone: true })], 'Lead with Go.'), /told me: "moved two regions".*\n.*"ran it alone", and they have taken that back.*\nLead with Go\./s);
  assert.equal(withTold([], undefined), null);
  assert.deepEqual(toldAfter([said('a'), said('b'), said('c', { gone: true })], [said('a'), said('c', { gone: true })]), [said('a', { done: true }), said('b')], 'one said while I was writing still waits');
  assert.deepEqual(toldAfter([], [said('a')]), [said('a', { gone: true })], 'one taken back while I was writing it in comes out again');
  const about = (need) => ({ need, line: null });
  const rest = said('d', { about: 'Familiarity with REST APIs' });
  assert.equal(toldAfter([rest], [], [about('Familiarity with asynchronous programming'), about('REST APIs')])[0].about, 'REST APIs', 'the new page words the need in another way');
  assert.equal(toldAfter([rest], [], [about('Familiarity with asynchronous programming')])[0].about, rest.about);
});

test('the reviewer reads the page as a person would, without its markup', () => {
  const page = pageText({ candidate: { title: 'Engineer' }, experience: [{ role: 'Engineer', company: 'Lumen', dates: '2024 - Present', context: 'A lab.', bullets: ['Built **agents** for [Kite](https://k.example)'] }], projects: [{ name: 'Orbit', badge: 'team of 3', description: 'Fast' }], awards: [], education: [{ title: 'BSc', org: 'Example College', year: '2021', description: '' }], certifications: [{ title: 'Cloud exam', url: '' }], skills: [{ category: 'Tools', items: 'Go | SQL' }] });
  assert.equal(page, 'Engineer\nEngineer, Lumen, 2024 - Present\nA lab.\n- Built agents for Kite\nOrbit (team of 3): Fast\nTools: Go | SQL\nCloud exam\nBSc, Example College, 2021');
  // Nothing stops at a colon or a comma that has nothing after it.
  assert.equal(pageText({ candidate: { title: 'Engineer' }, experience: [{ role: 'Engineer', company: 'Lumen', dates: '', bullets: [] }], projects: [{ name: 'Orbit', description: '' }], skills: [{ category: '', items: 'Go' }] }), 'Engineer\nEngineer, Lumen\nOrbit\nGo');
});

test('a draft that was stopped in the middle is cleared a day later, and one of today is not', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-draft-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['.draft-old', '.draft-now', 'cv-old']) mkdirSync(path.join(root, 'output', name), { recursive: true });
  for (const name of ['.draft-old', 'cv-old']) utimesSync(path.join(root, 'output', name), new Date(Date.now() - 2 * 864e5), new Date(Date.now() - 2 * 864e5));
  const { dir } = draftFiles(root);
  assert.deepEqual(['.draft-old', '.draft-now', 'cv-old'].map((name) => existsSync(path.join(root, 'output', name))), [false, true, true]);
  utimesSync(dir, new Date(Date.now() - 2 * 864e5), new Date(Date.now() - 2 * 864e5));
  draftFiles(root).clear();
  assert.ok(existsSync(dir), 'one that is still being written here stays, however long the laptop slept');
  assert.ok(existsSync(dir));
});

test('a finished CV replaces its draft in the index, under its report number', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cv-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  mkdirSync(path.join(root, 'output', '.draft-x'), { recursive: true });
  writeFileSync(path.join(root, 'data', 'pdf-index.tsv'), '# header\n\toutput/.draft-x/cv.pdf\toutput/.draft-x/cv.html\ta4\t2026-01-01\tcv\n');
  const files = (dir, name) => Object.fromEntries(['json', 'html', 'pdf'].map((kind) => [kind, path.join(root, 'output', dir, `${name}.${kind}`)]));
  const draft = files('.draft-x', 'cv');
  for (const file of Object.values(draft)) writeFileSync(file, '{ "page_format": "letter" }');
  await publishCv(draft, files('', '012-lumen-cv-a-2026-01-01'), { root });
  const rows = readFileSync(path.join(root, 'data', 'pdf-index.tsv'), 'utf8').trim().split('\n');
  assert.equal(rows.length, 2);
  assert.match(rows[1], /^012\toutput\/012-lumen-cv-a-2026-01-01\.pdf\t.*\tletter\t/, 'with the paper that the CV is on');
});

test('the next page for a job is held to the same needs, and a line that is still there still proves its own', () => {
  const page = { candidate: { title: 'Engineer' }, experience: [{ dates: '2021 - Now', bullets: ['Built the search that 200 people use every day'] }] };
  const before = [{ need: 'Search', line: 'Built the search that 200 people use every day' }, { need: '4+ years', line: '2021 - Now' }, { need: 'Go', line: 'Wrote a service in Go' }, { need: 'SQL', line: null }];
  const now = [{ need: 'SQL', line: 'Python | SQL' }, { need: 'Search', line: null }];
  assert.deepEqual(sameNeeds(now, before, page).map(({ need, line }) => [need, Boolean(line)]), [['Search', true], ['4+ years', true], ['Go', false], ['SQL', true]]);
  assert.equal(sameNeeds(now, [], page), now, 'the first page sets them');
  assert.deepEqual(cvSchema(approved, ['Go']).properties.asks.items.properties.need.enum, ['Go']);
});

test('a link that the contact details had no room for is named, and no longer once it fits', () => {
  const before = withLinks([{ what: 'The internship', why: 'No room' }], ['github/tara']);
  assert.deepEqual(before.map(({ what, link }) => [what, Boolean(link)]), [['github/tara', true], ['The internship', false]]);
  assert.deepEqual(withLinks(before, []).map(({ what }) => what), ['The internship']);
});

test('a title on any line of the page has to stand in their history, and a short form of it is fine', () => {
  const page = { summary: 'Senior engineer who ships.', experience: [{ context: '', bullets: ['Staff engineer for **payments**', 'Reported to the head of data', 'Mentored two junior engineers'] }], projects: [{ name: 'Kite', description: 'A tool', badge: 'Tech Lead' }], skills: [{ items: 'Go | SQL' }] };
  assert.deepEqual(unheldTitles(page, 'Senior Software Engineer at Lumen. My manager was the head of data.').map(({ value }) => value), ['staff engineer', 'tech lead']);
});

test('a summary opens on a title they have held, or on no title', () => {
  const said = (summary, role = 'Physics Teacher') => unheldTitles({ summary, experience: [] }, '', [{ role, company: 'Fern', dates: '2018 - 2024' }]).map(({ value }) => value);
  assert.deepEqual(['Software developer who built a web app', 'Physics teacher turned Node.js developer. Built a web app.'].map((summary) => said(summary)), [['software developer'], ['node.js developer']]);
  assert.deepEqual(['Physics teacher who built a web app with a data engineer', 'Trained a data analyst, and wrote the guides', undefined].flatMap((summary) => said(summary)), []);
  assert.deepEqual([said('Former data analyst who built models', 'Data Analyst, Growth'), said('Analyst who built models', 'Data Analyst, Growth'), said('Senior data analyst who built models', 'Data Analyst, Growth')], [[], [], ['senior data analyst']]);
});

test('what stands under Projects is what they made, when its line has no verb and names nobody else', () => {
  const made = (description) => isMade({ sourceLine: `Star Log -- ${description}` }, { projects: [{ name: 'Star Log', description }, { name: 'Other', description: 'A tool' }] });
  assert.deepEqual([made('A web app in React where 60 students log the night sky'), made('Maintains a web app in React'), made('A web app in React, made with two friends'), isMade({ sourceLine: 'Star Log -- A web app' }, null)], [true, false, false, false]);
});

test('true lines in other words than theirs stay, and each one that says more is refused', () => {
  const theirs = ['- Made a key list for the workshop in Airtable, used by the 3 technicians in place of a paper logbook that went missing', '- The office used tablets in place of a paper logbook', '- Led a choir of 30 singers', '- Taught chemistry to 90 pupils', '- My manager led a school',
    '- Garden Map: the pump was failing at night because the timer was always on. i changed so it runs every 20 minutes. after that the neighbours stop complaining', '- Garden Map: the lamp was failing at night because the cable was old. the vendor changed it, after that the neighbours stop complaining',
    '- Said by them on 2026-12-01: "before it was letters in the lockers mostly. we have about 90 families, most of them use it"'];
  const site = (description) => ({ projects: [{ name: 'Site for the chess club', description }] });
  const left = (line, i, added, { summary, description = 'made one small site with the dates and the club news' } = {}) => notProven({ invented: [], unsupportedFacts: [{ kind: 'drift', value: line, line, sourceLine: theirs[i].slice(2), added }] },
    { summary, experience: [], projects: [{ name: 'Site for the chess club', description: 'A site', bullets: [line] }] }, theirs, site(description)).unsupportedFacts.flatMap((fact) => fact.added);
  assert.deepEqual([left('Replaced a paper logbook with a key list in Airtable for 3 technicians', 0, ['replaced']), left('Replaced a paid key system with a key list in Airtable', 0, ['replaced']), left('Replaced a paper logbook with tablets', 1, ['replaced'], { description: 'made with two friends' })], [[], ['replaced'], ['replaced']]);
  assert.deepEqual([left('Moved club news onto the site; before, it was mostly letters in lockers', 7, ['moved']), left('Moved club payments onto the site', 7, ['moved']), left('Moved the site to letters', 7, ['moved'])], [[], ['moved'], ['moved']]);
  assert.deepEqual([left('Made for a club with about 90 families', 7, ['made']), left('Led a club with about 90 families', 7, ['led']), left('Made for a club with about 90 families', 7, ['made'], { description: 'made with two friends' })], [[], ['led'], ['made']]);
  assert.deepEqual([left('Fixed the pump that was failing at night', 5, ['fixed']), left('Ended the complaints about the pump, changed the timer to every 20 minutes', 5, ['ended', 'changed']), left('Fixed the lamp that was failing at night', 6, ['fixed']), left('Designed the timer of the pump', 5, ['designed'])], [[], [], ['fixed'], ['designed']]);
  const summary = 'Web developer. Before that, taught chemistry for 6 years, led a choir and led a school';
  assert.deepEqual([left('Before that, taught chemistry for 6 years, led a choir', 3, ['taught', 'led'], { summary: 'Web developer. Before that, taught chemistry for 6 years, led a choir.' }), left('led a school', 4, ['led'], { summary }), left('Led a choir', 3, ['led'])], [[], ['led'], ['led']]);
});

test('a tool with its parts in brackets is theirs when one line of theirs has all of them', () => {
  const left = (value, ...own) => notProven({ invented: [], unsupportedFacts: [{ kind: 'tool', value }] }, { experience: [], projects: [] }, own).unsupportedFacts.map((fact) => fact.value);
  const [one, two] = ['hybrid search (bm25 + embeddings)', 'hybrid search (bm25 + splade)'];
  assert.deepEqual([left(one, '- Built RAG over 60k recipes, hybrid BM25 + embeddings'), left(two, '- Built RAG over 60k recipes, hybrid BM25 + embeddings'), left(one, '- Used BM25', '- Hybrid car with embeddings'), left(one, '- I have not tried hybrid BM25 + embeddings')], [[], [two], [one], [one]]);
});

test('"lowered by 60%" is their "cut by 60%", and "raised by 60%" is not', () => {
  const own = ['- Cut the baking time by 60% with a second oven'];
  const left = (verb) => unprovenVerbs({ line: `${verb} the baking time by 60% with a second oven`, sourceLine: own[0].slice(2), added: [verb.toLowerCase()] }, own);
  assert.deepEqual([left('Lowered'), left('Raised')], [[], ['raised']]);
});

test('an A/B test in their history says that they measured, and nothing else does', () => {
  const theirs = ['- A/B test on 10% traffic: wrong orders down 23%, rolled out to all', '- Wrong orders down 23% after the new form'];
  const left = (line, i, verb) => unprovenVerbs({ line, sourceLine: theirs[i].slice(2), added: [verb] }, theirs);
  assert.deepEqual([left('Measured wrong orders down 23% in an **A/B test** on 10% of traffic', 0, 'measured'), left('Measured wrong orders down 23%', 1, 'measured'), left('Measured wrong orders down 23% in an A/B test', 1, 'measured'), left('Led an A/B test on 10% of traffic', 0, 'led')], [[], ['measured'], ['measured'], ['led']]);
});

test('a line of one employer under another one is refused, in its own words or in new ones', () => {
  const jobs = [{ role: 'Software Engineer II', company: 'Zorvex Pay', dates: '2022 - Present', bullets: ['Built the refunds service in Go and PostgreSQL, which handles **1.2M requests a day**'] }, { role: 'Software Engineer', company: 'Tarn Freight', dates: '2020 - 2022', bullets: ['Wrote the route planner in Python and Django that 300 drivers use every day', 'Built the billing service in Go'] }];
  const theirs = { ...approved, experience: jobs };
  const facts = jobs.flatMap((job) => [`### ${job.company}`, `**${job.role}**`, ...job.bullets.map((line) => `- ${line}`)]).join('\n\n');
  const wrong = (company, line, more = '') => unproven({ ...theirs, projects: [], awards: [], certifications: [], experience: jobs.map((job) => ({ ...job, bullets: job.company === company ? [line] : job.bullets })) }, theirs, facts + more).wrong ?? '';
  for (const line of ['Built the refunds service in Go and PostgreSQL, which handles **1.2M requests a day**', 'Built the refunds service in Go, handling 1.2 million requests a day']) assert.match(wrong('Tarn Freight', line), /stands under Tarn Freight, and their history has it at Zorvex Pay/);
  assert.match(wrong('Zorvex Pay', 'Wrote the route planner in Python and Django for 300 drivers'), /has it at Tarn Freight/);
  for (const line of ['Built the refunds service in Go and PostgreSQL', 'Built a service in Go']) assert.doesNotMatch(wrong('Zorvex Pay', line), /stands under/, line);
  const made = { name: 'Star Log', description: 'A web app in React where 40 schools keep their telescope photos' };
  const moved = unproven({ ...theirs, projects: [], awards: [], certifications: [], experience: [{ ...jobs[0], bullets: ['Built a web app in React where 40 schools keep telescope photos'] }] }, { ...theirs, projects: [made] }, `${facts}\n\n## Projects\n\n- **${made.name}**: ${made.description}`).wrong ?? '';
  assert.match(moved, /stands under Zorvex Pay, and their history has it as their project Star Log\. Put it under that project/);
  assert.doesNotMatch(wrong('Zorvex Pay', 'Wrote the route planner in Python and Django', '\n\n- At Zorvex I also wrote the route planner in Python again'), /stands under/, 'what they told me can be of any job');
});

test('"built" is their "wrote" when it is of the same thing', () => {
  const theirs = ['- Wrote the route planner in Python that 300 drivers use every day', '- Wrote tests for the payment service', '- Wrote the specification for the service'];
  const left = (line, i) => unprovenVerbs({ line, sourceLine: theirs[i].slice(2), added: ['built'] }, theirs);
  assert.deepEqual([left('Built a route planner in Python that 300 drivers use daily', 0), left('Built the payment service with tests', 1), left('Built the service', 2)], [[], ['built'], ['built']]);
});

test('"brought down by 60%" is their "cut by 60%", and never the other way', () => {
  const own = ['- Cut the baking time by 60% with a second oven', '- Raised the baking time by 60% with a slower oven'];
  const left = (line, i) => unprovenVerbs({ line, sourceLine: own[i].slice(2), added: ['brought'] }, own);
  assert.deepEqual([left('Brought the **baking time down by 60%** with a second oven', 0), left('Brought the baking time up by 60% with a second oven', 0), left('Brought in a second oven', 0), left('Brought the baking time down by 60% with a slower oven', 1)], [[], ['brought'], ['brought'], ['brought']]);
});

test('an answer to "You designed the tables. Why that way?" is about what they designed', () => {
  const told = '- Asked "You designed the tables for the ferries. Why did you build them that way?" Said by them on 2026-12-31: "One table for the ferry and one for its stops."\n- Asked "How many ferries?" Said by them on 2026-12-31: "About 40 ferries in 3 ports."';
  const said = (sourceLine, ...added) => saidInAnswer({ sourceLine, added }, told);
  assert.deepEqual([said('Why did you build them that way?" Said by them on 2026-12-31: "One table for the ferry and one for its stops', 'designed'), said('One table for the ferry and one for its stops', 'designed', 'led'), said('About 40 ferries in 3 ports', 'designed'), said(undefined, 'designed'), said('One table for the ferry')], [true, false, false, false, false]);
});

test('two true lines in one are theirs to check, and a stronger verb is not', () => {
  const own = '- Cut the endpoint to 140 ms by removing a lock and batching writes\n- Solved 350+ problems on LeetCode\n- Helped with the launch';
  assert.equal(joined({ kind: 'drift', value: 'own the ledger; removed a lock and batched writes', added: ['removed', 'batched'] }, own), true);
  assert.equal(joined({ kind: 'tool', value: '350+ problems solved on leetcode' }, own), true);
  assert.equal(joined({ kind: 'drift', value: 'led the launch', added: ['led'] }, own), false);
  assert.equal(joined({ kind: 'scope', value: 'removed the launch' }, own), false);
  const told = '- Sharding the ledger: I wrote the plan myself. The cutover was done by me and 2 SREs over 4 nights\n- Led weekly calls with 3 banks about the eval set';
  assert.equal(joined({ kind: 'drift', line: 'Wrote the plan for sharding the ledger; did the cutover with 2 SREs over 4 nights', added: ['did'] }, told), true, '"done by me" says that they did it');
  assert.equal(joined({ kind: 'drift', line: 'Led the backend engineers of the ledger', added: ['led'] }, told), false, 'a verb from a line about other work proves nothing');
  const work = '- Responsible for development and maintenance of booking services in Go for a ferry client\n- Handled the queue consumer for scan events, about 6 million events per day\n- Wrote the release service. ML teams went from one model release per quarter to one per week\n- Release service: it started as an experiment that one team used';
  const two = (line, ...added) => joined({ kind: 'drift', line, added }, work);
  assert.equal(two('Developed and maintained booking services in Go for a ferry client and handled the queue consumer for scan events', 'developed', 'maintained'), true);
  assert.equal(two('Raised model releases from one per quarter to one per week for ML teams with a release service that started as an experiment', 'raised'), true);
  assert.equal(two('Cut model releases from one per quarter to one per week for ML teams with a release service', 'cut'), false, 'the other way');
  assert.equal(two('Led booking services in Go for a ferry client and handled the queue consumer for scan events', 'led'), false);
});

test('the engine reads a number with a noun that is not beside it, and their history settles it', () => {
  const left = (claim, line, own) => notProven({ invented: [claim], unsupportedFacts: [] }, { experience: [{ bullets: [line] }] }, [`- ${own}`]).invented;
  assert.deepEqual(left('2 candidates', 'Mentored 2 juniors and interviewed frontend candidates', 'Mentored 2 juniors, interviewed frontend candidates'), []);
  assert.deepEqual(left('2 candidates', 'Hired 2 candidates', 'Mentored 2 juniors'), ['2 candidates']);
  assert.deepEqual(left('40000 guides', 'Built search over 40,000 help pages for guides', 'Built search over 40k help pages'), []);
  for (const own of ['Built search over 40k tickets', 'Built search over 4k help pages']) assert.deepEqual(left('40000 guides', 'Built search over 40,000 help pages for guides', own), ['40000 guides']);
});

test('a result in another currency, a share, and work on "our" system open a line as their history gives them', () => {
  const own = ['- Designed the reconciliation service that compares our ledger with 5 banks. Unmatched money went from around S$1.1 million a month to under S$40,000', '- A/B test on 10% traffic: ticket reassignment down 23%, rolled out to all', '- Responsible for the yearly recovery exercise with the SRE team, failover time 47 minutes -> 6 minutes'];
  const left = (line, source, ...added) => unprovenVerbs({ line, sourceLine: source.slice(2).split('. ')[0], added }, own);
  assert.deepEqual(left('Cut unmatched money from around S$1.1 million a month to under S$40,000 by designing the reconciliation service', own[0], 'cut'), []);
  assert.deepEqual(left('Raised unmatched money from around S$1.1 million a month to under S$40,000 by designing the reconciliation service', own[0], 'raised'), ['raised']);
  assert.deepEqual(left('Brought ticket reassignment down 23% in an A/B test', own[1], 'brought'), []);
  assert.deepEqual(left('Raised ticket reassignment 23% in an A/B test', own[1], 'raised'), ['raised']);
  assert.deepEqual(left('Cut failover time from 47 minutes to 6 minutes, with the SRE team', own[2], 'cut'), [], 'it still says with whom');
  assert.deepEqual(left('Cut failover time from 47 minutes to 6 minutes', own[2], 'cut'), ['cut']);
  assert.deepEqual(left('Cut failover time from 47 minutes to 6 minutes in the yearly exercise done with the SRE team', own[2], 'cut', 'done'), []);
  assert.deepEqual(left('Cut failover time from 47 minutes to 6 minutes in the yearly exercise done with the vendor', own[2], 'done'), ['done']);
  // My own rule asks for "Contributed to" where they say "Worked on", so it cannot be refused. Whom they worked under has to stay, and no bigger verb comes in.
  const part = (line, source) => unprovenVerbs({ line, sourceLine: source, added: [line.split(' ')[0].toLowerCase()] }, [`- ${source}`]);
  assert.deepEqual(part('Contributed to REST APIs in Node.js under the guidance of a senior developer', 'Worked on REST APIs in Node.js under guidance of senior developer'), []);
  assert.deepEqual(part('Contributed to the billing mediation system for 2 mobile operators', 'Worked on the billing mediation system in Java for 2 mobile operators'), []);
  assert.deepEqual(part('Contributed to REST APIs in Node.js', 'Worked on REST APIs in Node.js under guidance of senior developer'), ['contributed']);
  assert.deepEqual(part('Built the billing mediation system for 2 mobile operators', 'Worked on the billing mediation system in Java for 2 mobile operators'), ['built']);
  assert.deepEqual(part('Contributed to the billing mediation system', 'Sold the billing mediation system'), ['contributed']);
  assert.deepEqual(unprovenVerbs({ line: 'Took part in the Oracle to PostgreSQL migration', sourceLine: 'Oracle to PostgreSQL migration of the rating database, participated', added: ['took'] }, ['- Oracle to PostgreSQL migration of the rating database, participated']), []);
});

test('a bullet that prints on three lines is found by how it starts, and leaves the page when no draft could shorten it', () => {
  const data = { experience: [{ job: 'a', bullets: ['Built **the billing** service in Go for every shop', 'Short one'] }], projects: [{ name: 'Kite', description: 'A tool' }], left_out: [] };
  const long = overTwoLines('Line check: "Built the billing service in…" runs to 3 lines (limit 2)', data);
  assert.deepEqual(long, [data.experience[0].bullets[0]]);
  const cut = withoutLong(data, long);
  assert.deepEqual([cut.experience[0].bullets, cut.left_out[0].what], [['Short one'], 'Built the billing service in Go for every shop']);
});

test('a headline may call them what a line of their history calls them', () => {
  const held = (...bullets) => ({ candidate: {}, education: [], experience: [{ role: 'Senior Engineer', company: 'Lumen', dates: '2022 - Present', bullets }] });
  assert.equal(headlineProblem('Senior Engineer, tech lead for billing', held('Tech lead for billing, 40 million postings a day')), null);
  assert.match(headlineProblem('Senior Engineer, tech lead for billing', held('Sent 300 lead forms to sales')), /says "lead"/);
});

test('a line that brings one project together is not theirs to check, and one that mixes two is', () => {
  const facts = '# CV -- Asha Example\n\n## Work Experience\n\n### Tidewater Systems -- Pune\n\n**Project 1: Orderly (Client: a shop in the US)**\nEnvironment: ReactJS, Redux\n\n- Made the common table component, with sorting and export\n- The order page opens in 2 seconds, down from 12\n\n**Project 2: Claimwell (Client: Leading insurance company, UK)**\nDuration: Dec 2023 - Feb 2024\nEnvironment: AngularJS, Bootstrap\n\n- Worked on bug fixing and enhancements\n- Closed ServiceNow tickets within SLA';
  const one = 'Fixed bugs and made enhancements in AngularJS and Bootstrap on Claimwell, for a leading insurance company in the UK, from December 2023 to February 2024; closed ServiceNow tickets within SLA';
  const two = 'Made the common table component in Bootstrap, which closed ServiceNow tickets in 2 seconds';
  const payload = { experience: [{ bullets: [`${one}. Kept it in step with **Redux**, and with sorting.`, two] }], projects: [] };
  // The engine reads the page without its markup, which leaves a space before a comma.
  assert.deepEqual(mixed([`${one}. Kept it in step with Redux , and with sorting`, two], payload, facts), ['Kept it in step with Redux, and with sorting.', two]);
  assert.deepEqual(mixed([one], { experience: [{ bullets: [one] }], projects: [] }, facts), []);
  const told = '## What they told me\n\n- Said by them on 2026-12-28: "the same cabin got sold two times, about 15 times a week in summer 2018. I fixed the bug. I stopped 9 of those early"';
  const says = (line) => mixed([line], { experience: [{ bullets: [line] }], projects: [] }, told);
  assert.deepEqual(says('Fixed a bug that sold the same cabin twice, about 15 times a week in summer 2018, and stopped 9 cases early'), []);
  // The CV they approved says the same work in its own words, and shares two figures with the line of their history.
  const [history, approved] = ['# CV\n\n## Work\n\n**Orders**\n\n- Swapped 36 paper order books for 5 tablets in the school kitchens, which cook 12K meals\n\n**Tests**\n\n- Wrote 14 tests for the login page', { experience: [{ bullets: ['Built the ordering app that took **36 order books to 5 tablets**, and the stock report that warns a kitchen before 12K meals run short'] }], projects: [] }];
  const intake = '## Work\n\n### Kite\n\n- Moved claims intake from a nightly batch to SQS events\n- Designed the event format. 5 services had to change';
  const small = 'Designed the event format for moving claims intake from a nightly batch to SQS events, a change across 5 services';
  assert.deepEqual(mixed([small], { experience: [{ bullets: [small] }], projects: [] }, intake), [], 'a word such as "across" claims nothing');
  const doubted = (line) => mixed([line], { experience: [{ bullets: [line] }], projects: [] }, history, approved);
  for (const line of ['Built the ordering app that took 36 order books to 5 tablets, and the stock report that warns a kitchen before 12K meals run short', 'Swapped 36 paper order books for 5 tablets: built the ordering app, and the stock report that warns a kitchen before meals run short']) assert.deepEqual(doubted(line), [], line);
  for (const lie of ['Swapped 36 paper order books for 14 tests', 'Built the stock report that warns the login page before 12K meals run short']) assert.deepEqual(doubted(lie), [lie]);
  // A semicolon joins two statements. The second can stand in another line of theirs, when that is about the same thing.
  const joined = (line) => mixed([line], { experience: [{ bullets: [line] }], projects: [] }, `${history}, and 3 teams run them\n\n## What they told me\n\n- "The cooks still open the order tablets each morning"`);
  assert.deepEqual(joined('Swapped 36 paper order books for 5 tablets in the school kitchens; the cooks open the tablets each morning'), []);
  const twoJobs = (line) => mixed([line], { experience: [{ bullets: [line] }], projects: [] }, '## Work\n\n### Kite\n\n- Cut the error of the demand forecast from 24% to 15%\n\n### Moss\n\n- Built the demand forecast report that 400 shops read every morning');
  assert.equal(twoJobs('Cut the error of the demand forecast from 24% to 15%; 400 shops read the forecast every morning').length, 1, 'that report was at another company');
  for (const lie of ['Swapped 36 paper order books for 5 tablets in the school kitchens; 3 teams run them', 'Swapped 36 paper order books for 5 tablets in the school kitchens; the cooks love the tablets']) assert.deepEqual(joined(lie), [lie]);
  for (const lie of ['Fixed a bug that sold the same cabin twice, about 15 times a week in summer 2019', 'Fixed a payment bug that sold the same cabin twice']) assert.deepEqual(says(lie), [lie]);
});

test('a rejected claim goes back with what the history says', () => {
  const text = factFixes({ invented: ['40 people'], unsupportedFacts: [{ kind: 'drift', value: 'led the launch', added: ['led'], sourceLine: '- Helped with the launch' }, { kind: 'tool', value: 'Rust' }], forbidden: ['Project X'] });
  assert.match(text, /"40 people" is not in their history/);
  assert.match(text, /\(led\)\. Their history says: "Helped with the launch"/);
  assert.match(text, /The tool "Rust"/);
  assert.match(text, /Take out "Project X"/);
  const back = factFixes({ unsupportedFacts: [{ kind: 'ask-first', value: 'Pantry Jar', id: 'pantry-jar' }, { kind: 'hidden', value: 'Harbor Scanner', id: 'harbor-scanner' }] });
  assert.equal(back, 'Leave out "Pantry Jar" and everything about it: they keep it back.\nLeave out "Harbor Scanner" and everything about it: they keep it back.');
});

test('a CV without an email takes the one they told me, and says what is missing when there is none', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cv-contact-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const was = process.env.CALLBACK_ROOT;
  process.env.CALLBACK_ROOT = root;
  t.after(() => { if (was === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = was; });
  for (const dir of ['data', 'config']) mkdirSync(path.join(root, dir));
  const lines = ['Built the search that 200 people use every day to find a claim', 'Moved the index to a new machine without a minute of downtime', 'Wrote the guide that the on-call engineers follow at night'];
  const cv = { lang: 'en', page_format: 'a4', candidate: { name: 'Tara Quill', title: 'Engineer', phone: '', email: '', location: 'Pune' }, sections: { experience: 'Experience', education: 'Education', skills: 'Skills' }, experience: [{ company: 'Kitebird Labs', role: 'Engineer', location: 'Pune', dates: '2021 - Now', bullets: lines }], education: [{ title: 'BSc Physics', org: 'Example College', year: '2020' }], skills: [{ category: '', items: 'Python | SQL' }], projects: [], awards: [], certifications: [] };
  writeFileSync(path.join(root, 'cv.md'), `# CV -- Tara Quill\n\n## Work Experience\n\n### Kitebird Labs -- Pune\n\n**Engineer**\n2021 - Now\n\n${lines.map((line) => `- ${line}`).join('\n')}\n\n## Education\n\n- BSc Physics, Example College (2020)\n\n## Skills\n\n- Python, SQL\n`);
  writeFileSync(path.join(root, 'data', 'cv-approved.json'), JSON.stringify(cv));
  const files = Object.fromEntries(['json', 'html', 'pdf'].map((kind) => [kind, path.join(root, `cv.${kind}`)]));
  assert.match((await buildCv(cv, files)).needs, /^Your CV has no email address\. Add it on the You page/);
  // A job without a company, a title or its dates is theirs to complete. Of two gaps, the dates are asked for first.
  const asked = async (...jobs) => (await buildCv({ ...cv, experience: jobs.map((job) => ({ ...cv.experience[0], ...job })) }, files)).needs;
  assert.equal(await asked({ dates: ' ' }), 'I cannot finish your CV before I know when you were at Kitebird Labs. Tell me on Today, then try again.');
  assert.equal(await asked({ role: '' }), 'Your job as Kitebird Labs has no job title on your CV. Add it under Your work, then try again.');
  assert.equal(await asked({ company: undefined }), 'Your job as Engineer has no company on your CV. Add it under Your work, then try again.');
  assert.equal(await asked({ role: '' }, { company: 'Acme', dates: '' }), 'I cannot finish your CV before I know when you were at Acme. Tell me on Today, then try again.');
  // A title they never held is stopped here, whoever wrote it: this is where saving a page by hand and writing one meet.
  const titled = async (title, bullet = lines[0]) => (await buildCv({ ...cv, candidate: { ...cv.candidate, email: 'tara@example.com', title }, experience: [{ ...cv.experience[0], bullets: [bullet, ...lines.slice(1)] }] }, files)).facts?.unsupportedFacts.map(({ kind, title: says, value }) => [kind, says ?? value]);
  assert.deepEqual(await titled('Principal Engineer, search'), [['headline', 'Your history does not back up "principal".']]);
  assert.deepEqual(await titled('Tech Lead'), [['headline', '"Tech Lead" names no job title from your history.']]);
  assert.deepEqual(await titled('Engineer looking for search work', 'As tech lead, built the search that 200 people use every day to find a claim'), [['title', 'tech lead']]);
  // Less than they were is theirs to say, and never mine.
  const [approved, staff] = [path.join(root, 'data', 'cv-approved.json'), { ...cv, experience: [{ ...cv.experience[0], role: 'Staff Search Engineer' }] }];
  writeFileSync(approved, JSON.stringify(staff));
  const headline = async (title) => (await titled(title) ?? []).filter(([kind]) => kind === 'headline').length;
  assert.deepEqual([await headline('Search Engineer'), await headline('Payments Engineer'), await headline('Principal Search Engineer')], [0, 1, 1]);
  assert.match(headlineProblem('Search Engineer', staff), /names no job title/);
  writeFileSync(approved, JSON.stringify(cv));
  const other = { ...cv, candidate: { ...cv.candidate, email: 'tara@example.com' }, experience: [{ ...cv.experience[0], dates: '2019 - Now' }] };
  assert.match((await buildCv(other, files)).needs, /^Your CV says ".*2019 - now", and Your work does not say that any more/i);
  const next = readFileSync(path.join(root, 'cv.md'), 'utf8').replace('2021 - Now', '2019 - Now');
  assert.equal((await buildCv(other, files, 0, '2019 - Now', null, next)).wrong, undefined, 'dates they put right on the page are checked against what their history will say');
  // What is hidden can come back, and what stands on their main CV counts as true.
  const hides = { ...cv, candidate: other.candidate, projects: [{ name: 'Orbit', description: 'Earned $3,000,000 from 45,000 people a day.' }], hidden: ['projects'] };
  assert.match((await buildCv(hides, files, 0)).wrong, /\$3000000/);
  assert.equal((await buildCv({ ...hides, projects: [{ name: 'Orbit', description: 'Search that 200 people use every day' }] }, files, 0)).wrong, undefined);
  assert.doesNotMatch(readFileSync(files.html, 'utf8'), /Orbit/);
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'candidate:\n  full_name: "Tara Quill"\n  email: "tara@example.com"\n  phone: "+91 90000 00000"\n');
  assert.deepEqual([approvedCv(root).candidate.email, approvedCv(root).candidate.phone], ['tara@example.com', '+91 90000 00000']);
  // A page with little on it is printed larger, unless they chose a size, and says how full it is at the usual one. One that is nearly full stays as it was.
  const [short, sized] = [() => readFileSync(files.html, 'utf8').includes('--font-size: 10pt;'), { ...cv, candidate: { ...cv.candidate, email: 'tara@example.com' } }];
  const roomy = await buildCv(sized, files);
  assert.deepEqual([short(), roomy.polish.includes(`${roomy.fill}% `)], [true, true], JSON.stringify(roomy));
  assert.deepEqual(roomy.links_out, []);
  // \u0379 has no letter, so no font on any computer has it.
  assert.match((await buildCv({ ...sized, candidate: { ...sized.candidate, name: 'Tara \u0379' } }, files)).needs, /^This computer has no font for these letters on your CV: \u0379\. .* in Latin letters/);
  // One word on a second row does not stop it: that is mended by saying the line another way.
  const word = await buildCv({ ...sized, experience: [{ ...cv.experience[0], bullets: ['Built the search that 200 people use every day to find a claim, and built the search that 200 people use every day to find', ...lines] }] }, files);
  assert.deepEqual([short(), / ends on a line holding only a word or two/.test(word.polish)], [true, true], JSON.stringify(word));
  // 390 letters: three lines in the usual type, and four in the larger one. So the type stays.
  const summary = `Engineer who ${Array(7).fill('built the search that 200 people use every day to find a claim').join(', ')}.`.slice(0, 390);
  assert.doesNotMatch((await buildCv({ ...sized, summary }, files)).polish ?? '', /Line check/);
  assert.equal(short(), false);
  assert.match((await buildCv({ ...sized, summary: `${summary} ${summary}` }, files)).polish, /"Engineer who .* runs to \d lines \(limit 3\)/);
  const many = Array.from({ length: 40 }, (_, i) => lines[i % 3]);
  const full = await buildCv({ ...sized, experience: [{ ...cv.experience[0], bullets: many }] }, files);
  assert.deepEqual([short(), full.fill >= 75], [false, true], JSON.stringify(full));
  // A page that filled the paper in smaller type keeps that type, and only for as long as it is too long in today's.
  const before = path.join(root, 'output', 'before.html');
  writeFileSync(before, '<style>:root { --font-size: 8pt; }</style>');
  const kept = async (count) => { const made = await buildCv({ ...sized, experience: [{ ...cv.experience[0], bullets: Array.from({ length: count }, (_, i) => lines[i % 3]) }] }, files, 1, '', before); return made.wrong ? 'too long' : readFileSync(files.html, 'utf8').includes('--font-size: 8pt'); };
  const fits = Math.floor((many.length * 100) / full.fill);
  assert.deepEqual([await kept(fits - 3), await kept(fits + 3), await kept(fits * 2)], [false, true, 'too long']);
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'style:\n  font_size: 9pt\n');
  assert.equal(largerType(), null);
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'candidate:\n  email: "jane@example.com"\n');
  assert.equal(approvedCv(root).candidate.email, '', 'the address of callback\'s example is nobody\'s');
});

test('a number they gave without its noun is theirs, when the same line speaks of the thing', () => {
  const lines = ['14 or 15 screens I did myself, total was around 40'];
  assert.deepEqual(['40 screens', '14 screens', '40 customers', '400 screens'].map((claim) => countedThere(claim, lines)), [true, false, false, false]);
  assert.equal(countedThere('40 screens', ['I built screens for 40 hospitals']), false, 'the number counts something else');
  assert.equal(countedThere('40 screens', ['Built the screens, 40 in total.']), true);
  assert.equal(countedThere('200 users', ['Cut the wait for users to under 200, measured in ms.']), false, 'nothing calls it the total');
  assert.deepEqual([['12 engineers', 'Runs the rota with two other engineers, and cut the wait from 50 minutes to 12.'], ['4000 engineers', 'Built it for 6 engineers; daily users are now around 4000.']].map(([claim, line]) => countedThere(claim, [line])), [false, false], 'they have a number of their own');
});

test('a result against the old way, one that another line of theirs settles, and an equal verb open a line', () => {
  const own = ['- Built the reply agent: it drafts an answer in 4 minutes against 50 by hand', '- Owned name matching for clinics, 62% to 90% exact match across 40 sources', 'Owned name matching for clinics, from 62% to 90% exact match across 40 sources',
    '- Search quality for shops: 91% recall against 84% for the older tool', '- Shipped the export tool, with the vendor team, 40% to 60% of files', '- Reviewed a parser made by a vendor', '- Shipped Relay, which writes release notes, cutting prep from ~2.5 days to 20 minutes per month'];
  const left = (line, sourceLine, ...added) => unprovenVerbs({ line, sourceLine, added }, own);
  assert.deepEqual(left('Cut the draft of an answer from 50 minutes by hand to 4 with the reply agent', own[0].slice(2), 'cut'), []);
  assert.deepEqual(left('Raised the draft of an answer from 50 minutes by hand to 4 with the reply agent', own[0].slice(2), 'raised'), ['raised']);
  assert.deepEqual(left('Raised exact match in name matching for clinics from 62% to 90% across 40 sources', own[1].slice(2), 'raised'), [], 'the first line may be a range, and the second one is none');
  assert.deepEqual(left('Raised recall of the search for shops from 84% to 91%', own[3].slice(2), 'raised'), ['raised'], 'the older tool is another tool');
  assert.deepEqual(left('Raised files in the export tool from 40% to 60%', own[4].slice(2), 'raised'), ['raised'], 'the vendor had a part in it');
  assert.deepEqual(left('Moved the draft of an answer from 50 minutes by hand to 4 with the reply agent', own[0].slice(2), 'moved'), []);
  assert.deepEqual(left('Developed the reply agent that drafts an answer', own[0].slice(2), 'developed'), []);
  assert.deepEqual(left('Architected the reply agent that drafts an answer', own[0].slice(2), 'architected'), ['architected']);
  assert.deepEqual(left('Built a parser', own[5].slice(2), 'built'), ['built']);
  own.push('- Shipped Beacon, which draws the charts every support team sends, cutting the work from 3 days to 20 minutes', '- Shipped Harbor with every support team, cutting triage from 3 days to 20 minutes');
  assert.deepEqual(left('Cut the charts from 3 days to 20 minutes by shipping Beacon', own.at(-2).slice(2), 'cut'), [], 'the teams use it, and did not make it');
  assert.deepEqual(left('Cut triage from 3 days to 20 minutes by shipping Harbor', own.at(-1).slice(2), 'cut'), ['cut']);
  const cut = (from) => unprovenVerbs({ line: 'Cut the time to find an answer from about 6 minutes to 40 seconds', sourceLine: from.slice(2), added: ['cut'] }, [from]);
  assert.deepEqual(cut('- Built a chatbot which allows the hospital claims team to ask questions, and which improved the productivity of the team: "An answer took them about 6 minutes, now it is 40 seconds"'), [], 'the team it is for did not make it');
  assert.deepEqual(cut('- Worked for the hospital claims team on a chatbot: "An answer took about 6 minutes, now it is 40 seconds"'), ['cut'], 'that team may have had a part in it');
  assert.deepEqual(cut('- Tested the new search for the claims team: "An answer took about 6 minutes, now it is 40 seconds"'), ['cut'], 'who tested it did not make it faster');
  assert.deepEqual(cut('- Interned for the hospital claims team on a chatbot: "An answer took about 6 minutes, now it is 40 seconds"'), ['cut']);
  own.push('- Wrote the release robot. Deploys went from one deploy per month to one per day', '- Wrote the audit script. Audits went from 10 per year to 2 per week');
  assert.deepEqual([left('Raised deploys from one per month to one per day by writing the release robot', own.at(-2).slice(2), 'raised'), left('Cut deploys from one per month to one per day by writing the release robot', own.at(-2).slice(2), 'cut'), left('Raised deploys from one per month to two per day by writing the release robot', own.at(-2).slice(2), 'raised')], [[], ['cut'], ['raised']]);
  assert.deepEqual([left('Raised audits from 10 per year to 2 per week by writing the audit script', own.at(-1).slice(2), 'raised'), left('Cut audits from 10 per year to 2 per week by writing the audit script', own.at(-1).slice(2), 'cut')], [[], ['cut']]);
  own.splice(-2);
  own.splice(-2);
  own.push('- Ran the rota. Level 1 alarms went from 8 in 2020 to 1 in 2023', '- Owned the ranker: LoRA-fine-tuned a small model');
  assert.deepEqual(left('Reduced level 1 alarms from 8 in 2020 to 1 in 2023 by running the rota', 'Ran the rota', 'reduced'), [], 'the 1 in "level 1" comes before the 8');
  assert.deepEqual(left('Fine-tuned a small model for the ranker', own[8].slice(2), 'fine-tuned'), []);
  own.push('- Shop orders filled with no call: 81% of orders (was 7, all by phone)', '- Wrote the release bot. Shops went from one release per month to one per day');
  assert.deepEqual(left('Raised orders filled with no call from 7 to 81%', own[9].slice(2), 'raised'), []);
  assert.deepEqual(left('Cut orders filled with no call from 7 to 81%', own[9].slice(2), 'cut'), ['cut']);
  assert.deepEqual(left('Moved shops from one release per month to one per day with the release bot', 'Shops went from one release per month to one per day', 'moved'), []);
  assert.deepEqual(left('Moved shops from one release per year to one per day with the release bot', 'Shops went from one release per month to one per day', 'moved'), ['moved']);
  assert.deepEqual(left('Reduced prep of release notes from ~2.5 days to 20 minutes per month by shipping Relay', own[6].slice(2), 'reduced'), []);
});

test('ordinary words for what they did open a line: held with a team, took part in, and a 1 that has a unit', () => {
  const own = ['- **Canteen page** -- The page was taking 9 seconds at noon. I found that it was doing one query for each guest, changed it to one query, after that it took under 1 second',
    '- Participated in code reviews and mentoring of 2 juniors', '- Responsible for the yearly recovery exercise with the SRE team, failover time 47 minutes -> 6 minutes'];
  const left = (line, i, ...added) => unprovenVerbs({ line, sourceLine: own[i].slice(2), added }, own);
  assert.deepEqual([left('Cut the page from 9 seconds to under 1 second at noon', 0, 'cut'), left('Raised the page from 9 seconds to under 1 second at noon', 0, 'raised')], [[], ['raised']]);
  assert.deepEqual([left('Mentored 2 juniors and took part in code reviews', 1, 'took'), left('Led code reviews and took part in mentoring of 2 juniors', 1, 'led', 'took')], [[], ['led']]);
  assert.deepEqual([left('Brought failover time from 47 minutes to 6 in the yearly exercise held with the SRE team', 2, 'held'), left('Held the SRE team together', 2, 'held')], [[], ['held']]);
});

test('"Responsible for" makes "Owned" and "Contributed to" true, of all that they were responsible for and of nothing else', () => {
  const own = ['- Responsible for the parcel dashboard used by 1,200 depot staff every day', '- Was in charge of the rota', '- Responsible for tests of the billing API', '- Responsible for the yearly recovery exercise with the SRE team', '- Worked on the billing API'];
  const left = (line, i) => unprovenVerbs({ line, sourceLine: own[i].slice(2), added: [line.split(' ')[0].toLowerCase()] }, own);
  for (const [line, i] of [['Owned the **parcel dashboard** used by 1,200 depot staff every day', 0], ['Owned the parcel dashboard that 1,200 depot staff use every day', 0], ['Contributed to the parcel dashboard used by 1,200 depot staff', 0], ['Owned the rota', 1], ['Owned tests of the billing API', 2],
    ['Owned the yearly recovery exercise with the SRE team', 3]]) assert.deepEqual(left(line, i), [], line);
  for (const [line, i] of [['Built the parcel dashboard used by 1,200 depot staff every day', 0], ['Owned the dashboard used by 1,200 depot staff', 0], ['Owned the billing API', 2], ['Owned the yearly recovery exercise', 3], ['Owned the billing API', 4]]) assert.deepEqual(left(line, i), [line.split(' ')[0].toLowerCase()], line);
});

test('"Owned" may say where the work stands, in words from the rest of their history, and never that they owned more', () => {
  const own = ['- Responsible for the unlock flow over Bluetooth', '- Responsible for support via chat', '- Responsible for the tests in the billing API', '- Responsible for the booking page and the login page', '- Fixed bugs in the payment service with four colleagues', '- Built the HTTP service', '**Rider App** (Kotlin): an app for renting electric scooters'];
  const left = (line, i) => unprovenVerbs({ line, sourceLine: own[i].slice(2), added: ['owned'] }, own).length;
  for (const [line, i] of [['Owned the **unlock flow over Bluetooth** in the rider app for renting electric scooters', 0], ['Owned the Bluetooth unlock flow in the rider app', 0], ['Owned the billing API tests', 2], ['Owned the booking page and the login page', 3], ['Owned the booking page, a web app', 3]]) assert.equal(left(line, i), 0, line);
  for (const [line, i] of [['Owned the unlock flow and the rider app', 0], ['Owned the unlock flow over Bluetooth, the rider app and the payment service', 0], ['Owned the unlock flow over Bluetooth for three insurance companies', 0], ['Owned support via chat and email', 1], ['Owned the billing API', 2],
    ['Owned the unlock flow, payment service and rider app', 0], ['Owned the unlock flow over Bluetooth and payment service', 0], ['Owned the unlock flow over Bluetooth & the payment service', 0], ['Owned the unlock flow over Bluetooth and its payment service', 0], ['Owned the unlock flow over Bluetooth, along with the payment service', 0],
    ['Owned the booking page, the login page, and the payment service', 3], ['Owned the unlock flow over HTTP', 0]]) assert.equal(left(line, i), 1, line);
});

test('"Development of the booking app" says that they developed it, and nothing about what stands beside it', () => {
  const left = (from, line, verb) => unprovenVerbs({ line, sourceLine: from, added: [verb] }, [`- ${from}`]).length;
  for (const [from, line, verb] of [['Development of the booking app in React', 'Developed the booking app in React', 'developed'], ['Introduction of a component library, used by 4 teams', 'Introduced a component library, used by 4 teams', 'introduced'],
    ['Design, development, and testing of the shop', 'Designed and developed the shop', 'developed'], ['Implementation of CI/CD pipelines', 'Implemented CI/CD pipelines', 'implemented'], ['Development of the app and maintenance of the shop', 'Developed the app and maintained the shop', 'maintained'],
    ['Responsible for backend development of the shop', 'Developed the backend of the shop', 'developed'], ['Responsible for end to end development of the shop', 'Developed the shop', 'developed'], ['Responsible for Android app development and maintenance', 'Developed and maintained an Android app', 'developed'],
    ['Responsible for the integration of payment gateways (Razorpay, Stripe)', 'Integrated payment gateways (Razorpay, Stripe)', 'integrated']]) assert.equal(left(from, line, verb), 0, `${from} => ${line}`);
  for (const [from, line, verb] of [['Support in the development of the booking app', 'Developed the booking app', 'developed'], ['Supported design and development of the booking app', 'Developed the booking app', 'developed'], ['Coordination of the development of the booking app', 'Developed the booking app', 'developed'],
    ['Development of tests for the booking app', 'Developed the booking app', 'developed'], ['Responsible for development of tests for the billing API', 'Developed the billing API', 'developed'], ['Development of the app and maintenance of the shop', 'Maintained the app', 'maintained'],
    ['Responsible for backend development of the shop', 'Developed the shop', 'developed'], ['Tools for design and development of apps', 'Developed apps', 'developed'], ['Development of the booking app together with the team', 'Developed the booking app', 'developed']]) assert.equal(left(from, line, verb), 1, `${from} => ${line}`);
});

test('"Contributed to" may join two lines of theirs, and what it joins has to be theirs too', () => {
  const [own, line] = [['- Worked on 3 client projects in React', '- Fixed bugs and did code reviews'], 'Contributed to 3 client projects in React, fixed bugs and did code reviews'];
  const left = unprovenVerbs({ line, sourceLine: own[0].slice(2), added: ['contributed', 'fixed', 'did'] }, own);
  assert.deepEqual([left, joined({ kind: 'drift', line, added: left }, `# CV\n\n${own.join('\n')}`), inOnePart(line, historyParts(own.join('\n')))], [['fixed', 'did'], true, true]);
  assert.deepEqual(unprovenVerbs({ line: 'Contributed to 3 client projects in React, architected the platform', sourceLine: own[0].slice(2), added: ['contributed', 'architected'] }, own), ['architected']);
});

test('a line of theirs with "6 sec" is found, though the engine quotes it as "6 seconds"', () => {
  const [own, sourceLine] = [['- Worked on moving the shop from Vue to React, page load went from 6 sec to 1.8 sec'], 'Worked on moving the shop from Vue to React, page load went from 6 seconds to 1.8 seconds'];
  assert.deepEqual(unprovenVerbs({ line: 'Contributed to cutting page load from 6 to 1.8 seconds by moving the shop from Vue to React', sourceLine, added: ['contributed'] }, own), []);
});

test('a unit said once counts for both figures, and a part in the work can stand at the end of their line', () => {
  const own = ['- The menu page was taking 9 seconds at noon. I changed one query for each guest to one query, after that it took under 1 second', '- Move of the rating database to PostgreSQL, participated'];
  const left = (line, i, verb) => unprovenVerbs({ line, sourceLine: own[i].slice(2), added: [verb] }, own);
  assert.deepEqual([left('Cut the menu page from 9 seconds to under 1 at noon with one query', 0, 'cut'), left('Raised the menu page from 9 seconds to under 1 at noon with one query', 0, 'raised')], [[], ['raised']]);
  assert.deepEqual([left('Contributed to the move of the rating database to PostgreSQL', 1, 'contributed'), left('Led the move of the rating database to PostgreSQL', 1, 'led')], [[], ['led']]);
});

test('a page whose lines open with the same word is sent back once, and two may', () => {
  assert.equal(sameOpening(['Built a queue', '**Built** a cache', 'Cut the wait from 9 seconds to 2', 'Ran the rota']), null);
  assert.match(sameOpening(['Built a queue', '**Built** a cache', 'built a parser', 'Ran the rota']), /3 lines open with "built"/);
});

test('a headline is one title and what they build, in at most seven words', () => {
  for (const fine of ['Backend Engineer building payment APIs on Kafka', 'Backend Engineer building developer tools for nurses', 'Backend Engineer: payment APIs, Kafka, on-call', 'Frontend developer', 'Computer engineering graduate: Python backend, PostgreSQL']) assert.equal(longHeadline(fine, approved), null, fine);
  for (const long of ['Senior Product Designer, web developer: forms, prototypes', 'Data Engineer, machine learning engineer running hourly pipelines', 'Senior AI Engineer building search and assistants for claims', 'Backend Engineer who builds payment APIs in Go and runs Kafka for many teams']) assert.ok(longHeadline(long, approved), long);
  for (const role of ['Programmer Analyst', 'Developer Relations Engineer (contract)']) assert.equal(longHeadline(`${role.replace(' (contract)', '')}: developer tools, Kafka`, { ...approved, experience: [{ role, company: 'Kite', dates: '2020 - Now', bullets: [] }] }), null, role);
  assert.equal(headlineProblem('Frontend developer: forms', { ...approved, experience: [{ role: 'Web Designer', company: 'Kite', dates: '2020 - Now', bullets: [] }] }, '# Asha Rao\n\n## Summary\n\nFrontend developer who builds forms.\n\n## Work'), null, 'what they call themselves at the top of their own CV');
});

test('one result stands on a page once, also when a project comes back to fill the room', () => {
  const [cut, again] = ['Cut the menu page **from 9 seconds to under 1 second** with one query', 'Brought the menu page from 9 seconds at dinner time to under 1 second'];
  assert.match(saidTwice([cut, 'Cut the wait from 9 days to 1', again]), /^One result stands there twice: "Cut the menu page/);
  assert.equal(saidTwice([cut, 'Cut the wait from 9 days to 1', 'Used by 9 teams', 'Used by 9 teams of nurses']), null);
  assert.equal(saidTwice([cut, again], new Set([cut, again])), null, 'two lines of their own may repeat each other');
  assert.equal(saidTwice(['Reduced the deploy steps from 10 to 2', 'Reduced the open bugs from 10 to 2']), null, 'two results with the same numbers');
  const written = { experience: [], projects: [{ name: 'Mess app', description: '', bullets: [cut] }], left_out: [] };
  assert.deepEqual(roomForMore([{ name: 'Mess app speed', description: again }, { name: 'Tides', description: 'Draws the tides of a harbour' }], written, 50).map(({ name }) => name), ['Tides']);
});

test('a line can open with the result when their own words give the before and the after', () => {
  const own = ['- Responsible for performance improvement of the tracking service. Earlier p95 was 2.4 seconds, now it is 300 ms. This was done with Redis cache and by removing N+1 calls', '- Cost per application $0.38 -> $0.09 by prompt caching',
    '- Involved in writing unit tests, coverage increased from 35% to 70%', '- Responsible for development and maintenance of the booking service', '- Handled 300 shops and 15 engineers', '- Spend went from $1.2m to $900k with a smaller index', '- Responsible for testing documentation'];
  const left = (line, sourceLine, ...added) => unprovenVerbs({ line, sourceLine, added }, own);
  const says = (...given) => left(...given).length === 0;
  const redis = 'This was done with Redis cache and by removing N+1 calls';
  assert.equal(says('Cut p95 of the tracking service from 2.4 seconds to 300 ms with a Redis cache', redis, 'cut'), true);
  assert.equal(says('Improved p95 of the tracking service from 2.4 seconds to 300 ms', 'Earlier p95 was 2.4 seconds, now it is 300 ms', 'improved'), true);
  assert.equal(says('Brought cost per application from $0.38 to $0.09', 'Cost per application $0.38 -> $0.09 by prompt caching', 'brought'), true);
  assert.equal(says('Developed and maintained the booking service', own[3].slice(2), 'developed', 'maintained'), true);
  assert.equal(says('Helped raise coverage of unit tests from 35% to 70%', own[2].slice(2), 'helped'), true, 'it shares the credit as their line does');
  assert.equal(says('Helped write the unit tests', own[2].slice(2), 'helped'), true);
  assert.equal(says('Took part in writing unit tests', own[2].slice(2), 'took'), true);
  assert.deepEqual(left('Cut p95 from 2.4 seconds to 300 ms and rewrote the tracking service', redis, 'cut', 'rewrote'), ['rewrote'], 'only what is not proven is left');
  const refused = {
    'the wrong way': says('Raised p95 of the tracking service from 2.4 seconds to 300 ms', redis, 'raised'),
    'turned round': says('Raised p95 of the tracking service from 300 ms to 2.4 seconds', redis, 'raised'),
    'part of something they owned': says('Took part in launching the booking service', own[3].slice(2), 'took', 'launching'),
    'help with something else': says('Helped launch unit tests from 35% to 70%', own[2].slice(2), 'helped'),
    'a verb of its own': says('Architected p95 of the tracking service from 2.4 seconds to 300 ms', redis, 'architected'),
    'somebody else did it too': says('Raised coverage of unit tests from 35% to 70%', own[2].slice(2), 'raised'),
    'two counts and no change': says('Cut shops from 300 to 15 engineers', own[4].slice(2), 'cut'),
    'millions and thousands': says('Raised spend from $1.2m to $900k with a smaller index', own[5].slice(2), 'raised'),
    'other work': says('Cut invoices lost by the billing office in Leeds from 2.4 seconds to 300 ms', redis, 'cut'),
    'a duty that is a thing': says('Documented testing', own[6].slice(2), 'documented'),
    'no line of theirs': says('Cut p95 from 2.4 seconds to 300 ms', 'Another line', 'cut'),
  };
  assert.deepEqual(Object.entries(refused).filter(([, passed]) => passed), []);
});

test('the writer is told how many lines the page has for what it chooses', () => {
  const job = { bullets: [], context: 'What they make' };
  assert.equal(roomFor({ page_format: 'a4', experience: [job, { bullets: [] }], skills: [{}], education: [{}] }), 52 - 6 - 3 - 1);
  assert.ok(roomFor({ page_format: 'letter', experience: [job], education: [{}] }) < roomFor({ page_format: 'a4', experience: [job], education: [{}] }));
  assert.equal(roomFor({ page_format: 'a4', experience: [job] }, 2) - roomFor({ page_format: 'a4', experience: [job] }), 52, 'a second page is all room');
});

test('after the last try a line I cannot prove comes off the page, and without a page they hear what to change', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cv-last-try-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const was = process.env.CALLBACK_ROOT;
  process.env.CALLBACK_ROOT = root;
  t.after(() => { if (was === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = was; });
  for (const dir of ['data', 'config', 'modes']) mkdirSync(path.join(root, dir));
  const lines = ['Built the search that 200 people use every day to find a claim', 'Moved the index to a new machine without a minute of downtime'];
  const roles = [{ company: 'Pine Lab', role: 'Research Assistant', dates: 'July 2021 to present', bullets: [lines[0]] }, { company: 'Kitebird Labs', role: 'Research Intern', dates: 'May 2024 to August 2024', bullets: [lines[1]] }].map((job) => ({ ...job, location: 'Pune', context: '' }));
  const cv = { lang: 'en', page_format: 'a4', candidate: { name: 'Tara Quill', title: 'Research Assistant', phone: '', email: 'tara@example.com', location: 'Pune' }, sections: { experience: 'Experience', education: 'Education', skills: 'Skills' }, experience: roles, education: [{ title: 'BSc Physics', org: 'Example College', year: '2020' }], skills: [{ category: '', items: 'Python | SQL' }], projects: [], awards: [], certifications: [] };
  writeFileSync(path.join(root, 'cv.md'), `# CV -- Tara Quill\n\n## Work Experience\n\n${roles.map((job) => `### ${job.company} -- Pune\n\n**${job.role}**\n${job.dates}\n\n- ${job.bullets[0]}\n`).join('\n')}\n## Education\n\n- BSc Physics, Example College (2020)\n\n## Skills\n\n- Python, SQL\n`);
  writeFileSync(path.join(root, 'data', 'cv-approved.json'), JSON.stringify(cv));
  const draft = (last) => ({ headline: 'Research Assistant, search', experience: roles.map((job, i) => ({ job: `${job.role}, ${job.company}`, bullets: i ? [...job.bullets, last] : job.bullets })), projects: [], skills: cv.skills, awards: [], certifications: [], asks: [{ need: 'Search', line: last }], left_out: [] });
  const write = (data) => writeCv({ number: '7', job: { title: 'Engineer', company: 'Lumen Labs' }, post: 'Search', evaluation: {}, ask: async ({ check }) => { const wrong = await check(data, 4); if (wrong) throw Object.assign(new Error('x'), { fix: wrong }); return data; } });
  const made = await write(draft('Cut the cost of the index by 94,772 dollars'));
  const page = readFileSync(path.join(root, made.html), 'utf8');
  assert.deepEqual([page.includes('200 people'), page.includes('downtime'), page.includes('94,772'), made.asks[0].line], [true, true, false, null]);
  // A plea about their own permit is refused, comes off, and is not offered back. Work on permits stays, and so does what they ask for.
  const plea = 'Need an employer who can file for me before that';
  const said = async (data, more = {}) => { const heard = []; const cvFor = await writeCv({ number: '7', job: { title: 'Engineer', company: 'Lumen Labs' }, post: 'Search', evaluation: {}, ...more, ask: async ({ check }) => { for (const attempt of [0, 4]) heard.push(await check(data, attempt)); return data; } }); return { heard, page: readFileSync(path.join(root, cvFor.html), 'utf8'), left: cvFor.left_out.map(({ what }) => what) }; };
  appendFileSync(path.join(root, 'cv.md'), `\n## Notes\n\n- ${plea}\n- Built the visa sponsorship portal for 300 employers\n`);
  const plead = await said(draft(plea));
  assert.match(plead.heard[0], new RegExp(`"${plea}" is about their own permit`));
  assert.deepEqual([plead.page.includes(plea), plead.page.includes('downtime'), plead.left], [false, true, []]);
  // A line that opens with a duty goes back with the reason, and only that line leaves the page when nothing better came. One they typed so stays.
  const duty = await said(draft('Responsible for the visa sponsorship portal for 300 employers'));
  assert.match(duty.heard[0], /"Responsible for the visa sponsorship portal for 300 employers" opens with a duty/);
  assert.deepEqual([duty.page.includes('sponsorship portal'), duty.page.includes('downtime')], [false, true]);
  assert.doesNotMatch((await said(draft('Built the visa sponsorship portal for 300 employers'))).heard[0] ?? '', /own permit/);
  assert.doesNotMatch((await said(draft(plea), { wish: 'Say on it that I need visa sponsorship' })).heard[0] ?? '', /own permit/);
  const answered = 'I will move to Lisbon as soon as I have the job and the visa, about 3 months';
  assert.match((await said({ ...draft(lines[1]), summary: `${answered}.` }, { wish: withTold([{ about: 'Based in Lisbon', words: answered }], null), asked: null })).heard[0], /own permit/, 'an answer that speaks of a visa is no wish to have it on the page');
  let heard;
  await writeCv({ number: '7', job: { title: 'Engineer', company: 'Lumen Labs' }, post: 'Search', evaluation: {}, stillWanted: () => false, ask: async ({ check }) => { heard = await check({ ...draft('x'), experience: [], asks: [] }, 0); } });
  assert.match(heard, /none of their jobs/, 'a page without one of their jobs is no CV');
  // The summary of their history is left out of most pages, and they read that, and can ask for it.
  assert.deepEqual(made.left_out.filter(({ what }) => what === 'Your summary'), []);
  const own = readFileSync(path.join(root, 'cv.md'), 'utf8');
  writeFileSync(path.join(root, 'cv.md'), own.replace('## Work Experience', '## Summary\n\nResearch assistant who built the search. I explain hard things in plain words.\n\n## Work Experience'));
  const fine = { ...draft(lines[1]), experience: roles.map((job) => ({ job: `${job.role}, ${job.company}`, bullets: job.bullets })) };
  assert.match((await write(fine)).left_out[0].why, /already says what you do/);
  // The exams of their school give their room to their work, and they read that, and can ask for them.
  const config = path.join(root, 'config', 'profile.yml');
  const history = readFileSync(path.join(root, 'cv.md'), 'utf8');
  writeFileSync(path.join(root, 'cv.md'), history.replace('(2020)\n', '(2020)\n- Class XII, Example School (2017)\n'));
  writeFileSync(path.join(root, 'data', 'cv-approved.json'), JSON.stringify({ ...cv, education: [...cv.education, { title: 'Class XII', org: 'Example School', year: '2017' }] }));
  const schooled = async (years) => { writeFileSync(config, JSON.stringify({ candidate: { full_name: 'Tara Quill', years_of_experience: years } })); const { html, left_out } = await write(fine); return [readFileSync(path.join(root, html), 'utf8').includes('Class XII'), left_out.some(({ what }) => what === 'Your school exams: Class XII')]; };
  assert.deepEqual([await schooled(5), await schooled(1)], [[false, true], [true, false]]);
  rmSync(config);
  writeFileSync(path.join(root, 'cv.md'), history);
  writeFileSync(path.join(root, 'data', 'cv-approved.json'), JSON.stringify(cv));
  // A half-empty page is asked for again when strong proof was left out for room, and not for a detail that would only fill it.
  const again = async (for_room) => { let wrong; await writeCv({ number: '7', job: { title: 'Engineer', company: 'Lumen Labs' }, post: 'Search', evaluation: {}, stillWanted: () => false, ask: async ({ check }) => { wrong = await check({ ...fine, left_out: [{ what: 'The two days with the log', why: 'A story for the interview', for_room, weak: false }] }, 0); } }); return wrong; };
  assert.equal(await again(false), null);
  assert.match(await again(true), /Page fill/);
  // A page for a job in the United States is on their paper, and one that is only changed stays on the paper it is on.
  const paper = async (more) => { const { json } = await writeCv({ number: '7', job: { title: 'Engineer', company: 'Lumen Labs' }, post: 'Search', evaluation: { where: { countries: ['United States'] } }, ...more, ask: async ({ check }) => { await check(fine, 4); return fine; } }); return JSON.parse(readFileSync(path.join(root, json), 'utf8')).page_format; };
  assert.deepEqual([await paper({}), await paper({ now: cv, wish: 'Say less' }), await paper({ evaluation: {} })], ['letter', 'a4', 'a4']);
  assert.deepEqual((await write({ ...fine, summary: 'Research assistant who built the search that 200 people use every day.' })).left_out, []);
  const offered = async (more) => { let schema; await writeCv({ number: '7', job: { title: 'Research Assistant', company: 'Lumen Labs' }, post: 'Search', evaluation: {}, stillWanted: () => false, ask: async (asked) => { schema = asked.schema; await asked.check(fine, 4); }, ...more }); return 'summary' in schema.properties; };
  assert.deepEqual([await offered({}), await offered({ wish: 'Say at the top what I am, in one sentence' }), await offered({ now: { ...cv, summary: 'Research assistant.' } })], [false, true, true], 'the same kind of work needs none, unless they ask for it or have it already');
  writeFileSync(path.join(root, 'cv.md'), own);
  // With most of the page made up there is no page, and the CV they have stays.
  const claims = ['Led 41 people in Oslo', 'Saved 52 weeks of work', 'Won 63 new clients'];
  await assert.rejects(write({ ...draft('x'), experience: roles.map((job) => ({ job: `${job.role}, ${job.company}`, bullets: claims })), asks: [] }), /Every page I wrote said something I could not find on your CV/);
  // The look for fuller lines comes after a page that is good, so whatever goes wrong in it, that page stays.
  for (const second of [() => { throw new Error('no line'); }, () => ({ lines: [{ n: 1, versions: ['Led 41 people in Oslo'] }] })]) {
    let asked = 0;
    const kept = await writeCv({ number: '7', job: { title: 'Engineer', company: 'Lumen Labs' }, post: 'Search', evaluation: {}, ask: async ({ check, schema }) => {
      if (schema.properties.lines) { asked += 1; return second(); }
      await check({ ...fine, projects: [], experience: fine.experience.map((job, i) => ({ ...job, bullets: i ? ['Moved the index to a new machine'] : job.bullets })) }, 4);
      return fine;
    } });
    assert.deepEqual([asked, readFileSync(path.join(root, kept.html), 'utf8').includes('Moved the index to a new machine<'), existsSync(path.join(root, kept.pdf))], [1, true, true]);
  }
  // Without the browser that draws the pages, nobody is asked to write one.
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = process.execPath; // starts, and is no browser
  t.after(() => { delete process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH; });
  t.mock.method(console, 'error', () => {});
  await assert.rejects(writeCv({ number: '8', job: { title: 'Engineer', company: 'Lumen Labs' }, post: 'Search', evaluation: {}, ask: async () => assert.fail('asked') }), /I cannot make a PDF on this computer/);
  assert.match(whyNoCv('the headline "Chief Engineer" is wrong', ['Chief Engineer']), /at last “Chief Engineer”\. If it is true, add it on the You page/);
  assert.match(whyNoCv('CV is 2 pages; the allowed maximum is 1 page.', []), /could not fit .* Take out an older job/);
});

test('a refused claim takes its own line off the page and no true one, and the page says what went', () => {
  const job = (role, company, dates, ...bullets) => ({ role, company, dates, bullets });
  const approved = { candidate: { title: 'Engineer' }, experience: [job('Research Intern', 'Fern', 'May 2020 to July 2020', 'Read papers'), job('Senior Engineer', 'Kite', '2022 to present', 'Built the vector index for 12 teams', 'Cut the wait to 12 seconds')] };
  const draft = (...bullets) => ({ headline: 'Chief Engineer', experience: [{ job: 'Senior Engineer, Kite', bullets }], projects: [], awards: [], certifications: [], skills: [{ category: 'Data', items: 'pgvector | Kafka' }], asks: [], left_out: [] });
  const page = withoutLines(draft('Showed the results to the CTO', 'Built the vector index for 12 teams'), ['CTO', 'Chief Engineer'], approved);
  assert.deepEqual([page.experience[0].bullets, page.skills[0].items, page.headline], [['Built the vector index for 12 teams'], 'pgvector | Kafka', 'Senior Engineer'], 'not "vector", and the newest title');
  assert.deepEqual(page.left_out, [{ what: 'Showed the results to the CTO', why: 'I could not find “CTO” in your history.' }]);
  const line = 'Cut the wait from 9 seconds to 2';
  assert.deepEqual(withoutLines(draft('Built the vector index for 12 teams', line.replace('9 seconds to 2', '**9 seconds to 2**')), [line], approved).left_out, [{ what: line, why: 'I could not find this in your history.' }], 'read as a sentence, and said once');
  assert.deepEqual(withoutLines(draft('Cut the wait to 12 seconds', 'Led 12 of the engineers'), ['12 engineers'], approved).experience[0].bullets, ['Cut the wait to 12 seconds'], 'the figure alone is no reason');
  assert.deepEqual(withoutLines(draft('Led 40 people'), ['40 people'], approved).experience[0].bullets, ['Built the vector index for 12 teams'], 'a job never leaves the page');
});

test('a page is written again for the room on it only when the room shows and something could fill it', () => {
  const polish = 'Page fill: 70% of the page is used. Line check: one line ends in a single word.';
  assert.equal(workLeft({ polish, fill: 70 }, 5), polish);
  assert.equal(workLeft({ polish, fill: 70 }, 3), 'Line check: one line ends in a single word.', 'three more bullets do not fill it');
  assert.deepEqual([workLeft({ polish, fill: 42 }, 1), workLeft({ polish, fill: 42 }, 0)], [polish, 'Line check: one line ends in a single word.'], 'on a half-empty page anything helps');
  assert.equal(workLeft({ polish, fill: 89 }, 5), 'Line check: one line ends in a single word.');
  assert.equal(workLeft({ polish, fill: 70 }, 0), 'Line check: one line ends in a single word.');
  assert.equal(workLeft({ polish: 'Page fill: 88% of the page is used.', fill: 88 }, 5), null);
  assert.equal(workLeft({ polish: null, fill: 95 }, 5), null);
  assert.equal(workLeft({ polish: 'Page fill: the second page is only 8% used.', fill: 108 }, 1), 'Page fill: the second page is only 8% used.');
  assert.equal(workLeft({ polish: null, fill: 160 }, 5), null);
  const short = 'Line check: "Cut the wait …" ends on a line holding only a word or two';
  assert.equal(workLeft({ polish: `${short} ${short} `, fill: 95 }, 5), null, 'a lone word is not worth a try of its own');
  assert.equal(workLeft({ polish: `${short} Line check: "Built it …" runs to 3 lines (limit 2)`, fill: 95 }, 5), `${short} Line check: "Built it …" runs to 3 lines (limit 2)`);
});

test('a project keeps the link of their own CV, and a page with room takes more of their projects', () => {
  const [linked, plain, long] = [{ name: '[Kite](https://example.com/kite): Wind maps', badge: '2025', description: 'Draws the wind.' }, { name: 'Tide: Harbour tables', badge: '2024', description: 'Reads old tables.' }, { name: 'Moss', badge: '2023', description: 'x'.repeat(240) }];
  const own = { ...approved, projects: [linked, plain, long] };
  const written = { headline: 'AI Engineer', experience: [], projects: [{ ...linked, name: 'Kite: Wind maps' }], skills: [], awards: [], certifications: [] };
  assert.equal(cvPayload(own, written).projects[0].name, linked.name);
  assert.deepEqual(roomForMore(own.projects, written, 93), [], 'full enough');
  assert.deepEqual(roomForMore(own.projects, written, 91), [plain], 'the long one does not fit');
  assert.deepEqual(roomForMore(own.projects, written, 80), [plain, long]);
  const left = (weak) => ({ ...written, awards: [], left_out: [{ what: plain.name, why: 'Many make this', weak }, { what: '100 days of code', why: 'Many do this', weak }] });
  assert.deepEqual([roomForMore(own.projects, left(true), 80), roomForMore(own.projects, left(false), 80).length], [[long], 2], 'what makes them look weaker stays off');
  const days = { title: 'Completed 100 days of code', org: '' };
  assert.deepEqual([awardsForRoom([days], left(true), 80), awardsForRoom([days], left(false), 80)], [[], [days]]);
});

test('a talk has its year at the right, once, and no full stop after its title', () => {
  const awards = (line) => firstCv(`# Tara Quill\n\n## Work Experience\n\n### Kite -- Pune\n\n**Engineer**\n2021 - Now\n\n- Built maps\n\n## Publications & Talks\n\n- ${line}\n`).awards[0];
  assert.deepEqual(['Talk about tides at a user group, 2023.', 'Maps of wind (June 2024)', 'Best paper, Kite Inc.', 'Reviewer for the Journal of Air (2019 - 2023)', 'Tide Days 2022'].map(awards), [
    { title: 'Talk about tides at a user group', year: '2023', org: '' }, { title: 'Maps of wind', year: 'June 2024', org: '' }, { title: 'Best paper, Kite Inc.', org: '' }, { title: 'Reviewer for the Journal of Air (2019 - 2023)', org: '' }, { title: 'Tide Days 2022', org: '' }]);
  const made = cvPayload({ ...approved, awards: [{ title: 'Maps of wind', year: '2024', org: '' }] }, { ...written, awards: [{ title: 'Maps of wind', org: 'Journal of Air, 2024' }] });
  assert.deepEqual(made.awards, [{ title: 'Maps of wind', org: 'Journal of Air', year: '2024' }]);
});

test('a page with room takes their awards and papers, and does not call them left out', () => {
  const [paper, win, talk] = [{ title: '[Kite: maps of wind](https://example.com/p)', org: 'Journal of Air' }, { title: "Won 1st of 32 teams in NCI's Data Challenge", org: '' }, { title: 'Talk: Wind', org: 'AirConf 2026' }];
  const written = { projects: [], awards: [{ title: 'Kite: maps of wind', org: 'Journal of Air' }], left_out: [{ what: 'First place in the NCI Data Challenge', why: 'Not agents' }, { what: 'The NCI classifiers, at ~95% accuracy', why: 'x' }, { what: 'The Moss project', why: 'x' }] };
  assert.deepEqual(awardsForRoom([paper, win, talk], written, 92), [win, talk]);
  assert.deepEqual(awardsForRoom([paper, win, talk], written, 95), [win]);
  assert.deepEqual([awardsForRoom([paper, win, talk], written, 97), awardsForRoom([paper, win, talk], written, 130)], [[], []]);
  const fuller = withAwards(written, [win]);
  assert.deepEqual([fuller.awards.length, fuller.left_out.map(({ what }) => what)], [2, ['The NCI classifiers, at ~95% accuracy', 'The Moss project']]);
});

test('two pages are for someone who chose them and has more than ten years, and a page that is there stays as long as it is', () => {
  const pages = (years, max_pages) => pagesOf({ candidate: { years_of_experience: years }, cv: { max_pages } });
  assert.deepEqual([pages(14, 2), pages(14, 1), pages(14), pages(10, 2), pages(null, 2)], [2, 1, 1, 1, 1]);
  assert.deepEqual([pagesFor({ fill: 160 }), pagesFor({ fill: 96 }), pagesFor({ fill: null }), pagesFor(null)], [2, 1, 1, 9]);
});

test('a job with no dates on their CV takes the ones they wrote in cv.md, and no other fact changes', () => {
  const cv = { experience: [{ company: 'Paper Kite Web', role: 'Internship', dates: '', bullets: ['Made React pages'] }, { company: 'Lumen Labs', role: 'Engineer', dates: '2024 - Present', bullets: [] }] };
  const written = (dates) => `# CV -- Asha Example\n\n## Work Experience\n\n### Paper Kite Web\n\n**Internship**\n${dates}\n\n- Made pages\n\n### Lumen Labs\n\n**Engineer**\n2023 - Present\n`;
  assert.deepEqual(withDates(cv, written('Jun 2026 - Jul 2026')).experience, [{ ...cv.experience[0], dates: 'Jun 2026 - Jul 2026' }, cv.experience[1]]);
  assert.equal(withDates(cv, written('')).experience[0].dates, '');
});

test('time away has its dates in the way of the jobs around it', () => {
  const dated = (job, away) => withDates({ experience: [{ company: 'Lumen Labs', role: 'Engineer', dates: job }, { company: 'Family care leave', role: 'Career break', dates: away }] }, '').experience[1].dates;
  assert.deepEqual([dated('10/2021 - Present', 'August 2020 - September 2021'), dated('10.2021 - Present', 'Since June 2023'), dated('Oct 2021 - Present', 'August 2020 - September 2021'), dated('10/2021 - Present', 'Summer 2020')],
    ['08/2020 - 09/2021', 'Since 06.2023', 'August 2020 - September 2021', 'Summer 2020']);
});

test('a job that goes on is known by every way people write it', () => {
  for (const dates of ['Mar 2021 - Present', "Jan'22 – till date", 'Since 2021', '2021 -']) {
    assert.equal(jobsOf(`## Experience\n### Bluepeak -- Pune\n**Engineer**\n${dates}\n- Built a thing\n`)[0].dates, dates);
    assert.ok(goesOn(dates), dates);
  }
  assert.ok(!goesOn('2019 - 2021') && !goesOn('2 months') && !goesOn(''));
});

test('where the jobs fill little of the page, a project has bullets, and each is held to what a bullet of a job is', () => {
  const job = (n) => ({ company: 'Kite', role: 'Intern', dates: '2025', bullets: Array(n).fill('Fixed the search') });
  const tide = { name: 'Tide Tables', badge: '', description: 'Draws the tides of 70 years' };
  const offered = (jobs, projects = [tide], more = []) => 'bullets' in cvSchema({ experience: jobs, projects }, [], null, false, ...more).properties.projects.items.properties;
  assert.deepEqual([offered([]), offered([job(8)]), offered([job(9)]), offered([job(9)], [tide], [true]), offered([], [])], [true, true, false, true, false]);
  const data = { headline: 'Intern', experience: [], projects: [{ ...tide, bullets: ['Read 41 harbours by hand', 'Chose a map over a list'] }], awards: [], certifications: [], skills: [], asks: [], left_out: [] };
  const page = cvPayload({ candidate: {}, experience: [], projects: [tide] }, data);
  assert.deepEqual(plainLines(page), ['Tide Tables: Draws the tides of 70 years', 'Read 41 harbours by hand', 'Chose a map over a list']);
  assert.match(pageText(page), /^Tide Tables: Draws the tides of 70 years\n- Read 41 harbours by hand\n- Chose/m);
  const kept = ({ projects: [{ bullets }] }) => bullets;
  assert.deepEqual(kept(withoutLines(data, ['41'], { experience: [], candidate: {} })), ['Chose a map over a list'], 'the line goes and the project stays');
  assert.deepEqual(kept(withoutLong(data, overTwoLines('Line check: "Chose a map…" runs to 3 lines (limit 2)', data))), ['Read 41 harbours by hand']);
  const named = (own) => cvPayload({ candidate: {}, experience: [], projects: [{ ...tide, name: own }] }, { ...data, projects: [{ ...tide, name: '[Tide Tables](https://example.com/found)' }] }).projects[0].name;
  assert.deepEqual([named('Tide Tables'), named('[Tide Tables](https://example.com/own)')], ['[Tide Tables](https://example.com/found)', '[Tide Tables](https://example.com/own)'], 'an address found in their history stays, and their own link wins');
});

test('years in a headline stand only beside tools they used at work for that long', () => {
  const their = { experience: [{ role: 'Software Developer', company: 'Fern', dates: '2015 - 2020', bullets: ['Built the booking page in Java'] }, { role: 'Software Developer', company: 'Pine', dates: '2012 - 2015', bullets: ['Made shops in PHP and Java'] }] };
  const wrong = (headline, facts = '') => yearsOfTools(headline, their, facts);
  assert.match(wrong('Software Developer, about 8 years: Java, PHP, React'), /8 years of PHP and of React, and their jobs show fewer/);
  assert.deepEqual([wrong('Software Developer, about 8 years: Java'), wrong('Software Developer: Java, React'), wrong('Software Developer, 8 years'), wrong('Software Developer, 8 years: Java, PHP', '- PHP for 8 years, also for friends')], [null, null, null, null]);
});

test('dates for a job without any leave the other job with that title at that company as it is', () => {
  const cv = '## Experience\n\n### Kite -- Pune\n\n**Engineer**\n2018 - 2019\n\n- A\n\n### Kite -- Berlin\n\n**Engineer**\n\n- B\n';
  assert.equal(datedJob(cv, { company: 'Kite', role: 'Engineer' }, '2021 - 2022'), cv.replace('**Engineer**\n\n- B', '**Engineer**\n2021 - 2022\n\n- B'));
});

test('a job inside a remark is out of use, and no CV brings it back', () => {
  const cv = '# CV -- Tara Quill\n\n## Work Experience\n\n### Kite -- Pune\n\n**Engineer**\n2021 - Now\n\n- Built maps\n\n<!--\n### Old Mill -- Pune\n\n**Clerk**\n2019 - 2020\n\n- Filed papers\n\n## Awards\n\n- Best clerk (2020)\n-->\n\n## Skills\n\n- Python\n';
  assert.deepEqual(jobsOf(cv).map(({ company, bullets }) => [company, bullets]), [['Kite', ['Built maps']]]);
  assert.deepEqual(firstCv(cv).awards, []);
  assert.equal(firstCv(cv).skills.length, 1);
});

test('a promotion written under one company heading is two jobs, and a dated project inside a job is none', () => {
  const cv = '## Experience\n\n### Kite -- Pune\n\n**Senior Engineer**\nMar 2024 - Now\n\n- Led search\n\n**Engineer**\nJul 2021 - Feb 2024\n\n- Built the index\n';
  const jobs = (text) => jobsOf(text).map(({ company, location, role, dates, bullets }) => [company, location, role, dates, bullets]);
  assert.deepEqual(jobs(cv), [['Kite', 'Pune', 'Senior Engineer', 'Mar 2024 - Now', ['Led search']], ['Kite', 'Pune', 'Engineer', 'Jul 2021 - Feb 2024', ['Built the index']]]);
  assert.equal(jobs(cv.replace('Mar 2024 - Now', '2022 - 2024').replace('Jul 2021 - Feb 2024', '2020 - 2022')).length, 2, 'years alone, and one year in both');
  assert.deepEqual(jobs(cv.replace('**Engineer**\nJul 2021 - Feb 2024', '**Search rewrite**\nMay 2024 - Aug 2024')), [['Kite', 'Pune', 'Senior Engineer', 'Mar 2024 - Now', ['Led search', 'Built the index']]]);
  assert.equal(datedJob(cv, { company: 'Kite', role: 'Engineer' }, 'Aug 2021 - Feb 2024', 'Jul 2021 - Feb 2024'), cv.replace('Jul 2021', 'Aug 2021'), 'the dates of the earlier title can be put right');
});
