import assert from 'node:assert/strict';
import test from 'node:test';
import { askForPapers, papersLeftOut } from '../../agent/offer-papers.mjs';

const LETTER = `Dear Tara,

We are pleased to offer you the role of Data Engineer at Fernbank. The breakup of your pay is in Annexure A, and you agree to the policies set out in
Annexure B, which are part of this agreement. Your gratuity follows Schedule II of the Payment of Gratuity Act.

Kavita Rao
Head of People

ANNEXURE A
Basic pay 12,00,000 a year
House rent allowance 6,00,000 a year
Provident fund 1,44,000 a year`;

test('a paper that the offer points to and that did not come with it is named, and one that came, or that is a law, is not', () => {
  assert.deepEqual(papersLeftOut({ text: LETTER }), ['Annexure B']);
  assert.deepEqual(papersLeftOut({ text: 'Sign Annexures A, B and C. See Schedule 1 and the attached annex 2.\n\nEnclosures:\nAnnexure A: Pay\nAnnexure B: Policies\n\nKavita Rao' }), ['Annexure A', 'Annexure B', 'Annexure C', 'Schedule 1', 'Annex 2'], 'a list of what they enclose is not the papers');
  for (const text of ['We schedule a call. You work on schedule 3 days a week.', 'Your appendix is your own.', '', undefined]) assert.deepEqual(papersLeftOut({ text }), []);
  assert.deepEqual(papersLeftOut(null), []);
});

test('it is asked for once: not when the reply asks for it already', () => {
  assert.match(askForPapers({ text: LETTER }).why, /ask for a copy to read before you sign/);
  assert.equal(askForPapers({ text: LETTER }).what, 'Annexure B');
  assert.equal(askForPapers({ text: LETTER, settle: [{ what: 'The policies', why: 'The offer makes Annexure B part of it. Ask for a copy.' }] }), null);
});
