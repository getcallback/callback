/** Which of their offers I would take, from what they told me they want and what the offers say. Kept until either changes. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { FIRST_DAY, offerRows } from '../web/src/lib/offers.mjs';
import { loadApplications, openOffers } from './applications.mjs';
import { askClaude } from './claude.mjs';
import { bannedPhrase, inventedNumber, inventedPay, plainPauses, problems, sentences, standsIn } from './grounding.mjs';
import { loadKit, readJson, writeWhole } from './kits.mjs';
import { houseRules, noticeWords, profileSections, readProfile } from './person.mjs';
import { list, shape } from './schema.mjs';
import { addWork } from './work.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'weigh.md');
const FILE = path.join('data', 'offers-weighed.json');
const WANTS = ['Your Target Roles', 'Your Natural Level & Company-Stage Calibration', 'Your Exit Narrative', 'Your Comp Targets', 'Dealbreakers (hard no)', 'Your Location Policy'];
const NOT_MINE_TO_SAY = ['most people', 'safe to sign', 'risky', 'red flag', 'enforceable', 'you must', 'you should sign', 'no-brainer', 'market rate'];
/** A letter keeps the last day it had, also after they gave a later one, so a day in my words can be an old one. The table has the days as they stand. */
const A_DAY = /\b\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}\b|\b\d{4}-\d\d-\d\d\b/i;
const text = { type: 'string' };

/** The first day an offer names, and whether their notice is over by then. Without a notice I know, only the day. */
const startOf = ({ start_on: on, leaving }) => on && `${FIRST_DAY}: ${on}.${leaving ? ` Their notice where they work now ${leaving.short_by ? 'is not over by then' : 'can be over before it'}.` : ''}`;

/** What the table shows of each offer, what else it says, and what I made of the job. The days are dates here, because "in 3 days" and "if you resign today" are another text tomorrow. */
function toWeigh(applications, root) {
  const offers = openOffers(applications).filter((entry) => entry.offer);
  if (offers.length < 2 || applications.some(({ status }) => /^hired$/i.test(status))) return null;
  const rows = offerRows(offers).filter(({ name }) => name !== 'Answer by' && name !== FIRST_DAY);
  const told = offers.map((entry, i) => {
    const { offer, evaluation, signs } = loadKit(entry.n, root) ?? {};
    const name = offers.some((other) => other !== entry && other.company === entry.company) ? `${entry.company}, ${entry.title}` : entry.company;
    return { name, n: entry.n, company: entry.company, says: [
      `The job: ${entry.title}`, ...rows.map((row) => `${row.name}: ${[row.cells[i].main, ...row.cells[i].notes].join('. ')}`), entry.answer_by && `Answer by: ${entry.answer_by}`,
      entry.keeps ? 'They work here now, and this is what it offers so that they stay.' : startOf(entry.offer.figures),
      ...(offer?.clauses ?? []).map(({ about, says }) => `${about}: ${says}`), ...(offer?.promised ?? []).filter(({ state }) => state !== 'in the offer').map(({ promise, note }) => `Promised and not settled: ${promise}. ${note}`),
      ...(offer?.disagree ?? []).map(({ about, says }) => `Still to settle: ${about}. ${says}`), ...[...(entry.offer.points ?? []), ...(offer?.settle ?? [])].map(({ what, why }) => `Still to settle: ${what}. ${why}`),
      signs?.signs.length && `What happened in their interviews there: ${signs.signs.map(({ what }) => what).join(' ')}`,
      evaluation?.verdict && `What I made of the job before: ${evaluation.verdict}`,
    ].filter(Boolean).join('\n') };
  });
  const wants = [profileSections(WANTS, root), houseRules(root), noticeWords(readProfile(root))].filter(Boolean).join('\n\n');
  return { told, wants, key: createHash('sha256').update(JSON.stringify([told, wants])).digest('hex').slice(0, 16) };
}

/** What the page shows: `said`, or null when I have not weighed these offers as they are now. Null when there is nothing to weigh. */
export function weighed(applications, root = getCallbackRoot()) {
  const now = toWeigh(applications, root);
  const { key, ...said } = (now && readJson(path.join(root, FILE))) ?? {};
  return now && { said: key === now.key ? said : null };
}

/** An offer came or went, so I weigh the ones they have now by myself. Null when what I said still holds, or there is nothing to weigh. */
export function weighAgain(root = getCallbackRoot()) {
  return weighed(loadApplications(root), root)?.said === null ? addWork({ kind: 'weigh', subject: 'offers', label: 'Your offers beside each other', input: { auto: true } }, root) : null;
}

function checkWeighed({ rests_on, why, change }, { told, wants }) {
  const given = [wants, ...told.map(({ says }) => says)].join('\n');
  const stray = rests_on.find((words) => !standsIn(words, wants));
  const fields = { '`why`': why, '`change`': change };
  const [day] = `${why}\n${change}`.match(A_DAY) ?? [];
  return problems(
    day && `"${day}" is a day. Name none: the table above your words has them.`,
    stray && `"${stray}" in \`rests_on\` is not in what they want. Copy their words exactly.`,
    inventedNumber(fields, given), inventedPay(fields, given), bannedPhrase(`${why}\n${change}`, NOT_MINE_TO_SAY),
    sentences(why).length > 4 && '`why` is too long. Say it in two or three sentences.', sentences(change).length > 3 && '`change` is too long. Say it in one or two sentences.',
  );
}

/** One call, however many offers there are. */
export async function weighOffers(applications, { root = getCallbackRoot(), ask = askClaude } = {}) {
  const now = toWeigh(applications, root);
  if (!now) return null;
  const made = await ask({
    task: 'weigh', system: readFileSync(PROMPT, 'utf8'),
    schema: shape({ take: { enum: now.told.map(({ name }) => name) }, close: { type: 'boolean' }, rests_on: list(3, text, 1), why: text, change: text }),
    prompt: `<what_they_want for="you and them only">\n${now.wants}\n</what_they_want>\n\n${now.told.map(({ name, says }) => `<offer name=${JSON.stringify(name)}>\n${says}\n</offer>`).join('\n\n')}`,
    check: (data) => checkWeighed(data, now),
  });
  const { n, company } = now.told.find(({ name }) => name === made.take);
  const said = { n, company, close: made.close, why: plainPauses(made.why), change: plainPauses(made.change), at: new Date().toISOString() };
  writeWhole(path.join(root, FILE), JSON.stringify({ key: now.key, ...said }, null, 1));
  return said;
}
