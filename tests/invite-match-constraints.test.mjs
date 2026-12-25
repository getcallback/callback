// tests/invite-match-constraints.test.mjs: the conditions an invite sets are reported only when it says them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractConstraints } from '../engine/invite-match.mjs';

const BASE = 'We would like to invite you to schedule your interview. It will take 45 minutes.';

for (const [key, said, notSaid] of [
  ['no-ai', ['The use of AI tools at any stage of the process is not permitted unless authorized by Northwind Labs.', 'AI tools are prohibited.'], ['We encourage you to read about our AI roadmap.', 'AI tools are not prohibited.']],
  ['recorded', ['Please note this interview will be recorded for note-taking.'], ['We will send a recap after the call.']],
  ['no-recording', ['Recording of the session is not permitted. Please do not record the call.'], ['Please keep notes during the call.']],
  ['camera-required', ['Your camera must be on throughout the conversation.', 'A camera is required.'], ['You can join from any quiet room.', 'A camera is not required.']],
  ['test-link', ['Please test the video link beforehand to avoid delays.'], ['The link will be active at start time.']],
  ['id-required', ['Photo ID is required to join the session.'], ['No documents are needed.', 'Photo ID is not required.']],
  ['panel',
    ['Your interview is with Jordan Reyes - Director of Ops and Sam Ito - Program Manager.', 'Your interview is with Jordan Reyes and Sam Ito.', 'You will meet with Jordan Reyes, Sam Ito, and Robin Hale.'],
    ['Your interview is with Jordan Reyes - Director of Ops.', 'Please join with Microsoft Teams and Zoom.']],
]) {
  test(`${key} is reported when the invite says it, and only then`, () => {
    for (const text of said) assert.deepEqual(extractConstraints(`${BASE} ${text}`), [key], text);
    for (const text of notSaid) assert.deepEqual(extractConstraints(`${BASE} ${text}`), [], text);
  });
}

test('an invite without conditions, and no text at all, give none', () => {
  for (const text of [BASE, 'Thanks for the update.', '', null]) assert.deepEqual(extractConstraints(text), []);
});
