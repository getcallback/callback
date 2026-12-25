import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readySearches } from '../../agent/searches.mjs';

test('the searches use their own titles and places, and Naukri only where it has jobs', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'config'));
  const as = (profile) => { writeFileSync(path.join(root, 'config', 'profile.yml'), JSON.stringify(profile)); return readySearches(root); };
  const roles = { primary: ['AI Engineer', 'ML & Data', 'C', 'D'] };
  const [linkedin, cafe, naukri] = as({ target_roles: roles, location: { country: 'India', city: 'Bengaluru, Mumbai' } });
  assert.deepEqual(linkedin.searches.map(({ title }) => title), ['AI Engineer', 'ML & Data', 'C']);
  assert.equal(linkedin.searches[1].url, 'https://www.linkedin.com/jobs/search/?keywords=ML+%26+Data&location=India&sortBy=DD');
  assert.equal(JSON.parse(new URL(cafe.searches[0].url).searchParams.get('searchState')).searchQuery, 'AI Engineer');
  assert.equal(naukri.searches[0].url, 'https://www.naukri.com/ai-engineer-jobs-in-bengaluru');
  assert.deepEqual(as({ target_roles: roles, location: { country: 'Germany', city: 'Berlin' } }).map(({ site }) => site), ['LinkedIn', 'HiringCafe']);
  assert.deepEqual(as({}), []);
});
