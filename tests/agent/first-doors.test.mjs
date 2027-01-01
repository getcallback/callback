/** The two other ways into the first meeting: an interview that is coming, and a job they want. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { localToday } from '../../engine/lib/local-today.mjs';
import { loadApplications } from '../../agent/applications.mjs';
import { recordJob } from '../../agent/evaluate.mjs';
import { firstJob, look, viewLook } from '../../agent/first-look.mjs';
import { begin, change, loadMeeting, openDoor, resumeMeeting, saveAnswer, setDoor, setMore, settle, stopped, viewMeeting } from '../../agent/first-meeting.mjs';
import { loadTarget, planAgain, planAhead } from '../../agent/interview.mjs';
import { look as follow } from '../../agent/follows.mjs';
import { jobId, savePost, saveRead } from '../../agent/job-reads.mjs';
import { loadJobs } from '../../agent/jobs.mjs';
import { saveKit, writeWhole } from '../../agent/kits.mjs';
import { readProfile } from '../../agent/person.mjs';
import { setInterview } from '../../agent/reply.mjs';
import { addWork, listWork, runQueue } from '../../agent/work.mjs';

// Nothing here may reach the real Claude: with no PATH a call fails at once.
process.env.PATH = '';
const CV = '# CV -- Ira Sample\n\n**Location:** Pune, India\n**Email:** ira@example.com\n\n## Work Experience\n\n### Mock Metals -- Pune\n\n**ML Engineer**\nJan 2022 - Present\n\n- Cut scrap by 12%\n';
const intro = { text: 'Ira builds models for factories.', proof: 'They cut scrap by 12%.', unsure: [], tracks: ['ai'], own: null, country: 'India', city: 'Pune', cities: ['Pune'], years: 7, jobs: [], employer: 'Mock Metals', pay: [3_000_000, 4_000_000] };
const nobody = () => {};
const text = (root, name) => readFileSync(path.join(root, name), 'utf8');
const tomorrow = (() => { const day = new Date(); day.setDate(day.getDate() + 1); return localToday(day); })();
const talk = { kind: 'interview', company: 'Lumen Labs', title: 'Speech Engineer', on: tomorrow, time: '10:30', round: 'design' };
const POST = 'Lumen Labs is looking for a Speech Engineer in Pune. You build recognisers in Python that people in clinics use every day. '.repeat(3);

function folder(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'doors-'));
  process.env.CALLBACK_ROOT = root; // the engine's own scripts go by it
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
/** What the two steps of Claude leave behind. */
const read = (root, changes = {}) => change(() => ({ cv: { markdown: CV, check: [], fixed: 0 }, intro, working: {}, problems: {}, ...changes }), root);
const answerAll = async (root) => {
  const own = { work: { picked: ['ai'] }, where: { picked: ['remote'] } };
  for (let q; (q = viewMeeting(root).questions.find((one) => !one.answered));) await saveAnswer({ id: q.id, ...(own[q.id] ?? { skipped: true }) }, root);
};

test('what they come with is asked for once, and a page that I may not read is said at once', async (t) => {
  const root = folder(t);
  for (const [said, why] of [[{ ...talk, company: ' ' }, /company and the title/], [{ ...talk, on: '2020-01-01' }, /today or later/], [{ kind: 'job', post: '' }, /link/], [{ kind: 'job', post: 'https://www.linkedin.com/jobs/view/12345' }, /LinkedIn does not let software/], [{ kind: 'job', post: 'An engineer' }, /./]]) await assert.rejects(setDoor(said, root), why);
  await setDoor({ kind: 'job', post: `https://www.linkedin.com/jobs/view/12345\n${POST}` }, root);
  await setDoor({ ...talk, post: 'https://jobs.example.com/speech' }, root);
  const { moment, door } = viewMeeting(root);
  assert.deepEqual([moment, door.company, door.on, door.post], ['cv', 'Lumen Labs', tomorrow, 'https://jobs.example.com/speech'], 'a meeting with no CV yet is still at its first page');
  const steps = [];
  await begin({ text: CV, file: 'ira.pdf' }, root, (names) => steps.push(...names));
  assert.deepEqual([steps, loadMeeting(root).door.company], [['copy', 'introduce', 'door'], 'Lumen Labs']);
});

