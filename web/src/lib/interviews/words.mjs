/** An answer's score in one word. The number never stands alone. @param {number} score */
export function scoreWords(score) {
  if (score >= 4) return "Strong";
  if (score >= 3) return "Good";
  if (score >= 2.2) return "Fair";
  return "Weak";
}

/** @param {number} seconds */
export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}`;

/** A day as a date, and how many days away it is. A moment is on the day this computer has then. @param {string} day "2026-12-31", or a moment @param {Date} today */
function placed(day, today) {
  const [y, m, d] = (day.length > 10 ? new Date(day).toLocaleDateString("en-CA") : day).split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return { date, y, utc: Date.UTC(y, m - 1, d), away: Math.round((date.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000) };
}

/** A day in another year only names it when it is far away. @param {{ y: number, away: number }} day @param {Date} today @returns {{ year?: "numeric" }} */
const yearOf = ({ y, away }, today) => (y === today.getFullYear() || Math.abs(away) < 180 ? {} : { year: "numeric" });

/** Kept, because a list has hundreds of days and a calendar takes longer to make than to use. In UTC, so that it holds when the computer moves to another time zone. */
const SHORT = [{}, { year: /** @type {"numeric"} */ ("numeric") }].map((year) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", ...year, timeZone: "UTC" }));

/** "Thu 24 Dec", for a list and a fact. @param {string} day */
export function dayWords(day, today = new Date()) {
  const { utc, y, away } = placed(day, today);
  if (away === 0) return "Today";
  if (away === 1) return "Tomorrow";
  if (away === -1) return "Yesterday";
  return SHORT[yearOf({ y, away }, today).year ? 1 : 0].format(utc).replace(",", ""); // it writes a comma only before a year
}

/** The same in a sentence: "today", "tomorrow", "on Wed 6 Jan". @param {string} day */
export const onDay = (day, today = new Date()) => midSentence(dayWords(day, today)).replace(/^(?!today|tomorrow|yesterday)/, "on ");

/** "30 December", where the day of the week says nothing. @param {string} day */
export function longDay(day, today = new Date()) {
  const { date, y, away } = placed(day, today);
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "long", ...yearOf({ y, away }, today) });
}

/** The last day for something, with how near it is: "tomorrow, 26 December", "Monday 28 December, in 3 days". Two weeks away and more, the date says enough. @param {string} day */
export function lastDay(day, today = new Date()) {
  const { date, y, away } = placed(day, today);
  if (away === 0 || away === 1) return `${away ? "tomorrow" : "today"}, ${date.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}`;
  const words = date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", ...yearOf({ y, away }, today) });
  return away > 1 && away < 14 ? `${words}, in ${away} days` : words;
}

/** Is the last day today, tomorrow or the day after? @param {string} day */
export const isNear = (day, today = new Date()) => { const { away } = placed(day, today); return away >= 0 && away <= 2; };

/** The same in the middle of a sentence: "today". @param {string} words */
export const midSentence = (words) => (/^(Today|Tomorrow|Yesterday)/.test(words) ? words[0].toLowerCase() + words.slice(1) : words);

/** A part of a story nobody has written yet. @param {string} text */
export const isMissing = (text) => !text.trim() || /^yours to add/i.test(text.trim());

/** What a story says and their CV does not: the title, what I do about it, and what they can do. @param {string[]} claims */
export function notOnCv(claims) {
  const [is, it, itIs] = claims.length === 1 ? ["is", "it", "it is"] : ["are", "them", "they are"];
  return { title: `${claims.map((claim) => `“${claim}”`).join(" and ")} ${is} not on your CV.`, says: `So I leave ${it} out of the answers I suggest. If ${itIs} true,`, add: `add ${it} to Your work` };
}

/** How an answer went, in a word or two. For code, whether it was right comes before how good it was. @param {{ score: number, works?: string }} feedback */
export const gradeWords = ({ score, works }) => ({ yes: "Right", no: "Breaks", unfinished: "Not finished" }[works ?? ""] ?? scoreWords(score));

const VERDICTS = { yes: "Ready", close: "Almost ready", no: "Not yet" };
/** How a whole round went: what its debrief said, or how good the answers were when there is no debrief. @param {{ score: number | null, verdict: string | null }} round */
export const roundWords = ({ score, verdict }) => VERDICTS[/** @type {"yes" | "close" | "no"} */ (verdict)] ?? scoreWords(score ?? 0);

/** The same for one in a list, which can be open still, or over with answers I have not read. @param {{ score: number | null, verdict: string | null, ended: string | null, done: boolean }} round */
export const pastWords = (round) => (round.done ? roundWords(round) : round.ended ? "Not read yet" : "Not finished");

/** A round in a list: when, then where. The day goes first, because a long name is cut off at its end. @param {{ at: string, company: string | null }} round */
export const dayAndPlace = ({ at, company }) => [dayWords(at), company === "?" ? null : company].filter(Boolean).join(", ");

/** The last few tries at a round, oldest first: "Not yet, then almost ready". @param {{ score: number | null, verdict: string | null }[]} rounds */
export const trend = (rounds) => rounds.slice(-3).map((round, i) => (i ? roundWords(round).toLowerCase() : roundWords(round))).join(", then ");

/**
 * The tries at each question, in the order the questions came. A question's place in this list is its number everywhere.
 * @template {{ question: string }} T @param {T[]} turns @returns {T[][]}
 */
export function byQuestion(turns) {
  /** @type {Map<string, T[]>} */
  const tries = new Map();
  for (const turn of turns) tries.set(turn.question, [...(tries.get(turn.question) ?? []), turn]);
  return [...tries.values()];
}

/**
 * Is the question on the screen still open in what was saved since? Another window can have answered it, or ended the practice.
 * @param {{ turns: unknown[] }} shown @param {{ ended: string | null, turns: { answer: string | null }[] }} saved
 */
export const stillOpen = (shown, saved) => !saved.ended && saved.turns[shown.turns.length - 1]?.answer === null;

/**
 * The round their plan has for this day that they have not finished on it yet.
 * @template {string} R
 * @param {{ days: { date: string, tasks: { round: R | null }[] }[] } | null | undefined} plan
 * @param {{ kind: string, round: string | null, ended: string | null }[]} past @param {string} day
 * @param {{ booked: string | null, day: string | null } | null} [target] the interview itself. From the day before, only the round the company named is worth the evening.
 */
export function dueRound(plan, past, day, target = null) {
  if (target?.booked && restWords(target.day, false)) return null;
  const done = past.filter((entry) => entry.kind === "practice" && entry.ended === day).map(({ round }) => round);
  return plan?.days.find(({ date }) => date === day)?.tasks.find(({ round }) => round && !done.includes(round))?.round ?? null;
}

/** Nobody named how long it takes. */
const USUAL_TALK = 60;
/**
 * Where a talk is by the clock. `day` is null once it has begun, `starts` is null when no time is known, and `met` is the day of the last one they had.
 * @param {{ day: string | null, starts?: string | null, minutes?: number | null, met?: string | null }} talk @param {Date} now
 * @returns {"ahead" | "today" | "during" | "over" | null}
 */
export function talkNow({ day, starts, minutes, met }, now = new Date()) {
  const at = Date.parse(starts ?? "");
  if (at <= now.getTime()) return now.getTime() < at + (minutes ?? USUAL_TALK) * 60_000 ? "during" : "over";
  if (day) return placed(day, now).away === 0 ? "today" : "ahead";
  return met ? "over" : null;
}

/** How soon it begins, in the last hour before it. @param {string | null | undefined} starts */
export function startsIn(starts, now = new Date()) {
  const left = Math.ceil((Date.parse(starts ?? "") - now.getTime()) / 60_000);
  return left > 0 && left <= 60 ? `It starts in ${left} ${left === 1 ? "minute" : "minutes"}.` : null;
}

/** Days after which I do not ask by myself how a talk went. */
const ASK_FOR = 14;
/**
 * Did they have a talk with this company that they have not told me about?
 * @param {{ n: string, met: string | null }} job @param {{ kind: string, n: string | null, at: string }[]} past
 */
export const isUntold = ({ n, met }, past, today = new Date()) => Boolean(met) && placed(/** @type {string} */ (met), today).away >= -ASK_FOR && !past.some((entry) => entry.kind === "real" && entry.n === n && entry.at >= /** @type {string} */ (met));

/** Their thank-you after a talk: the day of the talk it is still due for, and the last day one went out. @param {{ message: object | null, sent: { date: string, thanks?: boolean }[] }} application @returns {import("./types").Thanks} */
export const thanksOf = ({ message, sent }) => ({ due: message && "purpose" in message && message.purpose === "thank_you" && "on" in message ? String(message.on) : null, sent: sent.findLast(({ thanks }) => thanks)?.date ?? null });

/** What to do with the hours that are left before an interview, or null while it is further away. Today says the same. @param {string | null} day @param {boolean} practised they have finished a practice for it today */
export function restWords(day, practised, today = new Date()) {
  const { away } = day ? placed(day, today) : { away: null };
  if (away === 0) return `The interview is today. ${practised ? "Do the one short exercise from your practice, and read" : "Read"} the likely questions once more, then rest.`;
  if (away !== 1) return null;
  return practised ? "The interview is tomorrow, and you have practised today. Do the one short exercise from it, then rest." : "The interview is tomorrow. Do this once today, then stop. Sleep helps you pay attention.";
}

/** What to open and what to close before they share their screen and work with their own AI tools, or null for any other round and while it is further away. Today says the same. @param {string | null | undefined} round @param {string | null} day */
export const readyWords = (round, day, today = new Date()) => (round === "withai" && day && [0, 1].includes(placed(day, today).away) ? "Have this ready: a small task that you know, your AI tools signed in, and private files and any employer’s code closed." : null);

/** How far a practice they stopped had come. @param {number} answers @param {number} questions about how many it has */
export const answeredWords = (answers, questions) => (answers < questions ? `You have answered ${answers} of about ${questions} questions.` : `You have answered ${answers} questions, so you can finish it.`);

/** How long an answer is: "84 words". @param {string | null} answer */
export function lengthWords(answer) {
  const words = answer?.match(/\S+/g)?.length ?? 0;
  return `${words} ${words === 1 ? "word" : "words"}`;
}

/** Somebody's words without a full stop of their own, where the sentence around them has one. @param {string} text */
export const noStop = (text) => text.trim().replace(/\.+$/, "");

/** How long a round has gone on, against how long it usually is. @param {number} seconds @param {number} usual minutes */
export function timeWords(seconds, usual) {
  const gone = Math.floor(seconds / 60);
  return gone < 1 ? `Usually ${usual} min` : gone <= usual ? `${gone} of ${usual} min` : `${gone} min, usually ${usual}`;
}

/** The function they are asked to write, from what is on the screen: all that stands before the first example. Empty when there is none, as with tables. @param {string} shown */
export function starterOf(shown) {
  const lines = shown.split("\n");
  const at = lines.findIndex((line) => /^\s*(?:export\s+)?(?:async\s+)?(?:def|function)\s+\w+/.test(line));
  const name = lines[at]?.match(/(?:def|function)\s+(\w+)/)?.[1];
  const end = lines.findIndex((line, i) => i > at && new RegExp(`^\\W*(?:(?:example|limit)s?\\b|(?:await )?${name}\\()`, "i").test(line));
  return name ? lines.slice(at, end < 0 ? undefined : end).join("\n").trimEnd() : "";
}

/** How code did on its tests, in a sentence. @param {{ ok: boolean, skipped?: boolean }[]} ran */
export function testsWords(ran) {
  const failed = ran.filter((test) => !test.ok && !test.skipped).length;
  const all = ran.length === 1 ? "the one test" : ran.length === 2 ? "both tests" : `all ${ran.length} tests`;
  return !failed ? `It passes ${all}.` : failed === ran.length ? `It fails ${all}.` : `It fails ${failed} of ${ran.length} tests.`;
}

/**
 * The title of the Interviews page, from what its address has open.
 * @param {URLSearchParams} address
 * @param {{ jobs: { n: string, title: string, company: string }[], past: { id: string, title: string, company: string | null }[], rounds: { likely: { id: string, name: string }[], others: { id: string, name: string }[] } }} lists
 */
export function openTitle(address, { jobs, past, rounds }) {
  const job = jobs.find(({ n }) => n === String(Number.parseInt(address.get("application") ?? "", 10)));
  const round = [...rounds.likely, ...rounds.others].find(({ id }) => id === address.get("round"));
  const before = past.find(({ id }) => id === address.get("past"));
  const open = job ?? before;
  return [open ? [open.title, open.company === "?" ? null : open.company] : round?.name ?? address.get("story") ?? { wrote: "Paste what a company wrote", real: "Tell me how it went", plan: "Practice plan" }[address.get("open") ?? ""] ?? (address.get("view") === "applications" && "Your applications"), "Interviews"].flat().filter(Boolean).join(", ");
}
