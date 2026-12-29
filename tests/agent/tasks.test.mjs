import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClaudeLimitError, SIGNED_OUT } from '../../agent/claude.mjs';
import { can, canAnswer, toImprove } from '../../agent/tasks.mjs';
import { OFFLINE } from '../../agent/online.mjs';
import { companyAsKnown, readsWorse, withoutSettled } from '../../agent/review.mjs';
import { countIn, KINDS, limitIn, reasonFor } from '../../agent/work.mjs';

test('the agent can do every kind of work the app may ask for, and nothing unnamed', () => {
  assert.deepEqual([...can].sort(), Object.keys(KINDS).sort());
});

test('a used-up account met by a script waits like any other', () => {
  const at = limitIn(Object.assign(new Error('x'), { stderr: 'Read 3\nStopped: Your Claude plan is used up until Dec 28 at 3:30am.\n' }));
  assert.ok(at instanceof ClaudeLimitError);
  assert.equal(at.resets, 'Dec 28 at 3:30am');
  assert.equal(limitIn(new Error('No network')).message, 'No network');
  const opus = limitIn(Object.assign(new Error('x'), { stderr: 'Stopped: Your Claude account is used up for Opus until 3:45pm.\n' }));
  assert.deepEqual([opus.model, opus.resets, at.model], ['Opus', '3:45pm', null]);
  assert.equal(limitIn(Object.assign(new Error('Command failed'), { cmd: 'node read-jobs.mjs', stderr: `12 jobs to read\nStopped: ${SIGNED_OUT}\n` })).signedOut, true, 'and nobody signed in waits too');
  assert.equal(limitIn(Object.assign(new Error('Command failed'), { stderr: `12 jobs to read\nStopped: ${OFFLINE}\n` })).offline, true, 'the work goes on when the connection is back');
  assert.equal(limitIn(Object.assign(new Error('Command failed'), { stderr: 'Stopped: Nearly no job board could be read. Check the internet connection.\n' })).offline, true, 'and so does a search that reached nothing');
  assert.equal(reasonFor(limitIn(Object.assign(new Error('Command failed'), { cmd: 'node sources.mjs', stderr: 'Error: No board\n    at scan\nStopped: No job board could be read.\n' }))), 'No job board could be read.', 'any other reason reaches them too');
});

test('a CV whose doubts were not answered yet is taken up again after a stop, and a finished one is left alone', () => {
  const doubts = [{ doubt: 'No scale is given.', fix: 'Say how many people used it.' }];
  assert.equal(toImprove({}), true);
  assert.equal(toImprove({ review: { doubts, improving: true } }), true);
  assert.equal(toImprove({ review: { doubts } }), false, 'what no true fact answers stays a doubt');
});

test('a time without work that they asked to leave out is not asked about again', () => {
  const doubts = [{ quote: 'Tester at Moss, 2019 - 2021', doubt: 'The next job starts in May 2022. The page does not explain these months.' }, { quote: null, doubt: 'The post asks for Kafka.' }];
  const told = (words) => withoutSettled(doubts, `Asked "What is not right?" Said by them on 2022-12-28: "${words}"`).length;
  assert.deepEqual(['Leave the year from 2021 to 2022 out. I was ill.', 'Please do not mention the gap.', 'I was ill in 2022.', 'Leave 2015 out.', 'Leave the reason out.'].map(told), [1, 1, 2, 2, 2]);
});

test('a page is written again only for a doubt that wording can answer, and it goes back when it then reads worse', () => {
  const [wording, fact] = [{ doubt: 'The best line is buried.', needs_fact: false }, { doubt: 'No team size is given.', needs_fact: true }];
  assert.deepEqual([canAnswer({ doubts: [wording, fact] }), canAnswer({ doubts: [fact] })], [[wording], []]);
  const worse = (now, before) => readsWorse({ advance: now }, { advance: before });
  assert.deepEqual([worse('no', 'maybe'), worse('maybe', 'yes'), worse('maybe', 'maybe'), worse('yes', 'no')], [true, true, false, false]);
});

test('a long script says how far it is', () => {
  const steps = [];
  const heard = countIn(/(\d+)\/(\d+) sources done/g, (done, all) => `Checked ${done} of ${all} careers pages`, (text) => steps.push(text));
  for (const text of ['[10:00:01] scan: 25/1312 sources done\n[10:00:02] scan: 50/1312 sources done\n', 'a warning\n']) heard(text);
  assert.deepEqual(steps, ['Checked 50 of 1,312 careers pages']);
});

test('the reviewer knows the company as someone hiring there would, and nothing of what the web says about its pay', () => {
  const fact = (said) => [{ fact: said, source: 'https://lumen.example' }];
  assert.equal(companyAsKnown({ what_they_do: fact('Lumen Labs reads contracts.'), stage: fact('It has 70 people.'), good_signs: fact('Its design notes are open to all.'), pay: fact('Engineers report 30 to 40 lakh.'), interviews: fact('Four rounds.'), warnings: fact('It let 12 people go.') }), '- Lumen Labs reads contracts.\n- It has 70 people.\n- Its design notes are open to all.');
  assert.equal(companyAsKnown(null), '');
});
