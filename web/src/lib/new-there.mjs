/** What changed at an employer lately: who took over a team, what they shipped, money, growth. The agent and the screens read it here, so both call the same things new. */
import { longDay } from "./interviews/words.mjs";

/** @typedef {{ fact: string, source: string, quote: string, when: string, kind: "leader" | "launch" | "money" | "growth", who?: { name: string, role: string } | null }} News */

/** Half a year. After that it is how things are there, and not news. */
export const NEW_FOR = 183;

/** Did it happen in the last `days`? A month without a day counts to its end. Days written this way compare as text. @param {string} when "2026-11" or "2026-11-04" @param {number} [days] @param {Date} [today] */
export function isLately(when, days = NEW_FOR, today = new Date()) {
  const day = (/** @type {number} */ back) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - back).toLocaleDateString("en-CA").slice(0, when.length);
  return when >= day(days) && when <= day(0);
}

/** The newest first. Research from before I looked for this has none, and what was new when I read about them can be old by now. @param {unknown} research @param {number} [days] @returns {News[]} */
export const newThere = (research, days = NEW_FOR, today = new Date()) => (/** @type {{ new_there?: News[] } | null | undefined} */ (research)?.new_there ?? []).filter(({ when }) => isLately(when, days, today)).sort((a, b) => b.when.localeCompare(a.when));

/** "4 November", or "November 2026" when the page gives no day. @param {string} when */
export const whenWords = (when, today = new Date()) => (when.length > 7 ? longDay(when, today) : new Date(`${when}-01T00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" }));

/** What the work of a job is for. @param {{ what: "sells" | "runs" }} close */
export const worksOn = ({ what }) => (what === "sells" ? "what the company sells" : "what the company needs for itself");

/** People who came, went or are wanted are not how many there are. */
export const MOVES = /\b(?:hir\w*|recruit\w*|laid|lay\w*|let go|cut|cuts|lost|left|join\w*|add(?:s|ed|ing)?|plan\w*|will|open(?:s|ed|ing)?)\b/i;
const SIZE = /\b(?:(?:about|around|some|nearly|almost|over|under|roughly|approximately|between|up to|(?:more|fewer|less) than)\s+)?\d[\d,.]*k?\+?(?:\s*(?:to|and|[-–])\s*\d[\d,.]*\+?)?\s+(?:people|employees|staff)\b(?:\s+(?:in|across|worldwide|globally)\b[^.,;:()]*)?/i;
/** How many people work there, in the words of what I read: "About 60 people". Null when it does not say. @param {unknown} research */
export function sizeOf(research) {
  const said = (/** @type {{ stage?: { fact: string }[] } | null | undefined} */ (research)?.stage ?? []).flatMap(({ fact }) => fact.split(/(?<=[.;])\s+/)).filter((line) => !MOVES.test(line)).map((line) => line.match(SIZE)?.[0]).find(Boolean);
  return said ? said[0].toUpperCase() + said.slice(1) : null;
}

/** What a new leader may mean for them. Nobody has shown more than "sometimes". */
export const NEW_LEADER = "New leaders sometimes change their team, so a note may reach them at a good time.";
/** The one sentence below what is new, or null. A first profit is no money raised, and where a job is open "they may be hiring" says nothing. @param {News[]} news @param {boolean} hiring */
export function mayMean(news, hiring, today = new Date()) {
  if (news.some(({ kind }) => kind === "leader")) return NEW_LEADER;
  const raised = hiring ? null : news.find(({ kind, fact, quote }) => kind === "money" && /\b(?:rais\w+|fund\w*|round|series|seed|invest\w*)\b/i.test(`${fact} ${quote}`));
  if (!raised) return null;
  const [year, month] = raised.when.split("-").map(Number);
  return `They raised money in ${new Date(year, month - 1).toLocaleDateString("en-GB", { month: "long", ...(year !== today.getFullYear() && { year: "numeric" }) })}, so they may be hiring.`;
}
