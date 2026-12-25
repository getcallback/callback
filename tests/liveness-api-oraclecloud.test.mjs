// Oracle Recruiting Cloud answers 200 for every id; a closed posting has no items.
// Run:  node --test tests/liveness-api-oraclecloud.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkLivenessViaApi, resolveAtsApi } from '../engine/liveness-api.mjs';

const POSTING = 'https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/4090/';

async function verdict(body) {
  const previous = globalThis.fetch;
  globalThis.fetch = async () => new Response(body, { status: 200 });
  try { return (await checkLivenessViaApi(POSTING))?.result ?? null; } finally { globalThis.fetch = previous; }
}

test('a posting link resolves to the details of that id on that site', () => {
  assert.equal(resolveAtsApi(POSTING).apiUrl, 'https://acme.fa.us2.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%224090%22,siteNumber=CX_1');
  assert.equal(resolveAtsApi('https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs'), null);
});

test('no items means closed, an item means open, anything else decides nothing', async () => {
  assert.equal(await verdict('{"items":[]}'), 'expired');
  assert.equal(await verdict('{"items":[{"Id":"4090","Title":"Backend Engineer"}]}'), 'active');
  assert.equal(await verdict('<html>down for maintenance</html>'), null);
  assert.equal(await verdict('{"error":"busy"}'), null);
});
