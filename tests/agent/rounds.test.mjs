import assert from 'node:assert/strict';
import { test } from 'node:test';
import { languageFor, levelOf, likelyRounds, nextPattern, roundFor, ROUNDS, roundsIn, startWith, trackOf, TRACKS } from '../../agent/rounds.mjs';
import { onBreak } from '../../agent/person.mjs';

const ids = (rounds) => rounds.map((round) => round.id);

test('a job title says the kind of work and the level', () => {
  const titles = {
    'Senior Backend Engineer': 'backend', 'Frontend Engineer, React': 'frontend', 'Full Stack Developer': 'fullstack', 'Android Engineer': 'mobile', 'Site Reliability Engineer': 'platform',
    'Data Engineer II': 'data', 'Power BI Developer': 'data', 'Bi-lingual Backend Engineer': 'backend', 'Application Security Engineer': 'security', 'Machine Learning Engineer': 'ai', 'Research Engineer': 'research', 'Forward Deployed Engineer': 'forward', 'Software Engineer': null,
    'QA Automation Engineer': 'testing', 'Software Engineer in Test': 'testing', 'Embedded Software Engineer': 'embedded', 'Penetration Tester': 'security', 'Latest Backend Engineer': 'backend',
    'Backend Engineer, Embedded Finance': 'backend', 'Backend Engineer, A/B Testing': 'backend', 'Data Engineer, Embedded Analytics': 'data', 'SDET, Payments': 'testing', 'Manual Tester': 'testing', 'Engineering Manager': 'leading', 'Software Development Manager': 'leading', 'Engineering Manager, Data Platform': 'data', 'Business Development Manager': null, 'Test Engineer, Mobile': 'testing',
  };
  assert.deepEqual(Object.fromEntries(Object.keys(titles).map((title) => [title, trackOf(title)])), titles);
  assert.deepEqual([levelOf('Software Engineer', 0), levelOf('Software Engineer', 4), levelOf('SDE 1', 4), levelOf('Senior Engineer', 4), levelOf('Member of Technical Staff', 4)], ['early', 'mid', 'early', 'senior', 'mid']);
});

test('a job that leads people is told from one with "manager" or "lead" in its name', () => {
  const leads = ['Engineering Manager', 'Senior Engineering Manager, Product Growth', 'Software Development Manager', 'Manager, Software Engineering', 'Sr. Manager - Data Platform', 'Tech Lead Manager', 'Head of AI', 'Director, Machine Learning', 'VP of Engineering'];
  const does_not = ['Product Manager', 'Senior Product Manager, Machine Learning', 'Senior Manager, Product, AI Platform', 'Technical Program Manager, Engineering', 'Project Manager, Software', 'Technical Account Manager', 'Business Development Manager', 'Technical Lead, Payments', 'Lead Software Engineer', 'Software Engineer, Secrets Manager', 'Software Engineer, Vice President'];
  assert.deepEqual(leads.filter((title) => levelOf(title, 4) !== 'manager'), []);
  assert.deepEqual(does_not.filter((title) => levelOf(title, 4) === 'manager'), []);
});

test('a short exercise is as much of a round as fits in twenty minutes', () => {
  const { minutes, questions, ask } = roundFor('design', { track: 'backend', short: true });
  assert.deepEqual([minutes, questions], [20, 3]);
  assert.match(ask, /short exercise of 20 minutes, with 3 questions in all/);
  assert.deepEqual(roundFor('recruiter', { short: true }), roundFor('recruiter'), 'one that is short already stays as it is');
  assert.ok(Object.keys(ROUNDS).every((id) => roundFor(id, { short: true }).questions >= 1));
});

test('a grade at a bank leads nobody, and an associate or early career architect is at the start', () => {
  assert.deepEqual(['Assistant Vice President, Software Engineering', 'Associate Vice President - Data Platform', 'Software Engineering - Vice President'].map((title) => levelOf(title, 5)), ['mid', 'mid', 'mid']);
  assert.deepEqual(['VP Engineering', 'Vice President, Software Engineering'].map((title) => levelOf(title, 5)), ['manager', 'manager']);
  assert.deepEqual(['Associate Solutions Architect - Early Career', 'Associate Architect', 'Early Career Software Engineer'].map((title) => levelOf(title, 0)), ['early', 'early', 'early']);
  assert.deepEqual(['Senior Associate Solutions Architect', 'Associate Principal Architect'].map((title) => levelOf(title, 8)), ['staff', 'staff']);
});

