import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { countGaps, covered, findCourses, findMissing, firstCv, githubWork, hardened, importCv, leftOff, nearYears, onPage, placeEntry, planProblem, proposeEntries, proposeFromAnswers, readGaps, schoolExams, skillNamed, stillMissing, thinLines, whatWorked, dropped, withMarks } from '../../agent/grow.mjs';
import { withLinks } from '../../web/src/lib/pdf-text.mjs';

const CV = `# CV -- Asha Example

## Work Experience

### Northwind -- Pune

**Senior Engineer**
2024 - Now

- Runs Python services

### Northwind -- Pune

**Engineer**
2022 - 2024

- Wrote tests

## Projects

- **Kite** (Open Source) -- A small thing
`;

test('counts each missing skill once a job, leaving out what the CV shows and what one job alone wants', () => {
  const job = (id, score, ...missing) => ({ id, company: id, title: 'AI Engineer', score, read: { missing } });
  const { gaps } = countGaps([
    job('a', 3.6, 'No Kubernetes in production', 'k8s operators', 'Voice products'),
    job('b', 4.4, 'Has not run K8s', 'Python at scale'),
    job('c', 4, 'Rust', 'Speech recognition'),
  ], CV);
  assert.deepEqual(gaps.map((gap) => [gap.skill, gap.jobs.map((j) => j.id)]), [['Kubernetes', ['b', 'a']], ['Voice and speech', ['c', 'a']]]);
  assert.equal(gaps[0].jobs[1].words, 'No Kubernetes in production');
  const ai = [job('a', 4, 'Daily use of AI coding assistants'), job('b', 4, 'Copilot or Cursor'), job('c', 4, 'Database cursors')];
  assert.deepEqual(countGaps(ai, CV).gaps.map((gap) => [gap.skill, gap.jobs.length]), [['AI coding tools', 2]]);
});

test('a skill that they have shown since I read a post is not missing any more', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'since-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'config'));
  const asked = ['Kubernetes', 'No Kubernetes in production', 'Has not run k8s', 'Terraform', '5+ years of Kubernetes', 'Kubernetes and Rust', 'Published research'];
  const left = (line, strengths = []) => {
    writeFileSync(path.join(root, 'cv.md'), `${CV}\n${line}\n`);
    writeFileSync(path.join(root, 'config/profile.yml'), JSON.stringify({ target_roles: { primary: ['Kubernetes Engineer'] }, narrative: { superpowers: strengths } }));
    return stillMissing(asked, root);
  };
  assert.deepEqual(left(''), asked, 'a job they want proves nothing');
  for (const line of ['- I have never used Kubernetes in production', '- "No, no Kubernetes in production"', '- Still learning Kubernetes']) assert.deepEqual(left(line), asked);
  for (const line of ['- Moved the shop to Kubernetes', '- Moved machine learning to Kubernetes with no downtime']) assert.deepEqual(left(line), asked.filter((words) => !['Kubernetes', 'Has not run k8s'].includes(words)));
  assert.deepEqual(left('- Ran Kubernetes in production for two teams'), asked.slice(3));
  assert.deepEqual(left('', ['Terraform for every server']), asked.filter((words) => words !== 'Terraform'));
});

test('a skill that a company named in its no counts on its own, until a line about their work shows it', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'no-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data', 'applications'), { recursive: true });
  const cv = `${CV}\n## Skills\n\n- PostgreSQL, React\n`;
  const says = (text, more = {}) => writeFileSync(path.join(root, 'data/applications/001.json'), JSON.stringify({ n: '001', company: 'Fig', title: 'React Developer', replies: [{ kind: 'rejection', kept: '2026-01-05', text, ...more }] }));
  const named = (cvText = cv) => { writeFileSync(path.join(root, 'cv.md'), cvText); return readGaps(root, undefined, []).gaps.map(({ skill, no }) => [skill, no.company, no.words]); };
  says('We liked your React work. For the React Developer role we chose candidates who have used PostgreSQL in production. Good luck.');
  assert.deepEqual(named(), [['PostgreSQL', 'Fig', 'candidates who have used PostgreSQL in production']], 'their list has it, and nothing they built shows it');
  assert.deepEqual(named(cv.replace('- Wrote tests', '- Moved the orders to PostgreSQL')), []);
  says('We chose candidates who more closely match the React Developer role.');
  assert.deepEqual(named(), [], 'the name of the job is no reason');
  says('We chose people with deeper PostgreSQL knowledge.', { kept: null });
  assert.deepEqual(named(), [], 'a no they took back');
});

test('keeps a course only when its page opens and shows its title, and asks once more for the rest', async () => {
  const pages = { 'https://a.example/k8s': '<title>Learn Kubernetes Basics</title>', 'https://b.example/kafka': 'Page not found', 'https://c.example/kafka': 'Kafka 101 by the makers' };
  const fetchPage = async (url) => { if (!pages[url]) throw new Error('HTTP 404'); return { bytes: Buffer.from(pages[url]) }; };
  const course = (title, url) => ({ title, by: 'Makers', url, after: 'Run it.' });
  const asked = [];
  const ask = async ({ check, prompt }) => {
    assert.match(prompt, /^Today is \w+ \d{4}\.\n\n- Kubernetes\n- Kafka\n- Spark$/, 'the day, so that a search finds what is right today, and nothing about the person');
    asked.push(await check({ skills: [{ skill: 'Kubernetes', courses: [course('Learn Kubernetes Basics', 'https://gone.example'), course('Learn Kubernetes Basics', 'https://a.example/k8s')] }, { skill: 'Kafka', courses: [course('Kafka 101', 'https://b.example/kafka')] }] }, 0));
    asked.push(await check({ skills: [{ skill: 'Kafka', courses: [course('Kafka 101', 'https://c.example/kafka')] }] }, 1));
  };
  const found = await findCourses(['Kubernetes', 'Kafka', 'Spark'], { ask, fetchPage });
  assert.deepEqual([...found].map(([skill, { url }]) => [skill, url]), [['Kubernetes', 'https://a.example/k8s'], ['Kafka', 'https://c.example/kafka']]);
  assert.match(asked[0], /still need a course for Kafka, Spark.*gone\.example, https:\/\/b\.example\/kafka/);
  assert.equal(asked[1], null);
});

test('a project ends in a CV line whose results are blank, and no blank reaches the CV', async () => {
  const entry = (line, more) => ({ skill: 'Kafka', worth_it: true, why: 'a', first_step: 'b', project: 'c', at_work: null, line, proof: 'd', ...more });
  const wrong = (made) => planProblem([made], ['Kafka'], 'Two jobs ask for it');
  const line = 'Built a queue on [number of cases] real orders, and lost [result] against [result] for the simple one';
  assert.equal(wrong(entry(line)), null);
  assert.match(wrong(entry('Built a queue that loses no order')), /nobody has measured/);
  assert.match(wrong(entry(`${line}, in 40 ms`)), /number 40/);
  assert.equal(wrong(entry(null, { worth_it: false })), null, 'nothing to build, so no line');
  assert.match(wrong(entry(line, { skill: 'Rust' })), /exactly these skills/);

  const place = (text) => placeEntry(CV, { section: 'Projects', role: null, title: 'Lark', entry: `- **Lark** -- ${text}` });
  assert.throws(() => place('A queue tried on [number] orders'), /Fill in \[number\] first/);
  assert.match(place('A queue, [on the web](https://lark.example)'), /Lark/, 'a link is not a blank');
  const root = mkdtempSync(path.join(tmpdir(), 'callback-blank-'));
  writeFileSync(path.join(root, 'cv.md'), CV);
  const given = 'A queue tried on [number] orders';
  const ask = async ({ check }) => check({ entries: [{ section: 'Projects', role: null, title: 'Lark', entry: `- ${given}`, facts: [{ fact: 'x', quote: 'A queue' }] }], questions: [] });
  assert.match(await proposeEntries({ given, from: 'what they typed' }, root, ask), /\[number\] is a blank they did not fill in/);
  // A line for the CV opens with what they did. The same line on a CV they paste is theirs.
  const adds = (typed) => proposeEntries({ given: typed, from: 'what they typed' }, root, async ({ check }) => check({ entries: [{ section: 'Projects', role: null, title: 'Lark', entry: '- Responsible for the order queue', facts: [{ fact: 'x', quote: 'the order queue' }] }], questions: [] }));
  assert.match(await adds('At Lark I was responsible for the order queue'), /opens with a duty/);
  assert.equal(await adds('Lark\n\n- Responsible for the order queue'), null);
});

