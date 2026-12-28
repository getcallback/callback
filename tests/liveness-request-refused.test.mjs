// tests/liveness-request-refused.test.mjs: 401 (sign-in) and 451 (withheld by region) are uncertain, not
// expired. A scan skips an expired posting for good.
import { pass, fail } from './helpers.mjs';
import assert from 'node:assert';
import { classifyLiveness } from '../engine/liveness-core.mjs';

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };
const URL = 'https://jobs.example.com/careers/jobs/4821';
const verdict = (status, bodyText) => classifyLiveness({ status, requestedUrl: URL, finalUrl: URL, bodyText });

console.log('\nliveness — a refused request is not a closed posting');

ok('401: a sign-in wall is uncertain, not expired', () => {
  const v = verdict(401, 'Unauthorized. Please sign in to continue.');
  assert.strictEqual(v.result, 'uncertain', JSON.stringify(v));
  assert.strictEqual(v.code, 'access_blocked');
  assert.match(v.reason, /^HTTP 401/);
});

ok('451: a posting withheld for legal reasons is uncertain, not expired', () => {
  const v = verdict(451, 'Unavailable For Legal Reasons');
  assert.strictEqual(v.result, 'uncertain', JSON.stringify(v));
  assert.strictEqual(v.code, 'access_blocked');
  assert.match(v.reason, /^HTTP 451/);
});

ok('premise: a 404 or 410 is still closure evidence', () => {
  for (const status of [404, 410]) assert.strictEqual(verdict(status, 'Not Found').result, 'expired', `HTTP ${status}`);
});
