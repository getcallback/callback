// tests/providers/remaining-host-creds-and-probe-guards.test.mjs — regression
// guards for comeet and taleo: safe null/primitive detect(), embedded
// credential and custom-port rejection, trailing-dot FQDN normalization,
// and malformed row/URL safety.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const load = (name) => import(pathToFileURL(join(ROOT, '..', 'engine', 'providers', name)).href);

const comeetMod = await load('comeet.mjs');
const taleoMod = await load('taleo.mjs');

test('every provider here returns null cleanly from detect(null) and detect(primitive)', () => {
  for (const mod of [
    comeetMod, taleoMod,
  ]) {
    for (const badEntry of [null, undefined, 'https://example.com', 42]) {
      assert.equal(mod.default.detect(badEntry), null, `${mod.default.id}.detect(${JSON.stringify(badEntry)})`);
    }
  }
});

test('provider URL guards reject embedded credentials and unexpected ports, while normalizing trailing dots', () => {
  assert.equal(comeetMod.default.detect({ api: 'https://u:p@www.comeet.co/careers-api/2.0/company/c/positions?token=s' }), null);
  assert.equal(comeetMod.default.detect({ api: 'https://www.comeet.co:8443/careers-api/2.0/company/c/positions?token=s' }), null);
  assert.deepEqual(
    comeetMod.default.detect({ api: 'https://www.comeet.co./careers-api/2.0/company/c/positions?token=s' }),
    { url: 'https://www.comeet.co/careers-api/2.0/company/c/positions?token=REDACTED' },
  );


  assert.equal(taleoMod.default.detect({ careers_url: 'https://u:p@acme.taleo.net/careersection/ext/jobsearch.ftl' }), null);
  assert.equal(taleoMod.default.detect({ careers_url: 'https://acme.taleo.net:8443/careersection/ext/jobsearch.ftl' }), null);
  assert.deepEqual(
    taleoMod.default.detect({ careers_url: 'https://acme.taleo.net./careersection/ext/jobsearch.ftl' }),
    { url: 'https://acme.taleo.net/careersection/ext/jobsearch.ftl' },
  );


});

test('comeet drops null and credentialed items', () => {
  assert.equal(
    comeetMod.parseComeetResponse([
      null,
      { name: 'BadUrl', url_active_page: 'https://u:p@www.comeet.co/x', location: 'Remote' },
      { name: 'Good', url_active_page: 'https://www.comeet.co/jobs/ok', location: { name: 'TLV', is_remote: true } },
    ], 'Co').length,
    1,
  );
});
