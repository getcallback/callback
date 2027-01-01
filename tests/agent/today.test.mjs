import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { SIGNED_OUT } from '../../agent/claude.mjs';
import { halfDone } from '../../agent/interview.mjs';
import { byToday, copyDue, daysSinceVisit, naukriDue, notToday, pauseNow, screenNow, setPause, stuck, today, todayNow, visited, whileAway } from '../../agent/today.mjs';
import { avoider } from '../../agent/jobs.mjs';
import { writeWhole } from '../../agent/kits.mjs';
import { cannotSave } from '../../agent/work.mjs';

const application = (over) => ({ n: '1', yours: true, company: 'Lumen Labs', title: 'AI Engineer', status: 'Evaluated', stage: 'ready', next: 'Check it and apply', score: 4.5, date: '2026-01-02', ...over });
const job = { id: 'a', ids: ['a'], company: 'Orbit', title: 'ML Engineer', view: 'best', score: 4.6, ageDays: 1, tracked: null, read: { top_reason: 'It is your main work.' } };

test('an offer comes before an interview, and both before new jobs', () => {
  const { next, waiting } = today({ jobs: [job], applications: [application(), application({ n: '2', company: 'Kite', stage: 'interview', status: 'Interview' }), application({ n: '3', company: 'Sol', stage: 'offer', status: 'Offer' })] });
  assert.equal(next.kind, 'offer');
  assert.deepEqual(waiting.map((s) => s.kind), ['interview', 'ready']);
});

test('a CV to write again never stands above an offer, also when they have answered that offer', () => {
  const wrong = application({ stage: 'looked', untrue: 'stopped' });
  const offer = application({ n: '3', company: 'Sol', stage: 'offer', status: 'Offer', offer: {}, waits: { on: 'them', since: 'You said yes today' } });
  const { next, waiting } = today({ jobs: [], applications: [wrong, offer] });
  assert.deepEqual([next.title, waiting[0].title], ['You are waiting for Sol.', 'Lumen Labs needs a new CV.']);
});

test('with nothing prepared it points at the best job, and with nothing at all it offers to look', () => {
  assert.equal(today({ jobs: [job], applications: [] }).next.href, '/jobs?job=a');
  assert.deepEqual([job, { ...job, why_here: 'You would own search alone.' }].map((one) => today({ jobs: [one], applications: [] }).next.why), ['It is your main work.', 'You would own search alone.'], 'once I have compared the jobs, it says why this one is first');
  const two = [application({ n: '1', job_id: 'a' }), application({ n: '2', job_id: 'b', company: 'Kite' })];
  assert.deepEqual([today({ jobs: [], applications: two }).next.company, today({ jobs: [], applications: two, start: 'b' }).next.company], [two[0].company, 'Kite'], 'the job I said I would start with is the one on top');
  assert.equal(today({ jobs: [], applications: [] }).next.kind, 'find');
  assert.equal(today({ jobs: [], applications: [] }).next.href, '/start', 'a new user has no list to look at yet');
  const [none, long] = [new Date().toISOString(), '2026-01-01T01:00'].map((foundAt) => (more) => today({ jobs: [{ ...job, score: 3, view: 'weak', foundAt }], applications: [application({ stage: 'looked', score: 3 })], ...more }).next);
  assert.deepEqual([long().title, long().href, long({ looks: '07:00' }).title], ['Time to look for new jobs.', '/jobs', 'Nothing fits you well yet.'], 'a list of months ago says nothing about today, unless I look by myself');
  assert.deepEqual([none().title, none().href], ['Nothing fits you well yet.', '/you#want'], 'never a day off for someone with nothing to send');
  assert.match(none({ looks: '07:00' }).why, /^I look again at 7 am (?:today|tomorrow)\./);
  const look = (addedAt) => none({ work: [{ kind: 'read', status: 'running' }, { kind: 'first', status: 'done', addedAt }] }).why;
  assert.match(none({ work: [{ kind: 'read', status: 'running' }] }).why, /^I am still looking\. Add/);
  assert.match(look(new Date().toISOString()), /^I am still looking\. When a job fits, or comes close, I write your application for it\. Add/, 'what the page of the first job promised');
  assert.match(look('2026-01-01T01:00:00Z'), /^I am still looking\. Add/, 'the rule behind it holds for two weeks');
});

test('while I get their first application ready, and while I write one, Today says that and nothing untrue', () => {
  const work = (kind, status, subject = 'x', error = null) => ({ kind, status, subject, error });
  const seen = (input) => today({ jobs: [], applications: [], ...input }).next;
  assert.match(seen({ jobs: [job], work: [work('first', 'running')] }).title, /^I am getting your first application ready/, 'and not the very job I am preparing');
  assert.match(seen({ jobs: [job], work: [work('first', 'running')] }).why, /minutes.*Leave the computer on/, 'how long it takes, and what it needs of them');
  const broke = seen({ work: [work('first', 'failed', 'x', 'It broke.')] });
  assert.equal(broke.href, '/start#again', 'and that page does it without another press');
  assert.deepEqual([broke.why, broke.button], ['It broke.', 'Try again']);
  const half = application({ stage: 'looked', job_id: 'a', written: 'cv' });
  assert.match(seen({ applications: [half] }).why, /^Your CV for AI Engineer is written/);
  assert.match(seen({ applications: [{ ...half, written: null }] }).why, /Nothing is written yet/);
  assert.match(seen({ applications: [half], jobs: [{ ...job, id: 'b' }], work: [work('prepare', 'running', 'a')] }).title, /^I am getting your application to Lumen Labs ready/, 'and not a new job to read');
  assert.deepEqual([seen({ applications: [half], work: [work('prepare', 'waiting', 'a', SIGNED_OUT)] }).title, seen({ work: [work('first', 'waiting', 'x', SIGNED_OUT)] }).title], ['Your application to Lumen Labs waits for Claude.', 'Your first application waits for Claude.'], 'nothing goes on while Claude is away');
});

test('an application is on Today once, with the one thing to do about it', () => {
  const { next, waiting } = today({ jobs: [], now: Date.parse('2026-01-03T10:00'), applications: [
    application({ n: '2', company: 'Kite', stage: 'interview', status: 'Interview', interview_on: '2026-01-09' }),
    application({ n: '3', company: 'Sol', stage: 'applied', status: 'Applied', due: '2026-01-01', message: { purpose: 'follow_up', on: '2026-01-01', why: 'x' } }),
    application({ n: '4', company: 'Wait Co', stage: 'applied', status: 'Applied', due: null }),
    application({ n: '5', company: 'Replied Co', stage: 'applied', status: 'Responded', due: '2026-01-02', message: { purpose: 'reply', on: '2026-01-02', why: 'x' } }),
    application({ n: '6', company: 'Orrery', stage: 'looked' }), application({ n: '7', company: 'Weak Co', stage: 'looked', score: 3.4 }),
  ] });
  assert.equal(next.title, 'Replied Co replied.', 'they wait today, and the interview is on Friday');
  assert.match(waiting[0].title, /Kite interviews you on Friday,? 9 January/);
  assert.deepEqual(waiting.map((s) => s.kind), ['interview', 'follow-up', 'looked']);
  const talk = (day) => today({ jobs: [], now: Date.parse('2026-01-08T10:00'), applications: [application({ company: 'Kite', stage: 'interview', status: 'Interview', interview_on: day })] }).next.why;
  assert.match(talk('2026-01-09'), /^Practise once for .* Sleep helps you pay attention\.$/);
  assert.match(talk('2026-01-08'), /likely questions once more, then rest/);
  const elsewhere = today({ jobs: [], now: Date.parse('2026-01-08T10:00'), applications: [application({ company: 'Kite', stage: 'interview', status: 'Interview', interview_on: '2026-01-09', signed_with: 'Sol', next: 'Decide if you still go' })] }).next;
  assert.deepEqual([elsewhere.button, /^You signed with Sol\./.test(elsewhere.why)], ['Decide if you still go', true], 'no practice for a job they do not need');
});

