import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.CALLBACK_ROOT = mkdtempSync(path.join(tmpdir(), 'message-'));
const { writeMessage } = await import('../../agent/message.mjs');

test('a note asking for news knows what happened, and never has a gap in it', async () => {
  const job = { company: 'Sol', title: 'AI Engineer', interview_on: '2026-01-05', interview: { round_name: 'Technical round', with: ['Mina Rao'] }, hear_by: '2026-01-09' };
  const asked = async (purpose, body) => {
    let said;
    await writeMessage({ job, purpose, channel: 'Email', ask: async ({ prompt, check }) => { said = [prompt, check({ subject: 'Next step', body })]; return { subject: 'Next step', body }; } });
    return said;
  };
  const [prompt, wrong] = await asked('chase', 'Hello,\n\nWhere do things stand after [the interview]?');
  assert.match(prompt, /Their interview: Monday,? 5 January, Technical round, with Mina Rao\.\nThe company said it would write by Friday,? 9 January\./);
  assert.match(wrong, /gap in brackets/);
  assert.equal((await asked('chase', 'Hello,\n\nWhere do things stand after our interview on 5 January?'))[1], null);
  assert.equal((await asked('thank_you', 'Hello Mina,\n\nThank you. I liked [one thing you talked about].'))[1], null, 'only they know what was said in the room');
  Object.assign(job, { review: { on: '2026-01-05', thank_you: ['You promised to send the design note.'] } });
  assert.match((await asked('thank_you', 'Hello Mina,\n\nThank you.'))[0], /The thank-you carries:\n- You promised to send the design note\./);
  assert.doesNotMatch((await asked('chase', 'Hello,'))[0], /thank-you carries/, 'only the thank-you says it');
  assert.equal((await asked('thank_you', 'Hello Mina,\n\nThank you. I can talk on [Tuesday 29 or Thursday 31, and the times].'))[1], null, 'a gap claims nothing');
});

test('an answer knows what the company wrote before, and never a scam', async () => {
  let asked;
  const job = { company: 'Quillstack', title: 'AI Engineer', replies: [{ text: 'Can we talk on Monday?' }, { text: 'The team is six people.' }, { text: 'Pay a fee first.', scam: true }] };
  const write = (purpose) => writeMessage({ job, purpose, channel: 'Email', received: purpose === 'reply' ? 'Can we talk on Monday?' : '', ask: async (given) => { asked = given.prompt; return { subject: 'x', body: 'Hello,' }; } });
  await write('reply');
  assert.match(asked, /<they_wrote_before>\nThe team is six people\.\n<\/they_wrote_before>\n\n<they_wrote>\nCan we talk on Monday\?/);
  assert.doesNotMatch(asked, /fee/);
  await write('follow_up');
  assert.doesNotMatch(asked, /they_wrote_before/);
});

test('a note asking them to decide sooner tells of the offer, and gives away neither who made it nor a day nobody named', async () => {
  const about = async (by, body) => {
    let said;
    const made = await writeMessage({ job: { company: 'Sol', title: 'AI Engineer', applied: '2026-12-10', in_hand: { company: 'Kite Works', by } }, post: 'Pay: ₹40 lakh', purpose: 'sooner', channel: 'Email', ask: async ({ prompt, check }) => { said = [prompt, check({ subject: 'AI Engineer', body })]; return { subject: 'AI Engineer', body }; } });
    return [...said, made.by];
  };
  const [prompt, fine, by] = await about('2026-12-31', 'Hello,\n\nI have an offer from another company and have to answer it by Thursday 31 December. Could we talk before then?');
  assert.deepEqual([fine, by], [null, '2026-12-31']);
  assert.match(prompt, /has an offer from another company and has to answer it by Thursday,? 31 December\./);
  assert.doesNotMatch(prompt, /Kite Works/);
  assert.match((await about('2026-12-31', 'Hello,\n\nI have an offer. Could we talk soon?'))[1], /answer their offer by Thursday,? 31 December/);
  for (const tells of ['Kite Works made me an offer', 'I have an offer of ₹40 lakh']) assert.match((await about('2026-12-31', `Hello,\n\n${tells}, and I answer by 31 December.`))[1], /gives away the other offer/, tells);
  assert.match((await about(null, 'Hello,\n\nI have an offer and must answer by Friday.'))[1], /it names a day, and nobody gave one/);
  assert.equal((await about(null, 'Hello,\n\nI have an offer from another company. When do you expect to decide?'))[1], null);
});

test('a note asking for more time names the day, and never the other company', async () => {
  const job = { company: 'Sol', title: 'AI Engineer', offered: true, answer_by: '2026-12-31' };
  const asked = async (body) => {
    let said;
    await writeMessage({ job, purpose: 'more_time', channel: 'Email', until: '2027-01-08', ask: async ({ prompt, check }) => { said = [prompt, check({ subject: 'Your offer', body })]; return { subject: 'Your offer', body }; } });
    return said;
  };
  const [prompt, fine] = await asked('Hello,\n\nThank you for the offer. Could I answer by Friday 8 January? I want to decide with care.');
  assert.match(prompt, /by Thursday,? 31 December\. They ask for until Friday,? 8 January\./);
  assert.equal(fine, null);
  assert.equal((await asked('Hello,\n\nCould I answer by the 8th of January?'))[1], null);
  assert.match((await asked('Hello,\n\nCould I have a little longer?'))[1], /it has to ask for until Friday,? 8 January/);
  assert.match((await asked('Hello,\n\nCould I answer by 8 January? Another company is still deciding.'))[1], /another company/);
});

test('an answer names the figure they ask this company for, and never a lower one', async () => {
  const reply = async (body, asks) => { let said; await writeMessage({ job: { company: 'Sol', title: 'AI Engineer', asks, evaluation: { pay: { more: '₹60 lakh' } } }, purpose: 'reply', channel: 'Email', received: 'What do you expect? Our budget is ₹48 lakh.', ask: async ({ prompt, check }) => { said = [prompt, check({ subject: null, body })]; return { subject: null, body }; } }); return said; };
  const asks = { words: '₹55 lakh', low: 5_500_000, currency: 'INR' };
  const [prompt, fine] = await reply('Hello,\n\nI expect ₹55 lakh.', asks);
  assert.match(prompt, /They ask this company for ₹55 lakh\./);
  assert.doesNotMatch(prompt, /a gap for them to fill/);
  assert.equal(fine, null);
  assert.match((await reply('Hello,\n\nI expect ₹50 lakh.', asks))[1], /it names ₹50 lakh/);
  assert.match((await reply('Hello,\n\nI expect [your figure].', null))[0], /a gap for them to fill/);
});
