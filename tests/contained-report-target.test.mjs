// tests/contained-report-target.test.mjs — a report link in the tracker is only
// ever followed inside the data root.

import { pass, fail } from './helpers.mjs';
import assert from 'node:assert';
import { join, resolve, sep } from 'node:path';
import { containedReportTarget } from '../engine/tracker-utils.mjs';

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };

console.log('\ntracker report links stay inside the data root');

ok('containedReportTarget refuses a path that escapes the root', () => {
  const root = resolve(sep, 'srv', 'callback');
  assert.strictEqual(containedReportTarget('[1](../../../etc/passwd)', root), join(root, 'etc', 'passwd'),
    'leading ../ is stripped and the rest resolved INSIDE the root');
  assert.strictEqual(containedReportTarget('[1](reports/../../../etc/passwd)', root), null,
    'an embedded ../ that walks out of the root is refused');
  assert.strictEqual(containedReportTarget('—', root), null, 'no link, no path');
});
