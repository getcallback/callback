// Every "what day is it" answers with the local calendar day. Instants are pinned: the UTC and
// local days differ for only part of the day.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { trackedFiles } from './helpers/mjs-files.mjs';
import { codeMask, isCodeRange } from './helpers.mjs';
import { collectSeenCompanyRoles } from '../engine/scan.mjs';
import { parseScanHistory, detectReposts } from '../engine/detect-reposts.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// file:// URL: a bare Windows path in a child script reads its backslashes as escapes.
const spec = (rel) => pathToFileURL(join(ROOT, rel)).href;

const INSTANT = '2026-08-18T01:30:00Z';
const UTC_DAY = '2026-08-18';
const NY_DAY = '2026-08-17';

/** Evaluate an expression in a child with a fixed timezone and a clock frozen at `instant`. */
function inFrozenTz(tz, expr, instant = INSTANT) {
  const preamble =
    `const RealDate = Date;` +
    `const FROZEN = new RealDate('${instant}');` +
    `globalThis.Date = class extends RealDate {` +
    `  constructor(...a) { if (a.length === 0) { super(FROZEN.getTime()); } else { super(...a); } }` +
    `  static now() { return FROZEN.getTime(); }` +
    `};`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', preamble + expr], {
    cwd: ROOT,
    encoding: 'utf-8',
    timeout: 30_000,
    env: { ...process.env, TZ: tz },
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  assert.equal(r.status, 0, describeSpawn(r, `child exited ${r.status}`));
  return r.stdout.trim();
}

test('the frozen clock actually takes effect in the child', () => {
  // Guards against a freeze that does nothing.
  const out = inFrozenTz('America/New_York', `process.stdout.write(new Date().toISOString());`);
  assert.equal(out, new Date(INSTANT).toISOString(), 'the clock was not frozen in the child');
});

test('the premise: at this instant the UTC day is tomorrow in New York', () => {
  const fmt = (tz) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(INSTANT));
  assert.equal(fmt('UTC'), UTC_DAY);
  assert.equal(fmt('America/New_York'), NY_DAY);
  assert.notEqual(fmt('UTC'), fmt('America/New_York'));
});

test('localToday resolves the local day, not the UTC one', () => {
  const out = inFrozenTz('America/New_York',
    `import {localToday} from '${spec('engine/lib/local-today.mjs')}';` +
    `const i=new Date('${INSTANT}');` +
    `process.stdout.write(localToday(i)+' '+i.toISOString().slice(0,10));`);
  assert.equal(out, `${NY_DAY} ${UTC_DAY}`);
});

const ROW = 'https://jobs.example.com/1\\t2026-05-20\\tx\\tAnalyst\\tAcme\\tadded\\tOslo\\n';

test('scan: the 90 days of one job are counted to the day it is given', () => {
  const held = (today) => collectSeenCompanyRoles({ scanHistoryText: ROW.replaceAll('\\t', '\t').replaceAll('\\n', '\n') }, { today }).size;
  assert.equal(held(NY_DAY), 1, 'let go a day early');
  assert.equal(held(UTC_DAY), 0);
});

test("scan's DEFAULT today is the local day", () => {
  const out = inFrozenTz('America/New_York',
    `const {collectSeenCompanyRoles} = await import('${spec('engine/scan.mjs')}');` +
    `process.stdout.write(String(collectSeenCompanyRoles({scanHistoryText:'${ROW}'}).size));`);
  assert.equal(out, '1', 'the default today let the job go a day early');
});

// The scanners write first_seen, which must be on the same local clock as the readers.
// Checked in the source: the date is a local const inside main().
test('each scanner that writes scan-history imports localToday', () => {
  for (const file of ['engine/scan.mjs', 'engine/scan-ats-full.mjs']) {
    const src = readFileSync(join(ROOT, file), 'utf8');
    assert.match(
      src, /import\s*{[^}]*\blocalToday\b[^}]*}\s*from\s*['"][^'"]*local-today\.mjs['"]/,
      `${file} writes scan-history.tsv but does not import localToday`,
    );
  }
});

