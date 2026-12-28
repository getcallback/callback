// The sender writes the From header, so a malformed one must cost linear time.
// Run: node --test tests/reply-matcher-from-header-linear.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseFromHeader } from '../engine/reply-matcher.mjs';

// The large run must also take over a second, so a slow runner alone does not fail it.
function assertLinear(label, build, small = 5000, large = 50000) {
  const time = (n) => {
    const header = build(n);
    const started = performance.now();
    parseFromHeader(header);
    return performance.now() - started;
  };
  const smallRun = Math.max(time(small), 1);
  const largeRun = time(large);
  assert.ok(largeRun < 1000 || largeRun / smallRun < 40,
    `${label} scaled superlinearly: ${Math.round(smallRun)} ms for ${small}, ${Math.round(largeRun)} ms for ${large}`);
}

test('a malformed From header is parsed in linear time', () => {
  assertLinear('spaces inside a name', (n) => `x${' '.repeat(n)}x`);
  assertLinear('spaces before the address', (n) => `"Jane${' '.repeat(n)}x<a@b.co>`);
  assertLinear('an open quote, then spaces', (n) => `"${' '.repeat(n)}x<`);
  assertLinear('dots in a bare address', (n) => `a@${'.'.repeat(n)}@`);
  assertLinear('dots in a bracketed address', (n) => `Jane <a@${'.'.repeat(n)}@>`);
});

test('the header shapes around those runs still parse the same', () => {
  for (const [header, name, email] of [
    ['  "Jane Doe"  < jane@acme.com >  ', 'Jane Doe', 'jane@acme.com'],
    ['<jane@acme.com>', '', 'jane@acme.com'],
    ['"" <jane@acme.com>', '', 'jane@acme.com'],
    ['"Jane Doe <jane@acme.com>', 'Jane Doe', 'jane@acme.com'],
    ['Jane Doe" <jane@acme.com>', 'Jane Doe', 'jane@acme.com'],
    ['Jane "JD" Doe <jane@acme.com>', 'Jane "JD" Doe <jane@acme.com>', null],
    ['Jane Doe <jane@mail.acme.co.uk>', 'Jane Doe', 'jane@mail.acme.co.uk'],
    ['Jane Doe <jane@acme>', 'Jane Doe', null],
    ['Jane Doe <jane@acme.>', 'Jane Doe', null],
    ['Jane Doe <jane@.com>', 'Jane Doe', null],
    ['jane@acme..com', '', 'jane@acme..com'],
    ['jane@.acme.com', '', 'jane@.acme.com'],
    ['jane@acme.', 'jane@acme.', null],
  ]) {
    assert.deepEqual(parseFromHeader(header), { name, email }, JSON.stringify(header));
  }
});
