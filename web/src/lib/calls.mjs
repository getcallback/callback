/** What the page for a phone call works out while they type. */

/** @param {string} words */
const plain = (words) => words.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Two letters are enough: with a phone at their ear nobody types a whole name. */
const LETTERS = 2;
/**
 * The applications a few letters can mean, in the order they came in, which has the ones in play first: a company that starts with them, or else one with such a word
 * in its name, or else a job called that.
 * @template {{ company: string, title: string }} T @param {T[]} applications @param {string} typed @returns {T[]}
 */
export function foundFor(applications, typed) {
  const said = plain(typed);
  if (said.length < LETTERS) return [];
  const [close, tight] = [` ${said}`, said.replaceAll(" ", "")];
  const ways = [
    (/** @type {T} */ { company }) => plain(company).replaceAll(" ", "").startsWith(tight),
    (/** @type {T} */ { company }) => ` ${plain(company)}`.includes(close),
    (/** @type {T} */ { title }) => ` ${plain(title)}`.includes(close),
  ];
  return ways.map((fits) => applications.filter(fits)).find((found) => found.length) ?? [];
}

/**
 * The application at the company they name in full, the ones in play first: the name they type under their notes may have a page already.
 * @template {{ company: string }} T @param {T[]} applications @param {string} company @returns {T | undefined}
 */
export const knownAt = (applications, company) => applications.find((one) => plain(one.company) && plain(one.company) === plain(company));

/**
 * Who may be calling before a letter is typed: each company that has their application and is not on hold as a scam, once.
 * @template {{ company: string, stage: string, scam: string | null }} T @param {T[]} applications @returns {T[]}
 */
export function inPlay(applications) {
  const open = applications.filter(({ company, stage, scam }) => company !== "?" && !scam && /^(offer|interview|applied)$/.test(stage));
  return open.filter(({ company }, at) => open.findIndex((one) => one.company === company) === at);
}

/** @typedef {{ call?: boolean, declined?: boolean, elsewhere?: string, scam?: boolean, kind: string, interview?: { on: string | null, at: string | null, off?: boolean, none?: boolean, times?: unknown[] } | null, test?: { on: string | null } | null, hear_by?: string | null }} Read */
/**
 * The one thing worth asking about their notes of a call, or null: what the next step cannot do without, and never two at once. After a no, a fraud, or a call about another company, there is no next step.
 * @param {Read} reply @returns {"day" | "time" | "due" | "hear" | null}
 */
export function leftOpen({ call, declined, elsewhere, scam, kind, interview, test, hear_by }) {
  if (!call || declined || elsewhere || scam || /^(rejection|offer)$/.test(kind)) return null; // an offer is asked for in writing, with its own days
  if (interview && !interview.off) return interview.times?.length ? null : !interview.on ? "day" : interview.at ? null : "time";
  if (test) return test.on ? null : "due";
  return hear_by ? null : "hear";
}
