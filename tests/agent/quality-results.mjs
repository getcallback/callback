/**
 * What the checks that are run by hand share: each run keeps its result, and says what is different from the run before it.
 * Results go in `test-results/quality/`, a name git ignores already. To keep one, add it with `git add -f`.
 * The mark of the prompts stays the same when only a schema changed, because schemas are in the code.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeWhole } from '../../agent/kits.mjs';
import { modelFor } from '../../agent/models.mjs';

const CODE = path.join(import.meta.dirname, '..', '..');

const WORDS = { true: 'right', false: 'wrong', null: 'did not finish' };
const said = (one) => (one ? `${WORDS[one.right]}${one.scores.length ? ` (${one.scores.join(' ')})` : ''}` : 'not there');
/** What a case is after an error. Drafts that all failed my checks are a wrong answer, and a call that was cut off is none. */
export const afterError = ({ message }) => (/each draft failed one of my own checks/.test(message) ? false : null);
/** How far apart the scores of one case are. */
export const spread = (scores) => (scores.length > 1 ? Math.round((Math.max(...scores) - Math.min(...scores)) * 10) / 10 : 0);

/** One line for each case that is right or wrong where it was not before, or whose scores spread more or less. */
export const compare = (before, now) => Object.entries(now.cases).flatMap(([name, one]) => {
  const old = before.cases[name];
  // Two scores lie closer together than three, so a case with a failed call is not held against a whole one.
  const wider = old?.scores.length === one.scores.length ? spread(one.scores) - spread(old.scores) : 0;
  if (old?.right === one.right && !wider) return [];
  return `${name}: ${said(old)} before, ${said(one)} now${wider ? `. The scores spread ${wider > 0 ? 'more' : 'less'}` : ''}`;
});

const about = ({ models, prompts, passed, of }) => `${passed} of ${of} right, with ${[...new Set(Object.values(models))].join(' and ')}, prompts ${prompts}`;

/**
 * Call it before the first question, because a prompt can change while a check runs. `tasks`: the names in agent/models.mjs. `prompts`: the files Claude is given.
 * What comes back keeps the result and gives the words to print. A case is `{ right, scores }`, and `right` is null when no answer came.
 * @returns {(cases: Record<string, { right: boolean | null, scores: number[] }>) => string}
 */
export function startResult(check, { tasks, prompts: files }, folder = path.join(CODE, 'test-results', 'quality')) {
  const models = Object.fromEntries(tasks.map((task) => [task, `${modelFor(task).model} (${modelFor(task).effort})`]));
  const prompts = createHash('sha256').update(files.map((file) => readFileSync(path.resolve(CODE, file), 'utf8')).join('\n')).digest('hex').slice(0, 8);
  return (cases) => {
    const all = Object.values(cases);
    if (all.every(({ right }) => right === null)) return 'No answer came back, so I kept no result.';
    const dir = path.join(folder, check);
    const last = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.json')).sort().at(-1) : null;
    const now = { at: new Date().toISOString(), models, prompts, passed: all.filter(({ right }) => right).length, of: all.length, cases };
    const file = path.join(dir, `${now.at.replaceAll(':', '-')}.json`);
    writeWhole(file, JSON.stringify(now, null, 1));
    if (!last) return `Now: ${about(now)}\nThere is no older result to compare with. This one is in ${file}`;
    const before = JSON.parse(readFileSync(path.join(dir, last), 'utf8'));
    const different = compare(before, now);
    return [`Before, on ${new Date(before.at).toLocaleString('en-GB')}: ${about(before)}`, `Now: ${about(now)}`, ...(different.length ? different : ['No case is different.']).map((line) => `  ${line}`), `This result is in ${file}`].join('\n');
  };
}
