// Opt out of only the final title rescue, preserving location evidence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLocationFilter } from '../engine/scan.mjs';

for (const city of ['Shenzhen', 'Berlin']) {
  for (const flag of [undefined, true, false]) {
    test(`${city}: remote_title_fallback=${flag} controls only unmatched-location rescue`, () => {
      const config = { strict: true, allow: [city] };
      if (flag !== undefined) config.remote_title_fallback = flag;
      const accepts = buildLocationFilter(config);
      assert.deepEqual([
        accepts('New York, United States', '', 'Software Engineer'),
        accepts('New York, United States', '', 'Software Engineer - Remote'),
        accepts(`${city}, fixture country`, '', 'Software Engineer - Remote'),
      ], [false, flag !== false, true]);
    });
  }
}

test('disabled rescue preserves URL hints, explicitly allowed Remote and precedence', () => {
  const off = { remote_title_fallback: false };
  assert.equal(buildLocationFilter({ ...off, allow: ['Shenzhen'] })(
    '5 Locations', 'https://fixture.wd5.myworkdayjobs.com/en-US/Careers/job/Shenzhen-China/Engineer_R1', 'Engineer'), true);
  assert.equal(buildLocationFilter({ ...off, allow: ['Remote'] })('Remote', '', 'Engineer'), true);
  for (const [tiers, expected] of [
    [{ block_hard: ['Berlin'], always_allow: ['Berlin'], block: ['Berlin'], allow: ['Berlin'] }, false],
    [{ always_allow: ['Berlin'], block: ['Berlin'], allow: ['Shenzhen'] }, true],
    [{ block: ['Berlin'], allow: ['Berlin'] }, false],
    [{ allow: ['Berlin'] }, true],
  ]) {
    assert.equal(buildLocationFilter({ ...off, ...tiers })('Berlin', '', 'Engineer - Remote'), expected);
  }
});

test('disabled rescue preserves missing-location and empty-allow behavior', () => {
  for (const strict of [false, true]) {
    const f = buildLocationFilter({ strict, allow: ['Shenzhen'], remote_title_fallback: false });
    for (const missing of ['', '  ', null, undefined, 42]) {
      assert.equal(f(missing, '', 'Engineer - Remote'), !strict);
    }
    assert.equal(buildLocationFilter({ strict, remote_title_fallback: false })('', '', 'Engineer'), true);
    assert.equal(buildLocationFilter({ strict, allow: [], remote_title_fallback: false })('New York', '', 'Engineer'), true);
    assert.equal(buildLocationFilter({ strict, block: ['Berlin'], remote_title_fallback: false })('Berlin', '', 'Engineer - Remote'), false);
  }
});
