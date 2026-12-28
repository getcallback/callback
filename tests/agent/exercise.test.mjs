import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickExercise, toTest, weakSpots } from '../../agent/exercise.mjs';

let id = 0;
const practice = (day, { round = 'projects', job = null, weak = [], ...debrief } = {}, over = {}) => ({
  id: String(++id), kind: 'practice', at: `2026-${day}T10:00:00`, ended: `2026-${day}T10:20:00`, round, job, score: 3, turns: [],
  debrief: { move_on: 'close', work_on: weak.map((what) => ({ what, kind: 'habit' })), ...debrief }, ...over,
});
/** A short exercise about one weak spot, and how it went. */
const exercise = (day, spot, move_on, handled = []) => practice(day, { move_on, handled }, { short: true, spot });
const RESULT = 'Saying the result first';
const newestFirst = (...sessions) => sessions.toReversed();

test('a weak spot comes back after 3 days, then after 7 and 14 as it goes well, and then no more', () => {
  const life = [practice('03-02', { weak: [RESULT] })];
  const due = () => weakSpots(newestFirst(...life)).map((spot) => spot.due.slice(5));
  assert.deepEqual(due(), ['03-05']);
  life.push(exercise('03-05', RESULT, 'yes'));
  assert.deepEqual(due(), ['03-12']);
  life.push(exercise('03-05', RESULT, 'yes'));
  assert.deepEqual(due(), ['03-12'], 'twice on one day is once');
  life.push(exercise('03-12', RESULT, 'close', [RESULT]));
  assert.deepEqual(due(), ['03-26'], 'almost, and the one thing it was about went well');
  const again = [...life, exercise('03-26', RESULT, 'close')];
  assert.equal(weakSpots(newestFirst(...again))[0].due, '2026-03-29', 'one that goes badly starts again');
  life.push(practice('03-26', { handled: [RESULT] }));
  assert.deepEqual(due(), [], 'any practice can be the third good one');
  life.push(practice('05-01', { weak: ['Saying the result first, always'] }));
  assert.deepEqual(due(), ['05-04'], 'and it is there again when it shows again, in other words too');
});

test('a gap from a real interview comes back, and not one about that company, and work never done is for the interviewer only', () => {
  const real = { id: 'r', kind: 'real', date: '2026-03-01', round: null, job: { n: '4', company: 'Kite' }, debrief: { questions: [
    { question: 'How do you count right answers?', went: 'gap' }, { question: 'Why Kite?', went: 'gap' }, { question: 'What did you build?', went: 'strong' }] } };
  const never = practice('03-02', { work_on: [{ what: 'Leading a team', kind: 'never_done' }] });
  assert.deepEqual(weakSpots([never, real]).map(({ what, undone }) => [what, undone]), [['How do you count right answers?', false], ['Leading a team', true]]);
  assert.deepEqual(toTest([never, real], 'projects'), ['Leading a team']);
  const { spot, round, n } = pickExercise({ sessions: [never, real], jobs: [{ n: '9' }], open: (one) => one === '9', roundsOf: () => ({ likely: [], held: [] }), day: '2026-03-20' });
  assert.deepEqual([spot.what, round, n], ['How do you count right answers?', 'full', '9'], 'for a job that can still call, when that company said no');
});

test('the exercise is what is due or what is new to them, in turns, and one a day', () => {
  const rounds = { 1: { likely: [{ id: 'depth' }, { id: 'pay' }], held: [] }, 2: { likely: [{ id: 'design' }], held: ['recruiter'] } };
  const pick = (day, ...sessions) => { const found = pickExercise({ sessions: newestFirst(...sessions), jobs: [{ n: '1' }, { n: '2' }], open: () => true, roundsOf: (n) => rounds[n], day: `2026-${day}` }); return found && [found.spot?.what ?? null, found.round, found.n, ...(found.id ? [found.id] : [])]; };
  assert.deepEqual(pick('03-01'), [null, 'recruiter', '1'], 'the call that comes first, for the job they applied to last');
  const first = practice('03-02', { round: 'recruiter', job: { n: '1' }, weak: [RESULT] });
  assert.equal(pick('03-02', first), null, 'they have practised today');
  assert.deepEqual(pick('03-03', first), [null, 'depth', '1'], 'the weak spot has days to go, and pay waits for an offer');
  assert.deepEqual(pick('03-05', first), [RESULT, 'recruiter', '1']);
  assert.deepEqual(pick('03-20', first, exercise('03-08', RESULT, 'no')), [null, 'depth', '1'], 'after one about a weak spot comes something new');
  const all = [first, practice('03-03', { round: 'depth' }), practice('03-04', { round: 'design' })];
  assert.deepEqual(pick('03-06', ...all, exercise('03-05', RESULT, 'yes')), null, 'all is fresh, and nothing is due');
  const half = { ...exercise('03-04', RESULT, 'no'), ended: null, debrief: null, turns: [{}] };
  assert.deepEqual(pick('03-05', first, half), [RESULT, 'projects', null, half.id], 'one they stopped goes on');
});