test('with an interview they land on its preparation, and everything else waits without being lost', async (t) => {
  const root = folder(t);
  await setDoor({ ...talk, post: 'https://jobs.example.com/speech' }, root);
  await begin({ text: CV }, root, nobody);
  await read(root);
  await openDoor(root, nobody);
  const { n } = viewMeeting(root).door;
  setInterview(n, { date: tomorrow, time: '11:15' }, root); // they moved it
  await openDoor(root, nobody);
  const applications = loadApplications(root);
  assert.deepEqual(applications.map((one) => [one.n, one.company, one.status, one.interview_on, one.interview_at]), [[n, 'Lumen Labs', 'Interview', tomorrow, '11:15']], 'it is set up once');
  const target = loadTarget(n, root);
  assert.deepEqual([target.booked, target.day, readProfile(root).candidate.years_of_experience, readProfile(root).candidate.email], ['design', tomorrow, 7, 'ira@example.com']);
  assert.deepEqual(['cv.md', 'modes/_brief.md', 'config/profile.yml', 'portals.yml'].map((name) => existsSync(path.join(root, name))), [true, true, false, false], 'the rest of the app still begins with the meeting');
  assert.deepEqual([viewMeeting(root).moment, planAhead(n, root).round], ['introduction', 'design']);
  assert.deepEqual(listWork(root).map(({ kind, input }) => [kind, input?.n ?? null]).sort(), [['add', n], ['plan', null]]);

  // Both places can change the CV from now on.
  writeWhole(path.join(root, 'cv.md'), `${CV.trim()}\n- Told in a practice\n`);
  await resumeMeeting(root, nobody);
  assert.match(loadMeeting(root).cv.markdown, /Told in a practice/);
  await change((m) => ({ agreed: '2026-12-24T10:01:00Z', cv: { ...m.cv, markdown: `${m.cv.markdown}\n- Put right in the meeting` } }), root);
  await resumeMeeting(root, nobody);
  assert.match(text(root, 'cv.md'), /Told in a practice\n- Put right in the meeting/);
  writeWhole(path.join(root, 'cv.md'), `${text(root, 'cv.md').trim()}\n- Told later\n`);
  await change((m) => ({ fixes: [{ words: 'It was 14%' }], cv: { ...m.cv, markdown: m.cv.markdown.replace('12%', '14%'), fixed: 1 } }), root);
  await resumeMeeting(root, nobody);
  const both = loadMeeting(root);
  assert.deepEqual([/Told later/.test(both.cv.markdown), stopped(both)], [true, ['copy']], 'what they put right meanwhile is put in once more');
  await change((m) => ({ cv: { ...m.cv, fixed: 1 } }), root);

  const brief = text(root, 'modes/_brief.md');
  await answerAll(root);
  await saveAnswer({ id: 'never', said: '', picked: ['No night shifts'] }, root);
  writeWhole(path.join(root, 'data', 'read-for.json'), '{"lines":["- from the CV alone"],"left":[]}'); // as the worker does when it begins (read-jobs.mjs)
  await settle({ start: nobody }, root);
  assert.equal(existsSync(path.join(root, 'data', 'read-for.json')), false, 'and no post is read twice for what they said here');
  assert.notEqual(text(root, 'modes/_brief.md'), brief, 'what they said takes the place of what I noted from the CV');
  assert.deepEqual([existsSync(path.join(root, 'data', 'door')), existsSync(path.join(root, 'config', 'profile.yml')), /Told later/.test(text(root, 'cv.md'))], [false, true, true]);
  assert.equal(loadApplications(root).length, 1);
});