test('a job that leads people gets a round about that, one about systems, and no round of code', () => {
  const known = { track: 'backend', level: 'manager', india: true };
  assert.deepEqual(ids(likelyRounds(known)), ['manager', 'design', 'people', 'behaviour', 'pay']);
  assert.ok(!ids(likelyRounds({ ...known, level: 'senior' })).includes('people'));
  // My own guess can forget it. What the company says stands.
  assert.deepEqual(ids(likelyRounds({ ...known, study: ['Hiring manager', 'System design', 'Meeting the team'] })), ['manager', 'design', 'people', 'behaviour', 'pay']);
  assert.deepEqual(ids(likelyRounds({ ...known, told: 'System design, then the hiring manager' })), ['design', 'manager', 'pay']);
  assert.deepEqual(['People management with a director', 'Leadership and team management', 'Managing people'].map((line) => ids(roundsIn(line, 'backend'))), [['people'], ['people'], ['people']]);
  const { ask, who } = roundFor('people', known);
  for (const part of [/hired/, /struggled/, /conflict/, /plan that changed/, /team does well/, /only where their history or their answers show it/, /have not, that is a fair answer/]) assert.match(ask, part);
  assert.match(who, /leads engineers/);
  assert.match(roundFor('full', known).ask, /two questions about leading people/);
});

test('staff, principal and architect are a level above senior, asked about several teams and several systems', () => {
  assert.deepEqual(['Staff Engineer', 'Senior Staff Backend Engineer', 'Principal Engineer', 'Software Architect', 'Principal Member of Technical Staff'].filter((title) => levelOf(title, 4) !== 'staff'), []);
  assert.deepEqual(['Senior Member of Technical Staff', 'Technical Lead', 'Lead Engineer'].filter((title) => levelOf(title, 4) !== 'senior'), []);
  const known = { track: 'ai', level: 'staff' };
  assert.deepEqual(ids(likelyRounds(known)), ['coding', 'depth', 'design', 'projects', 'manager', 'behaviour', 'pay']);
  assert.deepEqual(ids(likelyRounds({ ...known, track: 'backend' })), ['dsa', 'coding', 'design', 'manager', 'behaviour', 'pay'], 'behaviour once');
  const { ask } = roundFor('behaviour', known);
  for (const part of [/across teams/, /chose not to build/, /do not report to them/]) assert.match(ask, part);
  assert.match(roundFor('design', known).who, /several systems/);
  assert.match(roundFor('design', known).ask, /evaluation before launch/, 'and it is still a design for this kind of work');
});

test('every kind of work has rounds that exist, and pay comes last', () => {
  for (const track of Object.keys(TRACKS)) for (const level of ['early', 'mid', 'senior', 'staff', 'manager']) for (const india of [true, false]) {
    const likely = likelyRounds({ track, level, india });
    assert.equal(likely.at(-1).id, 'pay');
    assert.ok(likely.every((round) => ROUNDS[round.id] && round.from === 'typical'), `${track} ${level}`);
    assert.ok(likely.every((round) => roundFor(round.id, { track, level }).ask), `${track} ${level}`);
  }
});

test('someone coming back from a break practises the first call first, where it comes up', () => {
  const back = likelyRounds({ track: 'backend', level: 'mid', india: true, away: true });
  assert.equal(startWith(back).id, 'recruiter');
  assert.deepEqual(back.slice(1), likelyRounds({ track: 'backend', level: 'mid', india: true }));
  const dates = (one) => ({ experience: [{ role: 'Career break', dates: one }] });
  assert.deepEqual(['Since Nov 2022', 'Nov 2022 - Present', 'Jan 2020 - Mar 2021'].map((one) => onBreak(dates(one))), [true, true, false]);
});

