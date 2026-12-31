import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadApplications } from '../../agent/applications.mjs';
import { offerFigures } from '../../agent/ctc.mjs';
import { saveKit } from '../../agent/kits.mjs';
import { weighDue, weighed, weighOffers } from '../../agent/weigh.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'callback-weigh-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
for (const folder of ['config', 'data', 'modes']) mkdirSync(path.join(root, folder));
writeFileSync(path.join(root, 'config', 'profile.yml'), 'cover_letter: { notice_period_days: 60 }\n');
writeFileSync(path.join(root, 'modes', '_profile.md'), '## Work They Want Less Of\n\nDashboards.\n\n## What They Would Trade\n\nA smaller title for better work.\n\n## Your Location Policy\n\n- Remote work comes before pay.\n\n## Your Negotiation Scripts\n\n- Say 55 first.\n');

const held = (n, company, fixed, place) => {
  const offer = { text: 'x', reply: 'x', pay: { currency: 'INR', fixed, notes: '' }, clauses: [{ about: 'Place of work', says: place, quote: 'x' }], promised: [], settle: [{ what: `Weeks on call at ${company}`, why: 'The offer names no pay for them.' }] };
  saveKit(n, { company, title: 'Engineer', offer }, root);
  return { n, company, title: 'Engineer', status: 'Offer', stage: 'offer', answer_by: '2999-12-28', score: 4.2, offer: { figures: offerFigures(offer), not_written: [] } };
};
const made = { take: 'Fern', close: true, rests_on: ['Remote work comes before pay'], why: 'You put remote work before pay, and Fern is remote. You give up ₹60 lakh fixed at Kite.', change: 'If Kite puts remote work in writing, I would look again.' };

test('offers are weighed once against what they want, and again only when an offer or a wish changes', async () => {
  const offers = [held('1', 'Kite', 6_000_000, 'In the office.'), held('2', 'Fern', 5_200_000, 'Remote from anywhere in India.')];
  assert.equal(weighed([offers[0]], root), null, 'one offer has nothing beside it');
  assert.equal(weighed([...offers, { n: '3', status: 'Hired' }], root), null, 'they have chosen');
  assert.deepEqual(weighed(offers, root), { said: null });
  let asked;
  await weighOffers(offers, { root, ask: async (request) => { asked = request; return made; } });
  assert.match(asked.prompt, /Dashboards[\s\S]+A smaller title[\s\S]+Remote work comes before pay[\s\S]+<offer name="Kite">[\s\S]+₹60 lakh[\s\S]+<offer name="Fern">[\s\S]+Remote from anywhere/);
  assert.match(asked.prompt, /Still to settle: Weeks on call at Kite\. The offer names no pay for them\./, 'what my reading found reaches the advice');
  assert.deepEqual(asked.schema.properties.take.enum, ['Kite', 'Fern']);
  assert.equal(asked.check(made), null);
  assert.match(asked.check({ ...made, why: 'Kite pays ₹8 lakh more.' }), /8/, 'no sums of its own');
  assert.match(asked.check({ ...made, change: 'Ask Kite for its yes before 28 December.' }), /"28 December" is a day/, 'it can be the day before they gave more time');
  assert.match(asked.check({ ...made, rests_on: ['Wants a big team'] }), /not in what they want/);
  assert.match(asked.check({ ...made, why: 'Fern is safe to sign.' }), /must never appear/);

  const { said } = weighed(offers, root);
  assert.deepEqual([said.n, said.company, said.close, 'key' in said], ['2', 'Fern', true, false]);
  assert.equal(weighed([held('1', 'Kite', 6_500_000, 'In the office.'), offers[1]], root).said, null, 'an offer has changed');
});

test('whether they can make the first day is weighed, and counting it from another day changes nothing', async () => {
  const [kite, fern] = [held('1', 'Kite', 6_000_000, 'In the office.'), held('2', 'Fern', 5_200_000, 'Remote from anywhere in India.')];
  const starts = (last_day) => [{ ...kite, offer: { ...kite.offer, figures: { ...kite.offer.figures, start_on: '2027-02-01', leaving: { mine: 60, last_day, resign_by: null, short_by: 30 } } } }, { ...fern, keeps: true }];
  let asked;
  await weighOffers(starts('2027-03-03'), { root, ask: async (request) => { asked = request; return made; } });
  assert.match(asked.prompt, /Your first day: 2027-02-01\. Their notice where they work now is not over by then\.[\s\S]+They work here now, and this is what it offers so that they stay\./);
  assert.doesNotMatch(asked.prompt, /resign today|March/);
  assert.equal(weighed(starts('2027-03-04'), root).said.company, 'Fern', 'the next day I still say it');
  assert.match(asked.check({ ...made, why: 'Most people who stay leave within a year.' }), /must never appear/);
});

test('one more offer is weighed with the others by itself, however it came to be one', async () => {
  held('1', 'Kite', 6_100_000, 'In the office.');
  held('2', 'Fern', 5_200_000, 'Remote from anywhere in India.');
  const track = (second) => writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n${[['Kite', 'Offer'], ['Fern', second]].map(([company, status], i) => `| ${i + 1} | 2026-12-01 | ${company} | Engineer | 4.2/5 | ${status} |  | [00${i + 1}](reports/00${i + 1}.md) |  |  |`).join('\n')}\n`);
  track('Applied');
  assert.equal(weighDue(loadApplications(root), root), null, 'the other one is not an offer yet');
  track('Offer');
  assert.match(weighDue(loadApplications(root), root), /^[\da-f]{16}$/);
  await weighOffers(loadApplications(root), { root, ask: async () => made });
  assert.equal(weighDue(loadApplications(root), root), null, 'what I said still holds');
});
