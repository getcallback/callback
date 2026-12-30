/** Which of two jobs that fit equally well a good engineer would rather see first. The list is in the order of the fit score, which never changes here. What speaks for a job (`up`) and against it decides between equals, and some of what speaks against it takes it off the best matches. */
import { OLD_AFTER_DAYS } from './trust.mjs';

const VERY_OLD_DAYS = 180;
const FRESH_DAYS = 7;
/** From this rating in their notes on, it is a company they want. */
export const COMPANY_THEY_WANT = 4;
/** Put up in the last week. One without a date is not. */
const isFresh = ({ ageDays }) => ageDays !== null && ageDays <= FRESH_DAYS;

const has = (kind) => ({ signs }) => signs?.some((sign) => sign.kind === kind);
/** Against a job: how much it weighs, the words on its row, and whether it leaves the best matches. */
const AGAINST = [
  { when: ({ visa, read }) => visa && read?.permit_says === 'refuses', down: 0.6, aside: true, note: 'Limits who may work there' },
  { when: ({ visa, read }) => visa && read && read.permit_says !== 'helps', down: 0.2, note: null }, // the row already names the visa
  { when: ({ read }) => read?.pay_below_floor, down: 0.6, aside: true, note: 'Below your lowest pay' },
  { when: has('pool'), down: 1, aside: true, note: 'Collects CVs' },
  { when: has('recruiter'), down: 0.6, aside: true, note: 'Recruiter’s ad' },
  { when: ({ said }) => said && !/^(?:open|real)$/.test(said), down: 1, aside: true, note: null },
  { when: ({ signs }) => signs?.length, down: 1, aside: true, note: 'Warning in the post' },
  { when: ({ read }) => read && read.employer_named === false, down: 0.6, aside: true, note: 'Employer not named' },
  { when: ({ elsewhere }) => elsewhere, down: 0.6, aside: true, note: 'Not where you want to work' },
  { when: ({ read }) => read?.employer_type === 'services_or_consulting', down: 0.4, note: 'Services firm' },
  { when: ({ ageDays }) => ageDays > VERY_OLD_DAYS, down: 0.4, note: 'Old post' },
  { when: ({ ageDays }) => ageDays > OLD_AFTER_DAYS, down: 0.2, note: 'Old post' },
  { when: ({ read }) => read && !read.must_have?.length && !read.missing?.length, down: 0.2, note: 'Vague post' },
  { when: ({ trust }) => trust.verdict !== 'verified', down: 0.1, note: null }, // the row already says "Check first"
];

/** A job above senior level, or someone who asks for one. "Member of Technical Staff" and "Chief of Staff" are not. */
export const isAboveSenior = (words) => /\b(?:(?<!technical |chief of )staff|principal|distinguished)\b/i.test(words);

/** @param {{ score: number | null, ageDays: number | null, trust: { verdict: string }, signs?: { kind: string }[], read: object | null, known?: string[], visa?: object | null }} job @param {number | null} wanted the notes' rating of the company, 1 to 5 @param {boolean} [above] they look for a job above senior level: `level` says this is one */
export function quality(job, wanted, above = false) {
  const against = AGAINST.filter(({ when }) => when(job));
  const notes = [...new Set(against.map(({ note }) => note).filter(Boolean))];
  const up = [job.read?.pay, isFresh(job), wanted >= COMPANY_THEY_WANT, job.known?.length].filter(Boolean).length;
  return { order: Math.round(((job.score ?? 0) - against.reduce((sum, { down }) => sum + down, 0)) * 10) / 10, up, level: above && isAboveSenior(job.title) ? 1 : 0, aside: against.some(({ aside }) => aside), note: notes[0] ?? null };
}
