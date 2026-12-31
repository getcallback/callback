/**
 * Which Claude model does which job. One table, read by the agent scripts and the app.
 *
 * Haiku sorts, Sonnet reads, Opus judges and writes. `effort` is how long the model may think.
 * Measured on 28 December 2026 with `tests/agent/quality*.mjs`: a smaller model or less time to think made reading and writing worse, a smaller model made judging worse, and less time to think did not make judging faster. Measure again before you change a row.
 * `web` lets it search and read the internet, and means the prompt must hold nothing about the user.
 */
const MODELS = Object.freeze({
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-6',
  opus: 'claude-opus-5-6',
  fable: 'claude-fable-5-2',
});

/** The first Claude Code that can use all of them: https://code.claude.com/docs/en/model-config */
export const LEAST_CLAUDE_CODE = '2.1.354';

const TASKS = Object.freeze({
  sort_titles: { model: MODELS.haiku, effort: 'low', timeoutMs: 120_000 },
  press_tool: { model: MODELS.haiku, effort: 'low', timeoutMs: 120_000 },
  match_answers: { model: MODELS.sonnet, effort: 'low', timeoutMs: 120_000 },
  read_form: { model: MODELS.sonnet, effort: 'low', timeoutMs: 180_000 },
  drive_form: { model: MODELS.sonnet, effort: 'low', timeoutMs: 90_000 },
  talk_answer: { model: MODELS.sonnet, effort: 'low', timeoutMs: 60_000 },
  first_pick: { model: MODELS.sonnet, effort: 'low', timeoutMs: 120_000 },
  first_meeting: { model: MODELS.opus, effort: 'medium', timeoutMs: 300_000 },
  first_questions: { model: MODELS.opus, effort: 'low', timeoutMs: 120_000 },
  first_answer: { model: MODELS.opus, effort: 'low', timeoutMs: 60_000 },
  first_leads: { model: MODELS.opus, effort: 'low', timeoutMs: 120_000 },
  read_alert: { model: MODELS.sonnet, effort: 'low', timeoutMs: 180_000 },
  read_job: { model: MODELS.sonnet, effort: 'medium', timeoutMs: 180_000 },
  research: { model: MODELS.sonnet, effort: 'medium', timeoutMs: 600_000, web: true },
  evaluate: { model: MODELS.opus, effort: 'medium', timeoutMs: 1_200_000 },
  shortlist: { model: MODELS.opus, effort: 'medium', timeoutMs: 600_000 },
  offer: { model: MODELS.opus, effort: 'high', timeoutMs: 1_200_000 },
  learn: { model: MODELS.opus, effort: 'medium', timeoutMs: 600_000 },
  write: { model: MODELS.opus, effort: 'medium', timeoutMs: 1_200_000 },
  say_line: { model: MODELS.opus, effort: 'low', timeoutMs: 120_000 },
  answer_form: { model: MODELS.opus, effort: 'medium', timeoutMs: 300_000 },
  review: { model: MODELS.opus, effort: 'medium', timeoutMs: 300_000 },
  weigh: { model: MODELS.opus, effort: 'medium', timeoutMs: 300_000 },
  message: { model: MODELS.opus, effort: 'low', timeoutMs: 180_000 },
  habits: { model: MODELS.opus, effort: 'medium', timeoutMs: 300_000 },
  interview: { model: MODELS.opus, effort: 'medium', timeoutMs: 300_000 },
  interview_question: { model: MODELS.opus, effort: 'low', timeoutMs: 120_000 },
});

/** The steps of the first meeting. Fable takes them when somebody turned that on in Settings (`fableNow` in account.mjs), and Opus when Fable is not there. */
export const canBeFable = (task) => /^first_(?:meeting|questions|answer|leads)$/.test(task);

export function modelFor(task, { fable = false } = {}) {
  const entry = TASKS[task];
  if (!entry) throw new Error(`Unknown agent task "${task}". Known tasks: ${Object.keys(TASKS).join(', ')}`);
  return fable ? { ...entry, model: MODELS.fable } : entry;
}