test('once every good job is prepared, Today lists those instead of an empty column', () => {
  const tracked = ['a', 'b', 'c'].map((id) => ({ ...job, id, ids: [id], tracked: { report: id } }));
  const applications = ['a', 'b', 'c'].map((id, i) => application({ n: String(i + 1), job_id: id }));
  const { next, waiting, list, list_is: kind } = today({ jobs: tracked, applications: [...applications, application({ n: '9', company: 'Kite', stage: 'interview', status: 'Interview' })] });
  assert.equal(next.kind, 'interview');
  assert.deepEqual([kind, list.map((row) => row.href), waiting], ['ready', ['/applications/1', '/applications/2', '/applications/3'], []]);
  assert.equal(today({ jobs: [...tracked, job], applications }).list_is, 'best');
  const open = today({ jobs: tracked, applications: applications.map((entry) => ({ ...entry, unanswered: 2 })) }).next;
  assert.deepEqual([open.button, open.why.split('. ')[2]], ['Check it and apply', 'Two questions are for you.'], 'and questions only they can answer do not rename the step');
  const found = (hours) => ['Kite', 'Sol', 'Umbra'].map((company, i) => ({ ...job, id: company, company, foundAt: new Date(Date.now() - (hours + i) * 3_600_000).toISOString() }));
  assert.deepEqual([found(1), found(30)].map((jobs) => today({ jobs, applications: [] }).list_is), ['new', 'best'], 'new is what I found in the last day');
});

test('the short list names a company once, with its best job, and never the job that is on top already', () => {
  const jobs = [['a', 'Orbit'], ['b', 'Orbit'], ['c', 'Kite'], ['d', 'Sol']].map(([id, company]) => ({ ...job, id, company }));
  const seen = (all, more = {}) => { const { next, list, list_is: kind } = today({ jobs: all, applications: [], ...more }); return [next.href, kind, list.map((row) => row.job.id).join('')]; };
  assert.deepEqual(seen(jobs), ['/jobs?job=a', 'best', 'cd']);
  assert.deepEqual(seen(jobs, { applications: [application()] }), ['/applications/1', 'best', 'acd']);
  assert.deepEqual(seen(jobs.slice(0, 1)), ['/jobs?job=a', 'top', ''], 'nothing is left to list, and that is no lack of a good job');
});

test('a company on the avoid list is matched by name or by its website', () => {
  const avoids = avoider('# List\n\n| Company | Since | Scope | Reason |\n|---|---|---|---|\n| Lumen Labs, Inc. | 2026-01-01 | company | x |\n| lumen.com | 2026-01-01 | domain | x |\n');
  assert.ok(avoids('Lumen Labs, Inc', 'https://jobs.lever.co/lumen/1'));
  assert.ok(avoids('Another name', 'https://careers.lumen.com/1'));
  assert.ok(!avoids('Lumen Paint', 'https://notlumen.com/1'));
});

test('an application whose job closes this week comes first and says when', () => {
  const { next, waiting } = today({ jobs: [], applications: [application({ closing: 'Closes tomorrow' }), application({ n: '2', company: 'Kite', closing: null })] });
  assert.equal(next.title, 'The job at Lumen Labs closes tomorrow.');
  assert.equal(waiting[0].title, 'Your application to Kite is ready.');
  const thin = today({ jobs: [], applications: [application({ weak: true, next: 'See what is missing' })] }).next;
  assert.deepEqual([thin.title, thin.button, thin.href], ['Your application to Lumen Labs needs a little more from you.', 'See what is missing', '/applications/1#cv'], 'never ready while I think that they would say no');
  const first = today({ jobs: [], applications: [application({ write_first: { name: 'Noor Demo', written: true } })] }).next;
  assert.match(first.why, /^The job is AI Engineer\. Write to Noor Demo there first, with the note I wrote\. Then check what I wrote/);
  assert.equal(first.about, 'AI Engineer, after a note to Noor Demo');
  assert.match(today({ jobs: [], applications: [application({ write_first: { name: 'Noor Demo', written: false, known: true } })] }).next.why, /You know Noor Demo there, so ask them first\. Then check/);
  assert.equal(today({ jobs: [], applications: [application({ stage: 'looked', closing: 'Closes today' })] }).next.title, 'Lumen Labs is worth applying to, and the job closes today.');
  assert.deepEqual(today({ jobs: [{ ...job, id: 'b', company: 'Sol', score: 4.1, closing: 'Closes today' }, job], applications: [] }).next.href, '/jobs?job=b');
});

test('what is ready and closes today or tomorrow comes right after the interviews of these days, before what a company can wait for', () => {
  const [now, meets] = [Date.parse('2026-01-05T10:00'), (day) => application({ n: '2', company: 'Kite', stage: 'interview', status: 'Interview', interview_on: day })];
  const closes = (n, closing, over) => application({ n, company: `Co ${n}`, job_id: n, closing, ...over });
  const seen = (applications, jobs = []) => { const { next, waiting } = today({ jobs, now, applications }); return [next, ...waiting].map((s) => s.href.match(/\d+/)[0]); };
  const others = [application({ n: '3', company: 'Sol', stage: 'applied', wrote: true }), application({ n: '4', company: 'Umbra', stage: 'offer', status: 'Offer', offer: {} })];
  const ready = [closes('5', 'Closes on Friday'), closes('6', 'Closes tomorrow'), closes('7', 'Closes today'), closes('8', null)];
  assert.deepEqual(seen([meets('2026-01-09'), ...others, ...ready]), ['7', '6', '4', '3', '2', '5', '8']);
  assert.deepEqual(seen([meets('2026-01-06'), ...others, ...ready]).slice(0, 3), ['2', '7', '6']);
  const tracked = ready.map(({ n }) => ({ ...job, id: n, ids: [n], tracked: { report: n } }));
  assert.deepEqual(seen([meets('2026-01-06'), ...ready], tracked), ['2', '7', '6'], 'and it is not only in the list further down');
});

test('one I doubt is a question, so Today never says send it', () => {
  const { next, waiting, ready } = today({ jobs: [], looks: '07:00', applications: [application({ doubt: true, next: 'Read what I would check first' })] });
  assert.deepEqual([next.title, next.button, waiting, ready], ['Nothing needs you today.', null, [], 0]);
});

test('the one that comes closest is called so only while nothing scores higher, and never when they asked for it themselves', () => {
  const near = application({ job_id: 'n', score: 3.7, doubt: true, near: true, next: 'Read what I would check first' });
  const other = (view, score) => ({ ...job, id: 'o', ids: ['o'], view, score });
  const says = (jobs, input) => { const { title, why } = today({ jobs, applications: [near], work: input === undefined ? [] : [{ kind: 'prepare', subject: 'n', status: 'done', input }] }).next; return [title, /no job I studied fits you better/.test(why), /You asked for it/.test(why)]; };
  const closest = ['Lumen Labs comes closest so far.', true, false];
  assert.deepEqual(says([]), closest);
  assert.deepEqual(says([other('weak', 3.5), other('fake', 4.8), other('closed', 4.8), { ...other('weak', 3.7), id: 'n', ids: ['n'] }], { auto: true, closest: true }), closest, 'one that is over is no better one');
  for (const [view, score] of [['best', 4.2], ['stretch', 4], ['weak', 3.9], ['later', 4.4]]) assert.deepEqual(says([other(view, score)], { auto: true }), ['Lumen Labs comes close.', false, false], view);
  assert.deepEqual(says([other('best', 4.2)], null), ['Your application to Lumen Labs is ready.', false, true]);
});

test('a quiet day says so, and only promises to look when it will', () => {
  const applications = [application({ stage: 'applied', status: 'Applied', yours: false, due: null })];
  const old = { ...job, foundAt: '2026-01-01T01:00' };
  const now = Date.parse('2026-01-09T10:00');
  const quiet = today({ jobs: [old], applications, looks: '07:00', now });
  assert.match(quiet.next.why, /^Lumen Labs has your application, and it is their turn\. I look for new jobs again at 7 am tomorrow/);
  const later = today({ jobs: [], looks: '07:00', now, applications: [application({ stage: 'applied', yours: false, message: { purpose: 'follow_up', on: '2026-01-12' } })] });
  assert.match(later.next.why, /If Lumen Labs does not answer, we write again on Monday,? 12 January\./);
  const met = (last) => today({ jobs: [old], looks: '07:00', now, applications: [application({ company: 'Kite', stage: 'applied', status: 'Assessment', yours: false, waits: { on: 'them', last } }), ...applications] }).next.why;
  assert.deepEqual([met('2025-12-10'), met('2025-12-09')].map((why) => why.split(' ha')[0]), ['Kite and Lumen Labs', 'Lumen Labs'], 'after a month without a word nobody counts on them');
  assert.equal(quiet.list.length, 1, 'the job is still on the page, just not a chore');
  assert.equal(today({ jobs: [old], applications, now }).next.kind, 'job', 'without a morning run nobody else gets it ready');
  assert.equal(today({ jobs: [], applications, now }).next.href, '/settings#morning');
  assert.equal(today({ jobs: [{ ...old, foundAt: '2026-01-09T01:00' }], applications, looks: '07:00', now }).next.kind, 'job', 'a new one is news');
});