test('for AI work the project round asks about the test cases, a bad result, the cost and whether it needed a model', () => {
  const { ask, listens } = roundFor('projects', { track: 'ai' });
  for (const part of [/test cases came from/, /result they did not like/, /100 times the use/, /plain code/]) assert.match(ask, part);
  assert.match(listens.join(), /test cases/);
  assert.doesNotMatch(roundFor('projects', { track: 'backend' }).ask, /test cases came from/);
});

test('what they were told beats everything, then the post and reports, then my guess', () => {
  const known = { track: 'backend', level: 'mid', india: true };
  const told = likelyRounds({ ...known, told: '1. Online test on HackerRank\n2. System design with the team\n3. Hiring manager', study: ['Coding', 'Behaviour'] });
  assert.deepEqual(told.map((round) => [round.id, round.from]), [['test', 'you'], ['design', 'you'], ['manager', 'you'], ['pay', 'typical']]);
  assert.equal(told[0].said, 'Online test on HackerRank');

  const post = 'You will debug hard incidents and own system design.\n\nOur interview process:\n- A pair programming session\n- System design\n';
  const likely = likelyRounds({ ...known, post, reports: [{ fact: 'One round was SQL.', source: 'https://example.com/a' }] });
  assert.deepEqual(ids(likely), ['coding', 'sql', 'design', 'pay']); // "debug" is the work, not a round
  assert.deepEqual([likely[0].from, likely[1].from, likely[1].link], ['post', 'reports', 'https://example.com/a']);
});

test('what the company wrote comes before the usual rounds, and what it rules out is not among them', () => {
  const known = { track: 'backend', level: 'senior' };
  const post = 'How we hire\nA call of 30 minutes, one task of two hours that we pay for, and a day with the team.\n';
  const named = likelyRounds({ ...known, post, study: ['Recruiter call', 'Algorithms', 'System design'] });
  assert.deepEqual(named.map((round) => [round.id, round.from]), [['recruiter', 'post'], ['coding', 'post'], ['behaviour', 'post'], ['pay', 'typical']]);
  assert.equal(named[1].said, 'one task of two hours that we pay for');
  const wrote = ['45 min live coding with me.', 'Think of a small practical problem, not puzzles.', '45 min system design with Tom, our CTO.'];
  assert.deepEqual(likelyRounds({ ...known, wrote }).map((round) => [round.id, round.from]), [['coding', 'you'], ['design', 'you'], ['pay', 'typical']]);
  assert.equal(likelyRounds({ ...known, wrote })[0].said, '45 min live coding with me.', 'their words stay whole');
  assert.deepEqual(ids(likelyRounds({ ...known, wrote: wrote.slice(0, 2) })), ['coding', 'design', 'manager', 'behaviour', 'pay'], 'one round is no process, and there are no puzzles in it');
  assert.deepEqual(roundsIn('There is no coding in this one.', 'backend'), []);
  assert.deepEqual(ids(roundsIn('System design with Ada Moor (VP Engineering), then how you lead without being the manager', 'platform')), ['design', 'behaviour']);
});

