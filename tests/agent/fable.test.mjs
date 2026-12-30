import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fableAway, fableOn, setFable } from '../../agent/account.mjs';
import { askClaude, ClaudeLimitError } from '../../agent/claude.mjs';
import { change, saveAnswer, viewMeeting } from '../../agent/first-meeting.mjs';
import { modelFor } from '../../agent/models.mjs';
import { shape } from '../../agent/schema.mjs';
import { standIn } from './stand-in.mjs';

process.env.PATH = '';
const SAID = [{ ok: 'yes' }];
const [OPUS, FABLE] = [modelFor('first_answer').model, modelFor('first_answer', { fable: true }).model];

test('Fable takes the steps of the first meeting only when it is turned on and the plan includes it, and Opus goes on without it', { skip: process.platform === 'win32' }, async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'fable-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  process.env.CALLBACK_ROOT = root;
  t.after(() => { delete process.env.CALLBACK_ROOT; });
  const claude = standIn(t);
  const ask = (task = 'first_answer') => askClaude({ task, system: 'Say yes.', prompt: 'Well?', schema: shape({ ok: { type: 'string' } }) });
  const models = () => claude.told().map(({ model }) => model);
  const ultra = { subscriptionType: 'max', planTier: 'ultra' };
  assert.notEqual(OPUS, FABLE);
  const run = async (does, auth, task) => { claude.now(does, SAID, auth); await ask(task); return models(); };
  assert.deepEqual(await run('fits', ultra), [OPUS], 'off at first');
  setFable(true, root);
  assert.deepEqual(await run('fits', ultra), [FABLE]);
  assert.deepEqual(await run('fits', ultra, 'evaluate'), [OPUS], 'and nothing else than the first meeting');
  assert.deepEqual(await run('fits', { subscriptionType: 'pro' }), [OPUS], 'where each call would cost extra');
  // Too busy: Opus takes this one, and the next one is for Fable again.
  assert.deepEqual(await run(['busy', 'fits'], ultra), [FABLE, OPUS]);
  assert.equal(fableAway(root), null);
  // The whole plan is used up. That is no news about Fable.
  claude.now('limit', SAID, ultra);
  await assert.rejects(ask(), ClaudeLimitError);
  assert.deepEqual([models(), fableAway(root)], [[FABLE, OPUS], null]);
  for (const gone of ['no fable left', 'costs extra']) {
    setFable(true, root);
    assert.deepEqual(await run([gone, 'fits'], ultra), [FABLE, OPUS], gone);
    assert.deepEqual(await run('fits', ultra), [OPUS], 'and it is not asked for each time');
  }
  // They hear of it once: on the next page, until they answer that one.
  const was = new Date(Date.now() - 60_000).toISOString();
  await change(() => ({ source: 'x', cv: { markdown: '# CV -- Ira Sample' }, intro: { tracks: ['ai'], cities: [], jobs: [], pay: [], country: 'India' }, agreed: was, fixes: [], details: {}, working: {}, problems: {}, answers: { work: { picked: ['ai'], said: '', at: was } } }), root);
  assert.match(viewMeeting(root).aside, /^Fable is not available right now/);
  await saveAnswer({ id: 'where', picked: ['remote'] }, root);
  assert.equal(viewMeeting(root).aside, null);
  setFable(false, root);
  assert.deepEqual([fableOn(root), fableAway(root)], [false, null]);
});