test('a job that has stood on Today for a week makes room for the next, and an open offer for all of them', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'callback-stood-'));
  mkdirSync(path.join(root, 'data'));
  const now = Date.parse('2026-01-09T10:00');
  const good = (id, over) => ({ ...job, id, ids: [id], company: `Co ${id}`, foundAt: '2026-01-01T01:00', ...over });
  const jobs = [good('b', { closing: 'Closes Monday 26 January' }), good('a'), good('c'), good('d'), good('e')];
  const applications = [application({ stage: 'applied', status: 'Applied', yours: false, due: null, sent: [] })];
  const seen = (days, { visit = true, more = [] } = {}) => { const { list, list_is: kind } = todayNow({ applications: [...applications, ...more], jobs, schedule: { installed: true, time: '07:00', last: null } }, root, { now: now + days * 86_400_000, visit }); return [kind, list.map((row) => row.job.id).join('')]; };
  assert.deepEqual([seen(0), seen(6)], [['best', 'bac'], ['best', 'bac']]);
  assert.deepEqual([seen(7, { visit: false }), seen(7), seen(13)], [['best', 'bde'], ['best', 'bde'], ['best', 'bde']], 'one that is about to close stays');
  assert.deepEqual(seen(14), ['best', 'b']);
  jobs.shift();
  assert.deepEqual(seen(14), ['rest', ''], 'and they are still good jobs');
  jobs.push(good('f'));
  assert.deepEqual([seen(14), seen(14, { more: [application({ n: '3', company: 'Sol', stage: 'offer', status: 'Offer' })] })], [['best', 'f'], ['rest', '']]);
  rmSync(root, { recursive: true, force: true });
});

test('an empty day shows at most three jobs a little under the line, each with its catch, and no other day does', () => {
  const near = (id, over = {}) => ({ id, ids: [id], company: `Co ${id}`, title: 'AI Engineer', view: 'weak', score: 3.8, tracked: null, stretch: false, quality: { aside: false }, trust: { verdict: 'verified' }, foundAt: '2026-01-01T01:00', read: { top_worry: 'It asks for Go.', dealbreakers: [] }, ...over });
  const jobs = [near('b', { score: 3.9 }), near('a'), near('c'), near('d', { score: 3.7 }), near('e', { company: 'Co b' }), near('low', { score: 3.6 }), near('aside', { quality: { aside: true } }), near('check', { trust: { verdict: 'check' } }), near('rule', { read: { top_worry: 'x', dealbreakers: [{}] } })];
  const applications = [application({ stage: 'applied', status: 'Applied', yours: false, due: null })];
  const quiet = today({ jobs, applications, looks: '07:00' });
  assert.deepEqual([quiet.next.kind, quiet.list_is, quiet.list.map((row) => row.job.id)], ['quiet', 'near', ['b', 'a', 'c']]);
  assert.deepEqual(today({ jobs: [jobs[2], ...jobs], applications, looks: '07:00' }).list.map((row) => row.job.id), ['c', 'b', 'a'], 'in the order of the list, which knows how I compared them');
  assert.equal(today({ jobs: [...jobs, { ...job, foundAt: '2026-01-01T01:00', opened: new Date().toISOString() }], applications, looks: '07:00' }).list_is, 'best');
  assert.deepEqual(today({ jobs, applications: [application()], looks: '07:00' }).list, [], 'with something to do, that is the day');
});

test('a message I have written is said to be ready, and many that only ask for news are one thing to do', () => {
  const chase = (n, over) => application({ n: String(n), company: `Co ${n}`, stage: 'applied', status: 'Applied', due: '2026-01-01', next: 'Follow up', drafted: true, message: { purpose: 'follow_up', on: '2026-01-01', why: 'x' }, ...over });
  const now = Date.parse('2026-01-05T10:00');
  const show = (applications, at = now) => today({ jobs: [], looks: '07:00', now: at, applications });
  const one = show([chase(1)]).next;
  assert.deepEqual([one.title, one.button], ['Your follow-up to Co 1 is ready.', 'Read your message and send it']);
  const { next, waiting } = show([chase(1), chase(2), chase(3)]);
  assert.deepEqual([next.title, waiting.length], ['Three follow-ups are ready to send.', 0]);
  assert.match(show([chase(1), chase(2), chase(3, { drafted: false })]).next.title, /can go out/);
  assert.equal(show([chase(1)], Date.parse('2026-01-20T10:00')).next.kind, 'quiet', 'too late to be worth sending');
});

test('after a while away they get one calm summary, true to what is there', () => {
  const applications = [application({ n: '1', date: '2026-01-10' }), application({ n: '2', company: 'Gone Co', stage: 'closed', status: 'Evaluated', job_id: 'g' }), application({ n: '3', stage: 'applied', drafted: true })];
  const jobs = [{ ...job, foundAt: '2026-01-10T05:00' }, { ...job, id: 'g', ids: ['g'], view: 'closed', foundAt: '2025-12-01T05:00', opened: '2026-01-12' }];
  const { title, lines } = whileAway({ since: '2026-01-05', day: '2026-01-15', applications, jobs, resting: [{}] });
  assert.equal(title, 'You were away for 10 days.', 'one was lost');
  assert.deepEqual(lines, ['Gone Co closed before you sent yours. What I wrote is kept.', 'I found 1 new job worth your time, and got it ready to send.', 'One message is written and waiting for you. None went out.', 'I stopped asking one question, and continued without the answer.']);
});

test('after a while away the dates that passed come first, and "nothing is lost" is said only when it is true', () => {
  const back = (applications, jobs = []) => whileAway({ since: '2026-01-05', day: '2026-01-15', applications, jobs, looked: '2026-01-12T07:00' });
  const { title, lines } = back([
    application({ n: '1', company: 'Kite', stage: 'interview', status: 'Interview', interview_on: '2026-01-13' }), application({ n: '2', company: 'Sol', stage: 'offer', status: 'Offer', answer_by: '2026-01-09' }),
    application({ n: '3', company: 'Orbit', stage: 'interview', status: 'Assessment', test: { on: '2026-01-05' } }), application({ n: '4', company: 'Tern', stage: 'applied', status: 'Responded', owes: true, due: '2026-01-15', message: { purpose: 'reply', on: '2026-01-15' } }), application({ n: '8', company: 'Same Day', stage: 'interview', status: 'Interview', interview_on: '2026-01-05' }),
    application({ n: '5', company: 'Late Co', late: true, job_id: 'a' }), application({ n: '6', company: 'Ahead', stage: 'interview', status: 'Interview', interview_on: '2026-01-15' }), application({ n: '7', company: 'Before', stage: 'offer', status: 'Offer', answer_by: '2026-01-02' }),
  ], [{ ...job, read: { closes_on: '2026-01-14' } }]);
  assert.equal(title, 'You were away for 10 days.');
  assert.equal(lines[0].replaceAll('day,', 'day'), 'These dates passed: the test from Orbit on Monday 5 January, your answer to the offer from Sol on Friday 9 January, your interview with Kite on Tuesday 13 January, and the closing date at Late Co on Wednesday 14 January. What you can still do is below, and the rest is on Applications.');
  assert.equal(lines[1], 'Tern still waits for your reply.');
  const kept = back([application(), application({ n: '2', stage: 'interview', status: 'Interview', interview_on: '2026-01-16' })]);
  assert.deepEqual([kept.title, kept.lines], ['You were away for 10 days. Nothing is lost.', ['I found nothing new worth your time.']]);
  assert.equal(back([application({ stage: 'applied', status: 'Responded', owes: true })]).title, 'You were away for 10 days.', 'somebody still waits for them');
});

test('any page counts as a visit, and what passed while they were away waits until they have read it on Today', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'today-visit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const says = (day) => todayNow({ applications: [], jobs: [] }, root, { visit: true, now: Date.parse(`${day}T12:00:00`) }).away?.title.slice(0, 26) ?? null;
  visited(root, { day: '2026-01-05', onToday: true });
  assert.deepEqual([says('2026-01-08'), daysSinceVisit(root, '2026-01-08')], [null, 3], 'a page that loads by itself is no visit');
  for (const day of ['2026-01-08', '2026-01-12']) visited(root, { day });
  assert.deepEqual([says('2026-01-12'), daysSinceVisit(root, '2026-01-12')], [null, 0], 'they work in Applications all week');
  visited(root, { day: '2026-01-22' });
  assert.deepEqual([says('2026-01-22'), says('2026-01-23')], Array(2).fill('You were away for 10 days.'), 'they opened Applications first, and Today only the day after');
  for (const onToday of [true, false]) visited(root, { day: '2026-01-23', onToday });
  assert.deepEqual([says('2026-01-23'), says('2026-01-24')], ['You were away for 10 days.', null], 'it stays for that day');
});

