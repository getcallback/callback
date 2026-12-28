/**
 * The one short exercise for a day without an interview. What went badly comes back after some days, and in between comes a round of a job they
 * applied to that they have not practised. Plain data in and out: agent/interview.mjs reads the files.
 */
import { localToday } from '../engine/lib/local-today.mjs';
import { flat, nameIn } from './grounding.mjs';
import { startWith } from './rounds.mjs';
import { daysFrom, plus } from './timeline.mjs';

/** The days before a weak spot comes back: after it went badly, then after each time in a row it went well. After the last of them it is over. */
const WAITS = [3, 7, 14];
export const RULE = `What went badly comes back after ${WAITS[0]} days, later each time it goes well, and not at all after ${WAITS.length} good times.`;
/** A round they practised this many days ago or less is no exercise for today. */
const FRESH_FOR = 7;
/** The jobs they applied to last are the likeliest to call. */
const JOBS = 3;

const wordsOf = (question) => new Set(flat(question).match(/[a-z0-9]{3,}/g) ?? []);
/** The same thing in other words. With `Math.max` for `measure`, a short question inside a longer one is not the same. */
export function sameQuestion(a, b, measure = Math.min) {
  const [one, two] = [wordsOf(a), wordsOf(b)];
  const shared = [...one].filter((word) => two.has(word)).length;
  return shared / Math.max(1, measure(one.size, two.size)) > 0.8;
}

const dayOf = (session) => (session.kind === 'real' ? session.date : localToday(new Date(session.ended)));
/** What one session showed to be weak, most useful to work on first. A gap at one company is asked by the next, unless it is about that company. Work they have never done is no exercise. */
const foundIn = ({ kind, job, debrief }) => (kind === 'real'
  ? debrief.questions.filter((q) => q.went === 'gap' && !nameIn(job.company).test(q.question)).map((q) => ({ what: q.question, undone: Boolean(q.build) }))
  : debrief.work_on.map((w) => ({ what: w.what, undone: w.kind === 'never_done' })));

/**
 * Every weak spot that is still open, the one that has waited longest first. `day`: when it last came up, and `well`: how often in a row it has gone well since.
 * Any practice can test one and say that it went well (`handled`). An exercise is about one spot, so there it went badly when nothing says otherwise.
 * @param {object[]} sessions newest first
 * @returns {{ what: string, undone: boolean, day: string, well: number, due: string, at: { round: string | null, real: boolean, job: object | null } }[]}
 */
export function weakSpots(sessions) {
  const spots = [];
  const since = (what, day, well) => {
    const spot = spots.find((one) => sameQuestion(one.what, what));
    if (spot) Object.assign(spot, { day, well: well(spot) });
    return spot;
  };
  for (const session of sessions.filter((s) => s.debrief && (s.kind === 'real' || s.ended)).sort((a, b) => dayOf(a).localeCompare(dayOf(b)))) {
    const [day, { handled = [], move_on }] = [dayOf(session), session.debrief];
    const good = new Set([...handled, ...(session.spot && move_on === 'yes' ? [session.spot] : [])]);
    for (const what of good) since(what, day, (spot) => spot.well + Number(spot.day !== day)); // twice on one day is once
    if (session.spot) {
      if (!good.has(session.spot)) since(session.spot, day, () => 0);
      continue;
    }
    for (const { what, undone } of foundIn(session)) {
      if (!since(what, day, () => 0)) spots.push({ what, undone, day, well: 0, at: { round: session.round, real: session.kind === 'real', job: session.job } });
    }
  }
  return spots.filter(({ well }) => well < WAITS.length).map((spot) => ({ ...spot, due: plus(spot.day, WAITS[spot.well]) })).sort((a, b) => a.due.localeCompare(b.due));
}

/** The weak spots an interviewer can test in this practice, those of the same round first. What a real interview showed is told in its own words. */
export const toTest = (sessions, round) => weakSpots(sessions).filter(({ at }) => !at.real).sort((a, b) => Number(b.at.round === round) - Number(a.at.round === round)).slice(0, 6).map(({ what }) => what);

/**
 * Today's exercise, or null. One a day, and none while an interview or an offer is ahead (the caller knows). One day something that went badly, the next day something new.
 * @param {{ sessions: object[], jobs: { n: string }[], open: (n: string) => boolean, roundsOf: (n: string) => { likely: { id: string }[], held: string[] }, day?: string }} input
 * `sessions` newest first with their `score`, `jobs` the ones they applied to, the likeliest to call first, `open`: that job can still call them
 * @returns {{ id?: string, spot: object | null, round: string, n: string | null, why?: string } | null} `id`: one they stopped partway
 */
export function pickExercise({ sessions, jobs, open, roundsOf, day = localToday() }) {
  const mine = sessions.filter((s) => s.kind === 'practice');
  const over = mine.filter((s) => s.ended);
  if (over.some((s) => dayOf(s) === day)) return null;
  const half = mine.find((s) => s.short && !s.ended && s.turns.length && daysFrom(localToday(new Date(s.at)), day) <= FRESH_FOR);
  if (half) return { id: half.id, spot: half.spot ? { what: half.spot } : null, round: half.round, n: half.job?.n ?? null };

  const due = weakSpots(sessions).filter((spot) => !spot.undone && spot.due <= day).sort((a, b) => Number(b.at.real) - Number(a.at.real))
    .map((spot) => ({ spot, round: spot.at.round ?? 'full', n: [spot.at.job?.n, jobs[0]?.n].find((n) => n && open(n)) ?? null })).find(({ round, n }) => round !== 'full' || n);
  const practised = over.filter((s) => s.score !== null).map((s) => ({ round: s.round, score: s.score, day: dayOf(s) })).reverse();
  const recent = new Set(practised.filter((one) => daysFrom(one.day, day) <= FRESH_FOR).map(({ round }) => round));
  let next = null;
  const choose = () => {
    for (const { n } of jobs.slice(0, JOBS)) {
      const { likely, held } = roundsOf(n);
      const left = [...(held.length || likely.some(({ id }) => id === 'recruiter') ? [] : [{ id: 'recruiter' }]), ...likely].filter(({ id }) => id !== 'pay' && !recent.has(id));
      if (!left.length) continue;
      const { id: round, why } = startWith(left, { held, practised });
      const found = { spot: null, round, n, why };
      if (!practised.some((one) => one.round === round)) return found;
      next ??= found;
    }
    return next;
  };
  return due && !over[0]?.spot ? due : choose() ?? due ?? null;
}
