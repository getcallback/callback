/** Turn what Claude read in a job post into one fit score. Claude rates each part from 1 to 5; the arithmetic and the hard limits live here, so the same reading always gives the same score. */
export const WEIGHTS = Object.freeze({ work: 0.3, skills: 0.25, place: 0.2, level: 0.15, company: 0.1 });
export const DEALBREAKER_CAP = 2.5;
/** One of these parts at this mark is reason enough to say no, and four good ones would hide it in the sum. What the company is like is not. */
const LOW_MARK = 2;
const LOW_MARK_CAP = 3.9;
const HOLDS_BACK = ['work', 'skills', 'level', 'place'];
const LOW_PAY_PENALTY = 0.5;
/** What a job that ends within a year loses (contract.mjs). */
const ENDS_PENALTY = 0.5;
/** Under this the agent says so and does not push. */
export const WORTH_APPLYING = 4;

/** Version 1.9.1 cannot open a job whose company has no mark, and they can go back to it. So a file says 3 there, with a flag beside the marks, and whoever loads one gets the null again. */
export const toFile = (one) => (one?.fit?.company === null ? { ...one, fit: { ...one.fit, company: 3 }, company_unknown: true } : one);
export function fromFile(one) {
  if (!one?.company_unknown) return one;
  const { company_unknown, ...rest } = one;
  return { ...rest, fit: { ...one.fit, company: null } };
}

/** What each part counts for. A post can show nothing of the company, and then the other parts share its weight. */
const weightsOf = (fit) => (fit?.company === null ? Object.entries(WEIGHTS).filter(([part]) => part !== 'company').map(([part, weight]) => [part, weight / (1 - WEIGHTS.company)]) : Object.entries(WEIGHTS));

function added(read, held) {
  let score = 0;
  for (const [part, weight] of weightsOf(read.fit)) {
    const rating = read.fit?.[part];
    if (typeof rating !== 'number' || rating < 1 || rating > 5) throw new Error(`Fit rating "${part}" must be between 1 and 5`);
    score += rating * weight;
  }
  if (read.pay_below_floor) score -= LOW_PAY_PENALTY;
  if (read.ends) score -= ENDS_PENALTY;
  if (held.length) score = Math.min(score, LOW_MARK_CAP);
  // However well it fits, a job that may not exist is no match.
  if (read.dealbreakers?.length || read.legitimacy?.tier === 'Suspicious') score = Math.min(score, DEALBREAKER_CAP);
  return Math.round(Math.max(1, score) * 10) / 10;
}
/** The parts that hold the score back. A job for more years than they have is on a list of its own for that, so its level does not count against it a second time. */
export const heldBy = ({ fit }, { stretch = false } = {}) => HOLDS_BACK.filter((part) => fit?.[part] <= LOW_MARK && !(stretch && part === 'level'));

/** @param {{ fit: Record<string, number | null>, dealbreakers: unknown[], pay_below_floor: boolean, ends?: string | null, legitimacy?: { tier: string } }} read `fit.company`: null when nothing shows it @param {{ stretch?: boolean }} [job] */
export const fitScore = (read, job) => added(read, heldBy(read, job));

const PARTS = { work: 'the work', skills: 'your skills', place: 'the place', level: 'the level', company: 'the company' };
const and = new Intl.ListFormat('en', { type: 'conjunction' });
/** Where the score of a job comes from. Null when these parts do not make it, as with one that only the tracker has. */
export function scoreWords({ score, read, stretch }) {
  if (!read?.fit?.work) return null;
  const [held, sum] = [heldBy(read, { stretch }), added(read, [])]; // an application can have a score from before a low mark held it back
  if (score !== sum && score !== added(read, held)) return null;
  return [
    `I give ${read.fit.company === null ? 'each part of a job' : 'five things'} a mark from 1 to 5, and each counts for a part of the score: ${and.format(weightsOf(read.fit).map(([part, weight]) => `${PARTS[part]} ${read.fit[part]} (${Math.round(weight * 100)}%)`))}.`,
    read.fit.company === null && 'I found nothing that shows what the company is like, so it has no mark.',
    read.pay_below_floor && `The pay is lower than you want, which takes off ${LOW_PAY_PENALTY}.`,
    read.ends && `It ends ${read.ends}, which takes ${ENDS_PENALTY} off.`,
    score < sum && `A mark of ${LOW_MARK} or less for ${and.format(held.map((part) => PARTS[part]))} keeps the score at ${LOW_MARK_CAP} or under.`,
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
  const [{ part, by }] = weightsOf(study.fit).map(([name, weight]) => ({ part: name, by: weigh(study.fit[name], name) * weight })).sort((a, b) => b.by - a.by);
  return by > 0 ? { by, part, says: named(study)[part] ?? null } : null;
};
const ROSE = { work: 'The work counts', skills: 'Your skills count', level: 'The level counts', place: 'The place counts', company: 'The company counts' };
/** A part that went up can still have something missing in it, so its sentence never stands alone under a higher score. */
const rose = (most, study) => most && `${ROSE[most.part]} for more now.${study.fit_why ? ` ${study.fit_why[most.part]}` : ''}`;
export const LOW_PAY = 'The pay is lower than you want.';
const endsWords = ({ ends }) => `It ends ${ends}.`;

/** What takes the most from the score, in the words of the study. It is the catch wherever the job is shown, so the catch and the score never disagree. `good`: a part rated this or more is no reason against. */
export function mostAgainst(study, good = 5) {
  if (study.dealbreakers?.length) return study.dealbreakers[0].what;
  const held = study.fit?.work && added(study, []) > LOW_MARK_CAP ? heldBy(study) : []; // without it the score would be higher, so nothing takes more
  const most = study.fit?.work ? heaviest(study, (rating, part) => (rating < good && (!held.length || held.includes(part)) ? 5 - rating : 0)) : null;
  const taken = held.length ? [] : [study.pay_below_floor && !(most?.by > LOW_PAY_PENALTY) && LOW_PAY, study.ends && !(most?.by > ENDS_PENALTY) && endsWords(study)].filter(Boolean);
  return taken.join(' ') || (most?.says ?? null);
}

/**
 * Why the study gave another score than the one before it did: `why` names what moved it, and `words` gives both scores. Null when both say the same.
 * `last`: a `score` with the `fit` and `dealbreakers` it came from, from the post, or from the study before this one (`studied`).
 */
export function scoreChange(last, study, { studied = false } = {}) {
  if (!last?.score || !study?.score || last.score === study.score || !last.fit?.work || !study.fit?.work) return null;
  const lower = study.score < last.score;
  const against = ({ dealbreakers }) => dealbreakers?.length ?? 0;
  const moved = (way) => heaviest(study, (rating, part) => (rating - (last.fit[part] ?? last.score)) * way); // a company without a mark counted as much as the rest did
  const why = lower && study.legitimacy?.tier === 'Suspicious' ? study.legitimacy.doubt?.what ?? 'I am not sure that it is real.'
    : lower && against(study) > against(last) ? study.dealbreakers[0].what
    : !lower && against(last) > against(study) ? 'What seemed to rule it out does not.'
    : lower && study.pay_below_floor && !last.pay_below_floor ? LOW_PAY
    : lower && study.ends && !last.ends ? endsWords(study)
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
