/** Warning signs from every real interview with one company, shown before they accept. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asciiFold } from '../engine/lib/ascii-fold.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { normalizeCompany } from '../engine/tracker-utils.mjs';
import { askClaude } from './claude.mjs';
import { whoHires } from './companies.mjs';
import { inventedQuote, plainPauses, problems } from './grounding.mjs';
import { listSessions, ROUNDS } from './interview.mjs';
import { loadKit, saveKit, writeWhole } from './kits.mjs';
import { shortCompany } from './letter.mjs';
import { list, shape } from './schema.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'redflags.md');
const KINDS = { scope: 'Scope ambiguity', closure: 'Defensive closure', competency: 'Evaluator competency gap', process: 'Process signals' };
const LEVELS = { none: 'None', caution: '⚠️ Enter with eyes open', warning: '🚩 Reconsider' };

const text = (description) => ({ type: 'string', description });
const SIGNS_SCHEMA = shape({
  signs: list(8, shape({ kind: { enum: Object.keys(KINDS) }, round: { type: 'integer', description: 'The number of the round it happened in' }, what: text('What the interviewer did, in one sentence'), quote: text('The words from that round that show it, copied exactly') })),
  means: text('What these signs could mean for the job, in one or two sentences. Empty when there are none'),
  ask: list(3, text('A question to ask the company before accepting that would settle a sign')),
});

/** One round with a kind of sign is a point, two or more are a pattern and count double. */
export function warningLevel(signs) {
  const score = [...Map.groupBy(signs, (sign) => sign.kind).values()].reduce((sum, same) => sum + (new Set(same.map((sign) => sign.round)).size > 1 ? 2 : 1), 0);
  return score >= 4 ? 'warning' : score >= 2 ? 'caution' : 'none';
}

const nameKey = (company) => normalizeCompany(shortCompany(company ?? ''));
const realRounds = (company, root) => listSessions(root).filter((session) => session.kind === 'real' && session.told && nameKey(session.job?.company) === nameKey(company)).sort((a, b) => a.date.localeCompare(b.date));

/** @returns the signs, or null when they never told me about an interview there. */
export async function lookBack(n, root = getCallbackRoot(), ask = askClaude) {
  const { company } = loadKit(n, root);
  const rounds = realRounds(company, root);
  if (!rounds.length) return null;
  const nameOf = ({ round }) => ROUNDS[round]?.name ?? 'Interview';
  const found = await ask({
    task: 'interview', schema: SIGNS_SCHEMA, system: readFileSync(PROMPT, 'utf8'),
    prompt: `The rounds with ${whoHires(company)}, first to last.\n\n${rounds.map((session, i) => `<round number="${i + 1}" kind="${nameOf(session)}" date="${session.date}">\n${session.told}\n</round>`).join('\n\n')}`,
    check: (data) => problems(...data.signs.map((sign) => (rounds[sign.round - 1] ? inventedQuote([sign.quote], rounds[sign.round - 1].told)?.replace('in the post', `in round ${sign.round}`) : `there is no round ${sign.round}.`))),
  });
  const signs = found.signs.map((sign) => ({ ...sign, what: plainPauses(sign.what), round: `${nameOf(rounds[sign.round - 1])}, ${rounds[sign.round - 1].date}` }));
  const made = { level: warningLevel(found.signs), rounds: rounds.length, signs, means: plainPauses(found.means), ask: found.ask.map(plainPauses), at: new Date().toISOString() };
  saveKit(n, { signs: made }, root);
  writeFile({ company, rounds, made }, root);
  return made;
}

/** The engine reads this file when it weighs another job at the same company. */
function writeFile({ company, rounds, made }, root) {
  const count = (kind) => new Set(made.signs.filter((sign) => sign.kind === kind).map((sign) => sign.round)).size;
  const folder = path.join(root, 'interview-prep');
  writeWhole(path.join(folder, `${asciiFold(company).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-redflags.md`), `# Red-Flag Analysis — ${company}

**Roles covered:** ${[...new Set(rounds.map((session) => session.job.title))].join(', ')}
**Sessions analysed:** ${rounds.length} round(s) — ${rounds[0].date} to ${rounds.at(-1).date}
**Warning level:** ${LEVELS[made.level]}

### Signals detected

| Signal | Sessions | Severity |
|--------|----------|----------|
${Object.entries(KINDS).map(([kind, name]) => `| ${name} | ${count(kind)}/${rounds.length} | ${['none', 'single'][count(kind)] ?? 'pattern'} |`).join('\n')}

### What this means

${made.means || 'No structural red flags detected.'}

### Recommended action

${made.ask.length ? `Before accepting, ask:\n${made.ask.map((question) => `- ${question}`).join('\n')}` : 'No action needed. Proceed.'}

*Analysis based on interviewer behaviour only. Candidate decides.*
`);
}