test('what they changed in their CV on another page a moment ago is in it when we are done', async (t) => {
  const root = folder(t);
  await setDoor(talk, root);
  await begin({ text: CV }, root, nobody);
  await read(root, { agreed: '2026-12-24T10:01:00Z' });
  await openDoor(root, nobody);
  await answerAll(root);
  writeWhole(path.join(root, 'cv.md'), `${text(root, 'cv.md').trim()}\n- Added under You\n`); // no page of the meeting was opened since
  await settle({ start: nobody }, root);
  assert.match(text(root, 'cv.md'), /Added under You/);
});

test('without a country I ask first, and the interview is there when we are done', async (t) => {
  const root = folder(t);
  await setDoor(talk, root);
  await begin({ text: CV }, root, nobody);
  const nowhere = CV.replace('**Location:** Pune, India\n', '');
  await read(root, { cv: { markdown: nowhere, check: [], fixed: 0 }, intro: { ...intro, country: '', city: '', cities: [], years: null }, agreed: '2026-12-24T10:01:00Z' });
  await openDoor(root, nobody);
  assert.deepEqual([viewMeeting(root).door.n, existsSync(path.join(root, 'cv.md'))], [null, false]);
  await answerAll(root);
  await change(() => ({ details: { country: 'India', years: 7 } }), root);
  await settle({ start: nobody }, root);
  assert.equal(loadApplications(root)[0]?.interview_on, tomorrow);
});

test('an email or years I do not know are left open, and never made up', async (t) => {
  const root = folder(t);
  await setDoor(talk, root);
  await begin({ text: CV }, root, nobody);
  await read(root, { cv: { markdown: CV.replace('**Email:** ira@example.com\n', ''), check: [], fixed: 0 }, intro: { ...intro, years: null } });
  await openDoor(root, nobody);
  const { candidate } = readProfile(root);
  assert.deepEqual([candidate.email ?? '', candidate.years_of_experience ?? ''], ['', '']);
  assert.ok(!['cv.md', 'modes/_brief.md', 'modes/_profile.md'].some((name) => /not-given/.test(text(root, name))));
});

test('a plan I made by myself is made again once I know more, and theirs is not', async (t) => {
  const root = folder(t);
  await setDoor(talk, root);
  await begin({ text: CV }, root, nobody);
  await read(root);
  await openDoor(root, nobody);
  const { n } = viewMeeting(root).door;
  const file = path.join(root, 'data', 'interviews', `plan-${n.padStart(3, '0')}.json`);
  const planned = (auto) => writeWhole(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), at: '2026-01-01T00:00:00Z', auto }));
  const again = () => { planAgain(n, root); return JSON.parse(readFileSync(file, 'utf8')).at !== '2026-01-01T00:00:00Z'; };
  planned(false);
  assert.equal(again(), false);
  planned(true);
  assert.equal(again(), true);
});

test('the job they came with is read before I look, and it is the one I get ready first', async (t) => {
  const root = folder(t);
  await setDoor({ kind: 'job', post: 'https://jobs.example.com/speech' }, root);
  await begin({ text: CV }, root, nobody);
  await read(root, { agreed: '2026-12-24T10:01:00Z' });
  await answerAll(root);
  const dir = path.join(root, 'data', 'first-look');
  const [theirs, better] = ['https://jobs.example.com/speech', 'https://jobs.example.com/better'];
  const keep = (url, title, score, where) => saveRead({ id: jobId(url), url, company: 'Lumen Labs', title, state: 'read', score, opened: new Date().toISOString(), foundAt: new Date().toISOString(), read: { fit: { work: score, skills: score, level: score, place: score, company: 3 }, requirements: [], stop_signs: [] } }, where);
  const did = [];
  const parts = {
    add: async ({ url }, { root: where }) => { did.push(['add', url]); keep(url, 'Speech Engineer', 2, where); mkdirSync(path.join(where, 'data', 'job-posts'), { recursive: true }); return { job: jobId(url) }; },
    script: async (name) => { did.push([name]); if (name === 'engine/scan.mjs') writeWhole(path.join(dir, 'data', 'pipeline.md'), `- [ ] ${better} | Lumen Labs | ML Engineer\n`); },
    pick: async (jobs) => jobs, research: async () => {}, start: nobody,
  };
  await look(nobody, root, parts);
  assert.deepEqual([did[0], did[1][0], viewMeeting(root).door.name], [['add', theirs], 'engine/scan.mjs', 'Speech Engineer at Lumen Labs']);
  await settle({ start: nobody }, root);
  const prepared = [];
  await runQueue(async ({ kind, subject, input }) => {
    if (kind === 'first') await firstJob(nobody, root, parts);
    if (kind !== 'prepare') return;
    prepared.push([subject, input]);
    const job = loadJobs(root).find(({ ids }) => ids.includes(subject));
    const n = await recordJob({ job, post: POST }, root);
    saveKit(n, { evaluation: { score: 2, gaps: [] }, cv: { json: 'output/cv.json' } }, root);
  }, root, { idleMs: 1 });
  assert.deepEqual([prepared, loadMeeting(root).first], [[[jobId(theirs), null]], { id: jobId(theirs), ready: true }], 'what I think of it stops nothing');
  assert.equal(did.filter(([what]) => what === 'add').length, 1, 'and it was read once');
});