test('a break asks nothing until the day they are back, and then says once what passed', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'today-break-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const now = (day) => Date.parse(`${day}T12:00:00`);
  const applications = [application({ job_id: 'a' }), application({ n: '2', company: 'Kite', stage: 'interview', status: 'Interview' })];
  const says = (day, list = applications) => todayNow({ applications: list, jobs: [job] }, root, { visit: true, now: now(day) });
  for (const wrong of ['2026-01-05', '2026-01-04', 'soon', '2028-01-01']) assert.throws(() => setPause(wrong, root, '2026-01-05'), /Choose a day/);
  setPause('2026-01-15', root, '2026-01-05');
  assert.deepEqual([says('2026-01-06').next.kind, says('2026-01-06').waiting, says('2026-01-06').list, says('2026-01-06').questions], ['interview', [], [], []], 'only what another person waits for');
  assert.match(says('2026-01-06', applications.slice(0, 1)).next.title, /^You are taking a break until /);
  for (const day of ['2026-01-06', '2026-01-14']) visited(root, { day, onToday: true });
  assert.equal(says('2026-01-14').away, null, 'looking in does not end it');
  setPause('2026-01-16', root, '2026-01-14');
  assert.deepEqual(pauseNow(root, '2026-01-15'), { from: '2026-01-05', until: '2026-01-16' }, 'a new last day keeps the first one');
  const back = says('2026-01-16');
  assert.deepEqual([pauseNow(root, '2026-01-16'), back.next.kind === 'quiet', back.away.title.startsWith('You took a break of 11 days.')], [null, false, true]);
  visited(root, { day: '2026-01-16', onToday: true });
  assert.deepEqual([says('2026-01-16').away !== null, says('2026-01-17').away], [true, null], 'it stays for that day');
  setPause('2026-01-25', root, '2026-01-20');
  setPause(null, root, '2026-01-20');
  assert.equal(says('2026-01-20').away, null, 'one taken back on its first day never was');
  assert.equal(screenNow({ applications: applications.slice(0, 1), jobs: [job], now: now('2026-01-20') }, root).next.kind, 'ready');
});

test('after a while away I say that I found nothing only when I looked', () => {
  const line = (looked, over) => whileAway({ since: '2026-01-05', day: '2026-01-15', applications: [], jobs: [], looked, ...over }).lines[0];
  assert.deepEqual([line('2026-01-12T07:00'), line('2026-01-05T07:00'), line(null)], ['I found nothing new worth your time.', ...Array(2).fill('I have not looked for new jobs since you were last here.')]);
  assert.equal(line('2026-01-12T07:00', { applications: [application({ date: '2026-01-10' })] }), 'I found nothing new worth your time, but got 1 ready to send.');
});

test('when I am stuck I say what still works and when I go on', () => {
  const now = Date.parse('2026-01-09T10:00');
  assert.equal(stuck({ work: [{ status: 'done' }], last: null, now }), null);
  assert.match(stuck({ work: [{ status: 'waiting', error: 'Your Claude plan is used up until 3pm.' }], last: null, now }).title, /until 3pm/);
  const [opus, sonnet] = ['for Opus until Dec 31', 'for Sonnet until 5pm'].map((what) => ({ status: 'waiting', error: `Your Claude plan is used up ${what}.` }));
  const mine = { kind: 'prepare', status: 'waiting', error: 'I paused my own work, because less than 30% of your Claude plan is left. It goes on Thursday at 2:30 am.' };
  assert.deepEqual(stuck({ work: [mine, { ...mine, kind: 'letter' }], last: null, now }), { title: 'I paused my own work, because less than 30% of your Claude plan is left.', why: 'It goes on Thursday at 2:30 am. Two things wait until then. What you ask me for does not wait.' });
  const { title, why } = stuck({ work: [opus, sonnet, opus], last: null, written: true, now });
  assert.equal(title, opus.error);
  assert.match(why, /^You pay nothing more\. Two things wait for it, and .* is back\. Your Claude plan is used up for Sonnet until 5pm\. One thing waits for that\. Everything/);
  const waits = (...kinds) => stuck({ work: kinds.map((kind) => ({ kind, status: 'waiting', error: 'x' })), last: null, now }).why;
  assert.deepEqual([/^One thing waits for it, and I continue by/.test(waits('cv', 'talk')), /^I continue by myself/.test(waits('talk'))], [true, true], 'my own bookkeeping is not counted, because Activity does not show it');
  const last = { at: '2026-01-09T01:30', problems: ['Finding logos: x', 'Finding and reading jobs: No network.'] };
  assert.match(stuck({ work: [], last, looks: '07:00', now }).why, /^No network\. I try again at 7 am tomorrow\./);
  assert.match(stuck({ work: [], last: { ...last, problems: [`Finding and reading jobs: ${SIGNED_OUT}`] }, looks: '07:00', now }).why, /^Claude was signed out then\. I try again at 7 am/);
  assert.equal(stuck({ work: [], last: { ...last, at: '2026-01-01T01:30' }, now }), null, 'an old problem is not news');
  // On the first day there is nothing of mine to read, and no list.
  assert.match(stuck({ work: [opus], last: null, now }).why, /by myself [^.]*\.$/);
  assert.match(stuck({ work: [], last, looks: '07:00', now }).why, /tomorrow\.$/);
  assert.match(stuck({ work: [], last, looks: '07:00', listed: true, now }).why, /tomorrow\. Everything already on your list is here\.$/);
});

test('when I have not looked for a day and a half, although I should each morning, Today says since when', () => {
  const now = Date.parse('2026-01-09T10:00');
  const says = (over) => stuck({ work: [], last: { at: '2026-01-07T07:30', problems: [] }, looks: '07:00', on: '2026-01-01T09:00', now, ...over })?.title ?? null;
  assert.equal(says(), 'I have not looked for new jobs since Wednesday 7 January.');
  assert.equal(says({ last: { at: '2026-01-08T23:00', looked_at: '2026-01-07T07:30', problems: [] } }), 'I have not looked for new jobs since Wednesday 7 January.', 'a morning that could not look counts for nothing');
  const search = (status, endedAt) => ({ work: [{ kind: 'find', status, endedAt }] });
  assert.deepEqual([says({ on: null }), says({ on: '2026-01-08T09:00' }), says({ last: { at: '2026-01-08T07:30', problems: [] } }), says(search('running')), says(search('done', '2026-01-08T15:00'))], Array(5).fill(null));
});

test('an application whose closing date has passed asks for a look at the post first', () => {
  const { next } = today({ jobs: [], applications: [application({ late: true, doubt: true, closing: 'Its closing date has passed', next: "Check that it is still open" })] });
  assert.deepEqual([next.title, next.button], ['The job at Lumen Labs may have closed.', "Check that it is still open"]);
});

