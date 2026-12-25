import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadLibrary, reported, turnedDown } from '../../agent/library.mjs';
import { ROUNDS, TRACKS } from '../../agent/rounds.mjs';

const FILE = {
  sources: { notes: { name: 'Interview Notes', url: 'https://notes.example/lumen' } },
  questions: [
    { question: 'Tell me about a failure.', company: null, rounds: ['behaviour'], tracks: null, source: 'notes' },
    { question: 'How do you test a model?', company: null, rounds: ['depth'], tracks: ['ai'], source: 'notes' },
    { question: 'Design a lamp that talks.', company: 'Lumen Labs', rounds: ['design'], tracks: null, source: 'notes' },
    { question: 'Tell me about a broken lamp.', company: 'Lumen Labs', rounds: ['behaviour'], tracks: null, source: 'notes' },
  ],
  reasons: [
    { why: 'No numbers.', company: 'Harbour Systems', rounds: ['design'], by: 'a candidate', url: 'https://notes.example/1' },
    { why: 'Too much of it.', company: null, rounds: ['design'], by: 'a candidate', url: 'https://notes.example/2' },
    { why: 'No users.', company: 'Lumen Labs', rounds: ['design'], by: 'a candidate', url: 'https://notes.example/3' },
  ],
};

test('questions asked at this company come first, then those for the round and the kind of work', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'callback-library-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'interviews.json'), JSON.stringify(FILE));
  const library = loadLibrary(path.join(dir, 'interviews.json'));
  const asked = (about) => reported(about, library).map((q) => q.question);
  assert.deepEqual(asked({ round: 'behaviour', track: 'backend', company: 'Lumen Labs, Inc.' }), ['Tell me about a broken lamp.', 'Tell me about a failure.']);
  assert.deepEqual(asked({ round: 'behaviour', track: 'backend' }), ['Tell me about a failure.']); // no job, so nobody is named
  assert.deepEqual([asked({ round: 'depth', track: 'backend' }), asked({ round: 'depth', track: 'ai' })], [[], ['How do you test a model?']]);
  assert.equal(asked({ round: 'full', track: 'ai', company: 'Lumen Labs' }).length, 4);
  assert.deepEqual([library.questions[0].source, library.questions[0].url], ['Interview Notes', 'https://notes.example/lumen']);
  assert.deepEqual(turnedDown({ round: 'design', company: 'Lumen Labs' }, library).map((r) => r.why), ['No users.', 'Too much of it.', 'No numbers.']);

  assert.deepEqual(loadLibrary(path.join(dir, 'gone.json')), { questions: [], reasons: [] }); // the copy that is shared has no library
});

test('every question and reason in the library says who reported it, and belongs to a round there is', () => {
  const { questions, reasons } = loadLibrary();
  for (const entry of [...questions, ...reasons]) {
    assert.match(entry.url, /^https:\/\//);
    assert.ok(entry.source ?? entry.by, entry.question);
    assert.ok(entry.rounds.length && entry.rounds.every((id) => ROUNDS[id]) && (entry.tracks ?? []).every((id) => TRACKS[id]), entry.question ?? entry.why);
  }
});
