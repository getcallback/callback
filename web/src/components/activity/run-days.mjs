/** What the agent finished each day, as sentences. */

/** @param {number} n @param {string} one @param {string} [many] */
const count = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** @typedef {{ read?: number, researched?: number, studied?: number, studied_at?: string[], cvs?: number, letters?: number, messages?: number, practised?: number }} Finished */

const list = new Intl.ListFormat("en", { type: "conjunction" });

/** The local calendar day, as 2026-12-31. @param {string | number | Date} at */
export function dayOf(at) {
  const date = new Date(at);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

/** @param {string} day @param {number} now */
export function dayName(day, now) {
  const today = new Date(now);
  if (day === dayOf(today)) return "Today";
  if (day === dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1))) return "Yesterday";
  return new Date(`${day}T12:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

/** The name of a day, and its date to stand under it. @param {string} day @param {number} now @returns {{ name: string, date: string }} */
export function dayParts(day, now) {
  const name = dayName(day, now);
  const [, date] = new Date(`${day}T12:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }).split(/ (.*)/);
  return { name: name.replace(` ${date}`, ""), date };
}

/** @param {number} ms */
export function howLong(ms) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return count(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  return [count(hours, "hour"), minutes % 60 ? count(minutes % 60, "minute") : ""].filter(Boolean).join(" ");
}

/** One or two are named. More would be a list in a list. @param {number} studied @param {string[]} at */
const studiedWords = (studied, at) => (studied > 2 || at.length < studied ? `read ${studied === 1 ? "one job" : count(studied, "job")} closely` : `studied the ${studied === 1 ? "job" : "jobs"} at ${[...new Set(at)].join(" and ")}`);

/** @param {Finished} finished */
function didWords({ read, researched, studied, studied_at = [], cvs, letters, messages, practised }) {
  const wrote = [cvs && count(cvs, "CV"), letters && count(letters, "letter")].filter(Boolean).join(" and ");
  const sentence = list.format(/** @type {string[]} */ ([
    read && `read ${count(read, "job")}`,
    researched && `researched ${count(researched, "company", "companies")}`,
    studied && studiedWords(studied, studied_at),
    wrote && `wrote ${wrote}`,
    messages && `drafted ${count(messages, "message")}`,
    practised && `practised with you ${practised === 1 ? "once" : `${practised} times`}`,
  ].filter(Boolean)));
  return sentence && `I ${sentence}.`;
}

/** Newest day first. @param {Record<string, Finished>} finished @returns {{ day: string, did: string }[]} */
export const daysDone = (finished) => Object.entries(finished).map(([day, done]) => ({ day, did: didWords(done) })).filter(({ did }) => did).sort((a, b) => b.day.localeCompare(a.day));
