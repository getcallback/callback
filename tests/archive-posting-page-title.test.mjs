// The company is one end of a page title, never a middle piece of a role with its own separators.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.CALLBACK_ROOT = mkdtempSync(join(tmpdir(), 'callback-page-title-'));
const { parsePageTitle } = await import('../engine/archive-posting.mjs?page-title');

const cases = [
  ['Customer Success Manager - Dutch Speaking - Teamtailor', 'Teamtailor', 'Customer Success Manager - Dutch Speaking'],
  ['Software Engineer - Backend - Acme', 'Acme', 'Software Engineer - Backend'],
  ['Engineer | Platform | Acme', 'Acme', 'Engineer | Platform'],
  ['Senior Engineer - Backend | Acme', 'Acme', 'Senior Engineer - Backend'],
  ['Acme - Senior Engineer', 'Acme', 'Senior Engineer'],
  ['Senior AI Engineer at Anthropic', 'Anthropic', 'Senior AI Engineer'],
  ['Anthropic | Senior AI Engineer', 'Anthropic', 'Senior AI Engineer'],
  ['Senior AI Engineer - Anthropic', 'Anthropic', 'Senior AI Engineer'],
  ['Senior AI Engineer – Anthropic', 'Anthropic', 'Senior AI Engineer'],
  ['Platform Engineer | Recruiting Partner', 'Recruiting Partner', 'Platform Engineer'],
  ['CNC Operator - Acme', 'Acme', 'CNC Operator'],
  ['Senior AI Engineer - Anthropic - Greenhouse', 'Anthropic', 'Senior AI Engineer'],
  ['Senior AI Engineer — Anthropic — Greenhouse', 'Anthropic', 'Senior AI Engineer'],
  ['Customer Success - Headway', 'Headway', 'Customer Success'],
  ['Headway | Operations', 'Headway', 'Operations'],
  ['Data Engineering | Acme', 'Acme', 'Data Engineering'],
  ['Software Engineering Intern | Stripe', 'Stripe', 'Software Engineering Intern'],
];

test('an em-dash ATS suffix is stripped, not taken as the company', () => {
  assert.deepEqual(parsePageTitle('Engineer — Greenhouse'), { company: null, role: 'Engineer' });
});

for (const [title, company, role] of cases) {
  test(`"${title}" → company "${company}", role "${role}"`, () => {
    assert.deepEqual(parsePageTitle(title), { company, role });
  });
}

test('a hyphen inside a word is not a separator', () => {
  assert.deepEqual(parsePageTitle('Co-Founder - Acme'), { company: 'Acme', role: 'Co-Founder' });
});

test('a title with no separator is all role, and no title is nothing', () => {
  assert.deepEqual(parsePageTitle('Careers'), { company: null, role: 'Careers' });
  assert.deepEqual(parsePageTitle(''), { company: null, role: null });
});
