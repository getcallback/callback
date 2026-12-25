import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildCv, countedThere, headlineProblem, cvPayload, cvSchema, factFixes, joined, largerType, mixed, publishCv, roomFor, sameNeeds, toldAfter, unheldTitles, unproven, whyNoCv, withDates, withoutLines, withTold, workLeft, writeCv } from '../../agent/cv.mjs';
import { approvedCv } from '../../agent/person.mjs';
import { pageText } from '../../agent/review.mjs';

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

test('a CV cannot claim a rank, an employer, a tool, a project or a clearance their history lacks', () => {
  const facts = '# Projects\n- **Pine Search**: a search tool in Go for\n  library catalogues, with [a demo](https://pine.example)\n\n# Work\n- Built the billing service in Go, used by 40 people\n- Tools: OpenSSL, Postgres';
  const given = { ...approved, projects: [], awards: [], certifications: [] };
  const page = { headline: 'AI Engineer', experience: [{ job: 'Senior Engineer, Lumen Labs', bullets: ['Built the billing service in Go'] }], projects: [], skills: [], awards: [], certifications: [] };
  const check = (change) => unproven(cvPayload(given, { ...page, headline: 'Senior Engineer, billing', ...change }), given, facts);
  assert.deepEqual(check({}), { wrong: null, fresh: [] });
  assert.match(check({ headline: 'Billing and Go' }).wrong, /names no job title.*Senior Engineer, Engineer\./);
  assert.match(check({ headline: 'Engineer since 2019' }).wrong, /has a year/);
  assert.match(check({ headline: 'Principal Engineer' }).wrong, /says "principal"/);
  assert.match(check({ headline: 'Engineer, PhD' }).wrong, /says "phd"/);
  assert.match(check({ headline: 'Engineer, ex-Google' }).wrong, /names "Google", where they have not worked/);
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
  assert.equal(page, 'Engineer\nEngineer, Lumen, 2024 - Present\nA lab.\n- Built agents for Kite\nOrbit (team of 3): Fast\nBSc, Example College, 2021\nCloud exam\nTools: Go | SQL');
  // Nothing stops at a colon or a comma that has nothing after it.
  assert.equal(pageText({ candidate: { title: 'Engineer' }, experience: [{ role: 'Engineer', company: 'Lumen', dates: '', bullets: [] }], projects: [{ name: 'Orbit', description: '' }], skills: [{ category: '', items: 'Go' }] }), 'Engineer\nEngineer, Lumen\nOrbit\nGo');
});

test('a finished CV replaces its draft in the index, under its report number', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cv-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  mkdirSync(path.join(root, 'output', '.draft-x'), { recursive: true });
  writeFileSync(path.join(root, 'data', 'pdf-index.tsv'), '# header\n\toutput/.draft-x/cv.pdf\toutput/.draft-x/cv.html\ta4\t2026-01-01\tcv\n');
  const files = (dir, name) => Object.fromEntries(['json', 'html', 'pdf'].map((kind) => [kind, path.join(root, 'output', dir, `${name}.${kind}`)]));
  const draft = files('.draft-x', 'cv');
  for (const file of Object.values(draft)) writeFileSync(file, 'x');
  await publishCv(draft, files('', '012-lumen-cv-a-2026-01-01'), { root });
  const rows = readFileSync(path.join(root, 'data', 'pdf-index.tsv'), 'utf8').trim().split('\n');
  assert.equal(rows.length, 2);
  assert.match(rows[1], /^012\toutput\/012-lumen-cv-a-2026-01-01\.pdf\t/);
});

test('the next page for a job is held to the same needs, and a line that is still there still proves its own', () => {
  const page = { candidate: { title: 'Engineer' }, experience: [{ dates: '2021 - Now', bullets: ['Built the search that 200 people use every day'] }] };
  const before = [{ need: 'Search', line: 'Built the search that 200 people use every day' }, { need: '4+ years', line: '2021 - Now' }, { need: 'Go', line: 'Wrote a service in Go' }, { need: 'SQL', line: null }];
  const now = [{ need: 'SQL', line: 'Python | SQL' }, { need: 'Search', line: null }];
  assert.deepEqual(sameNeeds(now, before, page).map(({ need, line }) => [need, Boolean(line)]), [['Search', true], ['4+ years', true], ['Go', false], ['SQL', true]]);
  assert.equal(sameNeeds(now, [], page), now, 'the first page sets them');
  assert.deepEqual(cvSchema(approved, ['Go']).properties.asks.items.properties.need.enum, ['Go']);
});

