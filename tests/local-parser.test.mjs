// A parser in the person's own folder can read a job page for the scan.
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { pass, fail, fileExists, rmSync, ROOT, pinSandboxDataRoot } from './helpers.mjs';

const readFile = (path) => readFileSync(join(ROOT, path), 'utf-8');

console.log('Local parser contract');

const scanScript = readFile('engine/scan.mjs');
if (
  scanScript.includes('typeof entry.name !== \'string\'') &&
  scanScript.includes('entry.name.trim()') &&
  scanScript.includes('entry.name.toLowerCase()')
) {
  pass('scan.mjs guards company names before filtering');
} else {
  fail('scan.mjs does not guard company names before filtering');
}

if (
  scanScript.includes("skipIds: ['local-parser']") &&
  scanScript.includes('local parser failed, used API fallback') &&
  scanScript.includes('resolveProvider(company, providers')
) {
  pass('scan.mjs falls back to ATS API when local parser fails');
} else {
  fail('scan.mjs does not fall back to ATS API when local parser fails');
}

if (fileExists('engine/providers/local-parser.mjs')) {
  pass('local-parser provider module exists');
} else {
  fail('local-parser provider module is missing');
}

// pipeline.md location column (B1): formatPipelineOffer appends location as a
// 4th pipe-delimited column when present, and degrades to the original 3-column
// form when the ATS exposes no location.
try {
  const { formatPipelineOffer, formatCompensation } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const withLoc = formatPipelineOffer({ url: 'https://x/1', company: 'Acme', title: 'SA', location: 'Remote (US)' });
  const noLoc = formatPipelineOffer({ url: 'https://x/2', company: 'BigCo', title: 'PM' });
  const blankLoc = formatPipelineOffer({ url: 'https://x/3', company: 'Co', title: 'Eng', location: '   ' });
  const nonStringLoc = formatPipelineOffer({ url: 'https://x/3b', company: 'Co', title: 'Eng', location: 42 });
  if (
    withLoc === '- [ ] https://x/1 | Acme | SA | Remote (US)' &&
    noLoc === '- [ ] https://x/2 | BigCo | PM' &&
    blankLoc === '- [ ] https://x/3 | Co | Eng' &&
    nonStringLoc === '- [ ] https://x/3b | Co | Eng'
  ) {
    pass('scan.mjs formatPipelineOffer appends location column (degrades to 3 cols when absent / non-string)');
  } else {
    fail(`scan.mjs formatPipelineOffer location column wrong: "${withLoc}" / "${noLoc}" / "${blankLoc}" / "${nonStringLoc}"`);
  }

  // pipeline.md compensation column (B3): formatCompensation renders the parsed
  // {min,max,currency} salary; formatPipelineOffer appends it as the 5th column,
  // forcing the (possibly empty) location cell so comp stays positionally 5th.
  const compRange = formatCompensation({ min: 180000, max: 220000, currency: 'USD' });
  const compSingle = formatCompensation({ min: 150000, max: 150000, currency: 'usd' });
  const compNone = formatCompensation(null);
  const compZeroMin = formatCompensation({ min: 0, max: 200000, currency: '' });
  const withComp = formatPipelineOffer({ url: 'https://x/4', company: 'Acme', title: 'AI Eng', location: 'Remote', salary: { min: 180000, max: 220000, currency: 'USD' } });
  const compNoLoc = formatPipelineOffer({ url: 'https://x/5', company: 'Acme', title: 'AI Eng', salary: { min: 180000, max: 220000, currency: 'USD' } });
  if (
    compRange === '180000-220000 USD' &&
    compSingle === '150000 usd' &&
    compNone === '' &&
    compZeroMin === '200000' &&
    withComp === '- [ ] https://x/4 | Acme | AI Eng | Remote | 180000-220000 USD' &&
    compNoLoc === '- [ ] https://x/5 | Acme | AI Eng |  | 180000-220000 USD'
  ) {
    pass('scan.mjs formatPipelineOffer appends compensation column (forces empty location cell when needed)');
  } else {
    fail(`scan.mjs compensation column wrong: "${compRange}" / "${compSingle}" / "${compNone}" / "${compZeroMin}" / "${withComp}" / "${compNoLoc}"`);
  }

  // pipeline.md optional note: formatPipelineOffer preserves an optional
  // free-text ranking signal as a labeled `| note: {text}` segment. It rides on
  // any row shape, an absent/empty note is byte-identical to today's output, and
  // the note is sanitized like every other field (a `|` cannot inject a column).
  const noteFull = formatPipelineOffer({ url: 'https://x/6', company: 'Acme', title: 'AI Eng', location: 'Remote', salary: { min: 180000, max: 220000, currency: 'USD' }, note: 'curated shortlist' });
  const noteBare = formatPipelineOffer({ url: 'https://x/7', company: 'Acme', title: 'PM', note: 'Top pick' });
  const noteAbsent = formatPipelineOffer({ url: 'https://x/8', company: 'Acme', title: 'PM' });
  const noteEmpty = formatPipelineOffer({ url: 'https://x/8', company: 'Acme', title: 'PM', note: '' });
  const noteNonString = formatPipelineOffer({ url: 'https://x/8', company: 'Acme', title: 'PM', note: 42 });
  const notePipe = formatPipelineOffer({ url: 'https://x/9', company: 'Acme', title: 'PM', note: 'A | B' });
  if (
    noteFull === '- [ ] https://x/6 | Acme | AI Eng | Remote | 180000-220000 USD | note: curated shortlist' &&
    noteBare === '- [ ] https://x/7 | Acme | PM | note: Top pick' &&
    noteEmpty === noteAbsent &&
    noteNonString === noteAbsent &&
    notePipe === '- [ ] https://x/9 | Acme | PM | note: A / B'
  ) {
    pass('scan.mjs formatPipelineOffer preserves an optional labeled note (absent = byte-identical, sanitized)');
  } else {
    fail(`scan.mjs note segment wrong: "${noteFull}" / "${noteBare}" / "${noteEmpty}" / "${noteNonString}" / "${notePipe}"`);
  }
} catch (err) {
  fail(`scan.mjs formatPipelineOffer import failed: ${err.message}`);
}

