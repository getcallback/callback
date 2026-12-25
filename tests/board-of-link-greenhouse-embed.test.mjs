// tests/board-of-link-greenhouse-embed.test.mjs: a Greenhouse embed link
// belongs to the board its ?for= names.
//
// atsBoardUrlOf() kept the first path segment, which on an embed link
// (/embed/job_app?for=acme&token=…) is the route, and dropped the query. Every
// such link became the one board https://job-boards.greenhouse.io/embed, which
// the Greenhouse provider refuses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atsBoardUrlOf } from '../engine/lib/board-of-link.mjs';
import greenhouse from '../engine/providers/greenhouse.mjs';

const boardApi = (slug) => `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`;

test('an embed link gives the board its ?for= names, and the provider reads that board', () => {
  for (const [link, page] of [
    ['https://boards.greenhouse.io/embed/job_app?for=acme&token=4012345', 'https://job-boards.greenhouse.io/acme'],
    ['https://job-boards.greenhouse.io/embed/job_board?for=acme', 'https://job-boards.greenhouse.io/acme'],
    ['https://job-boards.eu.greenhouse.io/embed/job_app?for=acme&token=17', 'https://job-boards.eu.greenhouse.io/acme'],
    ['https://boards.greenhouse.io/Embed/job_app?for=acme&token=4012345', 'https://job-boards.greenhouse.io/acme'],
  ]) {
    assert.equal(atsBoardUrlOf(link, 'greenhouse'), page, link);
    assert.deepEqual(greenhouse.detect({ careers_url: page }), { url: boardApi('acme') }, link);
  }
});

test('an embed link that names no board gives nothing', () => {
  for (const link of [
    'https://boards.greenhouse.io/embed/job_app?token=4012345',
    'https://boards.greenhouse.io/embed/job_app?for=&token=4012345',
    'https://job-boards.greenhouse.io/embed/job_board?for=%20',
  ]) {
    assert.equal(atsBoardUrlOf(link, 'greenhouse'), null, link);
  }
});

test('an embed link whose board the provider refuses gives nothing, not another board', () => {
  for (const link of [
    // Decodes to acme/other: as /acme/other, it would read acme's board.
    'https://boards.greenhouse.io/embed/job_app?for=acme%2Fother&token=4012345',
    'https://job-boards.greenhouse.io/embed/job_board?for=acme%20corp',
    'https://job-boards.greenhouse.io/embed/job_board?for=Embed',
    'https://job-boards.greenhouse.io/embed/job_board?for=..',
    // Not a board host, so the provider reads no board from it.
    'https://app.greenhouse.io/embed/job_app?for=acme',
  ]) {
    assert.equal(greenhouse.detect({ careers_url: link }), null, `provider: ${link}`);
    assert.equal(atsBoardUrlOf(link, 'greenhouse'), null, link);
  }
});

test('control: posting and board links reduce to their board as before', () => {
  assert.equal(atsBoardUrlOf('https://boards.greenhouse.io/acme/jobs/123?gh_src=history', 'greenhouse'), 'https://job-boards.greenhouse.io/acme');
  assert.equal(atsBoardUrlOf('https://job-boards.eu.greenhouse.io/acme/jobs/123', 'greenhouse'), 'https://job-boards.eu.greenhouse.io/acme');
  // A board whose name only starts with "embed" is a board, not the route.
  assert.equal(atsBoardUrlOf('https://job-boards.greenhouse.io/embedlabs/jobs/9?for=other', 'greenhouse'), 'https://job-boards.greenhouse.io/embedlabs');
  assert.equal(atsBoardUrlOf('https://job-boards.greenhouse.io/acme', 'greenhouse'), 'https://job-boards.greenhouse.io/acme');
});
