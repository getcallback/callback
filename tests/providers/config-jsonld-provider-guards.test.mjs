// Offline regression tests for engine/providers/_json-ld.mjs, _config-utils.mjs
// and applicantpro.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isJobPosting } from '../../engine/providers/_json-ld.mjs';
import { intInRange } from '../../engine/providers/_config-utils.mjs';
import { parseDetail as parseApplicantProDetail } from '../../engine/providers/applicantpro.mjs';

test('isJobPosting matches bare, IRI, CURIE, and array @type values', () => {
  assert.equal(isJobPosting({ '@type': 'JobPosting' }), true);
  assert.equal(isJobPosting({ '@type': 'https://schema.org/JobPosting' }), true);
  assert.equal(isJobPosting({ '@type': 'http://schema.org/JobPosting' }), true);
  assert.equal(isJobPosting({ '@type': 'schema:JobPosting' }), true);
  assert.equal(isJobPosting({ '@type': ['Thing', ' https://schema.org/JobPosting '] }), true);
  assert.equal(isJobPosting({ '@type': 'Organization' }), false);
  assert.equal(isJobPosting({ '@type': 'https://schema.org/Person' }), false);
});

test('intInRange falls back on blank, null, or boolean inputs', () => {
  for (const blank of [undefined, null, '', '   ', true, false]) {
    assert.equal(intInRange(blank, 25, 1, 100), 25, `intInRange(${JSON.stringify(blank)})`);
  }
  assert.equal(intInRange(0, 25, 1, 100), 1);
  assert.equal(intInRange(150, 25, 1, 100), 100);
});

test('applicantpro parseDetail supports schema.org IRI @type and decodes HTML entities in titles', () => {
  const html = `<script type="application/ld+json">
    {"@context":"https://schema.org","@graph":[{"@type":"https://schema.org/JobPosting","title":"Security &amp; Cloud Engineer","description":"<p>Own cloud security.</p>"}]}
  </script>`;
  const detail = parseApplicantProDetail(html);
  assert.equal(detail.title, 'Security & Cloud Engineer');
  assert.equal(detail.description, 'Own cloud security.');
});
