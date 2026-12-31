/** Today as a list of days, and what can wait until they have time. */
import { dayWords, longDay } from "../../lib/interviews/words.mjs";

/** Further ahead than this many days it is not for this week. It waits with what has no day at all, and still says its date. An offer never does: the day a company wants an answer is not one to find in a fold. */
const DAYS_SHOWN = 7;

/** @param {string} day @param {number} days */
const plus = (day, days) => { const [y, m, d] = day.split("-").map(Number); return new Date(y, m - 1, d + days).toLocaleDateString("en-CA"); };

/** A day with more than this has the rest of it behind one line. Never one with a day of its own: an interview, a test or a last day is always seen. */
const ROWS_SHOWN = 8;

/**
 * What is for each day, the nearest first, each part with its rows in the order they came, and those with a day of their own before what only waits. `later`: what can wait.
 * @template {{ day?: string | null, about?: string, kind?: string }} Row `day` as agent/today.mjs gives it
 * @param {Row[]} rows @param {string} today "2026-12-29" @param {boolean} [first] the one thing on top is for today as well
 */
export function byDay(rows, today, first = false) {
  const end = plus(today, DAYS_SHOWN);
  const near = rows.filter(({ day, kind }) => day && (day === "now" || day < end || kind === "offer"));
  const now = new Date(`${today}T12:00`);
  /** @param {string} day */
  const names = (day) => (day === today ? { name: first ? "Also today" : "Today", date: null } : { name: day === plus(today, 1) ? "Tomorrow" : new Date(`${day}T12:00`).toLocaleDateString("en-GB", { weekday: "long" }), date: longDay(day, now) });
  const days = [...Map.groupBy(near, ({ day }) => (!day || day === "now" || day < today ? today : day))].sort(([a], [b]) => a.localeCompare(b));
  return {
    days: days.map(([day, those]) => {
      const [set, waits] = [those.filter((row) => row.day !== "now"), those.filter((row) => row.day === "now")];
      const room = Math.max(0, ROWS_SHOWN - set.length);
      const fits = waits.length <= room + 1; // one line more takes no more room than the line about it
      return { day, ...names(day), rows: [...set, ...(fits ? waits : waits.slice(0, room))], more: fits ? [] : waits.slice(room) };
    }),
    later: rows.filter((row) => !near.includes(row)).map((row) => (row.day ? { ...row, about: [dayWords(row.day, now), row.about].filter(Boolean).join(". ") } : row)),
  };
}

/** @param {number} n @param {string} one @param {string} many */
const count = (n, one, many) => (n ? `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}` : "");
/** What waits there, so nobody has to open it to know. `others`: the names of what is neither an application nor a job. `write`: how many of those are messages. @param {{ send?: number, read?: number, others?: string[], write?: number }} what */
export function waitsWords({ send = 0, read = 0, others = [], write = 0 }) {
  const counted = [count(send, "application to send", "applications to send"), count(read, "job to read", "jobs to read")].filter(Boolean);
  const names = [...new Set(others)];
  if (counted.length) return [...counted, count(write, "message to send", "messages to send"), count(others.length - write, "other thing", "other things")].filter(Boolean).join(", ");
  return names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", ").replace(/, (?=[^,]*$)/, " and ");
}
