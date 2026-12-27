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

test('a follow-up is for the person who is known, and one from the web is no sure thing', async () => {
  const jose = { name: 'Jose Marin', title: 'Head of Search', role: 'lead', why: 'Leads the team.', quote: 'Jose Marin is Head of Search at Sol' };
  const write = async (more, person) => { let asked; const { to, found } = await writeMessage({ job: { company: 'Sol', title: 'AI Engineer', ...more }, person, purpose: 'follow_up', channel: 'Email', ask: async ({ prompt }) => { asked = prompt.match(/^To: .*$/m)[0]; return { subject: 'x', body: 'Hello,' }; } }); return [asked, to, found]; };
  const people = { found: [jose] };
  assert.deepEqual(await write({ people, replies: [{ from: 'Noor Haddad <noor@sol.example>', kind: 'question', text: 'x' }] }), ['To: Noor Haddad. They wrote to the engineer about this job.', 'Noor Haddad', undefined]);
  assert.deepEqual(await write({ people: { found: [{ ...jose, message: { body: 'Hello', sent: '2026-12-01' } }] } }), ['To: Jose Marin, Head of Search. The engineer has written to them about this job before.', 'Jose Marin', undefined]);
  const [asked, to, found] = await write({ people });
  assert.match(asked, /^To: Jose Marin, Head of Search\. Leads the team\. .*may not know the application or decide on it/);
  assert.deepEqual([to, found], ['Jose Marin', true]);
  assert.deepEqual([await write({}), await write({ people }, false)], Array(2).fill(['To: the hiring team.', null, undefined]), 'nobody is known, or they would rather not');
});

test('an answer to several times leaves one gap for the one they pick, then says it, and asks for others when none works', async () => {
  const times = [{ on: '2027-01-06', at: '15:30', theirs: 'Wednesday 6 January at 16:30 London time' }];
  const about = async (choice, body) => { let said; const made = await writeMessage({ job: { company: 'Sol', title: 'AI Engineer', choice: { times, ...choice } }, purpose: 'reply', channel: 'Email', received: 'Could you do Wednesday 6 January at 4:30 pm?', ask: async ({ prompt, check }) => { said = [prompt, check({ subject: null, note: null, body })]; return { subject: null, body }; } }); return [...said, made]; };
  assert.equal((await about({}, 'Hello,\n\n[the time you pick] works for me.'))[1], null);
  assert.match((await about({}, 'Hello,\n\nWednesday works for me.'))[1], /\[the time you pick\], exactly once/);
  assert.match((await about({}, 'Hello,\n\nYes, I can do [the time you pick], London time.'))[1], /already says whose time/);
  const [prompt, wrong] = await about({ picked: times[0].theirs }, 'Hello,\n\nWednesday 6 January at 16:30 London time works for me.');
  assert.match(prompt, /takes Wednesday 6 January at 16:30 London time\. Say yes/);
  assert.equal(wrong, null);
  assert.match((await about({ none: true }, 'Hello,\n\nNone of these times works for me.'))[1], /Ask for others/);
  assert.equal((await about({ none: true }, 'Hello,\n\nNone of these works for me. Could we do [times that suit you]?'))[2].none, true);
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