test('a job at the company they dream of is read too when they named it after I had chosen', async (t) => {
  const root = folder(t);
  await begin({ text: CV }, root, nobody);
  await read(root, { agreed: '2026-12-24T10:01:00Z' });
  await answerAll(root);
  const [other, dream] = [['https://jobs.example.com/other', 'Acme'], ['https://jobs.example.com/dream', 'Lumen Labs']];
  await look(nobody, root, {
    script: async (name) => { if (name === 'engine/scan.mjs') writeWhole(path.join(root, 'data', 'first-look', 'data', 'pipeline.md'), [other, dream].map(([url, company]) => `- [ ] ${url} | ${company} | ML Engineer\n`).join('')); },
    pick: async () => [], research: async () => {},
  });
  await saveAnswer({ rows: [{ id: 'next:companies', picked: [], said: 'I would love to work at Lumen Labs.' }] }, root);
  await settle({ start: nobody }, root);
  addWork({ kind: 'look', subject: 'first job' }, root); // a computer that was closed while I searched
  await runQueue(async ({ kind }) => { if (kind === 'look') throw new Error('I was cut off.'); }, root, { idleMs: 1 });
  const failed = () => listWork(root).filter(({ status }) => status === 'failed').map(({ kind }) => kind);
  assert.deepEqual(failed(), ['look']);
  const seen = [];
  await firstJob(nobody, root, { start: nobody, research: async () => {}, read: async ({ company }) => { seen.push(company); } });
  assert.deepEqual(seen, ['Lumen Labs']);
  assert.deepEqual(failed(), [], 'the search is through, so nothing says that it stopped');
});