test('reading code, coding with AI and a recorded interview are heard, and an AI job is not taken for one', () => {
  const round = { 'Code comprehension round with Gemini': 'debug', 'Codebase navigation': 'debug', 'Merge request review': 'debug', 'AI-native interview': 'withai', 'AI-enabled coding interview': 'withai', 'Solve a small task with your own AI tools while we watch': 'withai', 'Pair with us using Cursor or Claude Code': 'withai', 'Live coding': 'coding', 'One-way video interview on HireVue': 'recorded', 'Pre-recorded video questions': 'recorded', 'An AI interviewer will ask you a few questions': 'recorded', 'AI screening call': 'recruiter' };
  assert.deepEqual(Object.fromEntries(Object.keys(round).map((line) => [line, ids(roundsIn(line, 'backend')).join()])), round);
  for (const line of ['Interview with an AI engineer', 'AI interview questions at this company', 'This call will be recorded', 'There is one way to prepare', 'Using AI tools is not allowed.', 'Please do not use Cursor or Copilot', 'Don’t use Cursor or Copilot in this round', 'Use of Copilot is not permitted', 'Please refrain from using AI tools during the interview.', 'we ask candidates to avoid using AI tools in interviews', 'Applicants using AI tools during interviews will be rejected', 'Using Copilot, Cursor or other assistants during our interviews leads to a rejection.', 'We may use AI tools to support parts of the hiring process, such as reviewing applications.', 'We use AI tools to screen applications', 'Interview with the Cursor team']) assert.deepEqual(roundsIn(line, 'backend'), [], line);
  assert.deepEqual([ids(roundsIn('Pair programming with Copilot switched off', 'backend')), ids(roundsIn('Hands-on SQL using a cursor and window functions', 'data'))], [['coding'], ['sql']]);
  assert.deepEqual(ids(roundsIn('Round 1 is data structures without AI, round 2 is AI-assisted coding', 'backend')), ['dsa', 'withai'], 'a ban in one round is none in the other');
});

test('a round on work with AI tools is expected when somebody names it, or when the post asks for such work', () => {
  const known = { track: 'backend', level: 'mid' };
  const from = (more) => likelyRounds({ ...known, ...more }).find(({ id }) => id === 'withai') ?? null;
  assert.equal(from({}), null);
  const wants = '- Daily work with AI coding assistants, and Python';
  assert.deepEqual(from({ post: `What you bring\n${wants}\n` }), { id: 'withai', from: 'post', said: wants.slice(2), link: null, held: null });
  const study = ['A call with the hiring manager', 'One system design session'];
  assert.deepEqual(likelyRounds({ ...known, post: wants, study }).map(({ id }) => id), ['manager', 'withai', 'design', 'pay'], 'the first call stays first');
  assert.equal(from({ wrote: ['You share your screen and use your own AI tools.'] }).from, 'you');
  assert.equal(from({ reports: [{ fact: 'The second round is AI-assisted coding on a screen share.', source: 'https://example.com/a' }] }).link, 'https://example.com/a');
  assert.equal(from({ post: wants, told: '1. System design\n2. Hiring manager' }), null, 'what the company told them beats the post');
  for (const post of ['We are an AI-native company.', 'You build AI tools for clinics.', 'Our customers use AI tools every day.', 'We compete with Cursor.', 'Lists with cursor-based pagination.', 'You work with AI engineers.', 'You must not use AI tools for our test.', 'We may use AI tools to support parts of the hiring process, such as reviewing applications.', 'Experience with database cursor handling', 'Applicants using AI tools during interviews will be rejected']) assert.equal(from({ post }), null, post);
  for (const track of Object.keys(TRACKS)) {
    const round = roundFor('withai', { track });
    for (const part of [/hand over/, /check in the answer/, /stop using the tool/, /never be pasted in/, /what it costs/, /Press on the weak place/]) assert.match(round.ask, part, track);
    assert.deepEqual([round.listens.length, round.code ?? false], [3, false], 'nothing is run, so there is no editor');
  }
});

test('one line names one round, and machine coding depends on the work', () => {
  assert.deepEqual(ids(roundsIn('Coding round on data structures', 'backend')), ['dsa']);
  assert.deepEqual(ids(roundsIn('Machine coding', 'backend')), ['lld']);
  assert.deepEqual(ids(roundsIn('Machine coding', 'frontend')), ['build']);
  assert.deepEqual(ids(roundsIn('Bar raiser with a director', 'backend')), ['behaviour']);
  assert.deepEqual(roundsIn('Free lunch and a gym, a team in software-engineering, and time for learning', 'backend'), []);
  // The names companies give their own rounds.
  assert.deepEqual(ids(roundsIn('1. Coding\n2. Bug squash\n3. Integration\n4. System design\n5. Experience & goals', 'backend')), ['coding', 'debug', 'design', 'manager']);
  for (const [line, round] of [['Bug bash with an engineer', 'debug'], ['Re-engineering', 'debug'], ['PR review', 'debug'], ['Integration round', 'coding'], ['A CoderPad session', 'coding'], ['We will write some Python code together in a shared editor', 'coding'], ['Decomposition', 'design'], ['Googleyness and leadership', 'behaviour']]) assert.deepEqual(ids(roundsIn(line, 'forward')), [round], line);
});

