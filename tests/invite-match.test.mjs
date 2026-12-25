// tests/invite-match.test.mjs: when two spellings name the same company, and whether a program does the interview.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAIInterviewerPlatform, normalizeCompanyName } from '../engine/invite-match.mjs';

for (const [name, key] of [
  ['Acme Corp.', 'acme'],
  ['Acme Technologies Inc.', 'acme'],
  ['Acme (Example Group)', 'acme'],
  ['  ACME   ', 'acme'],
  ['ＡＣＭＥ', 'acme'],
  ['Acme & Co', normalizeCompanyName('Acme and Co')],
  ['アクメ株式会社', 'アクメ'],
  ['アクメ', 'アクメ'],
  ['Яндекс', 'яндекс'],
  ['Київстар', 'київстар'],
  ['삼성전자', '삼성전자'],
  ['شركة النور', 'شركة النور'],
  ['हिन्दी टेक', 'हिन्दी टेक'],
]) {
  test(`the company key of "${name}" is "${key}", and the key of a key is itself`, () => {
    assert.equal(normalizeCompanyName(name), key);
    assert.equal(normalizeCompanyName(key), key);
  });
}

test('different companies keep different keys', () => {
  for (const [one, other] of [
    ['Northwind Solutions Group', 'Northwind Technologies Holdings'],
    ['北京字节跳动', 'アクメ株式会社'],
    ['कंपनी', 'कपनी'],
  ]) assert.notEqual(normalizeCompanyName(one), normalizeCompanyName(other), `${one} and ${other}`);
});

test('a link to an interviewer that is a program is seen', () => {
  for (const text of ['Your interview link: https://meet.alex.com/room/abc123', 'Please join at https://alex.com/i/xyz789']) assert.equal(isAIInterviewerPlatform(text), true, text);
});

test('people, unclear platforms and lookalike links are never called a program', () => {
  for (const text of [
    '',
    'Please confirm your availability for the interview.',
    'We will call you at 416-555-0199 for the screen.',
    'Join: https://us05web.zoom.us/j/9998887777',
    'https://teams.microsoft.com/l/meetup-join/abc',
    'https://meet.google.com/xyz-abcd-efg',
    // A round with people, scheduled through Alex: the call link says who is there.
    'Join via Zoom: https://us05web.zoom.us/j/9998887777 (reminders sent via https://alex.com/i/xyz789)',
    'Join via Microsoft Teams: https://teams.microsoft.com/l/meetup-join/abc (coordinated via https://alex.com/i/xyz789)',
    // Recorded, human and AI interviews share this host, so I do not guess.
    'Join your live HireVue interview: https://app.hirevue.com/interview/abc',
    'Please visit https://notalex.com for details.',
    'Contact support@alex.com with questions.',
    'See https://example.com/alex.com for details.',
    'See https://example.com?next=alex.com for details.',
  ]) assert.equal(isAIInterviewerPlatform(text), false, text);
});