test('they say they have done one skill, so its name is theirs, and nothing else that the post says', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-did-'));
  writeFileSync(path.join(root, 'cv.md'), CV);
  const given = 'Yes, for two years at Northwind';
  const line = (entry) => ({ entries: [{ section: 'Projects', role: null, title: 'Order queue', entry, instead: null, facts: [{ fact: 'You did it for two years', quote: 'for two years at Northwind' }] }], questions: [] });
  const propose = (did, entry) => proposeEntries({ given, from: 'what they typed', did }, root, async ({ prompt, check }) => { assert.ok(prompt.includes(`which a job asks for? ${did}\nThey answered: ${skillNamed(did) ? 'I have done Kafka. ' : ''}Yes, for two years`)); return check(line(entry)); });
  assert.equal(await propose('6+ years of Kafka in production', '- Ran Kafka for two years at Northwind'), null);
  assert.match(await propose('6+ years of Kafka in production', '- Ran Kafka for 6 years at Northwind'), /6/);
  assert.match(await propose('Kafka or Kubernetes', '- Ran Kafka for two years at Northwind'), /Kafka/, 'they did not say which');
  assert.deepEqual(['Experience with Rust', 'Strong SQL skills', 'Spring Boot', 'A/B tests on live traffic', 'S3', 'Fine-tuning of language models'].map(skillNamed), ['Rust', 'SQL', 'Spring Boot', 'A/B tests', 'S3', 'Fine-tuning of language models']);
  assert.deepEqual(['8 years of experience', 'Leading other engineers', 'Has run a team that many people know', 'Go, Rust or Zig', '5G networks'].map(skillNamed), [null, null, null, null, null]);
  assert.deepEqual(['CI/CD', 'C++', 'C#', 'Node.js', 'TCP/IP', 'React Native', '6+ years of Kafka in production', 'Expert in Kafka'].map(skillNamed), ['CI/CD', 'C++', 'C#', 'Node.js', 'TCP/IP', 'React Native', 'Kafka', 'Kafka']);
  // The tool beside it, how good they are, what they passed and what they were are theirs to say.
  for (const line of ['Spark/Flink', 'Kafka + Flink', 'Kafka plus Flink', 'C++/Rust', 'Fluent German', 'Business-level Japanese', 'German', 'Staff-level', 'Head of data', 'Team of engineers', 'Principal engineer', 'Kafka expert', 'Snowflake certified', 'Certified Kubernetes Administrator (CKA)', 'CKA', 'PhD', 'MBA', 'CPA license', 'Security clearance']) assert.equal(skillNamed(line), null, line);
});

test('knows which job titles the search already finds', () => {
  const search = ['AI + Engineer', 'Machine Learning'];
  assert.deepEqual(['Applied AI Engineer', 'machine learning scientist', 'AI Researcher', 'Data Engineer'].map((title) => covered(title, search)), [true, true, false, false]);
});

