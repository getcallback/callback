// What build-cv-html.mjs puts on the page: only what the person gave, in its place, and a
// clear refusal when a part cannot be read.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { validatePayload } from '../engine/lib/cv-payload-schema.mjs';

const SCRIPT = fileURLToPath(new URL('../engine/build-cv-html.mjs', import.meta.url));
const CV = {
  lang: 'en', page_format: 'letter',
  candidate: { name: 'Test Candidate', email: 'test@example.com', github: { url: 'https://github.com/test', display: 'github.com/test' }, location: 'City, State' },
  summary: 'Backend engineer.', competencies: ['Kubernetes & Docker'],
  experience: [{ company: 'Test Corp', role: 'Test Engineer', location: 'Remote', context: 'Seed-stage startup.', dates: '2024', bullets: ['Built test pipelines'] }],
  projects: [{ name: 'Test Project', bullets: ['First', 'Uses {{DESC}} syntax', 'Third'] }, { name: 'Other Project', description: 'A REST API.', bullets: ['Answers in 20 ms'] }],
  education: [{ title: 'BSc Computer Science', org: 'Test University', year: '2024' }],
  certifications: [{ title: 'No Org' }, { title: 'With Org', org: 'CNCF', year: '2025' }], awards: [{ title: 'Gold Medal', org: 'IOI', year: '2023' }],
  skills: [{ category: 'Languages', items: 'Python' }, { category: 'Frameworks', items: ['React'] }], interests: ['Reading sci-fi & fantasy', 'Hiking'],
};
const dir = mkdtempSync(join(tmpdir(), 'build-cv-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
function build(cv) {
  const [input, output] = ['cv.json', 'cv.html'].map((name) => join(dir, name));
  writeFileSync(input, JSON.stringify(cv));
  const run = spawnSync(process.execPath, [SCRIPT, input, output], { encoding: 'utf8', env: { ...process.env, CALLBACK_ROOT: dir } });
  assert.equal(run.status, 0, run.stderr);
  return readFileSync(output, 'utf8');
}
const times = (html, text) => html.split(text).length - 1;
const contacts = (html) => (html.match(/<div class="contact-row">([\s\S]*?)<\/div>/)[1].match(/<\/a>|<\/span>/g) || []).length;

test('every part of the CV is on the page, as text and in its order', () => {
  const html = build(CV);
  for (const part of ['job', 'competency-tag', 'project', 'edu-item', 'cert-item', 'award-item', 'skills-grid']) assert.ok(html.includes(`class="${part}"`), part);
  assert.ok(html.includes('Kubernetes &amp; Docker') && html.includes('Reading sci-fi &amp; fantasy, hiking'));
  const places = ['class="job-role"', '<div class="job-context">Seed-stage startup.</div>', 'class="job-location"'].map((part) => html.indexOf(part));
  assert.ok(places[0] > 0 && places[0] < places[1] && places[1] < places[2], String(places));
  assert.equal(times(html, 'class="project-desc"'), 4, 'three lines of one project and one of the other');
  assert.match(html, /A REST API\.<\/div>\s*<ul>\s*<li>Answers in 20 ms<\/li>\s*<\/ul>/, 'what comes under the description is a list');
  assert.ok(html.includes('&#123;&#123;DESC&#125;&#125;'), 'marks of the design in the text of the person stay text');
  assert.equal(times(html, 'class="cert-org"'), 2, 'the column stays when one has no organization');
});

test('what is not there leaves no empty place, and a link that is not a web address is left out', () => {
  const html = build(CV);
  const less = build({ ...CV, experience: [{ company: 'Acme', role: 'Engineer', dates: '2023', bullets: [] }], candidate: { ...CV.candidate, github: undefined } });
  for (const part of ['job-location', 'job-context', 'edu-location']) assert.ok(!less.includes(`class="${part}"`), part);
  const unsafe = build({ ...CV, candidate: { ...CV.candidate, github: { url: 'javascript:alert(1)', display: 'github.com/test' } } });
  assert.ok(!unsafe.includes('github.com/test') && !unsafe.includes('href=""'));
  assert.deepEqual([contacts(less), contacts(unsafe)], [contacts(html) - 1, contacts(html) - 1]);
});

test('the town stands at every job or at none', () => {
  const jobs = (...towns) => build({ ...CV, candidate: { ...CV.candidate, location: 'Kochi, India' }, experience: towns.map((location, i) => ({ company: `Acme ${i}`, role: 'Engineer', dates: `202${i}`, location, bullets: ['Built it'] })) });
  assert.deepEqual([times(jobs('Kochi', 'Trivandrum'), 'class="job-location"'), times(jobs('Kochi', 'Kochi'), 'class="job-location"')], [2, 0]);
});

test('a part with the wrong names or without text is refused, and a name that is not known is a warning', () => {
  const errors = (more) => validatePayload({ ...CV, ...more }).errors;
  const warnings = (more) => validatePayload({ ...CV, ...more }).warnings;
  assert.deepEqual(validatePayload(CV), { errors: [], warnings: [] });
  assert.match(errors({ education: [{ institution: 'Test University', degree: 'BSc' }] })[0], /education\[0\].*title.*institution/s);
  for (const bad of [{ experience: [{ employer: 'Acme', title: 'Engineer' }] }, { projects: [{ project_name: 'Thing' }] }, { certifications: [{ name: 'CKA' }] }, { awards: [{ award: 'Gold' }] }, { skills: [{ label: 'L', values: ['JS'] }] },
    ...['   ', {}, [], 0, true, null].map((title) => ({ education: [{ title, org: 'X' }] })), ...[[], ['  '], '', {}, null, ['JS', {}]].map((items) => ({ skills: [{ category: 'L', items }] }))]) assert.notEqual(errors(bad).length, 0, JSON.stringify(bad));
  for (const root of [[], null, 'x', 42]) assert.notEqual(validatePayload(root).errors.length, 0, JSON.stringify(root));
  assert.match(warnings({ certifications: [{ title: 'CKA', credential_id: 'X-1' }] })[0], /credential_id/);
  for (const value of [CV.education, { title: 'BSc' }, 2026, 0, false]) assert.deepEqual([errors({ educations: value }).length, warnings({ educations: value }).some((w) => w.includes('educations'))], [0, true], JSON.stringify(value));
  for (const value of [null, '', '   ', [], {}]) assert.deepEqual(warnings({ educations: value }), []);
});