test('a title on any line of the page has to stand in their history, and a short form of it is fine', () => {
  const page = { summary: 'Senior engineer who ships.', experience: [{ context: '', bullets: ['Staff engineer for **payments**', 'Reported to the head of data', 'Mentored two junior engineers'] }], projects: [{ name: 'Kite', description: 'A tool', badge: 'Tech Lead' }], skills: [{ items: 'Go | SQL' }] };
  assert.deepEqual(unheldTitles(page, 'Senior Software Engineer at Lumen. My manager was the head of data.').map(({ value }) => value), ['staff engineer', 'tech lead']);
});

test('two true lines in one are theirs to check, and a stronger verb is not', () => {
  const own = '- Cut the endpoint to 140 ms by removing a lock and batching writes\n- Solved 350+ problems on LeetCode\n- Helped with the launch';
  assert.equal(joined({ kind: 'drift', value: 'own the ledger; removed a lock and batched writes', added: ['removed', 'batched'] }, own), true);
  assert.equal(joined({ kind: 'tool', value: '350+ problems solved on leetcode' }, own), true);
  assert.equal(joined({ kind: 'drift', value: 'led the launch', added: ['led'] }, own), false);
  assert.equal(joined({ kind: 'scope', value: 'removed the launch' }, own), false);
});

test('a line that brings one project together is not theirs to check, and one that mixes two is', () => {
  const facts = '# CV -- Asha Example\n\n## Work Experience\n\n### Tidewater Systems -- Pune\n\n**Project 1: Orderly (Client: a shop in the US)**\nEnvironment: ReactJS, Redux\n\n- Made the common table component, with sorting and export\n- The order page opens in 2 seconds, down from 12\n\n**Project 2: Claimwell (Client: Leading insurance company, UK)**\nDuration: Dec 2023 - Feb 2024\nEnvironment: AngularJS, Bootstrap\n\n- Worked on bug fixing and enhancements\n- Closed ServiceNow tickets within SLA';
  const one = 'Fixed bugs and made enhancements in AngularJS and Bootstrap on Claimwell, for a leading insurance company in the UK, from December 2023 to February 2024; closed ServiceNow tickets within SLA';
  const two = 'Made the common table component in Bootstrap, which closed ServiceNow tickets in 2 seconds';
  const payload = { experience: [{ bullets: [`${one}. Kept it in step with **Redux**, and with sorting.`, two] }], projects: [] };
  // The engine reads the page without its markup, which leaves a space before a comma.
  assert.deepEqual(mixed([`${one}. Kept it in step with Redux , and with sorting`, two], payload, facts), ['Kept it in step with Redux, and with sorting.', two]);
  assert.deepEqual(mixed([one], { experience: [{ bullets: [one] }], projects: [] }, facts), []);
});

test('a rejected claim goes back with what the history says', () => {
  const text = factFixes({ invented: ['40 people'], unsupportedFacts: [{ kind: 'drift', value: 'led the launch', added: ['led'], sourceLine: '- Helped with the launch' }, { kind: 'tool', value: 'Rust' }], forbidden: ['Project X'] });
  assert.match(text, /"40 people" is not in their history/);
  assert.match(text, /\(led\)\. Their history says: "Helped with the launch"/);
  assert.match(text, /The tool "Rust"/);
  assert.match(text, /Take out "Project X"/);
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
  assert.match((await buildCv(cv, files)).needs, /^Your CV has no email address, .* Add it on the You page/);
  // A title they never held is stopped here, whoever wrote it: this is where saving a page by hand and writing one meet.
  const titled = async (title, bullet = lines[0]) => (await buildCv({ ...cv, candidate: { ...cv.candidate, email: 'tara@example.com', title }, experience: [{ ...cv.experience[0], bullets: [bullet, ...lines.slice(1)] }] }, files)).facts?.unsupportedFacts.map(({ kind, title: says, value }) => [kind, says ?? value]);
  assert.deepEqual(await titled('Principal Engineer, search'), [['headline', 'Your history does not back up "principal".']]);
  assert.deepEqual(await titled('Tech Lead'), [['headline', '"Tech Lead" names no job title from your history.']]);
  assert.deepEqual(await titled('Engineer looking for search work', 'As tech lead, built the search that 200 people use every day to find a claim'), [['title', 'tech lead']]);
  const other = { ...cv, candidate: { ...cv.candidate, email: 'tara@example.com' }, experience: [{ ...cv.experience[0], dates: '2019 - Now' }] };
  assert.match((await buildCv(other, files)).needs, /^Your CV says ".*2019 - now", and cv\.md does not say that any more/i);
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'candidate:\n  full_name: "Tara Quill"\n  email: "tara@example.com"\n  phone: "+91 90000 00000"\n');
  assert.deepEqual([approvedCv(root).candidate.email, approvedCv(root).candidate.phone], ['tara@example.com', '+91 90000 00000']);
  // A page with little on it is printed larger, unless they chose a size. One that is nearly full stays as it was.
  const [short, sized] = [() => readFileSync(files.html, 'utf8').includes('--font-size: 10pt;'), { ...cv, candidate: { ...cv.candidate, email: 'tara@example.com' } }];
  const roomy = await buildCv(sized, files);
  assert.deepEqual([short(), roomy.fill < 70], [true, true], JSON.stringify(roomy));
  const many = Array.from({ length: 40 }, (_, i) => lines[i % 3]);
  const full = await buildCv({ ...sized, experience: [{ ...cv.experience[0], bullets: many }] }, files);
  assert.deepEqual([short(), full.fill >= 70], [false, true], JSON.stringify(full));
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'style:\n  font_size: 9pt\n');
  assert.equal(largerType(), null);
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'candidate:\n  email: "jane@example.com"\n');
  assert.equal(approvedCv(root).candidate.email, '', 'the address of callback\'s example is nobody\'s');
});

