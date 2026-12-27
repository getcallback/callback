// What a public GitHub profile proves: whose profile a link is, whether cv.md names a project, and which merged pull requests count.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cvMention, mergedWork, normalizeGithubUser } from '../engine/github-evidence.mjs';

test('a profile link in any form gives the username, and any other link gives none', () => {
  for (const [raw, want] of [
    ['janesmith', 'janesmith'],
    ['@janesmith', 'janesmith'],
    ['github.com/janesmith', 'janesmith'],
    ['https://www.github.com/Jane-Smith/', 'Jane-Smith'],
    ['https://github.com/janesmith/', 'janesmith'],
    ['www.github.com/JaneSmith', 'JaneSmith'],
    ['  HTTP://GitHub.com/janesmith//  ', 'janesmith'],
    ['a'.repeat(39), 'a'.repeat(39)],
    // A repo link is rejected, not cut to its owner.
    ['https://github.com/janesmith/some-repo', null],
    ['github.com/janesmith/tool', null],
    ['github.com/janesmith?tab=repositories', null],
    ['', null],
    [undefined, null],
    ['-leading-hyphen', null],
    ['github.com/-janesmith', null],
    ['a'.repeat(40), null],
    ['https://gitlab.com/janesmith', null],
  ]) assert.equal(normalizeGithubUser(raw), want, String(raw));
});

test('cvMention says on what cv.md names a repo', () => {
  const cv = 'contributed to acme/widgets and the framework project at bigco. built a toolkit. worked at globex.';
  assert.equal(cvMention(cv, 'acme/widgets'), 'repo');
  assert.equal(cvMention(cv, 'other/framework'), 'name');
  assert.equal(cvMention(cv, 'globex/internal-thing'), 'owner');
  assert.equal(cvMention(cv, 'someone/kit'), null, '"kit" does not match inside "toolkit"');
  assert.equal(cvMention('i write go every day', 'golang/go'), null, 'names under 3 characters need the full owner/repo');
});

let seq = 0;
const pr = (repo, title, { login = 'jane-doe', closedAt = '2026-03-01T00:00:00Z' } = {}) => ({
  author: login && { login }, repository: { nameWithOwner: repo }, title, url: `https://github.com/${repo}/pull/${seq += 1}`, closedAt,
});
const PUBLIC = { private: false, fork: false, stars: 10 };

test('only pull requests they wrote and somebody else merged in a public project count', () => {
  const twice = pr('acme/widgets', 'Add retry to widget loader');
  const work = mergedWork({
    user: 'Jane-Doe',
    merged: [
      pr('starco/engine', 'Document engine flags'), pr('bigco/framework', 'Speed up router'), twice, twice, pr('Acme/Widgets', 'Fix widget cache key', { closedAt: '2026-04-01T00:00:00Z' }),
      pr('acme/widgets', 'Authored by someone else', { login: 'someone-else' }), pr('acme/widgets', 'No author field', { login: null }),
      pr('jane-doe/tool', 'Self-merged change in own repo'), pr('forker/widgets-fork', 'Change in a fork'),
      pr('secretco/payroll', 'A private title'), pr('ghostco/deleted', 'Could not be read'), pr('later/one', 'Never asked for'),
    ],
    repoMeta: new Map([
      ['acme/widgets', PUBLIC], ['bigco/framework', PUBLIC], ['starco/engine', { private: false, fork: false }], ['jane-doe/tool', PUBLIC],
      ['forker/widgets-fork', { ...PUBLIC, fork: true }], ['secretco/payroll', { ...PUBLIC, private: true }], ['ghostco/deleted', null],
    ]),
  });
  assert.deepEqual(work, [
    { repo: 'acme/widgets', stars: 10, merged: 2, titles: ['Fix widget cache key', 'Add retry to widget loader'] },
    { repo: 'bigco/framework', stars: 10, merged: 1, titles: ['Speed up router'] },
    { repo: 'starco/engine', stars: null, merged: 1, titles: ['Document engine flags'] },
  ]);
});

test('a title is one line of plain text, and eight are enough', () => {
  const repoMeta = new Map([['acme/widgets', PUBLIC]]);
  const titlesOf = (...titles) => mergedWork({ user: 'jane-doe', merged: titles.map((title) => pr('acme/widgets', title)), repoMeta })[0];
  assert.deepEqual(titlesOf('Fix\nthe | parser\u0007  now').titles, ['Fix the | parser now']);
  assert.equal(titlesOf('x'.repeat(500)).titles[0].length, 200);
  const many = titlesOf(...Array.from({ length: 12 }, (_, i) => `Change ${i}`));
  assert.deepEqual([many.merged, many.titles.length], [12, 8]);
});
