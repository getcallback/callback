#!/usr/bin/env node

/**
 * set-status.mjs: the one way to change a tracker status.
 * Exit codes: 0 done or no-op, 1 usage or unknown state, 2 row not found, 3 ambiguous or mismatched.
 */

import { execFileSync } from 'child_process';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync, chmodSync, existsSync, statSync, utimesSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { acquireTrackerLock } from '../engine/tracker-utils.mjs';
// The ledger date is the local calendar day, so never compute it with toISOString().
import { localToday } from '../engine/lib/local-today.mjs';
import { pass, fail, ROOT, directoryDenyBinds } from './helpers.mjs';
import { refused } from './helpers/refusal.mjs';

console.log('\nset-status.mjs — canonical tracker status writes');
const NODE = process.execPath;


function runSetStatus(args, sandbox, extraEnv = {}) {
  const env = {
    ...process.env,
    CALLBACK_TRACKER: sandbox.tracker,
    CALLBACK_TRACKER_LOCK: sandbox.lock,
    ...extraEnv,
  };
  try {
    const stdout = execFileSync(NODE, [join(ROOT, 'engine/set-status.mjs'), ...args], {
      cwd: ROOT, env, encoding: 'utf-8', timeout: 30000, stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (e) {
    // status is null for a killed child, so a timeout never reads as exit 1.
    return { code: e.status, signal: e.signal, stdout: e.stdout || '', stderr: e.stderr || '' };
  }
}

const sandboxes = [];

// A case that throws skips its own removal.
process.on('exit', () => {
  for (const dir of sandboxes) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // A sandbox that cannot be removed must not change the verdict.
    }
  }
});

function makeSandbox(trackerContent) {
  const dir = mkdtempSync(join(tmpdir(), 'co-setstatus-'));
  sandboxes.push(dir);
  const tracker = join(dir, 'applications.md');
  writeFileSync(tracker, trackerContent);
  // The lock path must be under tmpdir with the Callback prefix (trackerLockDirFor), or it is ignored.
  const lock = join(dir, 'callback-merge-tracker-test.lock');
  return { dir, tracker, lock };
}

function readTracker(sandbox) {
  return readFileSync(sandbox.tracker, 'utf-8');
}

const TRACKER_9 = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-06-01 | Acme | Backend Engineer | 4.2/5 | Evaluated | ✅ | [1](../reports/001-acme-2026-06-01.md) | strong infra fit |
| 2 | 2026-06-02 | Globex | Platform Engineer | 4.0/5 | Evaluated | ✅ | [2](../reports/002-globex-2026-06-02.md) | — |
| 3 | 2026-06-03 | Acme | Data Engineer | 3.9/5 | Evaluated | ❌ | [3](../reports/003-acme-2026-06-03.md) | pipeline heavy |
`;

const TRACKER_10 = `# Applications Tracker

| # | Date | Company | Role | Location | Score | Status | PDF | Report | Notes |
|---|------|---------|------|----------|-------|--------|-----|--------|-------|
| 1 | 2026-06-01 | Initech | AI Engineer | Remote | 4.5/5 | Evaluated | ✅ | [1](../reports/001-initech-2026-06-01.md) | — |
`;

// Two unrelated rows share tracker number 5.
const TRACKER_DUP_NUM = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 5 | 2026-05-29 | University of Alberta | Curriculum Coordinator | 3.8/5 | Evaluated | ❌ | — | — |
| 5 | 2026-06-03 | Esri Canada | Manager Talent and Organizational Development | 4.1/5 | Evaluated | ❌ | — | — |
`;

const TRACKER_REPORT_MISMATCH = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 2 | 2026-06-02 | DriftCo | Platform Engineer | 4.0/5 | Evaluated | ✅ | [7](../reports/007-driftco-2026-06-02.md) | migrated badly |
`;

{
  const sb = makeSandbox(TRACKER_9);
  const r = runSetStatus(['2', 'Applied'], sb);
  const content = readTracker(sb);
  if (r.code === 0 && /\| 2 \| 2026-06-02 \| Globex \| Platform Engineer \| 4.0\/5 \| Applied \|/.test(content)) {
    pass('by-num: status updated to Applied');
  } else {
    fail(`by-num: code=${r.code}; row not updated correctly\n${r.stdout}${r.stderr}`);
  }
  if (content.includes('| 1 | 2026-06-01 | Acme | Backend Engineer | 4.2/5 | Evaluated |')) {
    pass('by-num: other rows untouched');
  } else {
    fail('by-num: other rows were modified');
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_REPORT_MISMATCH);
  const before = readTracker(sb);
  const r = runSetStatus(['2', 'Applied', '--json'], sb);
  let parsed = null;
  try { parsed = JSON.parse(r.stdout); } catch {}
  if (r.code === 3 && parsed?.code === 'report-number-mismatch'
      && parsed.trackerNum === 2 && parsed.reportNums?.includes(7)
      && readTracker(sb) === before) {
    pass('report-mismatch: numeric selector fails closed without writing');
  } else {
    fail(`report-mismatch: code=${r.code} json=${JSON.stringify(parsed)}\n${r.stdout}${r.stderr}`);
  }

  const forced = runSetStatus(['2', 'Applied', '--force'], sb);
  if (forced.code === 0 && /\| 2 \|[^\n]*\| Applied \|/.test(readTracker(sb))) {
    pass('report-mismatch: --force permits an intentional numeric update');
  } else {
    fail(`report-mismatch force: code=${forced.code}\n${forced.stdout}${forced.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

// One match for the company must still be checked against --role: the intended opening may not be in the tracker.
{
  const sb = makeSandbox(TRACKER_9);
  const before = readTracker(sb);
  const r = runSetStatus(['globex', 'SKIP', '--role', 'Data Engineer', '--json'], sb);
  let parsed = null;
  try { parsed = JSON.parse(r.stdout); } catch {}
  if (r.code === 3 && parsed?.code === 'role-mismatch'
      && parsed.rowRole === 'Platform Engineer' && parsed.requestedRole === 'Data Engineer'
      && readTracker(sb) === before) {
    pass('role-mismatch: single company match fails closed without writing');
  } else {
    fail(`role-mismatch: code=${r.code} json=${JSON.stringify(parsed)}\n${r.stdout}${r.stderr}`);
  }

  const forced = runSetStatus(['globex', 'SKIP', '--role', 'Data Engineer', '--force'], sb);
  if (forced.code === 0 && /\| 2 \|[^\n]*\| SKIP \|/.test(readTracker(sb))) {
    pass('role-mismatch: --force records an explicit decision to proceed');
  } else {
    fail(`role-mismatch force: code=${forced.code}\n${forced.stdout}${forced.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

// roleFuzzyMatch rejects titles made only of common words, so an exact --role needs its own equality test.
{
  const sb = makeSandbox(TRACKER_9);
  const r = runSetStatus(['globex', 'Applied', '--role', 'Platform Engineer'], sb);
  if (r.code === 0 && /\| 2 \|[^\n]*\| Applied \|/.test(readTracker(sb))) {
    pass('role-mismatch: an exact all-baseline role title still proceeds');
  } else {
    fail(`role-mismatch exact: code=${r.code}\n${r.stdout}${r.stderr}`);
  }

  const r2 = runSetStatus(['globex', 'Evaluated', '--role', 'platform  engineer'], sb);
  if (r2.code === 0 && /\| 2 \|[^\n]*\| Evaluated \|/.test(readTracker(sb))) {
    pass('role-mismatch: role equality is case/punctuation insensitive');
  } else {
    fail(`role-mismatch normalize: code=${r2.code}\n${r2.stdout}${r2.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

// The normalizer strips punctuation but must keep the symbols that tell titles apart (C#, C++).
{
  const TRACKER_SYMBOL = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-06-01 | Contoso | C++ Engineer | 4.0/5 | Evaluated | ✅ | [1](../reports/001-contoso-2026-06-01.md) | — |
`;
  const sb = makeSandbox(TRACKER_SYMBOL);
  const before = readTracker(sb);
  const r = runSetStatus(['contoso', 'SKIP', '--role', 'C# Engineer', '--json'], sb);
  let parsed = null;
  try { parsed = JSON.parse(r.stdout); } catch {}
  if (r.code === 3 && parsed?.code === 'role-mismatch' && readTracker(sb) === before) {
    pass('role-mismatch: "C# Engineer" does not match a "C++ Engineer" row');
  } else {
    fail(`role-mismatch symbol: code=${r.code} json=${JSON.stringify(parsed)}\n${r.stdout}${r.stderr}`);
  }

  const r2 = runSetStatus(['contoso', 'Applied', '--role', 'c++ engineer'], sb);
  if (r2.code === 0 && /\| 1 \|[^\n]*\| Applied \|/.test(readTracker(sb))) {
    pass('role-mismatch: "c++ engineer" still matches a "C++ Engineer" row');
  } else {
    fail(`role-mismatch symbol-equal: code=${r2.code}\n${r2.stdout}${r2.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

// Stripping to [a-z0-9] turns every non-Latin title into "", and two different titles then compare equal.
{
  const TRACKER_CJK = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-06-01 | リクルート | バックエンドエンジニア | 4.0/5 | Evaluated | ✅ | [1](../reports/001-recruit-2026-06-01.md) | — |
`;
  const sb = makeSandbox(TRACKER_CJK);
  const before = readTracker(sb);
  const r = runSetStatus(['リクルート', 'Rejected', '--role', 'フロントエンドエンジニア', '--json'], sb);
  let parsed = null;
  try { parsed = JSON.parse(r.stdout); } catch {}
  if (r.code === 3 && parsed?.code === 'role-mismatch' && readTracker(sb) === before) {
    pass('role-mismatch: a different Japanese title does not match');
  } else {
    fail(`role-mismatch cjk: code=${r.code} json=${JSON.stringify(parsed)}\n${r.stdout}${r.stderr}`);
  }

  // The fullwidth parentheses are punctuation: only the city may tell these two apart.
  const sb2 = makeSandbox(`# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-06-01 | リクルート | エンジニア（東京） | 4.0/5 | Evaluated | ✅ | [1](../reports/001-recruit-2026-06-01.md) | — |
`);
  const before2 = readTracker(sb2);
  const r2 = runSetStatus(['リクルート', 'Rejected', '--role', 'エンジニア（大阪）', '--json'], sb2);
  if (r2.code === 3 && readTracker(sb2) === before2) {
    pass('role-mismatch: same Japanese title, different city does not match');
  } else {
    fail(`role-mismatch cjk-city: code=${r2.code}\n${r2.stdout}${r2.stderr}`);
  }

  // The same title in NFD must still match the NFC row.
  const r3 = runSetStatus(['リクルート', 'Applied', '--role', 'バックエンドエンジニア'], sb);
  if (r3.code === 0 && /\| 1 \|[^\n]*\| Applied \|/.test(readTracker(sb))) {
    pass('role-mismatch: the same Japanese title still proceeds');
  } else {
    fail(`role-mismatch cjk-equal: code=${r3.code}\n${r3.stdout}${r3.stderr}`);
  }
  const nfdRole = "バックエンドエンジニア".normalize('NFD');
  if (nfdRole === "バックエンドエンジニア") {
    fail("role-mismatch cjk-nfd: fixture is not actually decomposed — the case would prove nothing");
  }
  const r4 = runSetStatus(["リクルート", 'Responded', '--role', nfdRole], sb);
  if (r4.code === 0 && /\| 1 \|[^\n]*\| Responded \|/.test(readTracker(sb))) {
    pass('role-mismatch: a decomposed (NFD) Japanese title still matches');
  } else {
    fail(`role-mismatch cjk-nfd: code=${r4.code}\n${r4.stdout}${r4.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
  rmSync(sb2.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(`# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-06-01 | Яндекс | Разработчик | 4.0/5 | Evaluated | ✅ | [1](../reports/001-yandex-2026-06-01.md) | — |
`);
  const before = readTracker(sb);
  const r = runSetStatus(['Яндекс', 'Rejected', '--role', 'Тестировщик', '--json'], sb);
  if (r.code === 3 && readTracker(sb) === before) {
    pass('role-mismatch: a different Cyrillic title does not match');
  } else {
    fail(`role-mismatch cyrillic: code=${r.code}\n${r.stdout}${r.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

// Fullwidth ＃ and ＋＋: NFKC has to run before the ASCII symbol map, or both fold to "c engineer".
{
  const sb = makeSandbox(`# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-06-01 | Contoso | C＋＋ Engineer | 4.0/5 | Evaluated | ✅ | [1](../reports/001-contoso-2026-06-01.md) | — |
`);
  const before = readTracker(sb);
  const r = runSetStatus(['contoso', 'SKIP', '--role', 'C＃ Engineer', '--json'], sb);
  let parsed = null;
  try { parsed = JSON.parse(r.stdout); } catch {}
  if (r.code === 3 && parsed?.code === 'role-mismatch' && readTracker(sb) === before) {
    pass('role-mismatch: fullwidth C＃ does not match a fullwidth C＋＋ row');
  } else {
    fail(`role-mismatch fullwidth: code=${r.code} json=${JSON.stringify(parsed)}\n${r.stdout}${r.stderr}`);
  }

  const r2 = runSetStatus(['contoso', 'Applied', '--role', 'C++ Engineer'], sb);
  if (r2.code === 0 && /\| 1 \|[^\n]*\| Applied \|/.test(readTracker(sb))) {
    pass('role-mismatch: ASCII "C++ Engineer" matches the fullwidth row');
  } else {
    fail(`role-mismatch fullwidth-equal: code=${r2.code}\n${r2.stdout}${r2.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  const r = runSetStatus(['globex', 'Responded'], sb);
  if (r.code === 0 && /\| Globex \| Platform Engineer \| 4.0\/5 \| Responded \|/.test(readTracker(sb))) {
    pass('by-company: fuzzy company resolves single match');
  } else {
    fail(`by-company: code=${r.code}\n${r.stdout}${r.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  const r = runSetStatus(['2', 'aplicado'], sb);
  if (r.code === 0 && /\| Globex \| Platform Engineer \| 4.0\/5 \| Applied \|/.test(readTracker(sb))) {
    pass('alias: "aplicado" resolves to canonical "Applied"');
  } else {
    fail(`alias: code=${r.code}\n${r.stdout}${r.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  const before = readTracker(sb);
  const r = runSetStatus(['2', 'Ghosted'], sb);
  if (r.code === 1 && readTracker(sb) === before && /Evaluated/.test(r.stderr) && /SKIP/.test(r.stderr)) {
    pass('bad-state: exit 1, valid states listed, tracker untouched');
  } else {
    fail(`bad-state: code=${r.code} (want 1)\n${r.stdout}${r.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  const r1 = runSetStatus(['99', 'Applied'], sb);
  if (r1.code === 2) {
    pass('not-found: unknown report number exits 2');
  } else {
    fail(`not-found num: code=${r1.code} (want 2)\n${r1.stdout}${r1.stderr}`);
  }
  const r2 = runSetStatus(['hooli', 'Applied'], sb);
  if (r2.code === 2) {
    pass('not-found: unknown company exits 2');
  } else {
    fail(`not-found company: code=${r2.code} (want 2)\n${r2.stdout}${r2.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  const r = runSetStatus(['acme', 'Applied'], sb);
  if (r.code === 3 && r.stderr.includes('#1') && r.stderr.includes('#3') && r.stderr.includes('Backend Engineer') && r.stderr.includes('Data Engineer')) {
    pass('ambiguous: exit 3 with numbered candidate list');
  } else {
    fail(`ambiguous: code=${r.code} (want 3)\n${r.stdout}${r.stderr}`);
  }
  const r2 = runSetStatus(['acme', 'Applied', '--role', 'Data Engineer'], sb);
  if (r2.code === 0 && /\| 3 \| 2026-06-03 \| Acme \| Data Engineer \| 3.9\/5 \| Applied \|/.test(readTracker(sb))) {
    pass('ambiguous: --role disambiguates to the right row');
  } else {
    fail(`ambiguous --role: code=${r2.code}\n${r2.stdout}${r2.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_DUP_NUM);
  const before = readTracker(sb);
  const r = runSetStatus(['5', 'Rejected'], sb);
  if (r.code === 3 && readTracker(sb) === before
      && r.stderr.includes('University of Alberta') && r.stderr.includes('Esri Canada')) {
    pass('dup-num: bare #5 matching 2 rows exits 3, tracker untouched, both companies listed');
  } else {
    fail(`dup-num: code=${r.code} (want 3)\n${r.stdout}${r.stderr}`);
  }
  const r2 = runSetStatus(['5', 'Rejected', '--role', 'Manager Talent and Organizational Development'], sb);
  if (r2.code === 0 && /\| 5 \| 2026-06-03 \| Esri Canada \|.*\| Rejected \|/.test(readTracker(sb))) {
    pass('dup-num: --role disambiguates to the right row');
  } else {
    fail(`dup-num --role: code=${r2.code}\n${r2.stdout}${r2.stderr}`);
  }
  if (readTracker(sb).includes('| 5 | 2026-05-29 | University of Alberta | Curriculum Coordinator | 3.8/5 | Evaluated |')) {
    pass('dup-num: unrelated row with the same # untouched after disambiguation');
  } else {
    fail(`dup-num: unrelated row was modified\n${readTracker(sb)}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_DUP_NUM);
  const r = runSetStatus(['5', 'Rejected', '--json'], sb);
  let parsed = null;
  try { parsed = JSON.parse(r.stdout || r.stderr); } catch {}
  if (r.code === 3 && parsed && parsed.code === 'ambiguous' && Array.isArray(parsed.candidates)
      && parsed.candidates.length === 2) {
    pass('dup-num json: structured ambiguous error with 2 candidates');
  } else {
    fail(`dup-num json: code=${r.code}\n${r.stdout}${r.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  runSetStatus(['1', 'Applied', '--note', 'sent via referral'], sb);
  const after1 = readTracker(sb);
  if (/\| strong infra fit; sent via referral \|/.test(after1)) {
    pass('note: appended to existing notes with "; "');
  } else {
    fail(`note: append missing\n${after1}`);
  }
  runSetStatus(['1', 'Applied', '--note', 'sent via referral'], sb);
  const after2 = readTracker(sb);
  if ((after2.match(/sent via referral/g) || []).length === 1) {
    pass('note: identical retry does not duplicate the note');
  } else {
    fail('note: retry duplicated the note');
  }
  runSetStatus(['3', 'Responded', '--note', 'Called; left voicemail'], sb);
  runSetStatus(['3', 'Responded', '--note', 'Called; left voicemail'], sb);
  if ((readTracker(sb).match(/left voicemail/g) || []).length === 1) {
    pass('note: retry with semicolon-bearing note does not duplicate');
  } else {
    fail('note: semicolon-bearing note duplicated on retry');
  }
  runSetStatus(['2', 'Applied', '--note', 'weird | note'], sb);
  const after3 = readTracker(sb);
  if (!/weird \| note/.test(after3) && /weird \/ note/.test(after3)) {
    pass('note: literal pipe sanitized');
  } else {
    fail('note: pipe not sanitized');
  }
  runSetStatus(['2', 'Applied', '--note', 'first line\nsecond line'], sb);
  const after4 = readTracker(sb);
  const row2 = after4.split('\n').filter(l => /^\| 2 \|/.test(l));
  if (row2.length === 1 && row2[0].includes('first line second line')) {
    pass('note: literal newline sanitized to a single table row');
  } else {
    fail(`note: newline broke the row\n${after4}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  // A substring of an existing note is not a duplicate: only whole "; " entries count.
  const r = runSetStatus(['1', 'Applied', '--note', 'infra'], sb);
  if (r.code === 0 && /\| strong infra fit; infra \|/.test(readTracker(sb))) {
    pass('note-dedup: substring of an existing entry still appends');
  } else {
    fail(`note-dedup: substring wrongly suppressed\n${readTracker(sb)}`);
  }
  // "infra" is also inside "infra fit", so a duplicate would make three.
  runSetStatus(['1', 'Applied', '--note', 'infra'], sb);
  if ((readTracker(sb).match(/infra/g) || []).length === 2) {
    pass('note-dedup: exact retry still idempotent');
  } else {
    fail(`note-dedup: exact retry duplicated\n${readTracker(sb)}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  runSetStatus(['2', 'Applied'], sb);
  const before = readTracker(sb);
  const r = runSetStatus(['2', 'Applied', '--json'], sb);
  let parsed = null;
  try { parsed = JSON.parse(r.stdout); } catch {}
  if (r.code === 0 && readTracker(sb) === before && parsed && parsed.changed === false) {
    pass('no-op: same status again exits 0, changed:false, file untouched');
  } else {
    fail(`no-op: code=${r.code} changed=${parsed?.changed}\n${r.stdout}${r.stderr}`);
  }
  // The hook fires only on a real change into Applied, never on a re-run.
  if (parsed && parsed.followupSeedCandidate === undefined) {
    pass('no-op: followupSeedCandidate absent on idempotent Applied re-run');
  } else {
    fail(`no-op: followupSeedCandidate leaked on re-run\n${r.stdout}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  const r = runSetStatus(['2', 'Applied', '--json'], sb);
  let parsed = null;
  try { parsed = JSON.parse(r.stdout); } catch {}
  if (parsed && parsed.num === 2 && parsed.company === 'Globex' && parsed.oldStatus === 'Evaluated'
      && parsed.newStatus === 'Applied' && parsed.changed === true && parsed.followupSeedCandidate === true) {
    pass('json: full output shape + followupSeedCandidate on Applied');
  } else {
    fail(`json: bad shape\n${r.stdout}${r.stderr}`);
  }
  const r2 = runSetStatus(['1', 'Rejected', '--json'], sb);
  let parsed2 = null;
  try { parsed2 = JSON.parse(r2.stdout); } catch {}
  if (parsed2 && parsed2.followupSeedCandidate === undefined) {
    pass('json: no followupSeedCandidate on non-Applied transitions');
  } else {
    fail(`json: followupSeedCandidate leaked on Rejected\n${r2.stdout}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  const r = runSetStatus(['acme', 'Applied', '--json'], sb);
  let parsed = null;
  try { parsed = JSON.parse(r.stdout || r.stderr); } catch {}
  if (r.code === 3 && parsed && parsed.code === 'ambiguous' && Array.isArray(parsed.candidates)
      && parsed.candidates.length === 2 && parsed.candidates[0].num === 1) {
    pass('json ambiguous: error object with candidates array');
  } else {
    fail(`json ambiguous: code=${r.code}\n${r.stdout}${r.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_10);
  const r = runSetStatus(['1', 'Interview', '--note', 'onsite loop scheduled'], sb);
  const content = readTracker(sb);
  if (r.code === 0 && /\| Initech \| AI Engineer \| Remote \| 4.5\/5 \| Interview \|/.test(content)
      && /onsite loop scheduled/.test(content)) {
    pass('location-layout: 10-col tracker updates the right columns');
  } else {
    fail(`location-layout: code=${r.code}\n${content}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  const r = runSetStatus([], sb);
  if (r.code === 1 && /Usage/i.test(r.stderr + r.stdout)) {
    pass('usage: no args exits 1 with usage text');
  } else {
    fail(`usage: code=${r.code}\n${r.stdout}${r.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  const before = readTracker(sb);
  const r = runSetStatus(['2', 'Applied', '--note', '--undo'], sb);
  if (r.code === 1 && readTracker(sb) === before) {
    pass('flag-eating: --note followed by a flag exits 1 without writing');
  } else {
    fail(`flag-eating: code=${r.code} (want 1) written=${readTracker(sb) !== before}\n${r.stdout}${r.stderr}`);
  }
  const r2 = runSetStatus(['2', 'Applied', '--role'], sb);
  if (r2.code === 1 && /--role/.test(r2.stderr) && readTracker(sb) === before) {
    pass('flag-eating: trailing --role without value exits 1');
  } else {
    fail(`flag-eating trailing: code=${r2.code}\n${r2.stdout}${r2.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  const r = runSetStatus(['--json'], sb);
  let parsed = null;
  try { parsed = JSON.parse(r.stdout); } catch {}
  if (r.code === 1 && parsed && parsed.code === 'usage' && typeof parsed.error === 'string') {
    pass('json usage: structured usage-error payload on stdout');
  } else {
    fail(`json usage: code=${r.code} stdout=${r.stdout}\n${r.stderr}`);
  }
  // "--note --json" fails before --json is parsed, so JSON mode is read from the raw argv.
  const r2 = runSetStatus(['2', 'Applied', '--note', '--json'], sb);
  let parsed2 = null;
  try { parsed2 = JSON.parse(r2.stdout); } catch {}
  if (r2.code === 1 && parsed2 && parsed2.code === 'usage') {
    pass('json usage: --json detected even when parsing fails mid-argv');
  } else {
    fail(`json usage mid-parse: code=${r2.code} stdout=${r2.stdout}\n${r2.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  const before = readTracker(sb);
  // A lock held by a live process (our own PID) is never recovered.
  mkdirSync(sb.lock, { recursive: true });
  writeFileSync(join(sb.lock, 'owner.json'), JSON.stringify({ pid: process.pid, token: 'test', tracker: sb.tracker }));
  const r = runSetStatus(['2', 'Applied', '--json'], sb, { CALLBACK_TRACKER_LOCK_TIMEOUT_MS: '300' });
  let parsed = null;
  try { parsed = JSON.parse(r.stdout); } catch {}
  if (r.code === 4 && parsed && parsed.code === 'lock-timeout' && readTracker(sb) === before) {
    pass('lock-timeout: exit 4 with structured JSON error, tracker untouched');
  } else {
    fail(`lock-timeout: code=${r.code} (want 4)\n${r.stdout}${r.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  // The parent of the lock is a regular file: a setup error (exit 1), not a busy lock (exit 4).
  const blocker = join(sb.dir, 'callback-merge-tracker-blocker');
  writeFileSync(blocker, 'not a directory');
  const badLock = join(blocker, 'callback-merge-tracker-bad.lock');
  const r = runSetStatus(['2', 'Applied', '--json'], { ...sb, lock: badLock });
  let parsed = null;
  try { parsed = JSON.parse(r.stdout); } catch {}
  if (r.code === 1 && parsed && parsed.code === 'lock-error') {
    pass('lock-error: filesystem lock failure exits 1, not lock-timeout');
  } else {
    fail(`lock-error: code=${r.code} (want 1) json=${parsed?.code}\n${r.stdout}${r.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const dir = mkdtempSync(join(tmpdir(), 'co-setstatus-guard-'));
  const lockDir = join(dir, 'callback-merge-tracker-guardtest.lock');
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({ pid: 999999999, token: 'dead', tracker: 'x' }));
  // Backdated instead of sleeping: a guard with no owner is judged by age, with a floor of OWNERLESS_GRACE_MS.
  mkdirSync(`${lockDir}.recover`, { recursive: true });
  const abandonedAt = new Date(Date.now() - 60_000);
  utimesSync(`${lockDir}.recover`, abandonedAt, abandonedAt);
  try {
    const lock = await acquireTrackerLock(lockDir, { timeoutMs: 3000, retryMs: 25, staleMs: 50, tracker: 'x' });
    if (lock.staleRecovered) {
      pass('recover-guard: orphaned guard is aged out and stale lock still recovers');
    } else {
      fail('recover-guard: lock acquired but stale recovery did not run');
    }
    lock.release();
  } catch (e) {
    fail(`recover-guard: acquisition failed — orphaned guard blocked recovery (${e.message})`);
  }
  rmSync(dir, { recursive: true, force: true });
}

{
  if (process.platform !== 'win32' && process.getuid?.() === 0) {
    pass('write-failure: skipped (running as root — directory permissions are not enforced)');
  } else if (process.platform === 'win32' && !directoryDenyBinds()) {
    // Some Windows tokens ignore the deny, like root above, so the skip says so aloud.
    pass('write-failure: skipped (an icacls write-deny does not bind this token - elevated shell)');
  } else {
    const dir = mkdtempSync(join(tmpdir(), 'co-setstatus-wf-'));
    const roDir = join(dir, 'ro');
    mkdirSync(roDir);
    const tracker = join(roDir, 'applications.md');
    writeFileSync(tracker, TRACKER_9);
    const lock = join(dir, 'callback-merge-tracker-wf.lock');
    // Readable but unwritable directory. Windows ignores read-only bits on directories, so icacls denies the write.
    const denyWrite = () => process.platform === 'win32'
      ? execFileSync('icacls', [roDir, '/deny', '*S-1-1-0:(WD,AD)'])
      : chmodSync(roDir, 0o555);
    const restore = () => process.platform === 'win32'
      ? execFileSync('icacls', [roDir, '/remove:d', '*S-1-1-0'])
      : chmodSync(roDir, 0o755);
    denyWrite();
    try {
      const r = runSetStatus(['2', 'Applied', '--json'], { tracker, lock });
      let parsed = null;
      try { parsed = JSON.parse(r.stdout); } catch {}
      if (r.code === 1 && parsed && parsed.code === 'write-failure') {
        pass('write-failure: structured JSON error instead of a raw stack');
      } else {
        fail(`write-failure: code=${r.code} json=${parsed?.code}\n${r.stdout}${r.stderr}`);
      }
    } finally {
      restore();
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

// The ledger must land next to the sandboxed tracker, never in the real data/.
{
  const sb = makeSandbox(TRACKER_9);
  const logPath = join(sb.dir, 'status-log.tsv');

  const r1 = runSetStatus(['2', 'Applied', '--json'], sb);
  const today = localToday();
  let log = '';
  try { log = readFileSync(logPath, 'utf-8'); } catch {}
  if (r1.code === 0 && log === `2\t${today}\tEvaluated\tApplied\tset-status\t\n`) {
    pass('ledger: real transition appends one dated line next to the tracker');
  } else {
    fail(`ledger: expected single Evaluated→Applied line, got ${JSON.stringify(log)}\n${r1.stdout}${r1.stderr}`);
  }
  let parsed1 = null;
  try { parsed1 = JSON.parse(r1.stdout); } catch {}
  if (parsed1 && parsed1.statusLogged === true) {
    pass('ledger: JSON output carries statusLogged: true');
  } else {
    fail(`ledger: statusLogged missing/false in JSON\n${r1.stdout}`);
  }

  runSetStatus(['2', 'Applied'], sb);
  const logAfterNoop = readFileSync(logPath, 'utf-8');
  if (logAfterNoop.trim().split('\n').length === 1) {
    pass('ledger: idempotent re-run appends nothing');
  } else {
    fail(`ledger: no-op re-run grew the log\n${logAfterNoop}`);
  }

  const r2 = runSetStatus(['2', 'Responded', '--on', '2026-07-01'], sb);
  const logAfterOn = readFileSync(logPath, 'utf-8');
  if (r2.code === 0 && logAfterOn.includes('2\t2026-07-01\tApplied\tResponded\tset-status\t')) {
    pass('ledger: --on records the real event date');
  } else {
    fail(`ledger: --on date not recorded\n${logAfterOn}${r2.stderr}`);
  }

  rmSync(sb.dir, { recursive: true, force: true });
}

{
  const sb = makeSandbox(TRACKER_9);
  const badFormat = runSetStatus(['2', 'Applied', '--on', '07/01/2026'], sb);
  if (badFormat.code === 1 && readTracker(sb).includes('| 2 | 2026-06-02 | Globex | Platform Engineer | 4.0/5 | Evaluated |')) {
    pass('--on: bad format rejected before any write');
  } else {
    fail(`--on: bad format not rejected (code=${badFormat.code})`);
  }
  const notReal = runSetStatus(['2', 'Applied', '--on', '2026-02-30'], sb);
  if (notReal.code === 1) {
    pass('--on: impossible calendar date rejected');
  } else {
    fail(`--on: 2026-02-30 accepted (code=${notReal.code})`);
  }
  const future = runSetStatus(['2', 'Applied', '--on', '2199-01-01'], sb);
  if (future.code === 1) {
    pass('--on: future date rejected');
  } else {
    fail(`--on: future date accepted (code=${future.code})`);
  }
  const missingValue = runSetStatus(['2', 'Applied', '--on', '--undo'], sb);
  if (missingValue.code === 1) {
    pass('--on: refuses to consume a following flag as its value');
  } else {
    fail(`--on: consumed --undo as a date (code=${missingValue.code})`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

// A directory at the log path makes the append fail on every platform.
{
  const sb = makeSandbox(TRACKER_9);
  mkdirSync(join(sb.dir, 'status-log.tsv'));
  const r = runSetStatus(['2', 'Applied', '--json'], sb);
  let parsed = null;
  try { parsed = JSON.parse(r.stdout); } catch {}
  const stillEvaluated = /\| Globex \| Platform Engineer \| 4.0\/5 \| Evaluated \|/.test(readTracker(sb));
  const stillDir = existsSync(join(sb.dir, 'status-log.tsv')) && statSync(join(sb.dir, 'status-log.tsv')).isDirectory();
  if (r.code === 1 && parsed?.code === 'status-not-logged' && stillEvaluated && stillDir
      && /stays Evaluated/.test(r.stderr)) {
    pass('ledger: append failure → exit 1, tracker stays Evaluated, status-not-logged');
  } else {
    fail(`ledger: append-failure contract broken (code=${r.code}, json=${parsed?.code}, still=${stillEvaluated})\n${r.stdout}${r.stderr}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

// Tracker numbers and report numbers drift apart: row #7 links report #5, and a row #5 also exists.
{
  const TRACKER_DIVERGED = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 5 | 2026-06-05 | Globex | Platform Engineer | 4.0/5 | Evaluated | ✅ | [4](../reports/004-globex-2026-06-05.md) | — |
| 6 | 2026-06-06 | Initech | Data Engineer | 3.9/5 | Evaluated | ❌ | — | backfilled, no report |
| 7 | 2026-06-07 | Acme | AI Engineer | 4.4/5 | Evaluated | ✅ | [5](../reports/005-acme-2026-06-07.md) | — |
`;

  const sandboxed = fn => {
    const sandbox = makeSandbox(TRACKER_DIVERGED);
    try { fn(sandbox); } finally { rmSync(sandbox.dir, { recursive: true, force: true }); }
  };

  // Without a selector the ambiguity must be real, or the cases below prove nothing.
  sandboxed(sandbox => {
    const r = runSetStatus(['5', 'Applied'], sandbox);
    if (r.code === 3 || /report ID|mismatch/i.test(r.stderr)) {
      pass('selectors: bare number on a diverged tracker is still guarded');
    } else {
      fail(`selectors: bare number should be guarded, got code=${r.code}\n${r.stdout}${r.stderr}`);
    }
  });

  sandboxed(sandbox => {
    const r = runSetStatus(['--row', '5', 'Applied', '--json'], sandbox);
    let parsed = null;
    try { parsed = JSON.parse(r.stdout); } catch {}
    if (r.code === 0 && parsed?.company === 'Globex') {
      pass('selectors: --row 5 selects tracker row #5 (Globex)');
    } else {
      fail(`selectors: --row 5 → code=${r.code} company=${parsed?.company}\n${r.stdout}${r.stderr}`);
    }
  });

  sandboxed(sandbox => {
    const r = runSetStatus(['--report', '5', 'Applied', '--json'], sandbox);
    let parsed = null;
    try { parsed = JSON.parse(r.stdout); } catch {}
    if (r.code === 0 && parsed?.company === 'Acme') {
      pass('selectors: --report 5 selects the row LINKING report #5 (Acme, row #7)');
    } else {
      fail(`selectors: --report 5 → code=${r.code} company=${parsed?.company}\n${r.stdout}${r.stderr}`);
    }
  });

  sandboxed(sandbox => {
    const r = runSetStatus(['--row', '7', 'Applied'], sandbox);
    if (r.code === 0 && /Acme/.test(r.stdout)) {
      pass('selectors: --row bypasses the mismatch guard without --force');
    } else {
      fail(`selectors: --row 7 → code=${r.code}\n${r.stdout}${r.stderr}`);
    }
  });

  sandboxed(sandbox => {
    const before = readTracker(sandbox);
    const r = runSetStatus(['--row', '5', '--report', '5', 'Applied'], sandbox);
    if (r.code === 1 && readTracker(sandbox) === before) {
      pass('selectors: --row + --report is rejected, tracker untouched');
    } else {
      fail(`selectors: --row + --report → code=${r.code}, tracker changed=${readTracker(sandbox) !== before}`);
    }
  });

  sandboxed(sandbox => {
    const before = readTracker(sandbox);
    const r = runSetStatus(['--row', 'abc', 'Applied'], sandbox);
    if (r.code === 1 && readTracker(sandbox) === before) {
      pass('selectors: non-numeric --row is rejected before any write');
    } else {
      fail(`selectors: --row abc → code=${r.code}`);
    }
  });

  sandboxed(sandbox => {
    const before = readTracker(sandbox);
    const r = runSetStatus(['--row', '5', 'Globex', 'Applied'], sandbox);
    if (r.code === 1 && readTracker(sandbox) === before) {
      pass('selectors: --row plus a positional selector is rejected');
    } else {
      fail(`selectors: --row + positional → code=${r.code}`);
    }
  });

  sandboxed(sandbox => {
    const r = runSetStatus(['--report', '999', 'Applied'], sandbox);
    if (r.code === 2) {
      pass('selectors: --report with no linked row exits not-found (2)');
    } else {
      fail(`selectors: --report 999 → code=${r.code}\n${r.stdout}${r.stderr}`);
    }
  });

  sandboxed(sandbox => {
    const r = runSetStatus(['--report', '6', 'Applied', '--json'], sandbox);
    if (r.code === 2) {
      pass('selectors: --report never matches a report-less row by its tracker #');
    } else {
      fail(`selectors: --report 6 should not match row #6, got code=${r.code}\n${r.stdout}`);
    }
  });

  sandboxed(sandbox => {
    const before = readTracker(sandbox);
    const r = runSetStatus(['--row'], sandbox);
    if (r.code === 1 && readTracker(sandbox) === before) {
      pass('selectors: --row without a value exits 1 without writing');
    } else {
      fail(`selectors: bare --row → code=${r.code}`);
    }
  });
}

// merge-tracker can leave a row with no report at #N while report [N] sits on another row.
// The report-link guard has nothing to compare on the first one.
{
  const TRACKER_2346 = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-06-01 | Acme | Engineer | 4.0/5 | Evaluated | ✅ | [1](../reports/001-acme-2026-06-01.md) | — |
| 4 | 2026-06-04 | Umbrella | Coordinator | N/A | Applied | ❌ | — | backfilled, occupies #4 |
| 5 | 2026-06-05 | Hooli | ML Engineer | 4.3/5 | Evaluated | ❌ | [4](../reports/004-hooli-2026-06-05.md) | pushed off #4 by the collision |
`;

  const boxed = fn => {
    const sandbox = makeSandbox(TRACKER_2346);
    try { fn(sandbox); } finally { rmSync(sandbox.dir, { recursive: true, force: true }); }
  };

  // "4" names row #4 (Umbrella) and report #4 (Hooli).
  boxed(sandbox => {
    const before = readTracker(sandbox);
    const r = runSetStatus(['4', 'Rejected', '--note', 'rejected per email'], sandbox);
    if (r.code === 3 && readTracker(sandbox) === before) {
      pass('bare number matching a report-less row is refused, tracker untouched');
    } else {
      fail(`expected exit 3 + no write, got code=${r.code} changed=${readTracker(sandbox) !== before}\n${r.stdout}${r.stderr}`);
    }
  });

  boxed(sandbox => {
    const r = runSetStatus(['4', 'Rejected', '--json'], sandbox);
    let parsed = null;
    try { parsed = JSON.parse(r.stdout); } catch {}
    if (parsed?.code === 'report-number-ambiguous' && parsed?.linkedBy?.[0]?.company === 'Hooli') {
      pass('structured error names the row that links the report');
    } else {
      fail(`json payload = ${JSON.stringify(parsed)}`);
    }
  });

  boxed(sandbox => {
    const r = runSetStatus(['--report', '4', 'Rejected', '--json'], sandbox);
    let parsed = null;
    try { parsed = JSON.parse(r.stdout); } catch {}
    if (r.code === 0 && parsed?.company === 'Hooli') {
      pass('--report 4 reaches Hooli (the actually-rejected application)');
    } else {
      fail(`--report 4 → code=${r.code} company=${parsed?.company}`);
    }
  });

  boxed(sandbox => {
    const r = runSetStatus(['--row', '4', 'Rejected', '--json'], sandbox);
    let parsed = null;
    try { parsed = JSON.parse(r.stdout); } catch {}
    if (r.code === 0 && parsed?.company === 'Umbrella') {
      pass('--row 4 still reaches Umbrella');
    } else {
      fail(`--row 4 → code=${r.code} company=${parsed?.company}`);
    }
  });

  boxed(sandbox => {
    const r = runSetStatus(['4', 'Rejected', '--force'], sandbox);
    if (r.code === 0 && /Umbrella/.test(r.stdout)) {
      pass('--force still overrides, unchanged escape hatch');
    } else {
      fail(`--force → code=${r.code}\n${r.stdout}${r.stderr}`);
    }
  });

  // A report-less row whose number no other row links must keep working.
  boxed(sandbox => {
    const r2 = runSetStatus(['1', 'Rejected', '--json'], sandbox);
    let parsed = null;
    try { parsed = JSON.parse(r2.stdout); } catch {}
    if (r2.code === 0 && parsed?.company === 'Acme') {
      pass('unambiguous bare number is still accepted (not over-broad)');
    } else {
      fail(`bare "1" should still work, got code=${r2.code} company=${parsed?.company}`);
    }
  });
}

// Every selector path must refuse two or more candidates, and --role narrows on every path.
{
  const TRACKER_DUP_REPORT = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-06-01 | Acme | Backend Engineer | 4.2/5 | Evaluated | ✅ | [9](../reports/009-acme-2026-06-01.md) | — |
| 2 | 2026-06-02 | Globex | Data Engineer | 4.0/5 | Evaluated | ✅ | [9](../reports/009-globex-2026-06-02.md) | — |
`;

  const withDupReport = fn => {
    const sandbox = makeSandbox(TRACKER_DUP_REPORT);
    try { fn(sandbox); } finally { rmSync(sandbox.dir, { recursive: true, force: true }); }
  };

  withDupReport(sandbox => {
    const before = readTracker(sandbox);
    const r = runSetStatus(['--report', '9', 'Applied', '--json'], sandbox);
    let parsed = null;
    try { parsed = JSON.parse(r.stdout); } catch {}
    if (r.code === 3 && parsed?.code === 'ambiguous' && parsed.candidates?.length === 2
        && readTracker(sandbox) === before) {
      pass('--report fails closed on 2+ linking rows, with candidates');
    } else {
      fail(`--report dup → code=${r.code} json=${JSON.stringify(parsed)}`);
    }
  });

  withDupReport(sandbox => {
    const r = runSetStatus(['--report', '9', 'Applied', '--role', 'Data Engineer', '--json'], sandbox);
    let parsed = null;
    try { parsed = JSON.parse(r.stdout); } catch {}
    if (r.code === 0 && parsed?.company === 'Globex') {
      pass('--role narrows a --report match to the intended row');
    } else {
      fail(`--report + --role → code=${r.code} company=${parsed?.company}`);
    }
  });

  withDupReport(sandbox => {
    const before = readTracker(sandbox);
    const r = runSetStatus(['--report', '9', 'Applied', '--role', 'Site Reliability Engineer', '--json'], sandbox);
    let parsed = null;
    try { parsed = JSON.parse(r.stdout); } catch {}
    if (r.code === 3 && parsed?.candidates?.length === 2 && readTracker(sandbox) === before) {
      pass('a --role matching neither candidate still fails closed with both listed');
    } else {
      fail(`--report + unmatched --role → code=${r.code} json=${JSON.stringify(parsed)}`);
    }
  });

  {
    const TRACKER_ALL_AMBIGUOUS = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 7 | 2026-06-01 | Initech | Backend Engineer | 4.2/5 | Evaluated | ✅ | [3](../reports/003-initech-2026-06-01.md) | — |
| 7 | 2026-06-02 | Initech | Data Engineer | 4.0/5 | Evaluated | ✅ | [3](../reports/003-initech-2026-06-02.md) | — |
`;
    const paths = [
      ['bare numeric', ['7', 'Applied', '--json']],
      ['--row', ['--row', '7', 'Applied', '--json']],
      ['--report', ['--report', '3', 'Applied', '--json']],
      ['company', ['Initech', 'Applied', '--json']],
    ];
    const failures = [];
    for (const [label, args] of paths) {
      const sandbox = makeSandbox(TRACKER_ALL_AMBIGUOUS);
      try {
        const before = readTracker(sandbox);
        const r = runSetStatus(args, sandbox);
        let parsed = null;
        try { parsed = JSON.parse(r.stdout); } catch {}
        const ok = r.code === 3 && parsed?.candidates?.length === 2 && readTracker(sandbox) === before;
        if (!ok) failures.push(`${label} (code=${r.code}, candidates=${parsed?.candidates?.length})`);
      } finally {
        rmSync(sandbox.dir, { recursive: true, force: true });
      }
    }
    if (failures.length === 0) {
      pass('all four selector paths fail closed on 2+ candidates, none written');
    } else {
      fail(`paths that did not fail closed: ${failures.join('; ')}`);
    }
  }
}

// The web app writes through this CLI, so --source tells its ledger rows apart.
{
  const sb = makeSandbox(TRACKER_9);
  const logPath = join(sb.dir, 'status-log.tsv');
  const today = localToday();

  const r = runSetStatus(['2', 'Applied', '--source', 'web', '--json'], sb);
  let log = '';
  try { log = readFileSync(logPath, 'utf-8'); } catch {}
  if (r.code === 0 && log === `2\t${today}\tEvaluated\tApplied\tweb\t\n`) {
    pass('--source web: ledger row carries web, not set-status');
  } else {
    fail(`--source web: expected web in the source column, got ${JSON.stringify(log)}\n${r.stdout}${r.stderr}`);
  }
}

{
  const sb = makeSandbox(TRACKER_9);
  const logPath = join(sb.dir, 'status-log.tsv');
  const today = localToday();
  const r = runSetStatus(['2', 'Applied', '--json'], sb);
  let log = '';
  try { log = readFileSync(logPath, 'utf-8'); } catch {}
  if (r.code === 0 && log === `2\t${today}\tEvaluated\tApplied\tset-status\t\n`) {
    pass('--source omitted: still defaults to set-status');
  } else {
    fail(`--source default: expected set-status, got ${JSON.stringify(log)}`);
  }
}

// The reader of the ledger drops an unknown label without a word, so it is rejected here.
for (const bad of ['correction', 'backfill', 'cell-edit', 'nonsense']) {
  const sb = makeSandbox(TRACKER_9);
  const r = runSetStatus(['2', 'Applied', '--source', bad, '--json'], sb);
  let wrote = true;
  try { readFileSync(join(sb.dir, 'status-log.tsv'), 'utf-8'); } catch { wrote = false; }
  if (refused({ status: r.code, signal: r.signal, stderr: r.stderr }, { stderr: `--source expects one of set-status, web, reply-watch, got "${bad}"` }) && !wrote) {
    pass(`--source ${bad}: exits 1 naming the allowed sources, and nothing written`);
  } else {
    fail(`--source ${bad}: expected rejection, got code=${r.code} wrote=${wrote}`);
  }
}

{
  // Auckland is at or ahead of the UTC day, so a UTC "today" refuses the person's own today.
  const nzToday = execFileSync(NODE, ['-e',
    "const d=new Date(),p=n=>String(n).padStart(2,'0');process.stdout.write(`${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`)",
  ], { env: { ...process.env, TZ: 'Pacific/Auckland' }, encoding: 'utf-8' }).trim();

  const sandbox = makeSandbox(TRACKER_9);
  try {
    const r = runSetStatus(['Globex', 'Rejected', '--on', nzToday], sandbox, { TZ: 'Pacific/Auckland' });
    if (r.code === 0) pass('--on accepts the local today east of UTC');
    else fail(`--on rejected Auckland's own today (${nzToday}): code=${r.code} ${(r.stderr || r.stdout).split('\n')[0]}`);
  } finally {
    rmSync(sandbox.dir, { recursive: true, force: true });
  }

  // A future date is still refused.
  const sandbox2 = makeSandbox(TRACKER_9);
  try {
    const r = runSetStatus(['Globex', 'Rejected', '--on', '2099-01-01'], sandbox2, { TZ: 'Pacific/Auckland' });
    if (r.code === 1) pass('a genuinely future --on is still rejected');
    else fail(`future date not rejected (code=${r.code})`);
  } finally {
    rmSync(sandbox2.dir, { recursive: true, force: true });
  }

  // Pinned to 01:30 UTC, when New York is still on the previous day.
  const probe = execFileSync(NODE, ['-e',
    "const {localToday}=await import('./engine/lib/local-today.mjs');" +
    "const i=new Date('2026-08-16T01:30:00Z');" +
    "process.stdout.write(localToday(i)+' '+i.toISOString().slice(0,10));",
    '--input-type=module',
  ], { cwd: ROOT, env: { ...process.env, TZ: 'America/New_York' }, encoding: 'utf-8' }).trim();
  if (probe === '2026-08-15 2026-08-16') {
    pass('localToday() resolves the local day west of UTC where the UTC day is tomorrow');
  } else {
    fail(`localToday() west-of-UTC probe returned "${probe}", want "2026-08-15 2026-08-16"`);
  }

  // A malformed date still fails.
  const sandbox3 = makeSandbox(TRACKER_9);
  try {
    const r = runSetStatus(['Globex', 'Rejected', '--on', '2026-02-30'], sandbox3, { TZ: 'Pacific/Auckland' });
    if (r.code === 1) pass('an impossible calendar date is still rejected');
    else fail(`2026-02-30 accepted (code=${r.code})`);
  } finally {
    rmSync(sandbox3.dir, { recursive: true, force: true });
  }
}

// A tracker with no Report column keeps the link in Notes.
{
  const CUSTOM = `# Applications Tracker

| # | Date | Company | Role | Score | Status | Materials | Apply Link | Follow-up | Notes |
|---|------|---------|------|-------|--------|-----------|------------|-----------|-------|
| 7 | 2026-06-01 | Acme | Staff Eng | 4.2/5 | Applied | CV v3 | https://acme.example/jobs/7 | 2026-06-14 | strong fit; report [12](reports/012-acme-2026-06-01.md) |
`;

  {
    const sb = makeSandbox(CUSTOM);
    try {
      const r = runSetStatus(['--report', '12', 'Rejected'], sb);
      if (r.code === 0) pass('--report resolves a report link kept in the Notes cell');
      else fail(`--report 12 failed on a custom layout (code=${r.code}) ${(r.stderr || r.stdout).split('\n')[0]}`);
    } finally { rmSync(sb.dir, { recursive: true, force: true }); }
  }

  {
    const sb = makeSandbox(CUSTOM);
    try {
      const r = runSetStatus(['--report', '99', 'Rejected'], sb);
      if (refused({ status: r.code, signal: r.signal, stderr: r.stderr }, { status: 2, stderr: 'No tracker row links report #99' })) pass('an unlinked report number is still not found');
      else fail('--report 99 resolved a row nothing links');
    } finally { rmSync(sb.dir, { recursive: true, force: true }); }
  }

  // Notes is free text, so only links into reports/ count.
  {
    const NOISY = CUSTOM.replace(
      'strong fit; report [12](reports/012-acme-2026-06-01.md)',
      'applied via https://acme.example/jobs/9 — see [9](../notes/9-thing.md)',
    );
    const sb = makeSandbox(NOISY);
    try {
      const r = runSetStatus(['--report', '9', 'Rejected'], sb);
      if (refused({ status: r.code, signal: r.signal, stderr: r.stderr }, { status: 2, stderr: 'No tracker row links report #9' })) pass('a non-report link in Notes does not claim a report number');
      else fail('--report 9 matched a non-report markdown link in Notes');
    } finally { rmSync(sb.dir, { recursive: true, force: true }); }
  }

  {
    const CONFLICT = TRACKER_9.replace(
      '| 2 | 2026-06-02 | Globex | Platform Engineer | 4.0/5 | Evaluated | ✅ | [2](../reports/002-globex-2026-06-02.md) | — |',
      '| 2 | 2026-06-02 | Globex | Platform Engineer | 4.0/5 | Evaluated | ✅ | [2](../reports/002-globex-2026-06-02.md) | also [77](reports/077-other.md) |',
    );
    const sb = makeSandbox(CONFLICT);
    try {
      const r = runSetStatus(['--report', '77', 'Rejected'], sb);
      if (refused({ status: r.code, signal: r.signal, stderr: r.stderr }, { status: 2, stderr: 'No tracker row links report #77' })) pass('Notes is a fallback only — a populated Report cell wins');
      else fail('a Notes link overrode a populated Report cell');
    } finally { rmSync(sb.dir, { recursive: true, force: true }); }
  }
}