test('puts a line at the end of the right job, a project in its section, and nothing twice', () => {
  const inRole = placeEntry(CV, { section: 'Work Experience', role: 'Northwind -- Pune | Engineer', title: 'x', entry: '- Cut build time' });
  assert.match(inRole, /- Wrote tests\n- Cut build time\n\n## Projects/);
  assert.match(placeEntry(CV, { section: 'Projects', role: null, title: 'Lark', entry: '- **Lark** -- Another' }), /## Projects[\s\S]*\*\*Lark\*\*/);
  assert.equal(placeEntry(CV, { section: 'Work Experience', role: 'Northwind -- Pune | Engineer', title: 'x', entry: '- Wrote tests' }), null);
  assert.throws(() => placeEntry(CV, { section: 'Work Experience', role: 'Gone', title: 'x', entry: '- New' }), /no longer on your CV/);
  const long = placeEntry(CV, { section: 'Work Experience', role: 'Northwind -- Pune | Engineer', title: 'x', entry: '- Built the search, alone and in a week' });
  assert.match(placeEntry(long, { section: 'Work Experience', role: null, title: 'x', entry: '- Built the search', instead: '- Built the search, alone and in a week' }), /\n- Built the search\n/, 'words they cut from an older line are gone from it');
});

test('a line about one project of a job goes under that project, and on the approved CV beside the same lines', async () => {
  const cv = CV.replace('**Senior Engineer**\n2024 - Now\n\n- Runs Python services\n', '**Senior Engineer**\n2024 - Now\n\n**Project 1: Harbour (Client: a shop)**\nEnvironment: React\n\n- Built the order table\n\n**Training (2024)**\n\n- Completed the induction\n');
  const root = mkdtempSync(path.join(tmpdir(), 'callback-roles-'));
  writeFileSync(path.join(root, 'cv.md'), cv);
  const { prompt } = await proposeEntries({ given: 'x', from: 'x' }, root, async (options) => options);
  const role = 'Northwind -- Pune | Senior Engineer | Project 1: Harbour (Client: a shop)';
  assert.deepEqual(prompt.match(/(?<=Jobs on the CV:\n)(?:- .*\n)+/)[0].trim().split('\n'), [`- ${role}`, '- Northwind -- Pune | Senior Engineer | Training (2024)', '- Northwind -- Pune | Engineer'], 'a title with nothing but projects under it is no place for a line');
  const now = placeEntry(cv, { section: 'Work Experience', role, title: 'x', entry: '- Moved 14 screens' });
  assert.match(now, /- Built the order table\n- Moved 14 screens\n\n\*\*Training/);
  const page = firstCv(cv);
  page.experience[0].bullets[0] = 'Built the order table two teams use'; // their own words on the page stay
  assert.deepEqual(onPage(page, cv, now).experience.map((job) => job.bullets), [['Built the order table two teams use', 'Completed the induction', 'Moved 14 screens'], ['Wrote tests']]);
  assert.deepEqual(onPage(firstCv(cv), cv, now).experience[0].bullets, ['Built the order table', 'Moved 14 screens', 'Completed the induction']);
  const add = (section, entry) => onPage(page, cv, placeEntry(cv, { section, role: null, title: entry, entry }));
  assert.deepEqual([add('Projects', '- **Lark** -- A queue').projects.map(({ name }) => name), add('Patents', '- Ordering events, 2020').awards, add('Patents', '- Ordering events, 2020').sections.awards], [['Kite', 'Lark'], [{ title: 'Ordering events', year: '2020', org: '' }], 'Patents']);
  assert.equal(JSON.stringify(add('Interests', '- Chess')), JSON.stringify(page), 'the page has no place for it');
  page.experience.shift();
  assert.equal(JSON.stringify(onPage(page, cv, now)), JSON.stringify(page), 'a job they took off the page stays off it');
});

test('one more fact about a line joins that line, in the history and on the page', async () => {
  const degree = '- BE computer engineering, Vidarbha College (2026)';
  const cv = `# CV -- Mira\n\n## Projects\n\n- **Kite** -- A site\n\n## Education\n\n${degree}\n- 12th -- 78%\n`;
  const page = firstCv(cv);
  assert.deepEqual([page.candidate.title, page.education[1]], ['BE computer engineering', { title: '12th, 78%', org: '', year: '', description: '' }]);
  const now = placeEntry(cv, { section: 'Education', role: null, title: 'CGPA', entry: `${degree}, CGPA 7.4`, instead: degree });
  assert.deepEqual(onPage(page, cv, now).education.map(({ title, description }) => [title, description]), [['BE computer engineering', 'CGPA 7.4'], ['12th, 78%', '']]);
  const commas = cv.replace('College (2026)', 'College, 2022 - 2026');
  const older = { ...page, education: [{ title: 'BE computer engineering', org: 'Vidarbha College, 2022 - 2026', year: '', description: '' }, page.education[1]] };
  const award = (line) => { const [{ title, year }] = firstCv(`# CV -- A\n\n## Work Experience\n\n### Kite\n\n**Engineer**\n2020 - Present\n\n- Wrote tests\n\n## Awards\n\n- ${line}\n`).awards; return [title, year]; };
  assert.deepEqual(['Received Star Performer award in 2024', 'Awarded the kite prize, 2023', 'Won the Harbour Hackathon 2022', 'Awarded by the city in 2021'].map(award), [['Star Performer award', '2024'], ['Kite prize', '2023'], ['Won the Harbour Hackathon 2022', undefined], ['Awarded by the city', '2021']]);
  const [talk, page2023] = ['# CV -- A\n\n## Work Experience\n\n### Kite\n\n**Engineer**\n2020 - Present\n\n- Wrote tests\n\n## Awards\n\n- Best paper (2023)\n', (cv) => ({ ...firstCv(cv), awards: [{ title: 'Best paper (2023)', org: '' }] })];
  assert.deepEqual(onPage(page2023(talk), talk, talk.replace('2023', '2022')).awards.map(({ title, year }) => [title, year]), [['Best paper', '2022']], 'an award from a page that had its year in brackets follows');
  assert.deepEqual(onPage(older, commas, commas.replace('2022', '2021')).education, [{ title: 'BE computer engineering', org: 'Vidarbha College', year: '2021 - 2026', description: '' }, page.education[1]], 'a page from before I read such dates follows too');
  const root = mkdtempSync(path.join(tmpdir(), 'callback-joins-'));
  writeFileSync(path.join(root, 'cv.md'), cv);
  const propose = (entry) => proposeEntries({ given: 'My CGPA is 7.4', from: 'what they typed' }, root, async ({ check }) => check({ entries: [{ section: 'Education', role: null, title: 'CGPA', entry, instead: degree, facts: [{ fact: 'x', quote: 'CGPA is 7.4' }] }], questions: [] }));
  assert.equal(await propose(`${degree}, CGPA 7.4`), null);
  assert.match(await propose('- BE, Vidarbha College (2026), CGPA 7.4'), /does not hold every word/);
});

test('finds the lines that do not say what came of the work, and never more than three', () => {
  const cv = (...bullets) => CV.replace('- Runs Python services', bullets.map((bullet) => `- ${bullet}`).join('\n'));
  const found = (...bullets) => thinLines(cv(...bullets)).filter(({ line }) => bullets.includes(line)).map(({ open }) => open);
  assert.deepEqual(found('Runs the Python services behind checkout', 'Reads the files that land in S3 since 2024'), ['changed', 'changed'], 'a name or a year is not a result');
  assert.deepEqual(found('Raised the accuracy of ticket routing by 23%', 'Made the nightly build twice as fast'), ['measured', 'measured']);
  assert.deepEqual(found('Cut wrong answers from 14% to 3%', 'Raised accuracy by 23% on 400 tickets', 'Cut cost by 30% compared with the old index', 'Taught six engineers to read a report', 'Reduced the yearly cloud bill by 1.1 million euros', 'Moved 1,200 orders a day to the new queue'), []);
  const four = ['Runs the first of the services', 'Runs the second of the services', 'Runs the third of the services', 'Runs the fourth of the services'];
  assert.deepEqual(thinLines(cv(...four)).map(({ line }) => line), four.slice(0, 3));
  assert.deepEqual(thinLines(cv(four[0]), `- ${four[0]}: two teams use it`).map(({ line }) => line).includes(four[0]), false, 'told once is enough');
  assert.deepEqual(found('Made the shared table component with sorting and export', 'With the new table component, the order page opens in 2 seconds and not in 12'), [], 'another line of the CV says what came of it');
});

test('reads their own projects and what others merged from public GitHub, and leaves out what the CV names', async () => {
  const pr = (repo, title, login = 'asha') => ({ user: { login }, repository_url: `https://api.github.com/repos/${repo}`, title, html_url: `https://github.com/${repo}/pull/${title}`, closed_at: '2026-01-02T00:00:00Z', created_at: '2026-01-01T00:00:00Z' });
  const answers = (url) => {
    if (url.includes('/readme')) return new Response('Reads mail');
    if (url.includes('/users/')) return Response.json([{ name: 'mine', html_url: 'https://github.com/asha/mine', fork: false, stargazers_count: 3 }, { name: 'copy', fork: true }, { name: 'kite', html_url: 'https://github.com/asha/kite', fork: false }]);
    if (url.includes('/search/')) return Response.json({ total_count: 4, items: [pr('big/tool', 'Fix a race'), pr('big/tool', 'Retry on timeout'), pr('some/copyoftool', 'Rename'), pr('big/tool', 'Not theirs', 'other')] });
    return Response.json({ private: false, fork: url.includes('copyoftool'), stargazers_count: 900 });
  };
  const found = await githubWork('https://github.com/asha/', `${CV}\nPython, tool, github.com/asha, github.com/asha/kite`, async (url) => answers(url));
  assert.match(found.given, /# mine[\s\S]*Reads mail[\s\S]*# big\/tool, someone else's project[\s\S]*\n2 merged pull requests[\s\S]*Fix a race/);
  assert.doesNotMatch(found.given, /copy|kite|Not theirs/i);
  assert.deepEqual(found.pages, [{ name: 'kite', url: 'https://github.com/asha/kite', top: 'Reads mail' }], 'the page of the one the CV names is what an employer opens');
  await assert.rejects(githubWork('github.com/asha/tool', CV, answers), /is not a profile/);
});

test('whoever asks about their work has read every answer they gave, wherever they gave it', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-told-'));
  const put = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), typeof text === 'string' ? text : JSON.stringify(text)); };
  put('cv.md', CV.replace('- Runs Python services', '- Made the common order table for the shop'));
  put('config/profile.yml', 'compensation:\n  minimum: "€70,000"\n  currency: EUR\n');
  put('article-digest.md', '# Results they told their agent\n\n## Screens -- said by them on 2026-01-02\n\nAsked: Was it 60 screens?\n\n- Moved screens to React: 14 of about 40\n');
  put('modes/_profile.md', '## Your Target Roles\n\nWhat they want more of. Asked "Which work?" Said by them on 2026-01-02: "One hard system"\n');
  const kept = (kind, what, answer) => ({ q: { kind, what }, answer });
  put('data/questions.json', { a: kept('skill', 'Have you used Kafka?', { value: 'yes', say: 'Yes', words: 'For the order events' }), b: kept('ended', 'Why did it end?', { value: 'pay', say: 'The pay' }), c: kept('talk', 'Who uses Kite?', { value: 'Nobody yet', say: 'Nobody yet' }) });
  put('data/applications/001.json', { n: '001', at: '2026-01-03', answers: [{ question: 'Do you write Kotlin at work?', answer: 'Every day, and I go below €70,000 for nobody', from_you: true, options: [] }, { question: 'What is your gender?', answer: 'Woman', from_you: true, options: [] }, { question: 'Why us?', answer: 'I wrote this one', options: [] }] });
  put('data/interviews/one.json', { id: 'one', at: '2026-01-04T10:00:00Z', kind: 'practice', turns: [{ question: 'Tell me about the order table', answer: 'The common order table for the shop opens in 2 seconds now' }] });
  const story = (title, source, result) => `### [Work] ${title}\n**Source:** ${source}\n**S (Situation):** Yours to add\n**A (Action):** I sorted the queue.\n**R (Result):** ${result}\n`;
  put('interview-prep/story-bank.md', `# Stories\n\n${story('The slow queue', 'Practice: Your projects, one', 'Orders went out by nine')}\n${story('A story of mine', 'Report #001 — Mock Shop — Engineer', 'It grew by half')}`);
  const { prompt, check } = await findMissing(undefined, root, { ask: async (call) => ({ ...call, entries: [], questions: [] }) });
  const told = prompt.match(/<told>\n([\s\S]*)\n<\/told>/)[1];
  for (const words of ['14 of about 40', 'One hard system', 'Asked "Have you used Kafka?" "For the order events"', 'Nobody yet', 'Every day', 'opens in 2 seconds']) assert.ok(told.includes(words), words);
  assert.doesNotMatch(told, /70,000|Woman|I wrote this one|The pay/, 'not what they keep private, nor what I wrote');
  const line = (quote, entry) => check({ entries: [{ section: 'Projects', role: null, title: 'x', entry, facts: [{ fact: 'x', quote }] }], questions: [], page: null });
  assert.equal(line('14 of about 40', '- Moved 14 screens to React'), null);
  assert.equal(line('Orders went out by nine', '- Sorted the queue, so orders went out by nine'), null, 'a story they told and kept is work they did');
  assert.doesNotMatch(told, /grew by half|Yours to add/, 'one I wrote from a job is not their words');
  assert.match(line('60 screens', '- Moved 60 screens'), /60 screens/, 'a question of mine is no proof');
  assert.match(line('opens in 2 seconds now', '- Made it open in 2 seconds'), /opens in 2 seconds now/, 'nor what they said in a practice, where they also say what they would do');
  assert.deepEqual(thinLines(readFileSync(path.join(root, 'cv.md'), 'utf8'), told).map(({ line: thin }) => thin).filter((thin) => /order table/.test(thin)), [], 'said in a practice, with its figure');
});

