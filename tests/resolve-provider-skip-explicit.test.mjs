// skipIds beats an explicit `provider:`: local-parser runs a command from portals.yml, which a
// health check must not do, and scan.mjs's fallback must not run a failed parser twice. Offline.
import { pass, fail, ROOT, NODE, rmSync } from './helpers.mjs';
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nresolveProvider — skipIds also covers an explicit provider: field');

try {
  const load = (file) => import(pathToFileURL(join(ROOT, file)).href);
  const { resolveProvider } = await load('engine/providers/_registry.mjs');
  const { verifyCompanies } = await load('engine/verify-portals.mjs');

  let parserRuns = 0;
  const localParser = {
    id: 'local-parser',
    detect: (e) => (e.parser?.command ? { url: e.careers_url } : null),
    fetch: async () => { parserRuns++; return [{ title: 'Role', url: 'https://self-hosted.example.com/j/1' }]; },
  };
  const hostOf = (e) => { try { return new URL(e.careers_url).hostname; } catch { return ''; } };
  const board = {
    id: 'board',
    detect: (e) => (hostOf(e) === 'board.example.com' ? { url: e.careers_url } : null),
    fetch: async () => [{ title: 'Role', url: 'https://board.example.com/j/1' }],
  };
  const reg = new Map([['board', board], ['local-parser', localParser]]);
  const skip = { skipIds: ['local-parser'] };

  const parser = { command: 'node', script: 'local/jobs.mjs' };
  const explicit = { name: 'Explicit Co', careers_url: 'https://self-hosted.example.com/careers', provider: 'local-parser', parser };
  const detected = { name: 'Detected Co', careers_url: 'https://self-hosted.example.com/careers', parser };
  const explicitOnBoard = { ...explicit, name: 'Board Co', careers_url: 'https://board.example.com/acme' };

  // Control: without skipIds the explicit field wins.
  const plain = resolveProvider(explicit, reg);
  if (plain?.provider?.id === 'local-parser') pass('without skipIds, an explicit provider: local-parser still resolves to it');
  else fail(`explicit provider no longer resolves: ${JSON.stringify(plain)}`);

  const skipped = resolveProvider(explicit, reg, skip);
  if (skipped === null) pass('with local-parser skipped, an explicit provider: local-parser does not resolve to it');
  else fail(`skipIds did not cover the explicit field: resolved to ${skipped?.provider?.id ?? JSON.stringify(skipped)}`);

  const viaDetect = resolveProvider(detected, reg, skip);
  if (viaDetect === skipped) pass('the explicit and the detected form of one entry resolve the same way');
  else fail(`the two forms diverge: detected=${JSON.stringify(viaDetect)} explicit=${JSON.stringify(skipped)}`);

  const fallback = resolveProvider(explicitOnBoard, reg, skip);
  if (fallback?.provider?.id === 'board') pass('with local-parser skipped, the entry falls through to the provider that detects it');
  else fail(`no fallback provider for a skipped explicit entry: ${JSON.stringify(fallback)}`);

  const typo = resolveProvider({ ...explicit, provider: 'local-praser' }, reg, skip);
  if (/local-praser/.test(typo?.error || '')) pass('an unknown explicit provider is still an error under skipIds');
  else fail(`unknown-provider error lost: ${JSON.stringify(typo)}`);

  const deny = async () => { throw new Error('network is not allowed in this test'); };
  const httpCtx = { fetchJson: deny, fetchText: deny };

  parserRuns = 0;
  const verifyRows = await verifyCompanies([explicit], { providers: reg, httpCtx });
  if (parserRuns === 0 && verifyRows.length === 1 && verifyRows[0].status === 'skipped') {
    pass('verify-portals does not execute an explicit local-parser entry');
  } else {
    fail(`verify-portals ran the local parser ${parserRuns} time(s): ${JSON.stringify(verifyRows)}`);
  }

  // No other provider claims this URL, so the scanner reports the parser's own failure.
  const TRACKER = '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n';
  const portalsYml = (withField) => `title_filter:
  positive:
    - "Engineer"
tracked_companies:
  - name: Failing Parser Co
    careers_url: https://self-hosted.example.com/careers
${withField ? '    provider: local-parser\n' : ''}    parser:
      command: node
      script: tests/fixtures/failing-parser.mjs
`;
  // Every inherited CALLBACK_* is dropped by prefix: a list would miss one and follow the real tracker.
  const parserRunsInScan = (withField) => {
    const dir = mkdtempSync(join(tmpdir(), 'co-skip-explicit-'));
    try {
      mkdirSync(join(dir, 'data'), { recursive: true });
      writeFileSync(join(dir, 'data', 'applications.md'), TRACKER);
      const portals = join(dir, 'portals.yml');
      writeFileSync(portals, portalsYml(withField));
      const marker = join(dir, 'parser-runs.txt');
      const env = { ...process.env };
      for (const name of Object.keys(env)) if (name.toUpperCase().startsWith('CALLBACK_')) delete env[name];
      try {
        execFileSync(NODE, [join(ROOT, 'engine/scan.mjs')], {
          cwd: dir,
          env: { ...env, CALLBACK_ROOT: dir, CALLBACK_PORTALS: portals, CO_TEST_PARSER_MARKER: marker },
          encoding: 'utf-8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch {
      }
      return existsSync(marker) ? readFileSync(marker, 'utf-8').split('\n').filter(Boolean).length : 0;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  const detectedRuns = parserRunsInScan(false);
  if (detectedRuns === 1) pass('scan.mjs runs a failing detected local parser once (control)');
  else fail(`control drifted: the detected form ran ${detectedRuns} time(s), expected 1`);

  const explicitRuns = parserRunsInScan(true);
  if (explicitRuns === 1) pass('scan.mjs runs a failing explicit local parser once, not twice');
  else fail(`scan.mjs ran a failing explicit local parser ${explicitRuns} time(s), expected 1`);
} catch (err) {
  fail(`resolveProvider skipIds tests could not run: ${err.message}`);
}
