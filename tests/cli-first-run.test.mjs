// The commands a person or the agent runs by hand: what they accept, what they refuse, and how they end.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = join(import.meta.dirname, '..');
const data = mkdtempSync(join(tmpdir(), 'callback-cli-'));
after(() => rmSync(data, { recursive: true, force: true }));
mkdirSync(join(data, 'data'));
writeFileSync(join(data, 'cv.md'), '# Jordan Example\n\n- Led a team of 4 engineers.\n');

const cli = (script, ...args) => spawnSync(process.execPath, [join(ROOT, 'engine', script), ...args], {
  cwd: ROOT, encoding: 'utf8', timeout: 60_000, env: { ...process.env, CALLBACK_ROOT: data, CALLBACK_DATA_DIR: '', CALLBACK_TRACKER: '' },
});
const page = (name, html) => { writeFileSync(join(data, name), html); return join(data, name); };

test('assessment-log prints its help, and names an option it does not know', () => {
  const help = cli('assessment-log.mjs', '--help');
  assert.equal(help.status, 0, describeSpawn(help));
  assert.match(help.stdout, /Usage:/);
  assert.equal(cli('assessment-log.mjs', '-h').stdout, help.stdout);
  const typo = cli('assessment-log.mjs', '--sumary');
  assert.equal(typo.status, 1, describeSpawn(typo));
  assert.match(typo.stderr, /unrecognized flag[^]*--sumary[^]*Valid flags:[^]*Usage:/);
  assert.equal(typo.stdout, '');
  const misplaced = cli('assessment-log.mjs', '--company', 'Acme-Co');
  assert.equal(misplaced.status, 1, describeSpawn(misplaced));
  assert.match(misplaced.stderr, /--company/);
});

test('assessment-log keeps a value that starts with a dash', () => {
  const added = cli('assessment-log.mjs', 'add', '--company', 'Acme-Co', '--platform', 'eSkill', '--subject', '-Data-Analysis', '--threshold', '70', '--score', '85');
  assert.equal(added.status, 0, describeSpawn(added));
  const { row } = JSON.parse(added.stdout);
  assert.deepEqual([row[1], row[4]], ['Acme-Co', '-Data-Analysis']);
  assert.match(cli('assessment-log.mjs', '--summary').stdout, /Acme-Co[^]*Data-Analysis/);
});

test('verify-cv-facts reads what a reader sees: not a script, but every number in the text', () => {
  const hidden = cli('verify-cv-facts.mjs', page('hidden.html', '<html><body><script>const claim = "500 users";</script\t\n bar><p>Generated CV</p></body></html>'));
  assert.equal(hidden.status, 0, describeSpawn(hidden));
  const shown = cli('verify-cv-facts.mjs', page('shown.html', '<html><body><p>Improved onboarding for 918273645 users.</p></body></html>'));
  assert.equal(shown.status, 1, describeSpawn(shown));
  assert.match(shown.stderr, /Metric-like claims absent from sources:\n\s+- 918273645 users/);
});

test('verify-ats passes a plain CV, and fails one that a machine cannot read', () => {
  const section = (title, text) => `<div class="section"><div class="section-title">${title}</div><p>${text}</p></div>`;
  const plain = cli('verify-ats.mjs', page('plain.html', `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<style>body{font-family:'Liberation Sans',Arial,sans-serif;} .section-title{font-weight:700;}</style></head><body>
<div class="header"><h1>Jane Smith</h1>
<div class="contact-row"><a href="mailto:jane@example.com">jane@example.com</a> | +1 415 555 0100 | Remote</div></div>
${section('Professional Summary', `Senior backend engineer with a
decade building reliable, high-throughput distributed systems on Kubernetes, with a focus on observability,
cost efficiency and clean, well-tested Python services used daily across the organization.`)}
${section('Work Experience', `Staff Engineer, Acme Corp
(2020-present). Built and operated the core payments platform across multiple engineering teams.`)}
${section('Education', 'B.S. Computer Science, 2018.')}
${section('Skills', 'Python, Kubernetes, Docker, PostgreSQL.')}
</body></html>`), '--json');
  assert.equal(plain.status, 0, describeSpawn(plain));
  assert.equal(JSON.parse(plain.stdout).pass, true);
  assert.ok(JSON.parse(plain.stdout).score >= 80);

  const hostile = cli('verify-ats.mjs', page('hostile.html', `<html><head><style>body{font-family:'Comic Sans MS',cursive;}</style></head><body>
<table><tr><td><img src="skills.png"></td><td><h1>John</h1></td></tr>
<tr><td>Experience</td><td>2020</td></tr></table></body></html>`), '--json');
  assert.equal(hostile.status, 1, describeSpawn(hostile));
  const { pass, issues } = JSON.parse(hostile.stdout);
  assert.equal(pass, false);
  const messages = issues.map((issue) => issue.message.toLowerCase()).join('\n');
  assert.match(messages, /<table>/);
  assert.match(messages, /education|skills/);
});