test('asks its questions even when GitHub is busy, and takes facts from their answers and not from the question', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-missing-'));
  writeFileSync(path.join(root, 'cv.md'), CV);
  const seen = await findMissing('github.com/asha', root, { fetchFn: async () => new Response('', { status: 403 }), ask: async (call) => { assert.match(call.prompt, /Jobs ask for: nothing in particular/); return { entries: [], questions: ['Who used it?'] }; } });
  assert.deepEqual([seen.questions, /60 looks/.test(seen.problem)], [['Who used it?'], true]);
  const page = (more) => ({ entries: [], questions: [], page: { name: 'kite', lacks: 'It does not say who uses it.', first: 'Say it in one sentence.', ...more } });
  const judged = await proposeEntries({ given: '', from: 'x', wanted: [], pages: [{ name: 'kite', url: 'u', top: 'Reads mail' }] }, root, async ({ check, prompt }) => { assert.match(prompt, /<pages>\n# kite\nReads mail/); return [page(), page({ name: 'lark' }), page({ first: 'Say that it is right 95% of the time.' })].map((made) => check(made)); });
  assert.deepEqual([judged[0], /"lark" is not one/.test(judged[1]), /95/.test(judged[2])], [null, true, true]);
});

test('a line from what they said claims no more than that, keeps what the old line had, and takes its place on the page', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-said-'));
  const old = '- Built the order screens in React for the shop';
  const cv = CV.replace('- Runs Python services', old);
  writeFileSync(path.join(root, 'cv.md'), cv);
  const said = [{ question: 'Was it 30% faster?', work: 'Northwind', line: old, answer: 'I helped with it. Maybe 40 people use it. An order took 10 minutes before, now 2.' }];
  const judge = (entry, quote = 'Maybe 40 people use it', more = {}) => proposeFromAnswers(said, root, async ({ check }) => {
    const wrong = check({ entries: [{ about: 1, instead: old, section: 'Work Experience', role: null, title: 'x', entry, facts: [{ fact: 'x', quote }], ...more }] });
    if (wrong) throw new Error(wrong);
    return { entries: [] };
  }).then(() => null, ({ message }) => message);
  assert.equal(await judge('- Helped build the order screens in React for the shop, used by about 40 people'), null);
  assert.match(await judge('- Helped build the order screens in React, used by 40 people'), /40 as a rough figure/);
  assert.match(await judge('- Led the order screens in React, used by about 40 people'), /says they led it/);
  assert.equal(await judge('- Helped build the React order screens for about 40 people, after a paper list that led to double orders'), null, 'a list that leads to something leads nobody');
  assert.match(await judge('- Helped build the order screens, used by about 40 people'), /leaves out "React"/);
  assert.match(await judge('- Helped make the React order screens 30% faster', '30% faster'), /30%/, 'the question was mine');
  assert.match(await judge('- Helped with [x] of the React order screens'), /blank/);
  assert.match(await judge(`- Helped build the order screens in React ${'for the shop '.repeat(20)}`), /two printed lines/);
  assert.match(await judge('- Helped build the React order screens', undefined, { instead: '- Built it' }), /not a line of the CV/);
  assert.equal(dropped('- Built the food app in React in a team of 3', '- We were 3 people: I built the food app in React, my friend Oskar did the database and Mina did the reports'), null, 'who did the rest does not have to be named again');
  assert.match(dropped('- Built the food app in a team of 3', '- We were 3 people: I built the food app in React for Harbour Foods, my friend Oskar did the database'), /leaves out "React" and "Harbour"/);
  assert.equal(dropped('- **Club site** -- made a small site in React for 90 families', '- **Club site** -- made one small site'), null, '"one" before a thing is no figure');
  assert.match(dropped('- Cut the search to a single query', '- Cut the search from 9 queries to one query'), /leaves out "9" and "1"/);
  assert.equal(hardened('- Cut an order from 10 minutes to 2', said[0].answer), null, 'these two are exact');
  assert.equal(hardened('- Used by an estimated 600 pupils', 'maybe 600 kids?'), null, 'an estimate is a rough figure');
  assert.equal(hardened('- Shared with 4 teachers', 'the technicians still use it I think, the 4 of us in physics did'), null, 'the doubt was about something else');
  assert.equal(hardened('- Used by 1,200 people', 'It has 1200 users. Before, around 1200 calls came in.'), null, 'they gave it as exact once');
  const now = '- Helped build the order screens in React for the shop, used by about 40 people';
  assert.deepEqual(onPage(firstCv(cv), cv, placeEntry(cv, { section: 'Work Experience', role: null, title: 'x', entry: now, instead: old })).experience[0].bullets, [now.slice(2)]);
  const bold = CV.replace('- Wrote tests', '- Wrote **tests every week**: they find what breaks');
  const page = firstCv(CV);
  page.experience[1].bullets = ['Wrote **tests every week**: they find what breaks'];
  const shorter = placeEntry(bold, { section: 'Work Experience', role: null, title: 'x', entry: '- Wrote tests', instead: '- Wrote **tests every week**: they find what breaks' });
  assert.deepEqual(onPage(page, bold, shorter).experience[1].bullets, ['Wrote tests'], 'bold right before a colon is the same line');
});

test('faults in some lines are all named at once, and in the end cost only those lines', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-lines-'));
  writeFileSync(path.join(root, 'cv.md'), CV);
  const line = (entry) => ({ about: 1, instead: null, section: 'Work Experience', role: null, title: 'x', entry, facts: [{ fact: 'x', quote: 'I helped with the claims screen' }] });
  const made = () => ({ entries: [line('- Contributed to the claims screen'), line('- Led the claims screen'), line('- Contributed to the claims screen, 77% faster'), line('- Helped with the claims screen')], stories: [] });
  let named;
  const { entries } = await proposeFromAnswers([{ question: 'What did you do?', work: 'Northwind', line: null, answer: 'I helped with the claims screen.' }], root, async ({ check }) => {
    named = check(made(), 0);
    const last = made();
    assert.equal(check(last, 2), null);
    return last;
  });
  assert.match(named, /led it.* Also: .*77.* Also: "- Helped with the claims screen" opens with a duty/s);
  assert.deepEqual(entries.map(({ entry }) => entry), ['- Contributed to the claims screen']);
  await proposeFromAnswers([{ question: 'x', answer: 'x' }], root, async ({ check }) => { assert.match(check({ entries: [line('- Led the claims screen')] }, 2), /led it/, 'nothing is left to keep'); return { entries: [] }; });
});

