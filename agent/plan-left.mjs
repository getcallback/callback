/**
 * Their Claude plan is theirs first. What I begin by myself waits while less than 30% of it is left for the five hours, or for the week when that week still has more than a day to go. What they ask for never waits, and nor does what a company waits for.
 * What they chose is in data/claude-share.json as { keep: false } once they turned it off, and { anyway: "<time>" } while they let me go on for this time. No file means that I keep it for them.
 */
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { clockAt } from '../web/src/lib/applications.mjs';
import { readPlanUsage } from '../web/src/lib/claude-plan-usage.mjs';
import { claudeEnv } from './account.mjs';
import { backAt, PAUSED } from './claude.mjs';
import { readJson, writeWhole } from './kits.mjs';

/** So much of each limit, in percent, is kept for them. `PAUSED` says the number too. */
const KEPT = 30;
const DAY_MS = 86_400_000;
const FIVE_HOURS_MS = 5 * 60 * 60_000;
/** Asking starts Claude Code, so what it said holds this long, also for the next worker. */
const ASK_EVERY_MS = 10 * 60_000;

const chosenFile = (root) => path.join(root, 'data', 'claude-share.json');
const saidFile = (root) => path.join(root, 'data', 'cache', 'plan-left.json');
const chosen = (root) => readJson(chosenFile(root)) ?? {};
/** The switch in Settings. */
export const shareOn = (root = getCallbackRoot()) => chosen(root).keep !== false;
export const setShare = (keep, root = getCallbackRoot()) => writeWhole(chosenFile(root), `${JSON.stringify({ keep })}\n`);
/** Whether my own work looks at what is left at all. */
export const keepsShare = (root = getCallbackRoot(), now = Date.now()) => shareOn(root) && !(Date.parse(chosen(root).anyway) > now);

/**
 * When my own work may go on, or null when nothing keeps it. A limit that names no time to start again is none I could wait for.
 * @param {{ at: string, rows: { label: string, percent: number, resets: string | null }[] | null } | null} said what Claude Code said of the plan, and when
 */
export function pausedUntil(said, now = new Date()) {
  const until = (said?.rows ?? []).flatMap(({ label, percent, resets }) => {
    const [, which] = label.match(/^Current (session|week)(?: \(all models\))?$/i) ?? [];
    const back = which && 100 - percent < KEPT ? backAt(resets?.replace(/\s*\(.*\)$/, '') ?? null, new Date(said.at))?.at.getTime() : null;
    // On the last day of the week what is left would only be lost.
    return back ? [/week/i.test(which) ? back - DAY_MS : back] : [];
  }).filter((at) => at > now);
  return until.length ? new Date(Math.max(...until)) : null;
}

/** Go on for this time: until I would have gone on by myself. */
export function goOnAnyway(root = getCallbackRoot(), now = new Date()) {
  const until = pausedUntil(readJson(saidFile(root)), now) ?? new Date(now.getTime() + FIVE_HOURS_MS);
  writeWhole(chosenFile(root), `${JSON.stringify({ anyway: until.toISOString() })}\n`);
}

/** Work keeps these words, so they never say "tomorrow". It is less than a week away, so the name of the day is enough. */
const whenOn = (until, now) => `${until - now < DAY_MS ? 'at' : `${until.toLocaleDateString('en-GB', { weekday: 'long' })} at`} ${clockAt(until)}`;

let asking = null;
/** Stop here with the reason when what is left is theirs. An account that says nothing of its limits, such as one with a key, keeps nothing back. */
export async function keepShare(root = getCallbackRoot(), { read = readPlanUsage, now = new Date() } = {}) {
  if (!keepsShare(root, now)) return;
  const env = claudeEnv(process.env, root);
  const dir = env.CLAUDE_CONFIG_DIR ?? null;
  const known = readJson(saidFile(root));
  const age = now - Date.parse(known?.at);
  let said = known;
  if (known?.dir !== dir || !(age >= 0 && age < ASK_EVERY_MS)) {
    // Several pieces of work begin at once, and one answer is enough for them.
    said = await (asking ??= read({ candidates: ['claude'], env }).then((limits) => {
      const heard = { at: now.toISOString(), dir, rows: limits?.rows ?? null };
      writeWhole(saidFile(root), JSON.stringify(heard));
      return heard;
    }).finally(() => { asking = null; }));
  }
  const until = pausedUntil(said, now);
  if (!until) return;
  const day = until.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  throw Object.assign(new Error(`${PAUSED} It goes on ${whenOn(until, now)}.`), { paused: true, resets: `${day} at ${clockAt(until)}` });
}
