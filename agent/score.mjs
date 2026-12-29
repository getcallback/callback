/** Turn what Claude read in a job post into one fit score. Claude rates each part from 1 to 5; the arithmetic and the hard limits live here, so the same reading always gives the same score. */
export const WEIGHTS = Object.freeze({ work: 0.3, skills: 0.25, place: 0.2, level: 0.15, company: 0.1 });
export const DEALBREAKER_CAP = 2.5;
const LOW_PAY_PENALTY = 0.5;
/** Under this the agent says so and does not push. */
export const WORTH_APPLYING = 4;

/** @param {{ fit: Record<string, number>, dealbreakers: unknown[], pay_below_floor: boolean, legitimacy?: { tier: string } }} read */
export function fitScore(read) {
  let score = 0;
  for (const [part, weight] of Object.entries(WEIGHTS)) {
    const rating = read.fit?.[part];
    if (typeof rating !== 'number' || rating < 1 || rating > 5) throw new Error(`Fit rating "${part}" must be between 1 and 5`);
    score += rating * weight;
  }
  if (read.pay_below_floor) score -= LOW_PAY_PENALTY;
  // However well it fits, a job that may not exist is no match.
  if (read.dealbreakers.length || read.legitimacy?.tier === 'Suspicious') score = Math.min(score, DEALBREAKER_CAP);
  return Math.round(Math.max(1, score) * 10) / 10;
}

const PARTS = { work: 'the work', skills: 'your skills', place: 'the place', level: 'the level', company: 'the company' };
const and = new Intl.ListFormat('en', { type: 'conjunction' });
/** Where the score of a job comes from. Null when these parts do not make it, as with one that only the tracker has. */
export function scoreWords({ score, read }) {
  if (!read?.fit?.work || fitScore(read) !== score) return null;
  return [
    `I give five things a mark from 1 to 5, and each counts for a part of the score: ${and.format(Object.entries(WEIGHTS).map(([part, weight]) => `${PARTS[part]} ${read.fit[part]} (${Math.round(weight * 100)}%)`))}.`,
    read.pay_below_floor && `The pay is lower than you want, which takes off ${LOW_PAY_PENALTY}.`,
    read.dealbreakers.length > 0 && `It breaks one of your limits, so it cannot be above ${DEALBREAKER_CAP}.`,
  ].filter(Boolean).join(' ');
}

/** What the study found on each part of the score, in a sentence that names it. An older study has only its lists, and they name what is missing and the place. */
function named({ fit_why, needs = [], role }) {
  if (fit_why) return fit_why;
  const lacks = ['none', 'partial'].map((match) => needs.find((need) => need.importance === 'must' && need.match === match)).find(Boolean);
  return { skills: lacks && `${lacks.need}: ${lacks.proof ?? 'I found nothing in your history that shows it.'}`, place: role?.place && `The place: ${role.place.replace(/\.$/, '')}.` };
}
/** The part that weighs most, by what `weigh` makes of its rating. Null when none counts. */
const heaviest = (study, weigh) => {
  const [{ part, by }] = Object.entries(WEIGHTS).map(([name, weight]) => ({ part: name, by: weigh(study.fit[name], name) * weight })).sort((a, b) => b.by - a.by);
  return by > 0 ? { by, part, says: named(study)[part] ?? null } : null;
};
const ROSE = { work: 'The work counts', skills: 'Your skills count', level: 'The level counts', place: 'The place counts', company: 'The company counts' };
/** A part that went up can still have something missing in it, so its sentence never stands alone under a higher score. */
const rose = (most, study) => most && `${ROSE[most.part]} for more now.${study.fit_why ? ` ${study.fit_why[most.part]}` : ''}`;
export const LOW_PAY = 'The pay is lower than you want.';

/** What takes the most from the score, in the words of the study. It is the catch wherever the job is shown, so the catch and the score never disagree. `good`: a part rated this or more is no reason against. */
export function mostAgainst(study, good = 5) {
  if (study.dealbreakers?.length) return study.dealbreakers[0].what;
  const most = study.fit?.work ? heaviest(study, (rating) => (rating < good ? 5 - rating : 0)) : null;
  return study.pay_below_floor && !(most?.by > LOW_PAY_PENALTY) ? LOW_PAY : most?.says ?? null;
}

/**
 * Why the study gave another score than the one before it did: `why` names what moved it, and `words` gives both scores. Null when both say the same.
 * `last`: a `score` with the `fit` and `dealbreakers` it came from, from the post, or from the study before this one (`studied`).
 */
export function scoreChange(last, study, { studied = false } = {}) {
  if (!last?.score || !study?.score || last.score === study.score || !last.fit?.work || !study.fit?.work) return null;
  const lower = study.score < last.score;
  const against = ({ dealbreakers }) => dealbreakers?.length ?? 0;
  const moved = (way) => heaviest(study, (rating, part) => (rating - last.fit[part]) * way);
  const why = lower && study.legitimacy?.tier === 'Suspicious' ? study.legitimacy.doubt?.what ?? 'I am not sure that it is real.'
    : lower && against(study) > against(last) ? study.dealbreakers[0].what
    : !lower && against(last) > against(study) ? 'What seemed to rule it out does not.'
    : lower && study.pay_below_floor && !last.pay_below_floor ? LOW_PAY
    : lower ? moved(-1)?.says ?? null : rose(moved(1), study);
  const [then, now] = [last.score.toFixed(1), study.score.toFixed(1)];
  return { why, words: studied ? `I gave this ${then} the last time I studied it, and I give it ${now} now.` : `I gave this ${then} when I had read only the post, and I give it ${now} after I studied it.` };
}

export function fitWords(score) {
  if (score >= 4.5) return 'Excellent match';
  if (score >= 4) return 'Strong match';
  if (score >= 3) return 'Weaker match'; // the name of the list it is on
  return 'Not a match';
}
