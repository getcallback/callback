// A posting with no employer name is deduplicated by URL: an empty company would give every
// one the same company+title key.
import { pass, fail, rmSync, ROOT, NODE } from './helpers.mjs';
import assert from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };

function scan(jobs) {
  const dir = mkdtempSync(join(tmpdir(), 'scan-unnamed-employer-'));
  try {
    mkdirSync(join(dir, 'data'), { recursive: true });
    const portals = join(dir, 'portals.yml');
    writeFileSync(portals, [
      'title_filter:',
      '  positive: [Engineer]',
      'job_boards:',
      '  - name: NoDesk',
      '    provider: nodesk',
      '    enabled: true',
      '',
    ].join('\n'));
    // The preload reads the fixtures as data, never as spliced source.
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
    const preload = join(dir, 'preload.mjs');
    writeFileSync(preload, [
      "import { readFileSync } from 'node:fs';",
      `import provider from ${JSON.stringify(pathToFileURL(join(ROOT, 'engine', 'providers', 'nodesk.mjs')).href)};`,
      "const jobs = JSON.parse(readFileSync(new URL('./jobs.json', import.meta.url), 'utf-8'));",
      'provider.fetch = async () => jobs;',
      '// Fail closed if the fixture ever starts making real requests.',
      "globalThis.fetch = async () => { throw new Error('Unexpected network request'); };",
      '',
    ].join('\n'));
    const r = spawnSync(NODE, ['--import', pathToFileURL(preload).href, join(ROOT, 'engine/scan.mjs')], {
      cwd: dir, encoding: 'utf-8', timeout: 30000,
      env: { ...process.env, CALLBACK_ROOT: dir, CALLBACK_DATA_DIR: '', CALLBACK_PORTALS: portals },
    });
    assert.strictEqual(r.status, 0, `scan.mjs exited ${r.status}: ${r.stderr}`);
    const pipeline = join(dir, 'data', 'pipeline.md');
    return existsSync(pipeline)
      ? readFileSync(pipeline, 'utf-8').split('\n').map(l => l.match(/^- \[[ x]\]\s+(https?:\/\/\S+)/)?.[1]).filter(Boolean)
      : [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const job = (n, company) => ({
  title: 'Senior Software Engineer',
  url: `https://nodesk.co/remote-jobs/senior-software-engineer/${n}`,
  company,
  location: 'Remote',
  description: '',
});

console.log('\nscan.mjs — an unnamed employer is deduplicated by URL only');

ok('two unnamed employers with the same title both reach the pipeline', () => {
  const urls = scan([job(1001, ''), job(2002, '')]);
  assert.deepStrictEqual(urls.sort(), [job(1001, '').url, job(2002, '').url]);
});

ok('the same URL from an unnamed employer is still one entry', () => {
  const urls = scan([job(1001, ''), job(1001, '')]);
  assert.deepStrictEqual(urls, [job(1001, '').url]);
});

ok('a NAMED employer posting the same title twice is still collapsed', () => {
  const urls = scan([job(1001, 'Acme'), job(2002, 'Acme')]);
  assert.strictEqual(urls.length, 1, JSON.stringify(urls));
});
