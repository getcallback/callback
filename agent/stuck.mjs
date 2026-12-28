/** At which step applications stop, counted from the furthest one each has reached. Counting only: no model is asked, and few cases say nothing. */
import path from 'node:path';
import { loadTrackerRows } from '../engine/company-history.mjs';
import { resolveAppliedDate, statusLogAppliedDates } from '../engine/followup-cadence.mjs';
import { funnelStageRank, parseStatusLogStages } from '../engine/funnel-stages.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { beforeTalk } from './applications.mjs';
import { listSessions } from './interview.mjs';
import { loadKit, NO_ANSWER, readText, seeKit } from './kits.mjs';
import { STAGES, stageReached } from './outcome.mjs';
import { mayHaveLeft } from './person.mjs';
import { daysFrom } from './timeline.mjs';
import { unnamed } from '../web/src/lib/applications.mjs';
import { statusName } from '../web/src/lib/statuses.mjs';
import { longDate } from '../web/src/lib/you/start.mjs';

/** How far one got: sent, a first call or their test, the later rounds, an offer. */
const [SENT, CALL, ROUNDS, OFFER] = [0, 1, 2, 3];
/** Each step with how many must have come to it before I say anything, and the share getting past it at which I say so. For applications that is an ordinary share, so it is no verdict on them. Above that share it can be luck, and I do not know what is usual for them. */
const STEPS = [{ from: SENT, least: 20, low: 0.05 }, { from: CALL, least: 8, low: 0.2 }, { from: ROUNDS, least: 8, low: 0.2 }];
/** An application that heard nothing for this long is not going to. */
export const QUIET_DAYS = 30;

/**
 * @param {{ reached: number, over: boolean, unsure?: boolean }[]} applications `over`: nothing more will come of it. `unsure`: I do not know how far past the first call it went.
 * @returns {{ sent: number, steps: { came: number, passed: number }[], at: 'sent' | 'call' | 'rounds' | null, early: number | null } | null} `at`: the step where most stop. `early`: with too few to say, how many answers I wait for
 */
export function whereItStops(applications) {
  if (!applications.length) return null;
  const steps = STEPS.map(({ from }) => {
    const came = applications.filter((a) => a.reached > from || (a.reached === from && a.over && !a.unsure));
    return { came: came.length, passed: came.filter((a) => a.reached > from).length };
  });
  const enough = ({ came }, i) => came >= STEPS[i].least;
  const at = steps.findIndex((step, i) => enough(step, i) && step.passed / step.came <= STEPS[i].low);
  return { sent: applications.length, steps, at: at < 0 ? null : ['sent', 'call', 'rounds'][at], early: steps.some(enough) ? null : STEPS[0].least };
}

/** Every application that went out, with how far it got: what the tracker says now, what it said before, and what was kept with it. */
export function howFar(root, today = localToday()) {
  const log = readText(path.join(root, 'data', 'status-log.tsv'));
  const [before, sentOn] = [Map.groupBy(parseStatusLogStages(log), ({ num }) => num), statusLogAppliedDates(log)];
  const sessions = listSessions(root);
  return loadTrackerRows(root).rows.flatMap((row) => {
    const report = row.report?.match(/\[(\d+)\]/)?.[1];
    const kit = report ? seeKit(report, root) : null;
    if (kit?.keeps) return []; // nobody applies where they work already
    // A no is an answer, and not a step further.
    const rank = Math.max(...[row.status, ...(before.get(Number(row.num)) ?? []).flatMap(({ from, to }) => [from, to])].filter((status) => !/^(rejected|skip)$/i.test(status)).map(funnelStageRank), 0);
    const no = /^rejected$/i.test(row.status);
    if (/^skip$/i.test(row.status) || !(rank || no || kit?.outcome)) return [];
    const stage = STAGES.indexOf(kit?.outcome?.stage ?? stageReached(kit, sessions));
    const kept = kit?.offer ? OFFER : stage > 2 ? ROUNDS : stage > 0 ? CALL : SENT;
    const reached = Math.max(kept, rank >= funnelStageRank('Offer') ? OFFER : rank > funnelStageRank('Applied') ? CALL : SENT);
    // The row has the day I studied it, and they may have sent it weeks later.
    const quiet = /^applied$/i.test(row.status) && daysFrom(resolveAppliedDate(row, sentOn.get(Number(row.num))).appliedDate, today) > QUIET_DAYS;
    return [{ n: report ? String(Number(report)) : null, reached, over: no || quiet || kit?.outcome?.reason === NO_ANSWER, unsure: reached === CALL && !kit?.outcome?.stage }];
  });
}

/** Their newest applications that have run their course, when almost none of them led to a call: just as many as it takes to say so. Null when that is not so. `after`: only what was sent after that day. */
export function silentStretch(applications, root, after = '') {
  const far = new Map(howFar(root).map((entry) => [entry.n, entry]));
  const sent = applications.map((a) => ({ ...a, ...far.get(a.n) })).filter((a) => a.applied > after && (a.reached > SENT || a.over)).sort((a, b) => b.applied.localeCompare(a.applied)).slice(0, STEPS[0].least);
  return whereItStops(sent)?.at === 'sent' ? sent : null;
}

/** The day each application went out, by its row in the tracker. Null when I only have the day I studied it. */
export function daysSent(root) {
  const sentOn = statusLogAppliedDates(readText(path.join(root, 'data', 'status-log.tsv')));
  return new Map(loadTrackerRows(root).rows.map((row) => {
    const { appliedDate, appDateSource } = resolveAppliedDate(row, sentOn.get(Number(row.num)));
    return [String(row.num), appDateSource === 'evaluation-date-fallback' ? null : appliedDate];
  }));
}

/** One cell of a table they paste somewhere else. Words from a post must not start a formula there. */
const cell = (text) => String(text ?? '').replace(/\s+/g, ' ').replace(/^[\s=+@-]+/, '');

/**
 * What they sent, oldest first, as a table for an unemployment office. Null for somebody who is not out of work.
 * It goes to an authority, so a day I only guess leaves the row out, and `undated` counts those. My score, their notes and pay are never in it.
 */
export function sentList(applications, root) {
  if (!mayHaveLeft(root)) return null;
  const days = daysSent(root);
  const sent = applications.filter(({ status, keeps }) => !keeps && !/^(evaluated|skip)$/i.test(status)).map((a) => ({ ...a, day: days.get(a.row) }));
  const known = sent.filter(({ day }) => day).sort((a, b) => a.day.localeCompare(b.day));
  const talks = ({ n }) => {
    const { met, replies = [], ...kit } = loadKit(n, root) ?? {};
    const no = replies.find(({ kind, kept }) => kind === 'rejection' && kept);
    return [met?.on, kit.interview_on && !(no && beforeTalk(kit, no.at)) && kit.interview_on].filter(Boolean).map(longDate).join(', ');
  };
  const rows = known.map((a) => [longDate(a.day), unnamed(a.company), a.title, a.url, talks(a), a.no_answer ? 'No answer' : statusName(a.status)]);
  return { count: known.length, undated: sent.filter((a) => !known.includes(a) && !/^discarded$/i.test(a.status)).length, text: [['Applied on', 'Company', 'Job', 'Address', 'Interview', 'Where it stands'], ...rows].map((row) => row.map(cell).join('\t')).join('\n') };
}