test('a test due within two days comes before an interview, and one with time left comes after it', () => {
  const meets = application({ n: '2', company: 'Kite', stage: 'interview', status: 'Interview', interview_on: '2026-01-09' });
  const doing = (hours) => application({ stage: 'interview', status: 'Assessment', next: 'Do their test', test: { what: 'Build a search box', due: `in ${hours} hours`, hours_left: hours, soon: hours <= 48 } });
  const { next } = today({ jobs: [], applications: [meets, doing(30)] });
  assert.match(next.title, /^Lumen Labs's test is due in 30 hours\.$/);
  assert.equal(today({ jobs: [], applications: [meets, doing(90)] }).next.kind, 'interview');
  assert.equal(today({ jobs: [], applications: [application({ stage: 'interview', status: 'Assessment', test: { what: 'x', due: 'past its deadline', hours_left: -5, soon: true } })] }).next.title, "Lumen Labs's test is past its deadline.");
  assert.match(today({ jobs: [], applications: [application({ stage: 'interview', status: 'Assessment', test: { what: 'x', due: 'past its deadline', hours_left: -5, soon: true } })] }).next.why, /^If you still want this job, ask them today/);
  const first = (now) => today({ jobs: [], now: Date.parse(now), applications: [meets, doing(30)] }).next.kind;
  assert.deepEqual([first('2026-01-09T04:00'), first('2026-01-08T04:00')], ['interview', 'test'], 'on the day itself the interview goes first');
  const met = { ...doing(5), status: 'Interview', interview_on: '2026-01-05', due: '2026-01-05', message: { purpose: 'thank_you', on: '2026-01-05', why: 'Send it within a day.' }, waits: { on: 'them', since: 'You met today', line: 'You are waiting for them. You met today.' } };
  const { next: after, waiting } = today({ jobs: [], now: Date.parse('2026-01-05T15:00'), applications: [met] });
  assert.deepEqual([after.button, waiting[0].button], ['Do their test', 'Thank them'], 'after the talk, both stay, each with its own button');
  assert.equal(waiting[0].why, 'Send it within a day.', 'a thank-you that is still to be sent does not say that they wait for the company');
});

test('an interview says its time, and one that overlaps with another says that first', () => {
  const now = Date.parse('2026-01-05T04:00');
  const meets = (over) => today({ jobs: [], now, applications: [application({ company: 'Kite', stage: 'interview', status: 'Interview', interview_on: '2026-01-09', interview_at: '15:30', ...over })] }).next;
  assert.match(meets({}).title, /on Friday,? 9 January at 3:30 pm\.$/);
  assert.match(meets({ interview_there: '10:00 in London' }).title, / at 3:30 pm your time \(10:00 in London\)\.$/, 'and so does the alert, which is this title');
  const both = meets({ clash: { n: '2', company: 'Sol', say: 'Sol is at 3 pm the same day.' } });
  assert.deepEqual([both.why, both.about], ['Sol is at 3 pm the same day.', 'Overlaps with Sol']);
});

test('with two applications at one company, what waits says which one it is about', () => {
  const meets = (here) => application({ n: '2', here, company: 'Kite', title: 'Data Engineer', stage: 'interview', status: 'Interview', interview_on: '2026-01-09' });
  const abouts = (here) => today({ jobs: [], now: Date.parse('2026-01-05T10:00'), applications: [application({ stage: 'offer', status: 'Offer' }), meets(here), application({ n: '3', here, company: 'Kite' })] }).waiting.map((s) => s.about);
  assert.deepEqual(abouts(1), ['Interview', 'AI Engineer'], 'the day stands above the row');
  assert.deepEqual(abouts(2), ['Interview, for Data Engineer', 'AI Engineer']);
});

test('an interview today or tomorrow comes before what a company wrote, and a later one after it', () => {
  const kinds = (day) => { const { next, waiting } = today({ jobs: [], now: Date.parse('2026-01-05T10:00'), applications: [application({ stage: 'applied', wrote: true }), application({ n: '2', company: 'Kite', stage: 'interview', status: 'Interview', interview_on: day })] }); return [next, ...waiting].map((s) => s.kind); };
  assert.deepEqual([kinds('2026-01-06'), kinds('2026-01-07')], [['interview', 'wrote'], ['wrote', 'interview']]);
});

test('with one company talking to them, good jobs waiting and nothing sent for a week, one line says why to send the next one', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'pace-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['config', 'data']) mkdirSync(path.join(root, dir));
  const now = Date.parse('2026-03-10T12:00:00');
  const kite = application({ n: '2', company: 'Kite', stage: 'interview', status: 'Interview', applied: '2026-02-20', interview_on: '2026-03-13', sent: [] });
  const said = (applications, { jobs = [{ ...job, foundAt: '2026-03-09T08:00:00Z' }], story } = {}) => {
    writeFileSync(path.join(root, 'config/profile.yml'), JSON.stringify({ narrative: { exit_story: story ?? '' } }));
    const { pace, list } = todayNow({ applications, jobs }, root, { now });
    return [pace, list.map((row) => row.job.company).join()];
  };
  const why = 'Only Kite is talking to you now. Have two or three talks at the same time, so that you can compare.';
  assert.deepEqual(said([kite]), [`${why} The next to apply to is Orbit.`, 'Orbit']);
  assert.equal(said([kite, application({ applied: '2026-03-09' })])[0], `${why} The next to send is Lumen Labs.`, 'the day of one that is only ready is no day on which it was sent');
  writeWhole(path.join(root, 'data/today.json'), JSON.stringify({ jobs: { a: '2026-03-01' } }));
  assert.deepEqual(said([kite]), [`${why} The next to apply to is Orbit.`, 'Orbit'], 'the job it names is there, also when they have looked past it for a week');
  const other = (over) => application({ n: '3', company: 'Sol', stage: 'applied', status: 'Applied', applied: '2026-02-20', sent: [], ...over });
  for (const [what, ...given] of [
    ['sent one this week', [kite, other({ applied: '2026-03-04' })]], ['one they sent this week already said no', [kite, other({ applied: '2026-03-04', stage: 'closed', status: 'Rejected' })]], ['two companies talk to them', [kite, other({ stage: 'interview', status: 'Interview' })]], ['another company wrote', [kite, other({ wrote: true })]],
    ['they have an offer', [kite, other({ stage: 'offer', status: 'Offer', offer: {} })]], ['nobody talks to them', [other()]], ['nothing waits', [kite], { jobs: [] }], ['they only look around', [kite], { story: 'The pay. Only looking' }],
  ]) assert.equal(said(...given)[0], null, what);
  assert.ok(said([kite], { story: 'I am only looking for remote work' })[0]);
  setPause('2026-04-01', root, '2026-03-10');
  assert.equal(said([kite])[0], null, 'they are on a break');
});

test('the day before a round on their own AI tools, Today says what to have ready', () => {
  const why = (interview_round, interview_on, more) => today({ jobs: [], now: Date.parse('2026-01-05T10:00'), ...more, applications: [application({ n: '2', company: 'Kite', stage: 'interview', status: 'Interview', interview_on, interview_round })] }).next.why;
  const ready = /a small task that you know, your AI tools signed in, and private files and any employer’s code closed\.$/;
  assert.match(why('withai', '2026-01-06'), ready);
  assert.match(why('withai', '2026-01-06', { practised: new Set(['2']) }), ready);
  for (const [round, day] of [['coding', '2026-01-06'], [null, '2026-01-06'], ['withai', '2026-01-08']]) assert.doesNotMatch(why(round, day), /Have this ready/);
});

test('an interview today or tomorrow comes before an offer, unless the offer is unread or runs out by then', () => {
  const seen = (day, over) => { const { next, waiting } = today({ jobs: [], now: Date.parse('2026-01-05T10:00'), practising: new Map([['2', 'half']]), applications: [application({ n: '3', company: 'Sol', stage: 'offer', status: 'Offer', offer: {}, ...over }), application({ n: '2', company: 'Kite', stage: 'interview', status: 'Interview', interview_on: day })] }); return [next, ...waiting]; };
  const kinds = (...given) => seen(...given).map((s) => s.kind);
  for (const over of [{}, { answer_by: '2026-01-07' }, { answer_by: '2026-01-04' }]) assert.deepEqual([kinds('2026-01-05', over), kinds('2026-01-06', over), kinds('2026-01-07', over)], [['interview', 'offer'], ['interview', 'offer'], ['offer', 'interview']], JSON.stringify(over));
  for (const over of [{ offer: null }, { answer_by: '2026-01-05' }, { answer_by: '2026-01-06' }]) assert.deepEqual(kinds('2026-01-05', over), ['offer', 'interview'], JSON.stringify(over));
  assert.deepEqual(['2026-01-05', '2026-01-06'].map((day) => seen(day)[0].href), ['/applications/2#next', '/interviews/half'], 'on the day they need the time and the link, not a practice');
});

test('a test that has been late for days goes after an offer whose day has gone', () => {
  const first = (hours_left) => today({ jobs: [], now: Date.parse('2026-01-05T10:00'), applications: [application({ n: '3', company: 'Sol', stage: 'offer', status: 'Offer', offer: {}, answer_by: '2026-01-02' }), application({ n: '2', company: 'Kite', stage: 'interview', status: 'Assessment', test: { what: 'x', due: 'past its deadline', hours_left, soon: true } })] }).next.company;
  assert.deepEqual([first(-3), first(-100)], ['Kite', 'Sol']);
});

