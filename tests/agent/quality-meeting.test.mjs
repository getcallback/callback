/** The check that counts what the first talk learns (quality-meeting.mjs), with a stand-in for Claude. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { madeUp, TALKS, talk } from './quality-meeting.mjs';
import { standIn } from './stand-in.mjs';

const INTRO = {
  text: 'Owen builds services in Java.', proof: 'Cut the tracking service from 2.4 seconds to 300 ms.', unsure: [], tracks: ['backend'], own: null, country: 'India', city: 'Hyderabad', cities: ['Hyderabad'], abroad: null, permit: null, employer: 'Pinegate Infosystems', start: null, notice: null, pay_in: 'India', pay: [3_000_000, 3_800_000],
  jobs: [{ what: 'job', dates: 'Aug 2023 - Now', from: '2023-08', to: null, share: null }],
};

const PLAN = { questions: [{ kind: 'drains', ask: 'Which part of the client project should the next job have none of?', why: 'I look for it.', options: ['Requirement gathering', 'The tests'] }], limits: [] };
const SAID = { pay: '38 LPA', lowest: '30 LPA', start: '60 days' };

test('a talk is counted by what arrives in the profile, and what the person never said is found there', async (t) => {
  const claude = standIn(t);
  // The list of calls to Claude goes where the person's files are, and these calls are none of theirs.
  const [own, away] = [process.env.CALLBACK_ROOT, mkdtempSync(path.join(tmpdir(), 'meeting-calls-'))];
  process.env.CALLBACK_ROOT = away;
  t.after(() => { if (own === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = own; rmSync(away, { recursive: true, force: true }); });
  const met = async (person, intro, player) => {
    claude.now('fits', [intro, PLAN]);
    const root = mkdtempSync(path.join(tmpdir(), 'meeting-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return talk(person, root, player);
  };
  for (const [name, person] of Object.entries(TALKS)) {
    const country = person.cv.match(/^\*\*Location:\*\* (?:.+, )?(.+)$/m)[1];
    const { arrived, made_up } = await met(person, { ...INTRO, country, pay_in: country, employer: null, jobs: [], proof: 'Built it.' }, async (_, open) => open.map(({ id }) => ({ id, picked: [], said: '', skip: true, asked: [] })));
    assert.deepEqual([arrived.filter((key) => !['work', 'places', 'permit', ...person.on_cv].includes(key)), made_up], [[], []], `${name} says nothing, and is known by the CV alone`);
  }
  const told = await met(TALKS.backend, INTRO, async (_, open) => open.map(({ id, options }) => ({ id, skip: false, asked: id === 'start' ? ['start'] : [], picked: SAID[id] ? [] : options.slice(...(id === 'next:size' ? [1, 2] : [0, 1])).map(({ name }) => name), said: SAID[id] ?? '' })));
  assert.deepEqual(['goal', 'floor', 'start'].filter((key) => !told.arrived.includes(key)), []);
  assert.deepEqual([told.known, told.made_up], [['start'], []], 'the CV names the notice already');
  assert.deepEqual([told.screens.slice(-2), told.screens.length <= 7, ['size', 'drains'].filter((key) => !told.arrived.includes(key))], [['next', 'you:drains'], true, []], 'the page of taps is one screen, what I ask at the end arrives too, and nobody needs more than seven pages here');
  assert.deepEqual(['level', 'trade'].filter((key) => told.arrived.includes(key)), [], 'a tap that says something else than they mean does not count');
  const loose = await met(TALKS.backend, INTRO, async (_, open) => open.map(({ id, ask }) => ({ id, skip: id !== 'pay', asked: [], picked: [], said: id !== 'pay' ? '' : /I need a figure/.test(ask) ? '38 LPA' : 'a good salary' })));
  assert.deepEqual([loose.arrived.includes('goal'), loose.screens.filter((one) => one === 'pay').length, loose.made_up], [true, 1, []], 'a pay without a figure is asked for on the same page');
  const profile = '- **Target:** ₹55 lakh.\nSaid by them on 2026-12-30: "I want to lead"\n\n## Dealbreakers (hard no)\n\n- No gambling companies\n- No six-day weeks\n\n## Next';
  assert.deepEqual(madeUp(profile, '38 LPA. I want one product. No gambling'), ['I want to lead', 'No six-day weeks', '₹55 lakh.']);
});
