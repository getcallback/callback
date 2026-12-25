// tests/board-of-link-softgarden.test.mjs: a softgarden posting gives
// the tenant's jobs widget, not itself.
//
// engine/providers/softgarden.mjs reads any {tenant}.softgarden.io URL as the
// tenant's /{lang}/widgets/jobs page, which lists every posting, so the posting
// path (/job/<id>/<slug>) must not stay in the board address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atsBoardUrlOf } from '../engine/lib/board-of-link.mjs';
import softgarden, { resolveWidgetUrl } from '../engine/providers/softgarden.mjs';

const WIDGET = 'https://acme-group.softgarden.io/de/widgets/jobs';
// The posting URLs the provider itself records in scan-history.
const POSTINGS = [
  'https://acme-group.softgarden.io/job/111/slug-111?jobDbPVId=9111&l=de',
  'https://acme-group.softgarden.io/job/222/slug-222?jobDbPVId=9222&l=de',
  'https://acme-group.softgarden.io/job/333/slug-333?jobDbPVId=9333&l=de',
];

test('a softgarden posting gives the widget the provider reads', () => {
  for (const posting of POSTINGS) {
    const page = atsBoardUrlOf(posting, 'softgarden');
    assert.equal(page, WIDGET);
    assert.ok(softgarden.detect({ careers_url: page }));
    assert.equal(resolveWidgetUrl({ careers_url: page }), WIDGET);
  }
});

test('a widget URL gives itself', () => {
  assert.equal(atsBoardUrlOf(WIDGET, 'softgarden'), WIDGET);
  assert.equal(atsBoardUrlOf('https://acme.softgarden.io/en/widgets/jobs/', 'softgarden'), 'https://acme.softgarden.io/en/widgets/jobs');
});

test('an http:// posting is upgraded to the https widget', () => {
  assert.equal(atsBoardUrlOf('http://acme-group.softgarden.io/job/111/slug-111', 'softgarden'), WIDGET);
});
