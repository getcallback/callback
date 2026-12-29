// Lists that come in numbered pages: what is kept when a later page fails, and what a probe asks for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPages } from '../../engine/providers/_json-pages.mjs';
import { boardTruncation } from '../../engine/lib/board-truncation.mjs';

/** Reads `answers`, one for each page. An Error is thrown. */
async function read(answers, { pages = 5, maxPages } = {}) {
  const asked = [];
  const ctx = { maxPages, sleep: async () => {}, fetchJson: async (url, { redirect }) => {
    assert.equal(redirect, 'error');
    asked.push(url);
    const answer = answers[asked.length - 1];
    if (answer instanceof Error) throw answer;
    return answer;
  } };
  const jobs = await readPages(ctx, { id: 'example', pages, pauseMs: 1, address: (page) => `https://example.com/${page}`, rows: (json) => json?.data, more: (json) => json.more, job: ({ url }) => (url ? { url, title: 'x', company: 'Acme', location: '' } : null) });
  return { urls: jobs.map(({ url }) => url), cut: boardTruncation(jobs)?.reason, asked: asked.length };
}
const gone = Object.assign(new Error('HTTP 404'), { status: 404 });

test('every page is read once, and a job on two pages is one job', async () => {
  assert.deepEqual(await read([{ data: [{ url: 'a' }, {}, null], more: true }, { data: [{ url: 'a' }, { url: 'b' }], more: false }]), { urls: ['a', 'b'], cut: undefined, asked: 2 });
});

test('a list that breaks off or is longer than the limit says so, and keeps what was read', async () => {
  const first = { data: [{ url: 'a' }], more: true };
  assert.deepEqual(await read([first, gone]), { urls: ['a'], cut: 'fetch-error', asked: 2 });
  assert.deepEqual(await read([first, { error: 'no' }]), { urls: ['a'], cut: 'unrecognised-page', asked: 2 });
  assert.deepEqual(await read([first, first], { pages: 2 }), { urls: ['a'], cut: 'page-cap', asked: 2 });
});

test('a first page that is no list fails, and an empty one is a board without jobs', async () => {
  await assert.rejects(read([{ message: 'no' }]), /example: unexpected answer, got the keys message/);
  await assert.rejects(read([gone]), (err) => err === gone);
  assert.deepEqual(await read([{ data: [], more: false }]), { urls: [], cut: undefined, asked: 1 });
});

test('a probe asks for one page and is not marked as cut', async () => {
  assert.deepEqual(await read([{ data: [{ url: 'a' }], more: true }], { maxPages: 1 }), { urls: ['a'], cut: undefined, asked: 1 });
});