test('a number they gave without its noun is theirs, when the same line speaks of the thing', () => {
  const lines = ['14 or 15 screens I did myself, total was around 40'];
  assert.deepEqual(['40 screens', '14 screens', '40 customers', '400 screens'].map((claim) => countedThere(claim, lines)), [true, false, false, false]);
  assert.equal(countedThere('40 screens', ['I built screens for 40 hospitals']), false, 'the number counts something else');
  assert.equal(countedThere('200 users', ['Cut the wait for users to under 200, measured in ms.']), false, 'nothing calls it the total');
  assert.deepEqual([['12 engineers', 'Runs the rota with two other engineers, and cut the wait from 50 minutes to 12.'], ['4000 engineers', 'Built it for 6 engineers; daily users are now around 4000.']].map(([claim, line]) => countedThere(claim, [line])), [false, false], 'they have a number of their own');
});

test('the writer is told how many lines the page has for what it chooses', () => {
  const job = { bullets: [], context: 'What they make' };
  assert.equal(roomFor({ page_format: 'a4', experience: [job, { bullets: [] }], skills: [{}], education: [{}] }), 56 - 6 - 3 - 1);
  assert.ok(roomFor({ page_format: 'letter', experience: [job], education: [{}] }) < roomFor({ page_format: 'a4', experience: [job], education: [{}] }));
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
  assert.deepEqual(withoutLines(draft('Cut the wait to 12 seconds', 'Led 12 of the engineers'), ['12 engineers'], approved).experience[0].bullets, ['Cut the wait to 12 seconds'], 'the figure alone is no reason');
  assert.deepEqual(withoutLines(draft('Led 40 people'), ['40 people'], approved).experience[0].bullets, ['Built the vector index for 12 teams'], 'a job never leaves the page');
});

test('a page is written again for the room on it only when the room shows and something could fill it', () => {
  const polish = 'Page fill: 70% of the page is used. Line check: one line ends in a single word.';
  assert.equal(workLeft({ polish, fill: 70 }, true), polish);
  assert.equal(workLeft({ polish, fill: 89 }, true), 'Line check: one line ends in a single word.');
  assert.equal(workLeft({ polish, fill: 70 }, false), 'Line check: one line ends in a single word.');
  assert.equal(workLeft({ polish: 'Page fill: 88% of the page is used.', fill: 88 }, true), null);
  assert.equal(workLeft({ polish: null, fill: 95 }, true), null);
});

test('a job with no dates on their CV takes the ones they wrote in cv.md, and no other fact changes', () => {
  const cv = { experience: [{ company: 'Paper Kite Web', role: 'Internship', dates: '', bullets: ['Made React pages'] }, { company: 'Lumen Labs', role: 'Engineer', dates: '2024 - Present', bullets: [] }] };
  const written = (dates) => `# CV -- Asha Example\n\n## Work Experience\n\n### Paper Kite Web\n\n**Internship**\n${dates}\n\n- Made pages\n\n### Lumen Labs\n\n**Engineer**\n2023 - Present\n`;
  assert.deepEqual(withDates(cv, written('Jun 2026 - Jul 2026')).experience, [{ ...cv.experience[0], dates: 'Jun 2026 - Jul 2026' }, cv.experience[1]]);
  assert.equal(withDates(cv, written('')).experience[0].dates, '');
});