test('a call with a recruiter is there to practise at every level, and a gap comes up first in it', () => {
  assert.deepEqual(ids(roundsIn('1. Recruiter screen\n2. System design', 'backend')), ['recruiter', 'design']);
  for (const level of ['early', 'mid', 'senior']) assert.match(roundFor('recruiter', { track: 'backend', level }).ask, /time with no work, a career break, a layoff or a short job, your first question/);
});

test('start with the round that is booked, then the next one, then the weakest', () => {
  const likely = likelyRounds({ track: 'backend', level: 'mid', india: true });
  assert.deepEqual(ids(likely), ['dsa', 'lld', 'design', 'manager', 'pay']);
  assert.equal(startWith(likely, { booked: 'manager' }).id, 'manager');
  assert.equal(startWith(likely).id, 'dsa');
  assert.equal(startWith(likely).why, 'It usually comes first.');
  assert.deepEqual([[], ['We fix a bug together.'], null].map((wrote) => startWith(likely, { unnamed: true, wrote }).why), ['They did not say which round it is, so this is my guess.', 'What they wrote names no round that I know, so this is my guess.', 'I do not know which round it is, so this is my guess.']);
  // Their message set a day for a round nobody expected.
  assert.deepEqual(likelyRounds({ track: 'backend', level: 'mid', india: true, booked: 'debug' }).find((round) => round.id === 'debug'), { id: 'debug', from: 'you', said: null, link: null, held: null });
  assert.equal(startWith(likely, { held: ['dsa'] }).id, 'lld');
  const all = [{ round: 'dsa', score: 4 }, { round: 'lld', score: 2 }, { round: 'design', score: 3 }, { round: 'manager', score: 4 }];
  assert.equal(startWith(likely, { practised: all }).id, 'lld');
  assert.equal(startWith(likely, { practised: [...all, { round: 'lld', score: 4.5 }] }).id, 'design'); // the latest try counts
});

test('an interview with a day is a talk with people, and an online test only when the company says so', () => {
  const first = (post, unnamed = true) => { const { id, why } = startWith(likelyRounds({ track: 'backend', level: 'early', post }), { unnamed }); return [id, why]; };
  assert.deepEqual([first(''), first('', false)[0]], [['dsa', 'I do not know which round it is, so this is my guess.'], 'test']);
  assert.equal(first('## Interview process\n\n1. Online test on HackerRank\n2. Technical interview\n3. Hiring manager')[0], 'test');
});

test('a technique they missed comes back, but not straight away', () => {
  const [first, second, third] = [nextPattern([], 'mid'), 'sliding window', 'two pointers'];
  assert.equal(first, 'counting with a hash map');
  assert.equal(nextPattern([{ pattern: first, works: 'no' }], 'mid'), second);
  assert.equal(nextPattern([{ pattern: first, works: 'no' }, { pattern: second, works: 'yes' }], 'mid'), first);
  assert.equal(nextPattern([{ pattern: first, works: 'no_code' }, { pattern: second, works: 'yes' }], 'mid'), third);
});

test('the editor opens in the language they use', () => {
  const who = { last: null, cv: '**Languages:** Go, Python, C++', track: 'backend' };
  assert.equal(languageFor({}, who), 'Go');
  assert.equal(languageFor({}, { ...who, last: 'Java' }), 'Java');
  assert.equal(languageFor({ language: 'SQL' }, { ...who, last: 'Java' }), 'SQL');
  assert.equal(languageFor({ languages: ['TypeScript', 'JavaScript'] }, who), 'TypeScript');
  assert.equal(languageFor({}, { ...who, cv: 'I like to go places' }), 'Python');
  assert.equal(languageFor({}, { ...who, cv: '## Work Experience\n\n- Moved 40 services from a Ruby monolith\n\n## Skills\n\nGo, Kotlin, Ruby (reading)' }), 'Go');
});