let fixtureRoot = null;
let originalCwd = process.cwd();
const priorPipelineEnv = process.env.CALLBACK_PIPELINE;
try {
  fixtureRoot = mkdtempSync(join(tmpdir(), 'callback-missing-pipeline-'));
  process.env.CALLBACK_ROOT = fixtureRoot;
  // CALLBACK_PIPELINE outranks the root pinned above, and scan.mjs also loads
  // .env at import, so a developer's own value received this fixture row. An
  // empty value keeps the default path (PIPELINE_PATH reads it with ||), and
  // dotenv never overwrites a variable that is already set.
  process.env.CALLBACK_PIPELINE = '';
  const { appendToPipeline } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href + '?cachebust=' + Date.now());
  try {
    mkdirSync(join(fixtureRoot, 'data'), { recursive: true });
    process.chdir(fixtureRoot);
    await appendToPipeline([{ url: 'https://jobs.example.com/1', company: 'Acme', title: 'Engineer' }]);
    const pipeline = readFileSync(join(fixtureRoot, 'data', 'pipeline.md'), 'utf-8');
    if (
      pipeline.includes('# Pipeline') &&
      pipeline.includes('## Pending') &&
      pipeline.includes('- [ ] https://jobs.example.com/1 | Acme | Engineer')
    ) {
      pass('scan.mjs creates data/pipeline.md before appending offers on fresh installs');
    } else {
      fail(`scan.mjs fresh-install pipeline contents wrong: ${JSON.stringify(pipeline)}`);
    }
  } finally {
    process.chdir(originalCwd);
  }
} catch (err) {
  fail(`scan.mjs fresh-install pipeline test crashed: ${err.message}`);
} finally {
  pinSandboxDataRoot();
  if (priorPipelineEnv === undefined) delete process.env.CALLBACK_PIPELINE;
  else process.env.CALLBACK_PIPELINE = priorPipelineEnv;
  if (fixtureRoot) {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

try {
  const { appendToPipeline } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const { acquirePipelineLock, LockTimeoutError } = await import(pathToFileURL(join(ROOT, 'engine/pipeline-lock.mjs')).href);
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'callback-pipeline-lock-'));
  const originalCwd = process.cwd();
  let prevTimeout;
  let prevRetry;
  try {
    mkdirSync(join(fixtureRoot, 'data'), { recursive: true });
    process.chdir(fixtureRoot);
    const pipelinePath = join(fixtureRoot, 'data', 'pipeline.md');
    // Hold the exact lock appendToPipeline() takes, then confirm it genuinely
    // blocks on it (times out) rather than racing straight through to its
    // read-modify-write. The env overrides keep this assertion in the
    // milliseconds range instead of waiting out the module's real default.
    prevTimeout = process.env.CALLBACK_PIPELINE_LOCK_TIMEOUT_MS;
    prevRetry = process.env.CALLBACK_PIPELINE_LOCK_RETRY_MS;
    process.env.CALLBACK_PIPELINE_LOCK_TIMEOUT_MS = '200';
    process.env.CALLBACK_PIPELINE_LOCK_RETRY_MS = '20';
    const held = await acquirePipelineLock(pipelinePath);
    try {
      // Explicit fixture path: appendToPipeline's default is anchored to
      // CALLBACK_ROOT at module load, so the chdir above no longer aims it
      // at this fixture the way the old cwd-relative default did.
      await appendToPipeline(
        [{ url: 'https://jobs.example.com/1', company: 'Acme', title: 'Engineer' }],
        { pipelinePath },
      );
      fail('appendToPipeline() proceeded while another holder had the pipeline lock — no shared exclusion');
    } catch (e) {
      if (e instanceof LockTimeoutError) pass('appendToPipeline() shares pipeline-lock.mjs — correctly blocked on a lock held elsewhere (LockTimeoutError)');
      else fail(`appendToPipeline() lock sharing: expected LockTimeoutError, got: ${e?.constructor?.name}: ${e?.message}`);
    } finally {
      held.release();
    }
  } finally {
    if (prevTimeout === undefined) delete process.env.CALLBACK_PIPELINE_LOCK_TIMEOUT_MS;
    else process.env.CALLBACK_PIPELINE_LOCK_TIMEOUT_MS = prevTimeout;
    if (prevRetry === undefined) delete process.env.CALLBACK_PIPELINE_LOCK_RETRY_MS;
    else process.env.CALLBACK_PIPELINE_LOCK_RETRY_MS = prevRetry;
    process.chdir(originalCwd);
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
} catch (err) {
  fail(`pipeline-lock.mjs sharing test crashed: ${err.message}`);
}

// URL dedup normalization: a cosmetic query-suffix variant of an
// already-processed URL (locale/tracking params, trailing slash, case) must
// still dedup against the bare form, while an identity-bearing param (e.g.
// Greenhouse's gh_jid) must NOT be stripped.
try {
  const { normalizeUrlForDedup, seenJobKey } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);

  const bare = 'https://acme.jobs.personio.com/job/2670127';
  const withLang = `${bare}?language=en`;
  const withTrailingSlash = `${bare}/`;
  const withUtm = `${bare}?utm_source=newsletter`;
  const ghJid = 'https://boards.greenhouse.io/acme/jobs/123?gh_jid=123';
  const malformed = 'not a url';

  if (
    normalizeUrlForDedup(withLang) === normalizeUrlForDedup(bare) &&
    normalizeUrlForDedup(withTrailingSlash) === normalizeUrlForDedup(bare) &&
    normalizeUrlForDedup(withUtm) === normalizeUrlForDedup(bare) &&
    normalizeUrlForDedup(ghJid).includes('gh_jid=123') &&
    normalizeUrlForDedup(malformed) === malformed
  ) {
    pass('scan.mjs normalizeUrlForDedup strips cosmetic params/trailing slash but preserves identity params and malformed input');
  } else {
    fail(`scan.mjs normalizeUrlForDedup wrong: withLang=${normalizeUrlForDedup(withLang)} withTrailingSlash=${normalizeUrlForDedup(withTrailingSlash)} withUtm=${normalizeUrlForDedup(withUtm)} ghJid=${normalizeUrlForDedup(ghJid)} malformed=${normalizeUrlForDedup(malformed)}`);
  }

  // Path casing: scan.mjs and scan-ats-full.mjs can reach the identical Workday
  // posting via different path casing (curated portals.yml entry vs. reverse-ATS
  // dataset). A case-sensitive key files them as two roles and pipeline.md gets
  // a duplicate, so the path is lowercased.
  const wdMixed = 'https://Kyndryl.wd5.myworkdayjobs.com/KyndrylProfessionalCareers/job/Network-Engineer_R-64949';
  const wdLower = 'https://kyndryl.wd5.myworkdayjobs.com/kyndrylprofessionalcareers/job/network-engineer_r-64949';
  if (normalizeUrlForDedup(wdMixed) === normalizeUrlForDedup(wdLower)) {
    pass('normalizeUrlForDedup collapses a case-only path difference (same posting via two scanners)');
  } else {
    fail(`normalizeUrlForDedup left a case-only duplicate: ${normalizeUrlForDedup(wdMixed)} vs ${normalizeUrlForDedup(wdLower)}`);
  }

  // ...but query values stay case-sensitive: they can be identity-bearing.
  if (normalizeUrlForDedup('https://boards.greenhouse.io/acme/jobs/9?gh_jid=AbC').includes('gh_jid=AbC')) {
    pass('normalizeUrlForDedup preserves query-value casing (identity-bearing params)');
  } else {
    fail('normalizeUrlForDedup must not lowercase query values — gh_jid is identity-bearing');
  }

  const fixtureRoot = mkdtempSync(join(tmpdir(), 'callback-seen-urls-'));
  const originalCwd = process.cwd();
  try {
    mkdirSync(join(fixtureRoot, 'data'), { recursive: true });
    writeFileSync(
      join(fixtureRoot, 'data', 'scan-history.tsv'),
      `url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation\n${withLang}\t2026-07-06\tpersonio-feed\tPM\tAcme\tadded\tRemote\n`,
      'utf-8',
    );
    process.chdir(fixtureRoot);
    const { loadSeenUrls } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
    // Explicit fixture paths: scan.mjs's defaults are anchored to
    // CALLBACK_ROOT (frozen at module load), so the chdir above no longer
    // retargets them the way the old cwd-relative string defaults allowed.
    const { seen } = loadSeenUrls({}, {
      scanHistoryPath: join(fixtureRoot, 'data', 'scan-history.tsv'),
      pipelinePath: join(fixtureRoot, 'data', 'pipeline.md'),
      applicationsPath: join(fixtureRoot, 'data', 'applications.md'),
    });
    if (seen.has(seenJobKey(bare)) && seen.has(seenJobKey(withLang))) {
      pass('scan.mjs loadSeenUrls dedups a history row against a cosmetic query-suffix variant');
    } else {
      fail(`scan.mjs loadSeenUrls did not dedup query-suffix variant: has(bare)=${seen.has(seenJobKey(bare))} has(withLang)=${seen.has(seenJobKey(withLang))}`);
    }

    // Same dedupUrl-once pattern the loops of scan.mjs and
    // scan-ats-full use: a job re-fetched under either URL variant of an already-seen
    // history row must be counted as a dupe (never re-added to seenUrls).
    let dupeCount = 0;
    let newCount = 0;
    for (const jobUrl of [bare, withLang, withTrailingSlash]) {
      const dedupUrl = seenJobKey(jobUrl);
      if (seen.has(dedupUrl)) {
        dupeCount++;
      } else {
        seen.add(dedupUrl);
        newCount++;
      }
    }
    if (dupeCount === 3 && newCount === 0) {
      pass('scan.mjs main-loop dedup pattern treats every cosmetic URL variant of a seen row as a duplicate, never re-adds');
    } else {
      fail(`scan.mjs main-loop dedup pattern wrong: dupeCount=${dupeCount} newCount=${newCount} (expected 3/0)`);
    }
  } finally {
    process.chdir(originalCwd);
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
} catch (err) {
  fail(`scan.mjs normalizeUrlForDedup test crashed: ${err.message}`);
}

// Company blacklist: data/blacklist.md is the user's do-not-apply
// list. parseBlacklist keys rows by the shared normalizeCompany() so matching
// is case- and punctuation-insensitive; loadBlacklist on an absent file is a
// no-op (empty Map — the scan filter never fires).
try {
  const { parseBlacklist, loadBlacklist, findBlacklistEntry } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const bl = parseBlacklist([
    '# Company Blacklist',
    '',
    '| Company | Since | Scope | Reason |',
    '|---------|-------|-------|--------|',
    '| Acme Corp. | 2026-01-15 | company | post-interview process signals |',
    '| Globex | 2026-02-01 | company | zero conversion |',
    '| ibm.com | 2026-03-01 | domain | avoid parent-company ATS hosts |',
  ].join('\n'));
  const exact = bl.get('acmecorp');
  if (
    bl.size === 3 &&
    exact && exact.reason === 'post-interview process signals' && exact.since === '2026-01-15' &&
    bl.has('globex') && bl.get('domain:ibm.com')?.scope === 'domain' && !bl.has('company')
  ) {
    pass('scan.mjs parseBlacklist parses normalized company and domain-scope rows');
  } else {
    fail(`scan.mjs parseBlacklist wrong: size=${bl.size} keys=${[...bl.keys()].join(',')}`);
  }

  // Normalization tier: the same key the tracker writers use, so an ATS feed
  // variant ("ACME-CORP", "acme corp") hits the "Acme Corp." row.
  const { normalizeCompany } = await import(pathToFileURL(join(ROOT, 'engine/tracker-utils.mjs')).href);
  if (bl.get(normalizeCompany('ACME-CORP')) === exact && bl.get(normalizeCompany('acme corp')) === exact) {
    pass('scan.mjs blacklist matching is case/punctuation-insensitive via shared normalizeCompany');
  } else {
    fail('scan.mjs blacklist matching misses case/punctuation company variants');
  }

  const domain = bl.get('domain:ibm.com');
  const domainMatch = findBlacklistEntry(bl, 'Confluent', 'https://jobs.ibm.com/engineering/123');
  const boundaryMiss = findBlacklistEntry(bl, 'Confluent', 'https://notibm.com/engineering/123');
  const legacyMatch = findBlacklistEntry(bl, 'ACME-CORP', 'https://example.com/jobs/123');
  if (domainMatch === domain && boundaryMiss === null && legacyMatch === exact) {
    pass('scan.mjs blacklist domain scope matches host suffixes without weakening company matching');
  } else {
    fail('scan.mjs blacklist domain scope does not preserve host boundaries and legacy company matching');
  }

  const fixtureRoot = mkdtempSync(join(tmpdir(), 'callback-blacklist-'));
  try {
    const absent = loadBlacklist(join(fixtureRoot, 'data', 'blacklist.md'));
    if (absent instanceof Map && absent.size === 0) {
      pass('scan.mjs loadBlacklist with absent file is a no-op empty Map (opt-in)');
    } else {
      fail('scan.mjs loadBlacklist did not return an empty Map for an absent file');
    }
    mkdirSync(join(fixtureRoot, 'data'), { recursive: true });
    writeFileSync(join(fixtureRoot, 'data', 'blacklist.md'), '| Company | Since | Scope | Reason |\n|---|---|---|---|\n| Initech | 2026-03-01 | company | example |\n', 'utf-8');
    const present = loadBlacklist(join(fixtureRoot, 'data', 'blacklist.md'));
    if (present.size === 1 && present.get('initech')?.reason === 'example') {
      pass('scan.mjs loadBlacklist reads data/blacklist.md when present');
    } else {
      fail('scan.mjs loadBlacklist did not parse a present blacklist file');
    }
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
} catch (err) {
  fail(`scan.mjs blacklist tests crashed: ${err.message}`);
}

// Blacklist wiring: skips are counted and reported (never silent), persisted to
// scan-runs.tsv by header name.
if (
  scanScript.includes('findBlacklistEntry(blacklist') &&
  scanScript.includes('totalFilteredBlacklist') &&
  scanScript.includes('skipped (blacklist)') &&
  scanScript.includes('filtered_blacklist')
) {
  pass('scan.mjs wires blacklist counter, summary line, and scan-runs column');
} else {
  fail('scan.mjs missing blacklist counter/summary/scan-runs wiring');
}

if (readFile('docs/DATA_CONTRACT.md').includes('data/blacklist.md')) {
  pass('docs/DATA_CONTRACT.md registers data/blacklist.md as user layer');
} else {
  fail('docs/DATA_CONTRACT.md does not register data/blacklist.md');
}

if (fileExists('templates/blacklist.example.md') && readFile('templates/blacklist.example.md').includes('| Company | Since | Scope | Reason |')) {
  pass('templates/blacklist.example.md ships the blacklist table seed');
} else {
  fail('templates/blacklist.example.md missing or lacks the table header');
}

if (!fileExists('scripts/parsers/cohere_jobs.py')) {
  pass('Cohere parser example is not bundled as a runtime script');
} else {
  fail('Cohere parser example is still bundled as a runtime script');
}

// templates/portals.example.yml is copied verbatim by new users — its local-parser
// example must point the script at a gitignored path, not the Git-tracked
// scripts/parsers/ (see docs/local-parser-cookbook.md).
const portalExample = readFile('templates/portals.example.yml');
if (
  portalExample.includes('script: local/example-js-company-jobs.js') &&
  portalExample.includes('script: local/example_python_company_jobs.py') &&
  !/^\s*#?\s*script:\s*['"]?scripts\/parsers\//m.test(portalExample)
) {
  pass('portals example points the local-parser script at a gitignored path');
} else {
  fail('portals example local-parser script is under the Git-tracked scripts/parsers/');
}

// Security hardening: command allowlist, in-repo script containment, careers_url/company validation.
try {
  const localParser = (await import(pathToFileURL(join(ROOT, 'engine/providers/local-parser.mjs')).href)).default;

  if (localParser.detect({ name: 'X', careers_url: 'https://x.co', parser: { command: 'rm' } }) === null) {
    pass('local-parser rejects a non-interpreter command (e.g. rm)');
  } else {
    fail('local-parser should reject a command that is not a whitelisted interpreter or in-repo script');
  }

  if (localParser.detect({ name: 'X', careers_url: 'https://x.co', parser: { command: 'python3', script: '/etc/passwd' } }) === null) {
    pass('local-parser rejects a script outside the project root');
  } else {
    fail('local-parser should reject a script path that escapes the project root');
  }

  const okEntry = localParser.detect({
    name: 'X', careers_url: 'https://x.co',
    parser: { command: 'node', script: 'engine/scan.mjs' },
  });
  if (okEntry && okEntry.url) pass('local-parser accepts a whitelisted interpreter + an in-repo script');
  else fail('local-parser should accept a whitelisted interpreter with an in-repo script');

  let rejectedUrl = false;
  try {
    await localParser.fetch({ name: 'X', careers_url: '--oops', parser: { command: 'python3', args: ['--url', '{careers_url}'] } });
  } catch (e) {
    rejectedUrl = /careers_url/.test(e.message);
  }
  if (rejectedUrl) pass('local-parser rejects a non-URL careers_url before spawning (argument injection guard)');
  else fail('local-parser should reject a careers_url that is not http(s)');

  let rejectedCompany = false;
  try {
    await localParser.fetch({ name: '--rf', careers_url: 'https://x.co', parser: { command: 'python3', args: ['--company', '{company}'] } });
  } catch (e) {
    rejectedCompany = /company/.test(e.message);
  }
  if (rejectedCompany) pass('local-parser rejects a company name that could be read as a flag');
  else fail('local-parser should reject an unsafe company name');

  if (localParser.detect({ name: 'X', careers_url: 'https://x.co', parser: { command: 'node', args: ['-e', 'process.exit(0)'] } }) === null) {
    pass('local-parser rejects inline interpreter code (node -e ...)');
  } else {
    fail('local-parser should reject inline-code flags (-e/-c/--eval)');
  }

  if (localParser.detect({ name: 'X', careers_url: 'https://x.co', parser: { command: 'node', args: ['--eval=globalThis.x=1', 'engine/scan.mjs'] } }) === null) {
    pass('local-parser rejects interpreter options before the script (node --eval=… script)');
  } else {
    fail('local-parser should reject interpreter options preceding the parser script');
  }

  if (localParser.detect({ name: 'Yahoo!', careers_url: 'https://x.co', parser: { command: 'node', script: 'engine/scan.mjs' } })?.url) {
    pass('local-parser accepts a company name with punctuation when {company} is unused');
  } else {
    fail('local-parser should not reject a fixed-script entry over an unused company placeholder');
  }
} catch (e) {
  fail(`local-parser hardening tests crashed: ${e.message}`);
}

// Reverse-scan SSRF guard: a constructed careers_url must resolve to the ATS's own host.
try {
  const { entryOnHost } = await import(pathToFileURL(join(ROOT, 'engine/scan-ats-full.mjs')).href);
  const canonical = entryOnHost('acme', 'https://jobs.lever.co/acme', (h) => h === 'jobs.lever.co');
  const offHost = entryOnHost('acme', 'https://evil.example.com/acme', (h) => h === 'jobs.lever.co');
  if (canonical && canonical.careers_url === 'https://jobs.lever.co/acme' && offHost === null) {
    pass('scan-ats-full entryOnHost keeps canonical ATS hosts and drops others (SSRF guard)');
  } else {
    fail('scan-ats-full entryOnHost should keep canonical hosts and drop non-canonical ones');
  }
} catch (e) {
  fail(`scan-ats-full host-guard test crashed: ${e.message}`);
}

// Reverse-scan date gate.
try {
  const { classifyPostingDate } = await import(pathToFileURL(join(ROOT, 'engine/scan-ats-full.mjs')).href);
  const cutoff = 1_000_000;
  const dateOk =
    classifyPostingDate({ postedAt: 2_000_000 }, cutoff) === 'keep' &&
    classifyPostingDate({ postedAt: 500_000 }, cutoff) === 'stale' &&
    classifyPostingDate({}, cutoff) === 'undated' &&
    classifyPostingDate({ postedAt: null }, cutoff) === 'undated';
  if (dateOk) pass('scan-ats-full classifyPostingDate: fresh→keep, old→stale, no-date→undated');
  else fail('scan-ats-full classifyPostingDate gate is wrong');
} catch (e) {
  fail(`scan-ats-full date-gate test crashed: ${e.message}`);
}

// Reverse-scan blacklist gate: scan-ats-full must share scan.mjs's
// user-owned do-not-apply semantics.
try {
  const { filterBlacklistedOffers } = await import(pathToFileURL(join(ROOT, 'engine/scan-ats-full.mjs')).href);
  const blacklist = new Map([
    ['acmecorp', { company: 'Acme Corp', scope: 'company', reason: 'example reason' }],
    ['ibmcom', { company: 'ibm.com', scope: 'domain', reason: 'parent ATS host' }],
  ]);
  const offers = [
    { company: 'Acme Corp.', title: 'Software Engineer', url: 'https://example.com/acme' },
    { company: 'Globex', title: 'Software Engineer', url: 'https://example.com/globex' },
    { company: 'Confluent', title: 'Software Engineer', url: 'https://jobs.ibm.com/confluent' },
    { company: 'Not IBM', title: 'Software Engineer', url: 'https://notibm.com/role' },
  ];
  const skipped = filterBlacklistedOffers(offers, blacklist);
  const ok =
    skipped.filteredBlacklist === 2 &&
    skipped.offers.length === 2 &&
    skipped.offers[0].company === 'Globex' &&
    skipped.offers[1].company === 'Not IBM';
  if (ok) pass('scan-ats-full applies company and domain blacklist scopes');
  else fail('scan-ats-full missing company/domain blacklist filter');
} catch (e) {
  fail(`scan-ats-full blacklist test crashed: ${e.message}`);
}
