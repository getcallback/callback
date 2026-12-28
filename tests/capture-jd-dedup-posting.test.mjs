// A capture is a duplicate however the URL is spelled (tracking parameter, host case).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { urlAlreadyPresent } from '../engine/capture-jd.mjs';

const POSTING = 'https://job-boards.greenhouse.io/acme/jobs/123';
const row = (url) => `- [ ] ${url} | Acme | Data Engineer\n`;

test('a tracking parameter or the host\'s case does not make a second posting', () => {
  for (const spelling of [
    `${POSTING}?gh_src=abc123`,
    `${POSTING}?utm_source=linkedin&utm_medium=social`,
    'https://Job-Boards.Greenhouse.io/acme/jobs/123',
  ]) {
    assert.equal(urlAlreadyPresent(row(POSTING), spelling), true, spelling);
    assert.equal(urlAlreadyPresent(row(spelling), POSTING), true, spelling);
  }
  assert.equal(urlAlreadyPresent(`- [x] #12 | ${POSTING} | Acme | Data Engineer\n`, `${POSTING}?gh_src=x`), true);
});

test('control: another posting, another language or another fragment stays new', () => {
  assert.equal(urlAlreadyPresent(row(POSTING), 'https://job-boards.greenhouse.io/acme/jobs/124'), false);
  assert.equal(urlAlreadyPresent(row('https://acme.com/careers/job/1?lang=de'), 'https://acme.com/careers/job/1?lang=en'), false);
  assert.equal(urlAlreadyPresent(row('https://acme.com/careers#/job/12'), 'https://acme.com/careers#/job/13'), false);
});
