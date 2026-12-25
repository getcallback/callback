import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atsBoardUrlOf } from '../engine/lib/board-of-link.mjs';

const cases = [
  ['https://acme.inhire.app/vagas/abc-123', 'https://acme.inhire.app'],
  ['http://acme.inhire.app/vagas/abc-123?utm=x#top', 'https://acme.inhire.app'],
  ['https://acme.intervieweb.it/acme/it/career/jobs/55', 'https://acme.intervieweb.it'],
  ['http://acme.intervieweb.it/', 'https://acme.intervieweb.it'],
];

for (const [url, expected] of cases) {
  test(`atsBoardUrlOf(${url})`, () => assert.equal(atsBoardUrlOf(url), expected));
}