test('the day an answer to an offer is due is in the title, today and tomorrow', () => {
  const next = (over) => today({ jobs: [], now: Date.parse('2026-01-05T10:00'), applications: [application({ company: 'Oakline', stage: 'offer', status: 'Offer', offer: {}, ...over })] }).next;
  const title = (over) => next(over).title;
  assert.deepEqual(['2026-01-05', '2026-01-06', '2026-01-07', null].map((answer_by) => title({ answer_by })), ['Oakline wants your answer today.', 'Oakline wants your answer tomorrow.', 'Oakline made you an offer.', 'Oakline made you an offer.']);
  assert.equal(title({ answer_by: '2026-01-05', wrote: true }), 'Oakline wants your answer today.', 'also when they wrote since');
  const says = [{}, { answer_at: '18:00' }, { wrote: true }, { answer_by: '2026-01-07' }].map((over) => /They want .*(?:hear|offer) by/.test(next({ answer_by: '2026-01-06', ...over }).why));
  assert.deepEqual(says, [false, true, false, true], 'and under it only when that adds the hour, or the title has no day');
});

test('of two interviews on one day the first one comes first', () => {
  const meet = (n, interview_at) => application({ n, company: n, stage: 'interview', status: 'Interview', interview_on: '2026-01-05', interview_at });
  const { next, waiting } = today({ jobs: [], now: Date.parse('2026-01-05T05:00'), applications: [meet('Late', '16:00'), meet('Early', '09:00')] });
  assert.deepEqual([next, ...waiting].map((s) => s.company), ['Early', 'Late']);
});

test('on the night when the clocks change, today is today and tomorrow is tomorrow', (t) => {
  const zone = process.env.TZ;
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  process.env.TZ = 'Europe/Berlin';
  const meet = (n, interview_on) => application({ n, company: n, stage: 'interview', status: 'Interview', interview_on });
  const says = (now, ...days) => { const { next, waiting } = today({ jobs: [], now: new Date(...now).getTime(), applications: [application({ n: '9', company: 'Sol', stage: 'applied', wrote: true }), ...days.map((day) => meet(day, day))] }); return [next, ...waiting].map((s) => s.title); };
  assert.deepEqual(says([2026, 9, 25, 0, 30], '2026-10-25', '2026-10-26'), ['2026-10-25 interviews you today.', '2026-10-26 interviews you tomorrow.', 'Sol wrote to you.'], 'a day of 25 hours');
  assert.deepEqual(says([2026, 2, 28, 23, 30], '2026-03-29', '2026-03-30'), ['2026-03-29 interviews you tomorrow.', 'Sol wrote to you.', '2026-03-30 interviews you on Monday 30 March.'], 'a day of 23 hours');
});

test('an interview today stays on Today when their last message is not saved yet', () => {
  const { next, waiting } = today({ jobs: [], now: Date.parse('2026-01-05T05:00'), applications: [
    application({ n: '3', company: 'Sol', stage: 'offer', status: 'Offer', offer: {}, answer_by: '2026-01-15' }),
    application({ n: '2', company: 'Kite', stage: 'interview', status: 'Interview', interview_on: '2026-01-05', interview_at: '11:00', wrote: true, owes: true, next: 'See what they wrote' }),
  ] });
  assert.deepEqual([next, ...waiting].map((s) => s.title), ['Kite interviews you today at 11 am.', 'Sol made you an offer.', 'Kite wrote to you.']);
  assert.deepEqual([next.button, next.href], ['See what they wrote', '/applications/2#next']);
  assert.match(next.why, /can change the time/);
});

test('an answer they wait for tops its company, except on the day of the interview', () => {
  const now = Date.parse('2026-01-05T10:00');
  const kinds = (over) => { const { next, waiting } = today({ jobs: [], now, applications: [application({ company: 'Kite', stage: 'interview', status: 'Interview', owes: true, ...over })] }); return [next, ...waiting].map((s) => s.kind); };
  assert.deepEqual(kinds({ interview_on: '2026-01-09' }), ['reply', 'interview']);
  assert.deepEqual(kinds({ interview_on: '2026-01-05' }), ['interview', 'reply']);
  assert.deepEqual(kinds({ status: 'Assessment', test: { due: 'in 5 hours', hours_left: 5, soon: true } }), ['reply', 'test']);
  assert.deepEqual(kinds({ stage: 'applied', status: 'Applied', due: '2026-01-04', message: { purpose: 'follow_up', on: '2026-01-04', why: 'x' } }), ['reply'], 'and nobody asks for news before answering');
});

test('one I doubt is never in the list to send, and a second one to a company waits', () => {
  const tracked = ['a', 'b', 'c', 'd'].map((id) => ({ ...job, id, ids: [id], tracked: { report: id } }));
  const { list, waiting, ready } = today({ jobs: tracked, applications: [
    application({ n: '1', job_id: 'a' }), application({ n: '2', job_id: 'b', company: 'Sol' }),
    application({ n: '3', job_id: 'c', company: 'Kite', doubt: true, question: 'What is the pay range?', next: 'Read what I would check first' }), application({ n: '4', job_id: 'd', after: { n: '1' } }),
  ] });
  assert.deepEqual([list.map((row) => row.href), ready, waiting], [['/applications/2'], 2, []]);
});

test('a practice left halfway for a coming interview is carried on, not started again', () => {
  const job = { n: '1' };
  const sessions = [{ id: 'new', kind: 'practice', ended: null, turns: [{}], job }, { id: 'old', kind: 'practice', ended: null, turns: [{}], job }, { id: 'empty', kind: 'practice', ended: null, turns: [], job: { n: '2' } }, { id: 'over', kind: 'practice', ended: '2026-01-07', turns: [{}], job: { n: '3' } }];
  assert.deepEqual([...halfDone(sessions)], [['1', 'new']]);
  const { next } = today({ jobs: [], now: Date.parse('2026-01-08T10:00'), practising: halfDone(sessions), applications: [application({ n: '1', company: 'Kite', stage: 'interview', status: 'Interview', interview_on: '2026-01-14' })] });
  assert.deepEqual([next.button, next.href], ['Continue your practice', '/interviews/new']);
  assert.match(next.why, /You stopped in the middle/);
  const seen = today({ jobs: [], now: Date.parse('2026-01-08T10:00'), practising: halfDone(sessions), unanswered: new Set(['new']), applications: [application({ n: '1', company: 'Kite', stage: 'interview', status: 'Interview', interview_on: '2026-01-14' })] }).next;
  assert.deepEqual([seen.button, seen.why], ['Continue your practice', 'Your practice for AI Engineer has begun. Its first question waits for your answer.'], 'a question that was only seen has no answer to save');
});

test('the evening before, one practice is enough', () => {
  const why = (practised) => { const { next } = today({ jobs: [], now: Date.parse('2026-01-08T10:00'), practised: new Set(practised), applications: [application({ n: '1', company: 'Kite', stage: 'interview', status: 'Interview', interview_on: '2026-01-09' })] }); return [next.why, next.button]; };
  assert.match(why([])[0], /^Practise once/);
  assert.deepEqual(why(['1']), ['You have practised today. Do the one short exercise from it, then rest.', 'See the interview']);
});

test('one booked interview has one next step: only a practice for that round is carried on', () => {
  const day = (from) => new Date(Date.now() + from * 86_400_000).toLocaleDateString('en-CA');
  const practice = (id, round) => ({ id, kind: 'practice', round, ended: null, turns: [{}], job: { n: '1' } });
  const real = { id: 'real', kind: 'real', round: 'recruiter', date: day(-2), turns: [], job: { n: '1' } };
  const carried = (sessions, round, on = day(3)) => halfDone(sessions, [{ n: '1', interview_round: round, interview_on: on }]).get('1');
  const sessions = [practice('design', 'design'), practice('call', 'recruiter')];
  assert.deepEqual([carried(sessions, 'design'), carried(sessions, 'recruiter'), carried(sessions, 'manager'), carried(sessions, null)], ['design', 'call', undefined, 'design']);
  assert.equal(carried([real, practice('call', 'recruiter')], null), undefined, 'that practice was for the interview they have had');
  assert.equal(carried([practice('after', 'design'), real, practice('call', 'recruiter')], null), 'after');
  assert.equal(carried([{ id: 'plan', kind: 'plan', round: 'design', date: day(3), job: { n: '1' } }, ...sessions], null), 'design', 'the round they planned for');
});

