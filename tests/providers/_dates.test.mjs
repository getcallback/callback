// The two readers of a date that every job board shares: engine/providers/_dates.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { parseShortDate, toEpochMs } from '../../engine/providers/_dates.mjs';

const TEN = Date.UTC(2026, 8, 2, 10);
const DAY = Date.UTC(2026, 8, 2);

test('a time with a zone is that moment', () => {
  for (const text of ['2026-09-02T10:00:00Z', ' 2026-09-02T10:00:00.000+0000 ', '2026-09-02T15:30:00+05:30', '2026-09-02 10:00:00 UTC', 'Wed, 02 Sep 2026 10:00:00 GMT', 'Wed, 02 Sep 2026 05:00:00 EST']) {
    assert.equal(toEpochMs(text), TEN, text);
  }
});

test('a number is read in seconds or in milliseconds', () => {
  for (const value of [TEN, TEN / 1000, String(TEN), String(TEN / 1000)]) assert.equal(toEpochMs(value), TEN, String(value));
});

test('a date without a zone is the same day on every computer', () => {
  const texts = ['2026-09-02', 'Sep 02, 2026', '02-Sep-2026', '9/2/2026', '2026-09-02T10:00:00', '2026-09-02T10:00:00.1234567', '2026-09-02 10:00:00', '9/2/2026 10:00 AM'];
  const script = `import { toEpochMs } from './engine/providers/_dates.mjs'; console.log(JSON.stringify(${JSON.stringify(texts)}.map(toEpochMs)))`;
  for (const TZ of ['Asia/Kolkata', 'America/New_York']) {
    const read = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: new URL('../../', import.meta.url), env: { ...process.env, TZ }, encoding: 'utf8' }));
    assert.deepEqual(read, [DAY, DAY, DAY, DAY, TEN, TEN + 123, TEN, TEN], TZ);
  }
});

test('what is no date, or only holds the place of one, leaves the job without a date', () => {
  for (const value of [undefined, null, '', ' ', true, {}, [], { toString: null }, NaN, Infinity, 1e300, 'yesterday', 'n/a',
    0, -1, '0', 5, '1970-01-01T00:00:00Z', 'Thu, 01 Jan 1970 05:30:00 +0000', '0001-01-01T00:00:00',
    '2026-02-30', '2026-02-30 06:29:35 UTC', '2026-13-45T00:00:00Z']) {
    assert.equal(toEpochMs(value), undefined, JSON.stringify(value));
  }
});

test('a short date in digits is read in the order its separator or its country says', () => {
  const july = Date.UTC(2026, 6, 3);
  for (const text of ['7/3/2026', '7/3/26', '07/03/2026', '3.7.2026', '03.07.26', '2026-07-03', '2026. 07. 03.']) assert.equal(parseShortDate(text), july, text);
  assert.equal(parseShortDate('3/7/2026', true), july);
  assert.equal(parseShortDate('3.7.2026', true), july);
  assert.equal(parseShortDate('29.02.2028'), Date.UTC(2028, 1, 29));
  for (const value of [undefined, null, 7, '', 'garbage', '13/40/2026', '02/31/2026', '31.04.2026', '2026-06-31', '1/2/202', '1/2.2026']) {
    assert.equal(parseShortDate(value), undefined, String(value));
  }
});
