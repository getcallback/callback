// A page, a board and an email are written by strangers. A long row of one character in them must not hold up what reads it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { attrsOf } from '../engine/providers/_html-attrs.mjs';
import { inviteEvidence, parseProposedTime } from '../engine/lib/invite-evidence.mjs';
import { classifyLiveness } from '../engine/liveness-core.mjs';
import { parseAmount } from '../engine/providers/_salary-text.mjs';
import { parsePageTitle } from '../engine/archive-posting.mjs';
import { cpuMs } from './helpers/cpu-ms.mjs';

const ON = new Date('2026-10-01T09:00:00Z');
for (const [reads, row, read] of [
  ['whether a page is closed', '1', (text) => classifyLiveness({ status: 200, bodyText: text })],
  ['the title of a page', '\u00a0', (text) => parsePageTitle(`Search${text}Engineer`)],
  ['the pay on a board', '\n', (text) => parseAmount(`60000${text}EUR`)],
  ['the parts of a tag', 'a-', (text) => attrsOf(`<link ${text}>`)],
  ['the time in an email', 'a', (text) => parseProposedTime(text, ON)],
  ['the months in an email', 'jan', (text) => parseProposedTime(text, ON)],
  ['who sent an email', ' ', (text) => inviteEvidence({ from: `Imran${text}Shah` })],
]) test(`${reads} is read at once`, () => {
  const text = row.repeat(60_000 / row.length);
  const began = cpuMs();
  read(text);
  assert.ok(cpuMs() - began < 500, `${Math.round(cpuMs() - began)} ms`);
});

test('and what stood in them is still read', () => {
  assert.deepEqual(parsePageTitle('Search\u00a0 Engineer |  Fernbank'), { company: 'Fernbank', role: 'Search Engineer' });
  assert.equal(parseAmount('60.000 EUR\nbrutto / Jahr')?.mid, 60_000);
  assert.deepEqual(attrsOf('<link rel="self" data-x=\'1\' href="https://a.example/1">'), { rel: 'self', 'data-x': '1', href: 'https://a.example/1' });
  for (const said of ['Tuesday 13/10/2026 at 10:00', 'on 13 October at 10:00', 'September 30 at 3 pm', '13 октября 2026 10:00']) assert.ok(parseProposedTime(said, ON), said);
});