test('work they shared stays shared on every way into the CV, and nobody leads what they did not say they led', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-shared-'));
  writeFileSync(path.join(root, 'cv.md'), CV);
  const made = (entry, quote) => ({ entries: [{ about: 1, section: 'Work Experience', role: null, title: 'x', entry, instead: null, facts: [{ fact: 'x', quote }] }], questions: [] });
  const ways = {
    'something they gave': (given, line, quote) => proposeEntries({ given, from: 'what they typed' }, root, async ({ check }) => check(made(line, quote))),
    'the talk': async (answer, line, quote) => {
      let wrong;
      await proposeFromAnswers([{ question: 'What did you do there?', work: 'Northwind', line: null, answer }], root, async ({ check }) => { wrong = check(made(line, quote)); return { entries: [] }; });
      return wrong;
    },
    'their old CV': async (source, line) => {
      let wrong;
      await importCv(`Asha\nNorthwind, Engineer\n${source}\nWrote the tests`, async ({ check }) => { wrong = check({ markdown: `# CV -- Asha\n\n## Work Experience\n\n### Northwind\n\n**Engineer**\n\n${line}\n- Wrote the tests`, check: [] }, 1); });
      return wrong;
    },
  };
  for (const [way, wrong] of Object.entries(ways)) {
    for (const [said, alone, shared] of [
      ['I helped the platform team move billing to Go.', '- Moved billing to Go', '- Helped move billing to Go'],
      ['I built the parcel search. I did it with a colleague.', '- Built the parcel search', '- Built the parcel search with a colleague'],
      ['As part of a team of five, I rebuilt the order screens.', '- Rebuilt the order screens', '- Rebuilt the order screens in a team of five'],
    ]) {
      assert.match(await wrong(said, alone, said) ?? '', /leaves out "(?:helped|with a colleague|as part of a team)"/i, `${way}: ${alone}`);
      assert.equal(await wrong(said, shared, said), null, `${way}: ${shared}`);
    }
    assert.equal(await wrong('I moved billing to Go. I built the search with a colleague.', '- Moved billing to Go', 'I moved billing to Go'), null, `${way}: the other work was shared`);
  }
  const give = ways['something they gave'];
  const told = 'I helped the platform team move billing to Go. We finished it in about 3 months.';
  assert.match(await give(told, '- Led the move of billing to Go', 'move billing to Go'), /says they led it/);
  assert.match(await give(told, '- Helped move billing to Go in 3 months', 'move billing to Go'), /3 as a rough figure/);
  assert.match(await give(told, '- Helped move billing to Go and Kafka', 'move billing to Go'), /never names "Kafka"/);
});

test('a good mark they told me since stands beside the studies it belongs to, and a low one or one of theirs stays as it is', () => {
  const studies = [{ title: 'BSc Computer Science', org: 'Example College', year: '2023 - 2026', description: '' }];
  const shown = (said, asked = 'What CGPA or percentage did you get in your BSc?', on = studies) => withMarks(on, `# More about them\n\n- BSc Computer Science, Example College (2023 - 2026): Asked "${asked}" Said by them on 2026-12-31: "${said}"`)[0].description;
  assert.deepEqual(['7.6 cgpa', '7.6', '8.1/10', '78%', 'about 82 percent', '6.1', '58%', 'I do not remember'].map((said) => shown(said)), ['CGPA 7.6', 'CGPA 7.6', 'CGPA 8.1/10', '78%', '82%', '', '', '']);
  assert.deepEqual([shown('3.6', 'What was your GPA?'), shown('3.0', 'What was your GPA?')], ['GPA 3.6', '']);
  assert.equal(shown('7.6', 'What CGPA did you get?', [{ ...studies[0], description: 'CGPA 7.9' }]), 'CGPA 7.9');
  assert.equal(shown('4', 'How many courses in databases did you take?'), '');
});

test('the exams of school leave a page only after a degree and years of work, and never when the post asks for them', () => {
  const names = ['B.E. Computer Engineering', 'HSC (Science)', 'SSC', 'Class XII (Commerce)', 'Class X', '12th', 'SSLC (X)', 'Higher Secondary Certificate', 'B.Ed. in Mathematics'];
  const studies = names.map((title) => ({ title }));
  const gone = (years, post = 'You build services in Java.', on = studies) => schoolExams(on, years, post).map(({ title }) => title);
  assert.deepEqual(gone(6), names.slice(1, -1));
  assert.deepEqual([gone(2), gone(null), gone(6, '60% and above throughout academics'), gone(6, 'Share your 10th and 12th marks'), gone(6, 'x', studies.slice(1, -1))], [[], [], [], [], []], 'who is new, who did not say, who is asked, and who has no degree keep them');
});

test('a line in place of one with bold words stands where that one stood, in bold too', () => {
  const [old, now] = ['- Built **the order screens**, used by **the shop**', '- Built **the order screens**, used by **about 40 people** in the shop'];
  const [site, told] = ['- **Kite** (Open Source) -- A site for **3 teams**, in React', '- **Kite** (Open Source) -- A site for **3 teams**, in React, with **80 stars**'];
  const cv = CV.replace('- Runs Python services', `${old}\n- Runs Python services`).replace('- **Kite** (Open Source) -- A small thing', site);
  const next = placeEntry(cv, { section: 'Work Experience', role: null, title: 'x', entry: now, instead: old });
  const page = firstCv(cv);
  page.experience[0].bullets[0] = old.slice(2);
  page.projects[0].description = 'A site for **3 teams**, in React';
  assert.deepEqual(onPage(page, cv, next).experience[0].bullets, [now.slice(2), 'Runs Python services']);
  assert.deepEqual(onPage(page, cv, placeEntry(cv, { section: 'Projects', role: null, title: 'Kite', entry: told, instead: site })).projects.map(({ description }) => description), ['A site for **3 teams**, in React, with **80 stars**']);
  assert.equal(onPage(firstCv(cv), cv, next).experience[0].bullets[0], now.slice(2).replaceAll('**', ''), 'a page without bold words stays without');
  page.experience[0].bullets[0] = 'Made the order screens the shop uses';
  assert.equal(JSON.stringify(onPage(page, cv, next)), JSON.stringify(page), 'a line in their own words is not said twice');
});