// Monday 01:30 UTC is still Sunday in New York, so the two readings fall in different ISO weeks.
const WEEK_INSTANT = '2026-08-17T01:30:00Z';

test('the week premise: this instant is a different ISO week in New York', () => {
  const fmt = (tz) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(WEEK_INSTANT));
  assert.equal(fmt('UTC'), '2026-08-17', 'UTC: Monday');
  assert.equal(fmt('America/New_York'), '2026-08-16', 'New York: the Sunday before');
});

// Every writer of scan-history.tsv must pass localToday(): mixed days on one file look like reposts.

/** The argument list of every `appendToScanHistory(...)` call in `src`; the definition is skipped. */
const SCAN_HISTORY_WRITER = /(?<!function )\bappendToScanHistory\s*\(/g;

function scanHistoryCallArgs(src) {
  const isCode = codeMask(src);
  const calls = [];
  for (const m of src.matchAll(SCAN_HISTORY_WRITER)) {
    const open = m.index + m[0].length - 1;
    if (!isCode[m.index]) continue;            // the name itself is in a string or comment
    let depth = 0;
    for (let i = open; i < src.length; i++) {
      if (!isCode[i]) continue;
      if (src[i] === '(') depth++;
      else if (src[i] === ')' && --depth === 0) {
        calls.push({ list: src.slice(open + 1, i), isCode: isCode.slice(open + 1, i) });
        break;
      }
    }
  }
  return calls;
}

function topLevelArgs({ list, isCode }) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    if (!isCode[i]) continue;
    const c = list[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      out.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(list.slice(start).trim());
  return out;
}

// Tracked files only (helpers/mjs-files.mjs), so a new scan script is covered without a skip list.
const sourceFiles = () =>
  trackedFiles(ROOT, (rel) => rel.endsWith('.mjs') && !rel.endsWith('.test.mjs'));

// Masking too much would not fail the gate, only make it see less, so the scanner is tested too.
test('the call scanner sees code and only code', () => {
  const call = (src) => scanHistoryCallArgs(src).map((c) => topLevelArgs(c)[1]);

  assert.deepEqual(call('await appendToScanHistory(buildOffers(")"), localToday());'), ['localToday()']);
  assert.deepEqual(call('await appendToScanHistory("a,b", localToday());'), ['localToday()']);

  assert.deepEqual(call('// appendToScanHistory(o, utc)\nawait appendToScanHistory(o, localToday());'), ['localToday()']);
  assert.deepEqual(call('const s = `appendToScanHistory(o, utc)`;'), []);

  // A substitution is executed code.
  assert.deepEqual(call('const s = `${appendToScanHistory(o, utcDate)}`;'), ['utcDate']);
  assert.deepEqual(call('const s = `${appendToScanHistory(o, {a:{b:1}} ? d : d)}`;'), ['{a:{b:1}} ? d : d']);

  // A quote inside a regex must not open a string and swallow the call after it.
  assert.deepEqual(call("const p = /'/;\nawait appendToScanHistory(o, utcDate);"), ['utcDate']);
  assert.deepEqual(call('const p = /```yaml|```/g;\nawait appendToScanHistory(o, utcDate);'), ['utcDate']);
  assert.deepEqual(call('if (enabled) /"/.test(v);\nawait appendToScanHistory(o, utcDate);'), ['utcDate']);

  assert.deepEqual(call('const r = a / b; await appendToScanHistory(o, localToday());'), ['localToday()']);
  assert.deepEqual(call('const r = (a + b) / c; await appendToScanHistory(o, localToday());'), ['localToday()']);
});

test('the scanner resolves every call the two known writers contain', () => {
  for (const [file, expected] of [['engine/scan.mjs', 4], ['engine/scan-ats-full.mjs', 3]]) {
    const src = readFileSync(join(ROOT, file), 'utf-8');
    const naive = [...src.matchAll(SCAN_HISTORY_WRITER)].length;
    assert.equal(naive, expected, `${file}: expected ${expected} call sites, source has ${naive} — update this expectation deliberately`);
    assert.equal(scanHistoryCallArgs(src).length, expected, `${file}: the mask hid ${expected - scanHistoryCallArgs(src).length} call(s)`);
  }
});

test('every scan-history writer stamps the local day', () => {
  const sources = sourceFiles();

  // All known writers sit in engine/, so the reach of the search is checked apart from the count.
  assert.ok(
    sources.some((f) => relative(ROOT, f).split('\\').join('/').startsWith('engine/providers/')),
    'the enumeration stopped above engine/providers/ — a scan-history writer added in any other ' +
      'folder would silently leave this gate while it kept reporting the two it already knew',
  );

  const writers = sources
    .map((file) => ({ file, calls: scanHistoryCallArgs(readFileSync(file, 'utf-8')), src: readFileSync(file, 'utf-8') }))
    .filter((w) => w.calls.length > 0);

  assert.ok(writers.length >= 2, `expected at least the two known scan-history writers, found ${writers.map((w) => w.file).join(', ')}`);

  const offenders = [];
  for (const { file, calls, src } of writers) {
    const name = relative(ROOT, file);

    // Only a bare localToday() counts: with an argument it is a pinned day. Masked, so comments do not
    // bind. There is no scope analysis, so every binding of a name has to be localToday().
    const srcMask = codeMask(src);
    const bindings = new Map();                            // name -> Set of initializer texts
    for (const m of src.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^;\n]*)/g)) {
      if (!isCodeRange(srcMask, m.index, m.index + m[0].length)) continue;
      if (!bindings.has(m[1])) bindings.set(m[1], new Set());
      bindings.get(m[1]).add(m[2].trim());
    }
    const localDayVars = new Set(
      [...bindings.entries()]
        .filter(([, inits]) => [...inits].every((init) => /^localToday\s*\(\s*\)\s*;?$/.test(init)))
        .map(([name]) => name),
    );

    for (const call of calls) {
      // The argument itself is checked: a UTC day can be built in many ways.
      const stamped = topLevelArgs(call)[1];
      if (stamped === undefined || stamped === '') {
        offenders.push(`${name}: appendToScanHistory called with no date argument`);
      } else if (!/^localToday\s*\(\s*\)$/.test(stamped) && !localDayVars.has(stamped)) {
        offenders.push(`${name}: stamps \`${stamped}\`, which is not localToday()`);
      }
    }
  }
  assert.deepEqual(offenders, [], `scan-history writers disagreeing about what day it is:\n  ${offenders.join('\n  ')}`);
});

