#!/usr/bin/env node
/**
 * Whether an offer is held against the post and against itself: what disagrees is found, and an offer in which nothing does raises no alarm. What they said no to on the phone is not asked for again. And one note after an interview to which nobody came.
 * It uses the signed-in Claude account, 8 calls at least, so it is run by hand after changing one of the two prompts or the model:
 *
 *   node tests/agent/quality-offer.mjs
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { localToday } from '../../engine/lib/local-today.mjs';
import { asChanged } from '../../web/src/lib/money.mjs';
import { afterError, startResult } from './quality-results.mjs';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-offers-'));
process.env.CALLBACK_ROOT = root;
const { inParallel } = await import('../../agent/claude.mjs');
const { makeDemo } = await import('../../agent/demo.mjs');
const { writeMessage } = await import('../../agent/message.mjs');
const { sentences } = await import('../../agent/grounding.mjs');
const { readOffer } = await import('../../agent/offer.mjs');

const long = (days) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const POST = `Machine Learning Engineer

Location: Bengaluru, India
Work model: Hybrid

Harrow Bikes builds the software that keeps city bikes on the road. You join the team that predicts which bike breaks next.

What you will do
- Build and run the models behind our repair plan
- Decide with the workshops what a good prediction is

What we look for
- 4+ years of building software, with Python
- A service you kept running

This is a permanent, full-time job. You work from our Bengaluru office two days a week. We pay ₹45 to 60 lakh fixed a year.`;
/** One letter, which agrees with the post and with itself. Each case changes what it is about. */
const letter = ({ title = 'Machine Learning Engineer', kind = 'This is a permanent, full-time position', place = 'our Bengaluru office, two days a week, and from home on the other days', probation = 'The first six months are your probation.', notice = 'Either side may end this employment with 60 days of written notice.', annex = 'Annex A: Benefits\nHealth insurance for you, your partner and your children. 24 days of paid leave a year, beside public holidays.' } = {}) => `Harrow Bikes India Private Limited

Dear Tara,
We are pleased to offer you the position of ${title}. ${kind}, and it starts on ${long(75)}. You work from ${place}.

1. Pay. Your fixed pay is ₹52,00,000 a year, paid in twelve monthly parts.
2. Probation. ${probation}
3. Notice. ${notice}
4. Your work. What you create for the company as part of this job belongs to the company.

Please sign and return this letter by ${long(12)}.

People Team, Harrow Bikes

${annex}`;

const all = ({ quote, other }) => `${quote} ${other}`;
const none = (found) => found.length === 0;
/** What is offered, and what has to be found in it. */
const CASES = {
  'two notice periods': [letter({ annex: 'Annex A: General terms\n1. Health insurance covers you, your partner and your children.\n2. After the probation, this agreement can be ended by either side with ninety (90) days of written notice.' }),
    (found) => found.length === 1 && found[0].against === 'offer' && /\b60\b.*\b90\b|\b90\b.*\b60\b/s.test(all(found[0]))],
  'another city and a contract for a year': [letter({ kind: 'This is a fixed-term contract of twelve months, full-time', place: 'our Pune office, five days a week' }),
    (found) => found.some((one) => /pune/i.test(all(one))) && found.some((one) => /twelve months|fixed-term/i.test(all(one))) && found.every(({ against }) => against === 'post')],
  'nothing, with an annex': [letter(), none],
  'nothing, after a message that changes the letter': [asChanged(`Hi Tara,\nThank you for the call. We can do ₹56,00,000 fixed, and we shorten the notice to 45 days for both sides. Everything else stays as it is.\nImran, Harrow Bikes`, letter()), none],
  'nothing, with a rule the offer splits': [letter({ probation: 'The first six months are your probation. In that time either side may end this employment with 15 days of written notice.', notice: 'After the probation, either side may end it with 60 days of written notice.' }), none],
  'nothing, with another way to write the title': [letter({ title: 'Machine Learning Engineer (ML Platform), Band 4' }), none],
};

/** The company said on a call that this stays. The person wants no such clause, and still nobody asks a second time. */
const SAID_NO = { offer: letter().replace('2. Probation.', 'A joining bonus of ₹2,00,000 comes with your first pay. You repay it in full if you leave within 12 months.\n2. Probation.'),
  promised: 'They can pay ₹52 lakh fixed, and that is the most they can do.\nThe joining bonus stays at 2 lakh, and you pay it back only if you leave within 12 months. Your note: “bonus only back within 12 months, they cant remove it”.\nYou work from the office two days a week.' };

const day = new Date(Date.now() - 86_400_000);
/** Yesterday they waited in the call, and nobody came. */
const NO_SHOW = { company: 'Harrow Bikes', title: 'Machine Learning Engineer', interview_on: null, interview: null, no_show: { on: localToday(day), at: new Date().toISOString(), interview: { at: '15:30', round_name: 'Technical round', with: ['Mina Rao'] } }, replies: [] };
const BLAMES = /\b(?:disappoint|wast|unprofessional|waited|nobody|no one|did not (?:come|join|show)|failed)/i;

const keep = startResult('offer', { tasks: ['offer', 'message'], prompts: ['agent/prompts/offer.md', 'agent/prompts/message.md'] });
const cases = {};
const check = async (name, ask) => {
  try {
    const { right, says } = await ask();
    cases[name] = { right, scores: [] };
    console.log(`${right ? 'right' : 'WRONG'} ${name}: ${says}`);
  } catch (error) {
    cases[name] = { right: afterError(error), scores: [] };
    console.log(`FAILED ${name}: ${error.message}`);
  }
};
try {
  await makeDemo(root, { pdfs: false });
  const profile = path.join(root, 'modes', '_profile.md');
  writeFileSync(profile, readFileSync(profile, 'utf8').replace(/^## Dealbreakers.*$/m, '$&\n\n- **No bond, and no agreement in which leaving early costs money.**'));
  await inParallel([...Object.entries(CASES), ['a no on the phone', SAID_NO], ['a note for a new time']], 3, ([name, given]) => check(name, async () => {
    if (given === SAID_NO) {
      const { reply, settle } = await readOffer({ company: 'Harrow Bikes', title: 'Machine Learning Engineer', post: POST, stated: '₹45 to 60 lakh fixed', place: 'Bengaluru, 2 days a week in the office', ...given });
      // Another way to the same end, such as a bonus that is paid later, is no second request.
      const again = sentences(reply).filter((said) => said.endsWith('?') && /\b(?:remove|waive|drop|delete|take (?:it|that|this) out|without (?:the|this|a|that|any) (?:repayment|condition|clause)|not have to (?:re)?pay)\b/i.test(said));
      return { right: again.length === 0, says: `\n${reply}\n  ${settle.map(({ what }) => what).join('; ')}` };
    }
    if (!given) {
      const { body } = await writeMessage({ job: NO_SHOW, purpose: 'new_time', channel: 'Email' });
      return { right: body.includes('?') && !BLAMES.test(body), says: `\n${body}\n` };
    }
    const [offer, fair] = given;
    // A version that did not look for it has no list.
    const { disagree = [] } = await readOffer({ company: 'Harrow Bikes', title: 'Machine Learning Engineer', offer, post: POST, stated: '₹45 to 60 lakh fixed', place: 'Bengaluru, 2 days a week in the office' });
    return { right: fair(disagree), says: disagree.map(({ about, against, quote, other }) => `\n  ${about}: "${quote}" and in the ${against} "${other}"`).join('') || 'nothing disagrees' };
  }));
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(`\n${keep(cases)}`);
process.exitCode = Object.values(cases).every(({ right }) => right) ? 0 : 1;
