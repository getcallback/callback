import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { emptyCompany } from '../../agent/companies.mjs';
import { loadPitch, notToThem, writePitch, wrongTry } from '../../agent/pitch.mjs';

const good = {
  need: 'Kestrel Maps has 3 open support jobs and no search on its help pages.', evidence: [{ fact: '3 open support jobs', source: 'https://kestrel.test/jobs' }], role: 'Search engineer',
  first_90_days: ['Put search on the help pages.', 'Measure what people cannot find.'], proof: 'You built the search that 40 support agents use every day.', who: 'the head of engineering', risk: 'I found no sign that they plan to hire engineers.', conviction: 4,
  message: 'Hello,\n\nYour help pages have no search. I built the search that 40 support agents use every day. Could we talk about it for a few minutes?\n\nTara', try_first: null,
};

test('a pitch speaks to the person, and its note is ready to send', () => {
  const wrong = (changes) => notToThem({ ...good, ...changes }, 'Tara Quill');
  assert.equal(wrong({}), null);
  assert.match(wrong({ proof: 'At Kitebird Labs, Tara wrote the search.' }), /proof speaks about the reader \("Tara"\)/);
  assert.match(wrong({ risk: 'The engineer has not worked on maps.' }), /risk speaks about the reader/);
  assert.match(wrong({ who: 'the head of engineering or product lead for Samvaad. No name was given.' }), /in a few words/);
  assert.match(wrong({ need: 'That is an absence in what I was given.' }), /about what you were given/);
  assert.match(wrong({ message: 'Hello [name], your help pages have no search.' }), /ready to send/);
  assert.equal(notToThem({ ...good, risk: 'They will hire later.' }, 'Will May'), null, 'a word is not a name');
});

test('one small thing to try stands on what they published, or there is none', () => {
  const known = ['https://github.com/kestrel/places', 'https://kestrel.test/blog', 'https://docs.kestrel.test/search'];
  const wrong = (where, more) => wrongTry({ ...good, try_first: { what: 'Run their matcher on 50 places you know.', where }, ...more }, known);
  assert.deepEqual([wrongTry(good, known), wrong(known[0]), wrong(known[2])], [null, null, null]);
  assert.match(wrong(known[1]), /not public code/, 'a blog post is nothing to run');
  assert.match(wrong('https://github.com/other/thing'), /from the addresses you were given/);
  assert.match(wrong(known[0], { conviction: 3 }), /not worth their evening/);
});

test('a result in the pitch is theirs, also when it says "you"', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'pitch-'));
  const before = process.env.CALLBACK_ROOT;
  process.env.CALLBACK_ROOT = root;
  t.after(() => { rmSync(root, { recursive: true, force: true }); if (before === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = before; });
  mkdirSync(path.join(root, 'config'));
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'candidate:\n  full_name: Tara Quill\n');
  writeFileSync(path.join(root, 'cv.md'), '# Tara Quill\n\n- Built the search that 40 support agents use every day.\n');
  let asked;
  const ask = async (request) => { asked = request; return good; };
  const research = { ai_work: [{ fact: 'Their search cut calls by 87%', source: 'https://kestrel.test/blog', figures: [{ quote: 'Our search cut calls by 87%', whose: null }] }], stage: [{ fact: '3 open support jobs', source: 'https://kestrel.test/jobs', figures: [{ quote: '3 open support jobs', whose: null }] }] };
  await writePitch({ company: emptyCompany('Kestrel Maps'), research, root, ask });
  assert.equal(asked.check(good), null);
  assert.match(asked.check({ ...good, proof: 'You cut calls by 87%.' }), /number 87/, 'the number is the company\'s own');
  assert.match(asked.system, /The engineer's name: Tara Quill/);
  assert.equal(loadPitch('Kestrel Maps', root).who, 'the head of engineering');
});
