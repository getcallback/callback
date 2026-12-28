// tests/paste-reply.test.mjs: a pasted email becomes a subject, a sender and a body, and nothing is lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCandidate, parseFileInput } from '../engine/paste-reply.mjs';

test('header lines are read, and the body keeps its lines', () => {
  assert.deepEqual(parseFileInput('Subject: Hi\nFrom: a@b.example\n\nline one\nline two'), { subject: 'Hi', from: 'a@b.example', body: 'line one\nline two' });
  assert.deepEqual(parseFileInput('Subject: Hi\r\nFrom: a@b.example\r\n\r\nline one\r\nline two'), { subject: 'Hi', from: 'a@b.example', body: 'line one\nline two' });
});

test('the head of a mail is read in the language of the program, with every line it has', () => {
  assert.deepEqual(parseFileInput('Von: Mina Vale <mina@lumen.example>\nGesendet: Montag, 28. Dezember 2026 16:02\nAn: ira@example.com\nBetreff: Ihre Bewerbung\n\nHallo'), { subject: 'Ihre Bewerbung', from: 'Mina Vale <mina@lumen.example>', body: 'Hallo' });
  assert.deepEqual(parseFileInput('*From:* mina@lumen.example\n*To:* ira@example.com\n*Subject:* Hi\n\nTo: be clear'), { subject: 'Hi', from: 'mina@lumen.example', body: 'To: be clear' });
});

test('a text without header lines is all body', () => {
  assert.equal(parseFileInput('Date: Thursday at 3 pm\nFrom: home').body, 'Date: Thursday at 3 pm\nFrom: home');
  assert.deepEqual(parseFileInput('just body text'), { subject: '', from: '', body: 'just body text' });
});

test('a reply says nothing about what it means, and every reply has its own id', () => {
  const [one, two] = [normalizeCandidate({ subject: 'S', from: '', body: 'B' }), normalizeCandidate({ subject: 'S', from: '', body: 'B' })];
  assert.deepEqual({ ...one, message_id: null }, { message_id: null, from: '', subject: 'S', body_snippet: 'B', signal: null });
  assert.notEqual(one.message_id, two.message_id);
});