test('when nothing of the first look fits, the full search begins their first application by itself: one that fits, or else the closest', async (t) => {
  for (const [found, chosen, breaks] of [[{ Umbra: 3.8, Lumen: 4.2, Acme: 3.2 }, 'Lumen'], [{ Umbra: 3.6, Lumen: 3.8, Acme: 3.2 }, 'Lumen'], [{ Umbra: 3.6, Lumen: 3.8, Acme: 3.2 }, 'Lumen', true], [{ Acme: 3.2 }, null]]) {
    const root = folder(t);
    await begin({ text: CV }, root, nobody);
    await read(root, { agreed: '2026-12-24T10:01:00Z' });
    await answerAll(root);
    await settle({ start: nobody }, root);
    const urlOf = (company) => `https://jobs.lever.co/${company.toLowerCase()}/1`;
    const did = [];
    const work = async ({ kind, subject, input }) => {
      if (/^(?:first|find|prepare)$/.test(kind)) did.push(kind);
      if (kind === 'first') await firstJob((said) => { if (breaks && input?.auto && said.startsWith('Getting')) throw new Error('I was cut off.'); }, root, { script: async (name) => { if (name === 'engine/scan.mjs') writeWhole(path.join(root, 'data', 'first-look', 'data', 'pipeline.md'), ''); }, pick: async () => [], research: async () => {}, start: nobody, again: input?.auto });
      if (kind === 'find') saveRead({ id: jobId(urlOf('Shut')), url: urlOf('Shut'), company: 'Shut', title: 'ML Engineer', state: 'unread' }, root);
      if (kind === 'find') for (const [company, score] of Object.entries(found)) {
        const [url, now] = [urlOf(company), new Date().toISOString()];
        savePost(jobId(url), POST, root);
        saveRead({ id: jobId(url), url, company, title: 'ML Engineer', place: 'Remote, India', state: 'read', score, posted: localToday(), opened: now, at: now, read: { fit: { work: score, skills: score, level: score, place: score, company: score }, requirements: [], stop_signs: [] } }, root);
      }
      if (kind !== 'prepare') return;
      const job = loadJobs(root).find(({ ids }) => ids.includes(subject)); // as `prepare` in tasks.mjs: studied, and written when it fits or they have no better one
      const n = job.tracked?.report ?? await recordJob({ job, post: POST }, root);
      const score = found[job.company];
      const written = score >= 4 || input.closest;
      saveKit(n, { evaluation: { score, decision: score >= 4 ? 'Apply' : 'Consider', gaps: [], legitimacy: { tier: 'High Confidence', signals: [], doubt: null } }, ...(written && { cv: { json: 'output/cv.json' }, letter: 'Hello' }) }, root);
      return { report: n, ...(!written && { stopped: true }) };
    };
    const go = () => runQueue(work, root, { idleMs: 1, then: () => follow(root, { start: nobody }) });
    await go();
    if (breaks) { // their "Try again" goes on from there
      assert.deepEqual(listWork(root).filter(({ status }) => status === 'failed').map(({ kind }) => kind), ['first']);
      addWork({ kind: 'first', subject: 'first job' }, root);
      await go();
    }
    const { first } = loadMeeting(root);
    assert.deepEqual([first?.ready, first?.id], chosen ? [true, jobId(urlOf(chosen))] : [false, first.id], JSON.stringify(first));
    assert.deepEqual([did.slice(0, 3), did.filter((kind) => kind === 'find').length], [chosen ? ['first', 'find', 'first'] : ['first', 'find'], 1], 'and nothing is looked for twice');
    assert.deepEqual([viewLook(root).read, viewLook(root).unread], [Object.keys(found).length, 1], 'one I could not read is not among those I read, and the page can say so');
  }
});

test('a job I cannot read is said on the page, and the rest goes on', async (t) => {
  const root = folder(t);
  await setDoor({ kind: 'job', post: 'https://jobs.example.com/gone' }, root);
  await begin({ text: CV }, root, nobody);
  await read(root, { agreed: '2026-12-24T10:01:00Z' });
  await answerAll(root);
  let scanned = 0;
  await look(nobody, root, { add: async () => { throw new Error('I find no open job at this link.'); }, script: async (name) => { if (name === 'engine/scan.mjs') { scanned += 1; writeWhole(path.join(root, 'data', 'first-look', 'data', 'pipeline.md'), ''); } }, pick: async (jobs) => jobs, research: async () => {} });
  assert.deepEqual([viewMeeting(root).door.problem, scanned > 0, viewLook(root).stage], ['I find no open job at this link.', true, 'found']);
  await setDoor({ kind: 'job', post: POST }, root);
  assert.equal(viewMeeting(root).door.problem, null, 'the text of it, given later, is another try');
});

test('what they gave before their CV reads as no meeting to version 1.9.1, and is still there for this one', async (t) => {
  const root = folder(t);
  await setMore({ github: 'github.com/ira-sample' }, root);
  await setDoor(talk, root);
  const saved = loadMeeting(root);
  assert.ok(Date.now() - Date.parse(saved.done) > 7 * 864e5, 'it opened no page for a meeting without a CV');
  assert.deepEqual([saved.more.github, saved.door.company, viewMeeting(root).moment], ['ira-sample', 'Lumen Labs', 'cv']);
  await setDoor({ kind: null }, root);
  assert.equal(loadMeeting(root).door, null, 'and they can take it back');
  await begin({ text: CV }, root, () => []);
  assert.equal(loadMeeting(root).done, null);
});
