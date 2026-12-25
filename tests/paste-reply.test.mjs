// tests/paste-reply.test.mjs: a pasted email becomes a subject, a sender and a body, and nothing is lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { normalizeCandidate, parseFileInput } from '../engine/paste-reply.mjs';
import { ROOT } from './helpers.mjs';

test('header lines are read, and the body keeps its lines', () => {
  assert.deepEqual(parseFileInput('Subject: Hi\nFrom: a@b.example\n\nline one\nline two'), { subject: 'Hi', from: 'a@b.example', body: 'line one\nline two' });
  assert.deepEqual(parseFileInput('Subject: Hi\r\nFrom: a@b.example\r\n\r\nline one\r\nline two'), { subject: 'Hi', from: 'a@b.example', body: 'line one\nline two' });
});

test('a text without header lines is all body', () => {
  assert.deepEqual(parseFileInput('just body text'), { subject: '', from: '', body: 'just body text' });
});

test('a reply says nothing about what it means, and every reply has its own id', () => {
  const [one, two] = [normalizeCandidate({ subject: 'S', from: '', body: 'B' }), normalizeCandidate({ subject: 'S', from: '', body: 'B' })];
  assert.deepEqual({ ...one, message_id: null }, { message_id: null, from: '', subject: 'S', body_snippet: 'B', signal: null });
  assert.notEqual(one.message_id, two.message_id);
});

test('typed in a terminal: a subject, a sender, then the body until the end', () => {
  const script = `import { collectInteractive } from ${JSON.stringify(pathToFileURL(join(ROOT, 'engine/paste-reply.mjs')).href)};\nconsole.error(JSON.stringify(await collectInteractive()));`;
  const { stderr } = spawnSync(process.execPath, ['--input-type=module', '--eval', script], { input: 'Interview invite from Acme\nrecruiter@acme.example\nWe would like to schedule a call.\nPlease pick a time.\n', encoding: 'utf8', timeout: 30_000 });
  assert.deepEqual(JSON.parse(stderr), { subject: 'Interview invite from Acme', from: 'recruiter@acme.example', body: 'We would like to schedule a call.\nPlease pick a time.' });
});
