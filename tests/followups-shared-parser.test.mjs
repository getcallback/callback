import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ROOT, NODE } from './helpers.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const CONTACT_EXTRACT = join(ROOT, 'engine/contact-extract.mjs');

const HEADER = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|';
const TRACKER_ROW = '| 42 | 2026-06-01 | Acme Corp | Backend Engineer | 4.0/5 | Applied | ❌ | - | |';

// The email is crafted so that NOTHING in it can reach application #42 without
// the follow-up entry: the tracker company is never named in the text, the role
// is never named, and the sender domain is `acme-partners.com` — not one of the
// `acmecorp.{com,co,io}` domains getAppDomains() guesses from the company name.
// The only route left is the contact recorded on the follow-up, which
// getAppDomains() picks up via `followups.filter(f => f.appNum === app.num)`.
const CANDIDATE = {
  message_id: 'm1',
  from: 'no-reply@acme-partners.com',
  subject: 'Interview invitation',
  body_snippet: 'Hello, I am following up on my application.',
};

const LEGACY_BULLET = '- 2026-07-02 · #42 Acme Corp — resent to careers@acme-partners.com';


function setupWorkspace(followupsContents) {
  const tmp = mkdtempSync(join(tmpdir(), 'co-followups-shared-'));
  const dataDir = join(tmp, 'data');
  mkdirSync(dataDir, { recursive: true });
  const trackerFile = join(dataDir, 'applications.md');
  writeFileSync(trackerFile, `${HEADER}\n${TRACKER_ROW}\n`);
  writeFileSync(join(dataDir, 'follow-ups.md'), followupsContents);
  return {
    tmp,
    trackerFile,
    contactsFile: join(dataDir, 'contacts.tsv'),
    candidatesFile: join(tmp, 'cands.json'),
  };
}

function runCli(script, tmp, trackerFile, extra = [], input = 'n\n') {
  const res = spawnSync(NODE, [script, ...extra], {
    cwd: tmp,
    encoding: 'utf-8',
    timeout: 30000,
    input,
    env: {
      ...process.env,
      CALLBACK_TRACKER: trackerFile,
      // Both CLI consumers resolve writes under DATA_ROOT (README: "All write
      // operations canonically target {DATA_ROOT}/data/..."), and both read
      // `DATA_ROOT/data/follow-ups.md`. Pointing these at dataDir would look for
      // `dataDir/data/follow-ups.md`, silently skipping the fixture below.
      CALLBACK_DATA_DIR: tmp,
      CALLBACK_ROOT: tmp,
    },
  });
  return res;
}


test('contact-extract: a legacy bullet attributes the saved contact to 42', () => {
  const { tmp, trackerFile, contactsFile } = setupWorkspace(`${LEGACY_BULLET}\n`);
  const message = join(tmp, 'reply.txt');
  writeFileSync(message, [
    `Subject: ${CANDIDATE.subject}`,
    'From: Jane Doe <jane@acme-partners.com>',
    '',
    CANDIDATE.body_snippet,
  ].join('\n'));

  const res = runCli(CONTACT_EXTRACT, tmp, trackerFile, ['--file', message, '--yes']);
  try {
    assert.equal(res.status, 0, describeSpawn(res));

    // Assert on the persisted row, not stdout: stdout only echoes the inferred
    // values, so it cannot tell us whether tracker #42 actually drove them.
    const rows = readFileSync(contactsFile, 'utf-8')
      .split('\n')
      .filter((line) => line.trim() && !line.startsWith('#'));
    assert.equal(rows.length, 1);

    // header: # name, company, type, title, phone, email, linkedin, tracker, notes
    const cells = rows[0].split('\t');
    assert.equal(cells[0], 'Jane Doe');
    assert.equal(cells[1], 'Acme Corp');
    assert.equal(cells[7], '42');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});