test('says what worked only once Callback has enough outcomes to compare', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-worked-'));
  const track = (rows) => {
    mkdirSync(path.join(root, 'data'), { recursive: true });
    writeFileSync(path.join(root, 'data', 'applications.md'), `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n${rows.map(([score, status], i) => `| ${i + 1} | 2026-11-01 | Demo ${i} | Backend Engineer | ${score}/5 | ${status} | ❌ | - | |`).join('\n')}\n`);
  };
  try {
    assert.equal(await whatWorked(root), null);
    track([['4.8', 'Interview'], ['4.1', 'Rejected'], ['4.7', 'Applied']]);
    const few = await whatWorked(root);
    assert.deepEqual([few.scores, few.bands, few.stops.at, few.stops.early], ['insufficient', [], null, 20], 'too early to say anything');
    const rows = (n, score, status) => Array.from({ length: n }, () => [score, status]);
    track([...rows(4, '4.8', 'Interview'), ...rows(2, '4.7', 'Rejected'), ...rows(1, '4.2', 'Interview'), ...rows(5, '4.1', 'Rejected'), ...rows(3, '4.9', 'Applied')]);
    const { scores, bands, kinds } = await whatWorked(root);
    assert.deepEqual([scores, bands, kinds], ['separating', [{ band: '>=4.5', sent: 6, interviews: 4 }, { band: '4.0-4.4', sent: 6, interviews: 1 }], []]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a researcher keeps numbered papers, a thesis under its degree and dates with a note', () => {
  const page = firstCv(`# CV -- Leela Example

## Work Experience

### Example Institute -- Pune

**Project Associate**
Jul 2020 - Jul 2022 (part-time from Aug 2021)

1. Trained a baseline model

### Quiet Works -- Pune

**Engineer**
A team of 12 that moved to the payments product in 2021

- Built a thing

## Publications & Talks

\\* denotes equal contribution.

1. L. Example\\*, T. Sample\\*. Longer Is Not Better. EMNLP 2025.
2. L. Example. Lost in the Answer Key. ACL 2025.

- Judging the judges. A talk, 2025.
- [Small Judges](https://example.com/paper) -- A Journal, first author

## Education

- Ph.D., Computational Sciences, Example Institute, Pune (Aug 2021 - Mar 2027 (expected))
  - Thesis: What Does a Benchmark Measure? Submitted, defence in March 2027.
- M.Tech., Computer Science, Example University (2018 - 2020), CGPA 9.1/10
- B.S. in Computer Science, Example University (Jun 2015 - Nov 2018). Second of the year; best mark in Physics.
`);
  assert.deepEqual(page.experience.map(({ dates, bullets }) => [dates, bullets]), [['Jul 2020 - Jul 2022 (part-time from Aug 2021)', ['Trained a baseline model']], ['', ['Built a thing']]]);
  assert.deepEqual(page.awards.map(({ title, year = '' }) => `${title}|${year}`), ['L. Example*, T. Sample*. Longer Is Not Better. EMNLP 2025|', 'L. Example. Lost in the Answer Key. ACL 2025|', 'Judging the judges. A talk|2025', '[Small Judges](https://example.com/paper), A Journal, first author|']);
  assert.deepEqual(page.education.map(({ title, year, description }) => [title, year, description]), [
    ['Ph.D., Computational Sciences', 'Aug 2021 - Mar 2027 (expected)', 'Thesis: What Does a Benchmark Measure? Submitted, defence in March 2027.'], ['M.Tech., Computer Science', '2018 - 2020', 'CGPA 9.1/10'], ['B.S. in Computer Science', 'Jun 2015 - Nov 2018', 'Second of the year; best mark in Physics.']]);
});

test('lays out a saved CV as the first approved one, and gives up when it has no job', () => {
  const cv = firstCv(`# CV -- Asha Example

**Location:** Pune, India
**Email:** asha@example.com
**GitHub:** github.com/example

## Professional Summary

Engineer for things that must not break

## Work Experience

### Northwind -- Pune

**Engineer**
Jan 2022 - Now

- Cut build time from 20 to 4 minutes

## Projects

- **Kite** (Open Source) -- A small thing

## Publications & Talks

- A talk about kites

## Education

- B.Tech in Physics, Example College (2021)

## Skills

- **Tools:** Python, AWS (S3, EC2)
`);
  assert.deepEqual(cv.candidate.github, { url: 'https://github.com/example', display: 'github.com/example' });
  assert.deepEqual(cv.experience, [{ company: 'Northwind', role: 'Engineer', location: 'Pune', dates: 'Jan 2022 - Now', context: '', bullets: ['Cut build time from 20 to 4 minutes'] }]);
  assert.deepEqual(cv.projects, [{ name: 'Kite', badge: 'Open Source', description: 'A small thing' }]);
  assert.deepEqual(cv.education, [{ title: 'B.Tech in Physics', org: 'Example College', year: '2021', description: '' }]);
  assert.equal(cv.skills[0].items, 'Python | AWS (S3, EC2)');
  assert.deepEqual([cv.awards[0].title, cv.sections.awards], ['A talk about kites', 'Publications & Talks']);
  assert.deepEqual(firstCv('# CV -- Asha Example\n\n## Open-Source Contributions\n\n- **Kite** (2025) -- A small thing').projects, [{ name: 'Kite', badge: '2025', description: 'A small thing' }], 'what they made in the open is on the page like any project');
  assert.equal(firstCv('# CV -- Asha Example\n\n## Skills\n\n- Python'), null);
  const rows = (skills) => firstCv(`# CV -- Asha Example\n\n## Projects\n\n- **Kite** -- A small thing\n\n## Skills\n\n- **${skills}:** Go, SQL\n\n## Languages\n\n- Hindi (native)`).skills.map(({ category }) => category);
  assert.deepEqual([rows('Languages'), rows('Tools')], [['Languages', 'Spoken languages'], ['Tools', 'Languages']], 'no two rows with one name');
  const linked = (year) => `# CV -- Asha Example\n\n## Projects\n\n- **[Kite](https://kite.example)** (${year}) -- A [small](#x) thing\n- [Tide](https://tide.example) -- Draws tides\n\n## Publications\n\n- [Maps of wind](https://doi.example/1), Journal of Air, 2025`;
  const made = firstCv(linked(2025));
  assert.deepEqual([made.projects.map(({ name }) => name), made.projects[0].description, made.awards[0]], [['[Kite](https://kite.example)', '[Tide](https://tide.example)'], 'A small thing', { title: '[Maps of wind](https://doi.example/1), Journal of Air', year: '2025', org: '' }], 'a project and a paper keep the link that proves them');
  const older = { ...made, projects: [{ name: 'Kite', badge: '2025', description: 'A small thing' }] };
  assert.deepEqual(onPage(older, linked(2025), linked(2026)).projects, [{ name: '[Kite](https://kite.example)', badge: '2026', description: 'A small thing' }], 'a page from before that, without the link, has it once');
  assert.equal(thinLines(linked(2025))[0].line, 'Kite: A small thing', 'I ask about its line by its name alone, as before, so nobody is asked again');
  assert.equal(firstCv('# CV --\n\n## Projects\n\n- **Tide Tables** -- Draws tides').candidate.name, '', 'a CV with no name on it is asked about, and not refused');
});

test('doubt about oneself is left out without a word, and nothing is named twice', () => {
  const copy = '# CV --\n\n## Projects\n\n- **Hostel portal** -- A React portal for complaints\n';
  for (const line of ['i dont know much honestly', 'Honestly, I am just a fresher', "I don't have any experience", 'no internship yet', 'sorry if this is too little']) assert.deepEqual(leftOff(`I made a React portal for hostel complaints\n${line}`, copy), [], line);
  for (const line of ['I taught chess to school children', 'I never missed a release in Kubernetes', 'I only used Python for scraping']) assert.match(leftOff(line, copy).join(), /^My copy leaves this out/, line);
  for (const line of ['Degree University / Board Year Marks', 'Course School / College Year Percentage', 'S.No. Examination Board Year of Passing CGPA']) assert.deepEqual(leftOff(line, copy), [], line);
  assert.match(leftOff('Course on kite design at school', copy).join(), /^My copy leaves this out/);
  assert.deepEqual(leftOff('I taught chess to school children', copy, ['You taught chess to school children. I had no place for it.']), []);
});

test('nothing on a CV goes missing without a word', async () => {
  const cv = `# CV -- Tara Quill

## Professional Summary

I keep data pipelines honest.

## Work Experience

### Kitebird Labs -- Pune

**Engineer**
2022 - Now

- Cut the bill

### Freelance web development

2016 - 2018

- Shops and a theatre

## Projects

- **Kite** -- A small thing

## Awards

- 2nd place, coding contest 2024

## Education

- B.E. in Physics, Example College, Pune (2018 - 2022), CGPA 8.1/10

## Skills

Python, Go

## Languages

German (native), English

## Interests

Cricket, chess
`;
  const page = firstCv(cv);
  assert.deepEqual([page.candidate.title, page.experience.length, page.skills, page.awards[0].title, page.sections.awards], ['Engineer', 1, [{ category: '', items: 'Python | Go' }, { category: 'Languages', items: 'German (native) | English' }], '2nd place, coding contest 2024', 'Awards']);
  assert.deepEqual(page.education, [{ title: 'B.E. in Physics', org: 'Example College, Pune', year: '2018 - 2022', description: 'CGPA 8.1/10' }]);
  const typed = (line) => { const { title, org, year, description } = firstCv(cv.replace(/^- B\.E\..*$/m, `- ${line}`)).education[0]; return [title, org, year, description]; };
  assert.deepEqual(typed('Bachelor of Physics, Example University, Pune, September 2022 - June 2026, final average 3.4 of 4'), ['Bachelor of Physics', 'Example University, Pune', 'September 2022 - June 2026', 'final average 3.4 of 4'], 'dates that they typed between commas');
  assert.deepEqual(typed('Bachelor of Physics, Example University, 2026'), ['Bachelor of Physics', 'Example University', '2026', '']);
  const degree = (line) => { const { title, org } = firstCv(cv.replace(/^- B\.E\..*$/m, `- ${line}`)).education[0]; return [title, org]; };
  assert.deepEqual(degree('B.Tech, Computer Science, Example Institute of Technology (2013 - 2017)'), ['B.Tech, Computer Science', 'Example Institute of Technology']);
  assert.deepEqual(degree('Bachelor in Computer Science, Universidade do Exemplo, Campinas (2012 - 2016)'), ['Bachelor in Computer Science', 'Universidade do Exemplo, Campinas']);
  for (const course of ['Online course in React and Node, with a bit of TypeScript', 'Course in React, TypeScript']) assert.deepEqual(degree(course), [course, ''], 'no part of it is a place');
  assert.deepEqual([degree('High School Diploma, Springfield'), degree('Self-taught')], [['High School Diploma', 'Springfield'], ['Self-taught', '']]);
  assert.deepEqual(leftOff(`${cv}\nVolunteer at the library.`, cv), ['My copy leaves this out: “Volunteer at the library”. Should I put it back?'], 'and what the page has no place for needs nothing from them');
  assert.deepEqual(leftOff(`${cv}\nTraining and certificates\nWork & Projects:`, cv), leftOff(cv, cv), 'a section has another name in my copy, and nothing is lost');
  const away = (dates) => cv.replace('### Kitebird Labs', `### Full-time care for a parent\n\n**Career break**\n${dates}\n\n### Kitebird Labs`);
  const paused = firstCv(away('November 2023 - June 2026'));
  assert.deepEqual([paused.candidate.title, paused.experience[0]], ['Engineer', { company: 'Full-time care for a parent', role: 'Career break', location: '', dates: 'November 2023 - June 2026', context: '', bullets: [] }]);
  let check;
  await importCv(cv, async (input) => { check = input.check; });
  assert.match(check({ markdown: cv }, 0), /"Freelance web development" has no title/);
  assert.match(check({ markdown: away('November 2023 - Present') }, 1), /has "Since"/, 'an open end would read as the job they have now');
  assert.equal(check({ markdown: cv }, 1), null, 'a CV that never says what the job was called still gets in');
});

test('what they say of their own permit is no line of a job, and is not offered back', async () => {
  const cv = (...lines) => `# CV -- Tara Quill\n\n## Work Experience\n\n### Kitebird Labs -- Pune\n\n**Engineer**\n2022 - Now\n\n${lines.map((line) => `- ${line}`).join('\n')}\n`;
  const [portal, plea] = ['Built the visa sponsorship portal for 300 employers', 'Need an employer who can file for me before that'];
  let check;
  await importCv(cv(portal), async (input) => { check = input.check; }, plea);
  assert.match(check({ markdown: cv(portal, plea) }, 1), /"- Need an employer .*" is about their own permit/);
  assert.equal(check({ markdown: cv(portal) }, 1), null);
  const theirs = 'Visa sponsorship workflow: 30% faster for 300 employers';
  await importCv(cv(theirs), async (input) => { check = input.check; });
  assert.equal(check({ markdown: cv(theirs) }, 1), null, 'a line of their own CV is never refused for it');
  assert.deepEqual(leftOff(`${cv(portal)}\n${plea}`, cv(portal)), []);
  assert.deepEqual(leftOff(`${cv(portal)}\nLaid off in December. On an H-1B visa, last day of\nthe 60 day period 14 February 2027.\n`, `${cv(portal)}\nLaid off in December.`), [], 'its second line has no word of the visa');
  assert.match(leftOff(`${cv(portal)}\nOn an H-1B visa.\nTaught chess to school children`, cv(portal)).join(), /“Taught chess/, 'the line after it is asked about');
  for (const line of ['Date of Birth: 14 March 1999', "Father's Name - Ravi Example", 'Passport No.: X0000000', 'Nationality: Indian', 'I hereby declare that all of this is true', 'Date of Birth 14 March 1999', "Father's Name Ravi Example", 'Gender / Marital Status Female / Married', 'Passport No X0000000', 'X0000000 (valid till 2031)', 'correctness of the above mentioned particulars']) assert.deepEqual(leftOff(`${cv(portal)}\n${line}`, cv(portal)), [], line);
  for (const line of ['Areas of expertise', 'Expérience professionnelle', 'Beruflicher Werdegang', 'Formación académica', 'Curriculum Vitae', 'Geburtsdatum: 3. Mai 1990', 'Geboren am 3. Mai 1990 in Musterstadt', 'Staatsangehörigkeit: deutsch', 'Date de naissance : 3 mai 1990', 'Estado civil: soltero', 'Seite 1 von 2', 'Last updated: December 2026', 'Place: Lagos          Date: 12 December 2026']) assert.deepEqual(leftOff(`${cv(portal)}\n${line}`, cv(portal)), [], line);
  for (const line of ['Nationality checks: wrote the service behind them', 'Geburtsdatum-Service: Umbau auf Java', 'Curriculum planning tool for 40 schools', 'Formation continue de 12 collègues', 'Date: March 2019 to June 2020']) assert.match(leftOff(`${cv(portal)}\n${line}`, cv(portal)).join(), /^My copy leaves this out/, line);
  assert.match(leftOff(`${cv(portal)}\nPassport office: built its booking page`, cv(portal)).join(), /“Passport office/);
  for (const line of ['Available on request', 'References: available upon request.', 'References will be provided on request']) assert.deepEqual(leftOff(`${cv(portal)}\nREFEREES\n${line}`, cv(portal)), [], line);
  assert.match(leftOff(`${cv(portal)}\nCode of the booking page available on request`, cv(portal)).join(), /booking page/);
  assert.deepEqual(leftOff(withLinks(cv(portal), [{ url: 'https://linkedin.com/in/tara-quill-test', line: 'Find me here' }]), cv(portal)), [], 'the links that I put below the words of a file are no line of theirs');
});

test('a year the CV gives with two digits may stand in full in my copy, and no other year may', async () => {
  const copy = (dates) => `# CV -- Asha Example\n\n## Work Experience\n\n### Paper Kite Web\n\n**Tester**\n${dates}\n\n- Tested the billing pages`;
  let check;
  await importCv('山田花子\n株式会社サンプル\n令和3年4月 入社\nテストの自動化を担当', async (input) => { check = input.check; });
  const joined = (year) => check({ markdown: `# CV -- 山田花子\n\n### 株式会社サンプル\n\n**テスト担当**\nApr ${year} - Present\n\n- テストの自動化を担当` });
  assert.equal(joined(2021), null, 'the third year of Reiwa');
  assert.match(joined(2019), /number 2019/);
  await importCv("Asha Example\nPaper Kite Web, Tester, Jan'22 \u2013 till date\nTested the billing pages\nB.E. 2014-18, 03/19 first job", async (input) => { check = input.check; });
  for (const dates of ['Jan 2022 - Present', '2014 - 2018', '03/2019 - Present']) assert.equal(check({ markdown: copy(dates) }, 1), null, dates);
  assert.match(check({ markdown: copy('Jan 2021 - Present') }, 1), /uses the number 2021/);
  // This year is a date they gave only when their words point at it.
  const year = new Date().getFullYear();
  for (const [said, wrong] of [['Tester, 2020', true], ['Tester since June', false], ['Tester, I left this year', false], ['Tester in Marketing', true]]) {
    await importCv(`Asha Example\nPaper Kite Web, ${said}\nTested the billing pages`, async (input) => { check = input.check; });
    assert.equal(Boolean(check({ markdown: copy(`Jun ${year} - Present`) }, 1)), wrong, said);
  }
  for (const said of ['I got laid off yesterday', 'they let me go two weeks ago', 'I just finished my degree', 'I left last month', 'I started in October', 'an internship last summer']) assert.equal(nearYears(said, '2027-01-04'), '2027 2026', said);
  for (const said of ['Tester, 2019 - today', 'Tester in October 2019']) assert.equal(nearYears(said, '2027-01-04'), '', said);
  const lost = (mine) => leftOff("Duration: Jan'22 \u2013 Feb'23, Team size: 6", mine).filter((note) => note.startsWith('My copy leaves this out')).length;
  assert.deepEqual([lost('**Policy move** (Jan 2022 - Feb 2023; Team size: 6)'), lost('**Policy move** (Team size: 6)')], [0, 1], 'and a line is not lost when only its years are written out');
});

test('a time that my copy gives in its own form is not lost', () => {
  const lost = (line, mine) => leftOff(line, `# CV -- Asha Example\n\n**Tester**\n${mine}`).filter((note) => note.startsWith('My copy leaves this out')).length;
  for (const line of ["Jul'23 - till date", 'Duration: July 2023 till now', 'Since July 2023', 'Juli 2023 – bis heute', "juillet 2023 - aujourd'hui", 'julio de 2023 - actualidad']) assert.equal(lost(line, 'Jul 2023 - Present'), 0, line);
  assert.deepEqual([lost("Jul'22 - till date", 'Jul 2023 - Present'), lost("Jan'22 - till date", 'Nov 2022 - Present'), lost("Jul'23 - till date", '')], [1, 1, 1], 'and one that it does not have is asked about');
});

test('a job with only its length has that as its dates, and one with no time at all is asked about', () => {
  const cv = (time) => `# CV -- Asha Example\n\n## Work Experience\n\n### Paper Kite Web\n\n**Internship**\n${time}\n\n- Made React pages`;
  for (const time of ['2 months', 'about six months', '1 year 3 months', 'Jun 2025 - Aug 2025']) assert.equal(firstCv(cv(time)).experience[0].dates, time);
  assert.equal(firstCv(cv('A small team of 3 people')).experience[0].dates, '');
  assert.match(leftOff(cv(''), cv(''))[0], /^I have no dates for “Paper Kite Web”\. From when to when/);
  assert.deepEqual(leftOff(cv('2 months'), cv('2 months')), []);
});

test('a line put in the place of another one changes that line alone, also in a file from Windows', () => {
  const twice = CV.replace('- Runs Python services', '- Runs Python services\n- Wrote tests');
  const put = (cv, role) => placeEntry(cv, { section: 'Work Experience', role, title: 'x', entry: '- Wrote 40 tests', instead: '- Wrote tests' });
  assert.equal(put(twice, 'Northwind -- Pune | Engineer'), twice.replace(/- Wrote tests(?=\n\n## Projects)/, '- Wrote 40 tests'), 'the other job says the same and keeps its line');
  assert.equal(put(twice, 'Northwind -- Pune | Senior Engineer'), twice.replace('- Wrote tests', '- Wrote 40 tests'));
  const windows = CV.replaceAll('\n', '\r\n');
  assert.equal(put(windows, 'Northwind -- Pune | Engineer'), windows.replace('- Wrote tests', '- Wrote 40 tests'));
  assert.equal(placeEntry(CV, { section: 'Work Experience', role: 'Northwind -- Pune | Engineer', title: 'x', entry: '- Moved it', instead: '' }), CV.replace('- Wrote tests', '- Wrote tests\n- Moved it'), 'no line to replace is not the first empty line');
  assert.equal(placeEntry(windows, { section: 'Work Experience', role: 'Northwind -- Pune | Engineer', title: 'x', entry: '- Moved it' }), windows.replace('- Wrote tests', '- Wrote tests\r\n- Moved it'));
});

test('every job of two sections with one name is read, and a line that goes on below its sign is read to its end', () => {
  const cv = `${CV}\n## Work Experience\n\n### Lark -- Pune\n\n**Intern**\n2020 - 2021\n\n- Moved the shops\n  to one till\n\n  Left in May\n- Sold it\n\n## Skills\n\n- **Search:** Go,\n  Rust\n`.replace('A small thing', 'A small thing\n  that flies');
  const { experience, projects, skills } = firstCv(cv);
  assert.deepEqual(experience.map(({ role, bullets }) => [role, bullets]), [['Senior Engineer', ['Runs Python services']], ['Engineer', ['Wrote tests']], ['Intern', ['Moved the shops to one till', 'Sold it']]]);
  assert.deepEqual([projects[0].description, skills[0].items], ['A small thing that flies', 'Go | Rust']);
});

test('the first CV shows one phone when the old one names two', () => {
  const cv = '# CV -- Asha Example\n\n**Phone:** +91 90000 00001 / 90000 00002\n\n## Work Experience\n\n### Kite\n\n**Engineer**\n2020 - Present\n\n- Wrote tests\n';
  assert.equal(firstCv(cv).candidate.phone, '+91 90000 00001');
});
