// `job_boards` entries get a health row like `tracked_companies`, probed through their provider plugin. Offline.
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, ROOT, rmSync } from './helpers.mjs';

console.log('\nverify-portals — job_boards are swept alongside tracked_companies');

const { verifyPortalsFile } = await import(
  pathToFileURL(join(ROOT, 'engine/verify-portals.mjs')).href
);

const fetchJson = async (url) =>
  (url.includes('api.lever.co/') ? [{ id: 1 }] : { jobs: [{ id: 1, title: 'QA Engineer' }] });

const fakeCtx = { transport: 'http', fetchJson: async () => ({}), fetchText: async () => ['x'] };
const boardPlugin = {
  id: 'board-plugin',
  fetch: async (_entry, ctx) => {
    if (ctx.maxPages !== 1) throw new Error('health probe must bound pagination to maxPages=1');
    return [{ title: 'one' }, { title: 'two' }];
  },
};
const fakeProviders = new Map([[boardPlugin.id, boardPlugin]]);

const tmp = mkdtempSync(join(tmpdir(), 'co-verify-jb-'));
const writeYml = (name, body) => {
  const p = join(tmp, name);
  writeFileSync(p, body, 'utf-8');
  return p;
};
const byName = (rows) => Object.fromEntries(rows.map((r) => [r.name, r]));

const both = writeYml('both.yml', `
tracked_companies:
  - name: "Acme"
    api: "https://boards-api.greenhouse.io/v1/boards/acme/jobs"
job_boards:
  - name: "VC portfolio board"
    careers_url: "https://careers.example-vc.com/jobs"
    provider: board-plugin
  - name: "Remote-jobs feed"
    provider: board-plugin
`);

try {
  // With no providers map a feed is `skipped`, but still listed.
  const noProv = await verifyPortalsFile(both, { fetchJson });
  const npRows = byName(noProv.results);
  if (noProv.results.length === 3 && npRows['Acme'] && npRows['VC portfolio board'] && npRows['Remote-jobs feed']) {
    pass('every tracked_companies and job_boards entry gets a health row');
  } else {
    fail(`expected 3 rows (Acme + 2 job_boards) — got ${JSON.stringify(noProv.results.map((r) => r.name))}`);
  }
  if (npRows['VC portfolio board']?.status === 'skipped' && npRows['Remote-jobs feed']?.status === 'skipped') {
    pass('with no provider layer, a job_boards feed resolves to skipped');
  } else {
    fail(`job_boards feeds should be "skipped" without providers — got ${JSON.stringify({
      vc: npRows['VC portfolio board'], feed: npRows['Remote-jobs feed'],
    })}`);
  }

  const withProv = await verifyPortalsFile(both, { fetchJson, providers: fakeProviders, httpCtx: fakeCtx });
  const wpRows = byName(withProv.results);
  if (wpRows['VC portfolio board']?.status === 'live' && wpRows['Remote-jobs feed']?.status === 'live'
    && wpRows['Acme']?.status === 'live') {
    pass('with the provider layer, job_boards feeds (url+provider and provider-only) are probed live');
  } else {
    fail(`job_boards feeds should probe live via the provider layer — got ${JSON.stringify(wpRows)}`);
  }

  if (withProv.results.map((r) => r.list).join() === 'tracked_companies,job_boards,job_boards') {
    pass('each row says which list it is from');
  } else {
    fail(`rows name the wrong list: ${JSON.stringify(withProv.results.map((r) => r.list))}`);
  }

  const boardsOnly = writeYml('boards-only.yml', `
job_boards:
  - name: "Solo feed"
    provider: board-plugin
`);
  const boardsOnlyRes = await verifyPortalsFile(boardsOnly, { fetchJson, providers: fakeProviders, httpCtx: fakeCtx });
  if (boardsOnlyRes.found && boardsOnlyRes.results.length === 1
    && boardsOnlyRes.results[0].name === 'Solo feed' && boardsOnlyRes.results[0].status === 'live') {
    pass('a portals file with only a job_boards section is swept');
  } else {
    fail(`job_boards-only file should yield 1 probed row — got ${JSON.stringify(boardsOnlyRes)}`);
  }

  const companiesOnly = writeYml('companies-only.yml', `
tracked_companies:
  - name: "Only Co"
    api: "https://boards-api.greenhouse.io/v1/boards/onlyco/jobs"
`);
  const companiesOnlyRes = await verifyPortalsFile(companiesOnly, { fetchJson });
  if (companiesOnlyRes.results.length === 1
    && companiesOnlyRes.results[0].name === 'Only Co'
    && companiesOnlyRes.results[0].status === 'live') {
    pass('a portals file with only a tracked_companies section is swept');
  } else {
    fail(`tracked_companies-only file — got ${JSON.stringify(companiesOnlyRes)}`);
  }

  const disabled = writeYml('disabled.yml', `
job_boards:
  - name: "Active feed"
    provider: board-plugin
  - name: "Retired feed"
    provider: board-plugin
    enabled: false
`);
  const disabledRes = await verifyPortalsFile(disabled, { fetchJson, providers: fakeProviders, httpCtx: fakeCtx });
  if (disabledRes.results.length === 1 && disabledRes.results[0].name === 'Active feed') {
    pass('an `enabled: false` job_boards entry is excluded from the sweep');
  } else {
    fail(`disabled job_boards entry should be excluded — got ${JSON.stringify(disabledRes.results.map((r) => r.name))}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
