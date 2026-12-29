import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

// Some engine modules look the folder up as they load.
const root = process.env.CALLBACK_ROOT = mkdtempSync(path.join(tmpdir(), 'callback-circle-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
const put = (name, text) => { mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); writeFileSync(path.join(root, name), text); };
const { circle, friendStep, leaveNote, markNoteSent, removePerson, savePerson, waitingFriends, writeNote } = await import('../../agent/circle.mjs');
const { writeAsk } = await import('../../agent/ask.mjs');
const { circleFile, knownAt, loadCircle } = await import('../../agent/network.mjs');
const { today, todayNow } = await import('../../agent/today.mjs');
const { openQuestions } = await import('../../agent/questions.mjs');
const { localToday } = await import('../../engine/lib/local-today.mjs');
const { plus } = await import('../../agent/timeline.mjs');

const DAY = localToday();
const day = (n) => plus(DAY, n);
put('cv.md', '# CV -- Tara Quill\n\n## Work Experience\n\n### Kitebird Labs -- Bengaluru\n\n**Senior Engineer**\nMar 2024 - Now\n\n- Cut wrong answers from 14% to 3%\n');
put('modes/_profile.md', '## Your Target Roles\n\nSearch and assistants, in a small team\n\n## Your Comp Targets\n\n- **Walk-away:** ₹42 lakh fixed. Never tell an employer that.\n');
put('config/profile.yml', 'candidate:\n  full_name: Tara Quill\n  email: tara@example.com\n  linkedin: https://www.linkedin.com/in/example/\ncompensation:\n  minimum: ₹42 lakh fixed\n');
const NOTE = { subject: 'A small question', message: 'Hi Noor, we built search together at Fernway. I am looking for my next job, in search and assistants. Do you know a team that needs that?' };
const seen = {};
const says = (written) => async ({ check, prompt, system, schema }) => { Object.assign(seen, { wrong: check(written), prompt, system, fields: Object.keys(schema.properties) }); return written; };
const of = (name) => circle(root).people.find((person) => person.name === name);
/** As if their last note went out on that day. */
const sentOn = (name, on) => put('data/circle.json', JSON.stringify(loadCircle(root).map((person) => (person.name === name ? { ...person, draft: { ...person.draft, sent: on, at: `${on}T10:00:00Z` } } : person))));

test('names ten people at most, each once, and says how they know each other', () => {
  assert.throws(() => savePerson({ name: ' ', how: 'x' }, root), /their name/);
  assert.throws(() => savePerson({ name: 'Noor Ashby', how: '' }, root), /how you know each other/);
  savePerson({ name: 'Noor  Ashby', how: 'We built search together at Fernway', company: 'Quillstack' }, root);
  assert.throws(() => savePerson({ name: 'NOOR ASHBY', how: 'x' }, root), /already/);
  for (let i = 0; i < 9; i += 1) savePerson({ name: `Demo ${'ABCDEFGHI'[i]}`, how: 'We studied together', company: '' }, root);
  assert.throws(() => savePerson({ name: 'One More', how: 'x' }, root), /Ten people/);
  savePerson({ was: 'Demo A', name: 'Ravi Boss', how: 'We work on one team', company: 'Kitebird' }, root);
  put('data/circle.json', JSON.stringify(loadCircle(root).map((person) => (person.name === 'Demo B' ? { ...person, through: 'Demo C' } : person))));
  savePerson({ was: 'Demo C', name: 'Demo Cole', how: 'We studied together', company: '' }, root);
  assert.equal(of('Demo B').through, 'Demo Cole', 'a name put right is the one a note to their friend gives');
  removePerson('Demo Cole', root);
  for (const letter of 'CDEFGHI') removePerson(`Demo ${letter}`, root);
  assert.deepEqual(circle(root).people.map(({ name, colleague }) => [name, colleague]), [['Noor Ashby', false], ['Ravi Boss', true], ['Demo B', false]], 'one at the present employer is marked');
});

test('a first note asks one small thing, no referral, and never gives their private pay', async () => {
  const wrongWith = async (message) => { await writeNote({ name: 'Noor Ashby' }, root, says({ ...NOTE, message })); return seen.wrong; };
  assert.match(await wrongWith('Hi Noor, would you refer me?'), /no referral/);
  assert.match(await wrongWith('Hi Noor, do you know a team? Can we talk?'), /more than one thing/);
  assert.match(await wrongWith('Hi Noor, I will not take less than ₹42 lakh. Do you know a team?'), /private|pay|take/i);
  assert.match(await wrongWith('Hi Noor, I led 40 people. Do you know a team?'), /40/);
  assert.equal(await wrongWith(NOTE.message), null);
  assert.match(seen.prompt, /who works at Quillstack now[\s\S]*We built search together at Fernway[\s\S]*Search and assistants; in a small team/);
  assert.doesNotMatch(seen.prompt + seen.system, /42 lakh/);
  assert.deepEqual(seen.fields, ['subject', 'message']);
});

test('one first note at a time: the next is written once this one went out, or was left', async () => {
  assert.equal(circle(root).first, 'Noor Ashby');
  await assert.rejects(writeNote({ name: 'Demo B' }, root, says(NOTE)), /note to Noor Ashby has not gone out/);
  leaveNote('Noor Ashby', root);
  assert.equal(of('Noor Ashby').draft, null);
  await writeNote({ name: 'Noor Ashby' }, root, says(NOTE));
  markNoteSent('Noor Ashby', root);
  assert.equal(circle(root).first, null);
  await assert.rejects(writeNote({ name: 'Noor Ashby' }, root, says(NOTE)), /written to Noor Ashby already/);
});

test('one reminder after a week, asked about first, and never a second', async () => {
  const asked = () => openQuestions({ applications: [], jobs: [] }, root).filter(({ kind }) => kind === 'friend').map(({ what, to }) => [what, Boolean(to.reminder)]);
  sentOn('Noor Ashby', day(-6));
  assert.deepEqual([of('Noor Ashby').remind, asked()], [false, []]);
  await sentOn('Noor Ashby', day(-7));
  assert.deepEqual([of('Noor Ashby').remind, asked()], [true, [['Did Noor answer your note?', false]]]);
  await writeNote({ name: 'Noor Ashby', remind: true }, root, says({ subject: 'x', message: 'Hi Noor, do you know a team that needs search? No answer is fine too.' }));
  assert.equal(seen.wrong, null);
  sentOn('Noor Ashby', day(-7));
  assert.deepEqual([of('Noor Ashby').remind, asked()], [false, [['Did Noor answer your note?', true]]]);
  await assert.rejects(writeNote({ name: 'Noor Ashby', remind: true }, root, says(NOTE)), /nothing more/);
  sentOn('Noor Ashby', day(-30));
  assert.deepEqual(waitingFriends(root), [], 'after three weeks nobody asks any more');
});

test('an answer leads on: a job for the list, the next person, and a text to pass on', async () => {
  const said = 'Kite is hiring for search, https://kite.example/jobs/7. Talk to Omar Finch there, he is brilliant but slow. I can introduce you.';
  const answer = { subject: 'Thank you', message: 'Thank you, Noor. Yes, please introduce me. May I tell Omar that you gave me the name?', forward: 'Tara Quill builds search and cut wrong answers from 14% to 3%.', over: false, jobs: [{ company: 'Kite', title: null, url: 'https://kite.example/jobs/7' }], people: [{ name: 'Omar Finch', company: 'Kite' }] };
  await writeNote({ name: 'Noor Ashby', said }, root, says({ ...answer, jobs: [{ company: 'Lumen Labs', title: null, url: 'https://lumen.example/1' }], people: [{ name: 'Mina Else', company: null }] }));
  assert.match(seen.wrong, /"Lumen Labs"[\s\S]*lumen\.example[\s\S]*"Mina Else"/, 'only what stands in the answer');
  removePerson('Mina Else', root);
  const made = await writeNote({ name: 'Noor Ashby', said }, root, says(answer));
  assert.equal(seen.wrong, null);
  assert.deepEqual(made, { friend: 'Noor Ashby', links: ['https://kite.example/jobs/7'] });
  assert.deepEqual((await writeNote({ name: 'Noor Ashby', said }, root, says(answer))).links, [], 'a second try adds no job twice');
  assert.equal(of('Noor Ashby').draft.forward, 'Tara Quill builds search and cut wrong answers from 14% to 3%.\ntara@example.com, linkedin.com/in/example', 'whoever it is passed on to knows where to answer');
  assert.deepEqual([of('Omar Finch').through, of('Omar Finch').how, of('Omar Finch').company], ['Noor Ashby', '', 'Kite']);
  markNoteSent('Noor Ashby', root);
  await writeNote({ name: 'Omar Finch' }, root, says({ subject: 'x', message: 'Hi Omar, Noor Ashby gave me your name. Do you know a team that needs search?' }));
  assert.equal(seen.wrong, null);
  assert.match(seen.prompt, /never met, whose name a friend gave them/);
  assert.doesNotMatch(seen.prompt + seen.system, /brilliant|slow/, 'what a friend said about somebody goes to nobody else');
  assert.deepEqual(knownAt({ name: 'Kite', people: [] }, root), [], 'somebody only named to them is nobody they know');
});

test('a no ends it', async () => {
  await writeNote({ name: 'Noor Ashby', said: 'Please do not write to me about jobs' }, root, says({ subject: 'x', message: 'Understood, Noor. Thank you.', forward: 'Tara', over: true, jobs: [], people: [] }));
  markNoteSent('Noor Ashby', root);
  assert.equal(of('Noor Ashby').draft.forward, null);
  await assert.rejects(writeNote({ name: 'Noor Ashby', said: 'Hello' }, root, says(NOTE)), /nothing more/);
});

test('a friend is there on the page of a job at their company, and that message goes on from the note', async () => {
  const [noor] = knownAt({ name: 'Quillstack', people: [] }, root);
  assert.deepEqual([noor.name, noor.how, noor.draft], ['Noor Ashby', 'We built search together at Fernway', null]);
  assert.deepEqual(knownAt({ name: 'Kitebird Labs', people: [] }, root), [], 'never where they work now');
  let prompt;
  await writeAsk({ company: 'Quillstack', name: 'Noor Ashby', how: noor.how, last: 'recent' }, root, async (request) => { prompt = request.prompt; return { message: 'Hi Noor', forward: null, over: false }; });
  assert.match(prompt, /<so_far>[\s\S]*Do you know a team that needs that/);
});

test('Today says one thing about them, after everything else, and rests when nobody takes it up', () => {
  rmSync(circleFile(root));
  const kinds = (screen) => [screen.next.kind, ...screen.waiting.map(({ kind }) => kind)];
  const at = (n, more = {}) => todayNow({ applications: [], jobs: [{ id: 'a', ids: ['a'], view: 'passed' }], schedule: { installed: true, time: '07:00', last: null }, ...more }, root, { visit: true, now: Date.parse(`${day(n)}T12:00`) });
  const sent = { n: '1', company: 'Kite', title: 'Engineer', status: 'Applied', stage: 'applied', here: 1 };
  assert.equal(friendStep(root, DAY).is, 'name');
  assert.deepEqual([0, 2, 3, 27, 28].map((n) => kinds(at(n, { applications: [sent] })).includes('friend')), [true, true, false, false, true], 'three days, then a rest');
  const screen = (more) => kinds(today({ jobs: [], applications: [sent], looks: '07:00', friend: { is: 'name' }, ...more }));
  assert.deepEqual(screen(), ['friend']);
  assert.deepEqual(screen({ applications: [{ ...sent, stage: 'interview', status: 'Interview', interview_on: day(1) }] }), ['interview'], 'not while a company is talking to them');
  assert.deepEqual(screen({ applications: [{ ...sent, stage: 'interview', status: 'Interview', interview_on: day(1) }], friend: { is: 'name', early: true } }), ['interview', 'friend'], 'and in the first week only under it');
  savePerson({ name: 'Noor Ashby', how: 'We built search together' }, root);
  savePerson({ name: 'Omar Finch', how: 'We studied together' }, root);
  assert.equal(friendStep(root, DAY).person.name, 'Noor Ashby');
  put('data/circle.json', JSON.stringify(loadCircle(root).map((person, i) => (i ? person : { ...person, draft: { step: 'look', at: `${DAY}T10:00:00Z`, sent: DAY, last: null } }))));
  assert.equal(friendStep(root, DAY), null, 'one a day is enough');
  assert.equal(friendStep(root, day(1)).person.name, 'Omar Finch');
});

test('a list that cannot be read is put aside, not written over', () => {
  put('data/circle.json', '[{"name": "Noor');
  savePerson({ name: 'Omar Finch', how: 'We studied together' }, root);
  assert.equal(circle(root).people.length, 1);
  assert.ok(readFileSync(path.join(root, 'data', 'circle.json'), 'utf8').includes('Omar'));
});