test('Today speaks of the copy only when the one of this week did not work, on one day and then not for thirty days', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'today-copy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const why = 'I saved nothing, because the folder /disk is not there. If it is on another disk, connect that, then try again.';
  const said = (day, last, visit = true) => copyDue(root, day, { visit, last })?.why ?? null;
  assert.equal(said('2026-04-01', null), null, 'none is due yet, or they work');
  writeWhole(path.join(root, 'data', 'cache', 'weekly-copies.json'), JSON.stringify({ made: [], failed: { folder: '/disk/copy weekly/2026-04-01', at: '2026-04-01T06:00:00.000Z', why } }));
  assert.equal(said('2026-04-01', null, false), `${why} There is no whole copy yet.`, 'the morning can look without using it up');
  const damaged = path.join(root, 'data', `letters.json.damaged-${Date.parse('2026-04-01T08:00')}`);
  writeFileSync(damaged, '{');
  const both = todayNow({ applications: [], jobs: [] }, root, { now: Date.parse('2026-04-01T12:00') });
  assert.deepEqual([both.unread.map(({ button }) => button), both.copy], [['Save a copy'], null], 'the note about a damaged file asks for the copy already');
  rmSync(damaged);
  assert.equal(said('2026-04-02', '2026-03-20T12:00:00.000Z'), `${why} The last whole copy is 13 days old.`);
  assert.ok(said('2026-04-02', null), 'the same day');
  assert.deepEqual([said('2026-04-03', null), said('2026-05-01', null)], [null, null]);
  assert.equal(said('2026-05-02', '2026-04-20T12:00:00.000Z'), null, 'they made one since');
  assert.ok(said('2026-05-02', null));
});

test('a profile on Naukri gets one line on a quiet day, and none again for a month', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'today-naukri-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['config', 'data']) mkdirSync(path.join(root, folder));
  const lives = (country) => writeFileSync(path.join(root, 'config', 'profile.yml'), `location:\n  country: ${country}\n`);
  const pasted = (copied) => writeFileSync(path.join(root, 'data', 'profiles.json'), JSON.stringify({ copied }));
  const said = (day, visit = true) => naukriDue(root, day, { visit }) !== null;
  lives('India');
  pasted({ 'linkedin.about': { text: 'x', on: '2026-01-01' } });
  assert.equal(said('2026-03-01'), false, 'no profile there');
  pasted({ 'naukri.summary': { text: 'x', on: '2026-01-01' }, 'naukri.headline': { text: 'x', on: '2026-02-10' } });
  assert.deepEqual([said('2026-03-01'), said('2026-03-12', false), said('2026-03-12'), said('2026-03-12'), said('2026-03-13'), said('2026-04-10'), said('2026-04-11')], [false, true, true, true, false, false, true]);
  lives('Germany');
  assert.equal(said('2026-06-01'), false);
  lives('India');
  setPause('2026-06-20', root, '2026-06-01');
  assert.equal(todayNow({ applications: [], jobs: [] }, root, { now: Date.parse('2026-06-02T12:00') }).naukri, null, 'never on a break');
});

test('someone whose permit ends hears how many applications a week keep them on time, and only jobs that need a sponsor count', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'today-permit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'config'));
  const jobs = Array.from({ length: 14 }, (_, i) => ({ ...job, id: `j${i}`, ids: [`j${i}`], company: `Company ${i}`, quality: {}, trust: { verdict: 'verified' }, known: [], visa: i < 9 ? { where: 'the US', country: 'US', can: true } : null }));
  const sent = [application({ stage: 'applied', status: 'Applied', applied: '2026-12-22' }), application({ n: '2', stage: 'applied', status: 'Applied', applied: '2026-11-02' })];
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data/today.json'), JSON.stringify({ friend: '2026-12-10' })); // the step about friends has had its turn
  const seen = (needs, applications = sent) => {
    writeFileSync(path.join(root, 'config/profile.yml'), JSON.stringify({ location: { country: 'United States', authorized_in: ['United States'], needs_visa_in: needs, permit_ends: '2027-02-11' } }));
    return todayNow({ applications, jobs, schedule: { installed: true, time: '07:00', last: null } }, root, { now: Date.parse('2026-12-25T12:00:00Z') });
  };
  const permit = (needs) => seen(needs).permit;
  const { pace } = permit(['United States']);
  assert.match(`${pace.aim} ${pace.why}`, /^Aim for 5 .* You sent 1 in the last seven days\. That covers the 9 good jobs/);
  assert.equal(permit([]).pace, null, 'nobody has to file for them');
  const six = Array.from({ length: 6 }, (_, i) => ({ ...sent[0], n: `${i + 1}`, company: `Sent ${i}` }));
  assert.deepEqual([seen(['United States']), seen(['United States'], six), seen([])].map(({ next }) => [next.kind, next.title === 'Choose one job to apply to today.']), [['job', true], ['quiet', false], ['quiet', false]], 'behind that number, a day does not need nothing');
});

test('when nothing fits them, Today says so and what to do, also on a day with a question', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'today-nothing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeWhole(path.join(root, 'cv.md'), '# CV -- Tara Demo\n\n## Work Experience\n\n### Kite -- Pune\n\n**Engineer**\n2024 - Now\n\n- Built the internal screens for the billing team of the company\n');
  const now = Date.parse('2026-03-04T12:00:00');
  const on = (jobs) => { const { next, questions } = todayNow({ applications: [], jobs }, root, { now }); return [next.title, next.href, questions.length]; };
  assert.deepEqual(on([{ ...job, score: 2.6, view: 'weak', foundAt: new Date(now).toISOString() }]), ['Nothing fits you well yet.', '/you#want', 1]);
});

test('the short exercise waits for a day when nobody waits for them, and "Not today" is an answer', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'today-exercise-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data', 'interviews'), { recursive: true });
  const session = { id: '2026-03-01-a', kind: 'practice', at: '2026-03-01T12:00:00', ended: '2026-03-01T12:30:00', round: 'people', track: 'backend', level: 'mid', job: null, turns: [], debrief: { move_on: 'no', work_on: [{ what: 'Saying the result first', kind: 'habit' }] } };
  writeFileSync(path.join(root, 'data/interviews/2026-03-01-a.json'), JSON.stringify(session));
  const on = (day, applications = []) => todayNow({ applications, jobs: [] }, root, { now: Date.parse(`${day}T12:00:00`) }).exercise;
  assert.equal(on('2026-03-03'), null, 'it comes back after three days');
  writeFileSync(path.join(root, 'cv.md'), '# CV -- Tara Demo\n\n## Work Experience\n\n### Kite -- Pune\n\n**Engineer**\n2024 - Now\n\n- Built the internal screens for the billing team of the company\n');
  const asks = todayNow({ applications: [], jobs: [] }, root, { now: Date.parse('2026-03-04T12:00:00') });
  assert.deepEqual([asks.questions.map(({ kind }) => kind), asks.exercise], [['ten'], null], 'I ask for ten minutes or for twenty, not for both');
  rmSync(path.join(root, 'cv.md'));
  rmSync(path.join(root, 'data/questions.json'));
  const sent = [application({ stage: 'applied', status: 'Applied', applied: '2026-03-01', due: '2026-03-04', message: { purpose: 'follow_up', on: '2026-03-04', why: 'x' } })];
  const other = todayNow({ applications: sent, jobs: [] }, root, { now: Date.parse('2026-03-04T12:00:00') });
  assert.deepEqual([other.questions.map(({ kind }) => kind), other.exercise], [['gmail', 'voice'], null], 'nor for any other answer and for twenty minutes');
  const { title, why, minutes } = on('2026-03-04');
  assert.deepEqual([title, minutes], ['Saying the result first', 20]);
  assert.match(why, /^It was weak in your practice on Sunday,? 1 March/);
  const talk = application({ stage: 'interview', status: 'Interview', interview_on: '2026-03-20' });
  const reply = application({ stage: 'applied', status: 'Responded', due: '2026-03-04', message: { purpose: 'reply', on: '2026-03-04', why: 'x' } });
  for (const [what, one] of Object.entries({ talk, reply, offer: application({ stage: 'offer', status: 'Offer' }) })) assert.equal(on('2026-03-04', [one]), null, what);
  notToday(root, '2026-03-04');
  notToday(root, '2026-03-04');
  assert.deepEqual(['2026-03-04', '2026-03-05'].map((day) => Boolean(on(day))), [false, true], 'a second press on one day changes nothing');
  notToday(root, '2026-03-05');
  assert.deepEqual(['2026-03-06', '2026-03-07'].map((day) => Boolean(on(day))), [false, true], 'and said twice in a row it holds for two days');
});