test('two dates for one posting is all detect-reposts needs to call it a repost', () => {
  // One posting read by two scanners on two dates looks like a repost.
  const tsv = [
    'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation',
    'https://acme.wd1.myworkdayjobs.com/en-US/Careers/job/Senior-Backend-Engineer_R123\t2026-08-22\tworkday\tSenior Backend Engineer\tAcme\tadded\tRemote',
    'https://acme.wd1.myworkdayjobs.com/en-US/careers/job/senior-backend-engineer_R123\t2026-08-23\tworkday\tSenior Backend Engineer\tAcme\tadded\tRemote',
  ].join('\n');

  const clusters = detectReposts(parseScanHistory(tsv), 90, 1, null);
  assert.equal(clusters.length, 1, 'the shape mixed stamping produces is a repost cluster');
  assert.equal(clusters[0].daysSpan, 1);

  const sameDay = tsv.replaceAll('2026-08-23', '2026-08-22');
  assert.deepEqual(detectReposts(parseScanHistory(sameDay), 90, 1, null), [], 'one evening, one date, no repost');
});
test('analyze-patterns.mjs stamps the local day in its report header, not UTC', () => {
  const mockEntries = JSON.stringify(
    Array(5).fill({ date: '2026-08-01', status: 'Applied', report: '', score: '85', notes: '' })
  );
  const patternsOut = inFrozenTz('America/New_York',
    `const { analyze } = await import('${spec('engine/analyze-patterns.mjs')}');` +
    `const p = analyze(${mockEntries});` +
    `process.stdout.write(p.metadata.analysisDate);`
  );
  assert.equal(patternsOut, NY_DAY, `analyze-patterns.mjs stamped ${patternsOut}, expected local day ${NY_DAY}`);
});