// LinkedIn's terms keep software out. A LinkedIn link gets the answer of any site that says no, also from a terminal, and nothing opens it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { archiveUrl } from '../engine/archive-posting.mjs';
import { resolveAtsApi } from '../engine/liveness-api.mjs';
import { openPost } from '../agent/read-jobs.mjs';

const LINKS = ['https://www.linkedin.com/jobs/view/4402976479', 'https://in.linkedin.com/comm/jobs/view/4402976479?trk=x', 'https://lnkd.in/abc'];
// The same from a terminal for every site on the list in agent/sources.yml.
const OTHERS = ['https://www.glassdoor.co.in/job-listing/1', 'https://in.indeed.com/viewjob?jk=1'];
// No browser is there to start, so a try would end in another answer.
const run = async (script, args) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...args], { encoding: 'utf8', env: { ...process.env, PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: '/nowhere' } });
  return { code: status, stdout, stderr };
};

test('a LinkedIn link is refused before anything opens it', async () => {
  for (const url of LINKS) {
    assert.equal(resolveAtsApi(url), null, url);
    assert.deepEqual(await openPost(url, run), { refused: true }, url);
  }
  for (const url of [...LINKS, ...OTHERS]) {
    const { code, stdout, stderr } = await run('engine/browser-extract.mjs', [url]);
    assert.deepEqual([code, stdout, JSON.parse(stderr).code], [1, '', 'access_blocked'], url);
    await assert.rejects(archiveUrl({ newContext: () => assert.fail('a browser page was opened') }, url), /(?:LinkedIn|Glassdoor|Indeed) does not let software read/);
  }
});