test('while I wait for Claude, what is written goes before what I would have to write, and somebody who waits for them before both', () => {
  const now = Date.parse('2026-03-04T12:00:00');
  const note = (n, purpose, more) => application({ n, company: n, stage: 'applied', status: 'Applied', due: '2026-03-04', message: { purpose, on: '2026-03-04', why: 'x' }, ...more });
  const applications = [note('Late', 'follow_up'), note('Drafted', 'follow_up', { drafted: true }), application({ n: 'Ready', company: 'Ready', stage: 'ready', status: 'Evaluated', written: true }), note('Thanks', 'thank_you')];
  const order = (work) => { const { next, waiting } = today({ applications, jobs: [], now, work }); return [next, ...waiting].map(({ company }) => company); };
  assert.deepEqual(order([]), ['Thanks', 'Late', 'Drafted', 'Ready']);
  assert.deepEqual(order([{ id: 'x', kind: 'cv', subject: '1', status: 'waiting', error: 'Your Claude plan is used up until 6pm.' }]), ['Thanks', 'Drafted', 'Ready', 'Late']);
});

test('the list of applications puts the same company first as Today, and what Today leaves out comes after', () => {
  const now = Date.parse('2026-03-02T09:00:00');
  const applications = [
    application({ n: '4', company: 'Quiet', stage: 'interview', status: 'Interview', yours: false, due: null, message: { purpose: 'chase', on: '2026-03-20' }, interview_on: '2026-02-27' }),
    application({ n: '1', company: 'Oak', stage: 'interview', status: 'Interview', interview_on: '2026-03-12' }),
    application({ n: '2', company: 'Red', stage: 'applied', status: 'Applied', wrote: true }),
  ];
  const { next, waiting } = today({ applications, jobs: [], now });
  assert.deepEqual([next, ...waiting].map(({ company }) => company), ['Red', 'Oak']);
  assert.deepEqual(byToday(applications, os.tmpdir(), now).map(({ company }) => company), ['Red', 'Oak', 'Quiet']);
});

test('when nothing can be saved Today still opens, because it is where I say so', { skip: process.platform === 'win32' || process.getuid() === 0 }, (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'today-closed-'));
  const data = path.join(root, 'data');
  mkdirSync(data);
  t.after(() => { chmodSync(data, 0o700); rmSync(root, { recursive: true, force: true }); });
  chmodSync(data, 0o500);
  assert.ok(todayNow({ applications: [], jobs: [] }, root, { visit: true }).next.title);
  assert.match(cannotSave(root), /^This computer does not let me write/);
});

test('whatever else goes on, an interview today, an offer that runs out and a test that is due stay on Today, each on its day', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'today-hidden-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const now = Date.parse('2026-01-05T10:00');
  const urgent = {
    interview: { stage: 'interview', status: 'Interview', interview_on: '2026-01-05', interview_at: '15:30' },
    offer: { stage: 'offer', status: 'Offer', offer: {}, answer_by: '2026-01-05' },
    test: { stage: 'interview', status: 'Assessment', test: { what: 'x', due: 'in 5 hours, today at 3 pm', on: '2026-01-05', hours_left: 5, soon: true } },
  };
  const others = [application({ n: '7', company: 'Umbra', stage: 'offer', status: 'Offer', offer: {} }), application({ n: '8', company: 'Orrery', stage: 'applied', wrote: true }), application({ n: '9', company: 'Tern', closing: 'Closes today' })];
  const besides = { nothing: {}, 'they wrote': { wrote: true }, 'an answer is owed': { owes: true, called: false }, 'they signed elsewhere': { signed_with: 'Sol' } };
  for (const [what, one] of Object.entries(urgent)) {
    for (const [why, over] of Object.entries(besides)) {
      if (what === 'test' && over.signed_with) continue; // nobody does a test for a job they do not need
      for (const [how, more] of Object.entries({ alone: {}, 'while I prepare the first': { work: [{ kind: 'first', status: 'running' }] } })) {
        const { next, waiting } = today({ jobs: [], now, applications: [...others, application({ n: '2', company: 'Kite', ...one, ...over })], ...more });
        const said = [next, ...waiting].filter(({ company, day, kind }) => company === 'Kite' && day === '2026-01-05' && (kind === what || (what === 'offer' && kind === 'wrote')));
        assert.equal(said.length > 0, true, `${what}, ${why}, ${how}: ${[next, ...waiting].map(({ title }) => title).join(' ')}`);
      }
    }
    setPause('2026-01-20', root, '2026-01-05');
    const rest = screenNow({ applications: [...others, application({ n: '2', company: 'Kite', ...one })], jobs: [], now }, root);
    assert.ok([rest.next, ...rest.waiting].some(({ company, day }) => company === 'Kite' && day === '2026-01-05'), `${what}, on a break`);
    setPause(null, root, '2026-01-05');
  }
});

test('a note that goes out before a talk says when they meet, and the note after an offer on the phone keeps its last day', () => {
  const now = Date.parse('2026-01-05T10:00');
  const says = (over) => { const { next, waiting } = today({ jobs: [], now, applications: [application({ n: '2', company: 'Kite', ...over })] }); return [next, ...waiting].find(({ kind }) => /^(sooner|reply)$/.test(kind)); };
  assert.equal(says({ stage: 'interview', status: 'Interview', interview_on: '2026-01-09', due: '2026-01-05', message: { purpose: 'sooner', on: '2026-01-05', why: 'You have an offer.' }, waits: { on: null, since: 'You meet on Fri 9 Jan', line: 'Nobody is waiting until you meet.' } }).why, 'You meet on Fri 9 Jan. You have an offer.');
  assert.deepEqual([says({ stage: 'offer', status: 'Offer', spoken: true, ask_letter: true, owes: true, called: true, answer_by: '2026-01-06' })].map(({ title, day }) => [title, day]), [['Ask Kite for the offer in writing.', '2026-01-06']]);
});

test('each step knows its day: its own, or now when somebody waits for them, or none when it can wait', () => {
  const now = Date.parse('2026-01-05T10:00');
  const jobs = [{ ...job, id: 'r', ids: ['r'], tracked: { report: '9' }, read: { closes_on: '2026-01-09' } }];
  const { next, waiting } = today({ jobs, now, applications: [
    application({ n: '1', company: 'Late', stage: 'offer', status: 'Offer', offer: {}, answer_by: '2026-01-03' }),
    application({ n: '2', company: 'Talk', stage: 'interview', status: 'Interview', interview_on: '2026-01-08', interview_at: '15:30' }),
    application({ n: '3', company: 'Test', stage: 'interview', status: 'Assessment', test: { what: 'x', due: 'on Friday at 6 pm', on: '2026-01-09', hours_left: 104, soon: false } }),
    application({ n: '4', company: 'Wrote', stage: 'applied', wrote: true }),
    application({ n: '5', company: 'Owed', stage: 'applied', status: 'Responded', owes: true }),
    application({ n: '6', company: 'Promise', stage: 'applied', status: 'Applied', promised: [{ what: 'Send the link', by: '2026-01-07' }] }),
    application({ n: '7', company: 'News', stage: 'applied', status: 'Applied', due: '2026-01-05', message: { purpose: 'follow_up', on: '2026-01-05', why: 'x' } }),
    application({ n: '8', company: 'Ready' }), application({ n: '9', company: 'Closes', job_id: 'r', closing: 'Closes on Friday' }), application({ n: '10', company: 'Soon', closing: 'Closes tomorrow' }),
  ] });
  assert.deepEqual(Object.fromEntries([next, ...waiting].map(({ company, day }) => [company, day])), { Late: 'now', Talk: '2026-01-08', Test: '2026-01-09', Wrote: 'now', Owed: 'now', Promise: '2026-01-07', News: null, Ready: null, Closes: '2026-01-09', Soon: '2026-01-06' });
  assert.deepEqual([next, ...waiting].map(({ company }) => company).slice(0, 5), ['Soon', 'Late', 'Wrote', 'Owed', 'Talk'], 'and somebody who waits today comes before a talk later this week');
  const say = (name) => [next, ...waiting].find(({ company }) => company === name).about;
  assert.deepEqual([say('Talk'), say('Test'), say('Promise')], ['Interview at 3:30 pm', 'Test due at 6 pm', 'Something you promised'], 'the day is written once, above them');
});

test('to practise starts the round they are invited to', () => {
  const href = (interview_round) => today({ jobs: [], now: Date.parse('2026-01-05T10:00'), applications: [application({ stage: 'interview', status: 'Interview', interview_on: '2026-01-08', interview_round })] }).next.href;
  assert.deepEqual([href('manager'), href(null)], ['/interviews?application=1&round=manager', '/interviews?application=1']);
});
