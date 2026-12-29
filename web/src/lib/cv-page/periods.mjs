// The dates of a CV, however they are written: which months and years they say, and one way to write all of a page. The files keep what the person wrote.

/** @typedef {{ year: string, month: number | null }} Day @typedef {{ from: Day, to: Day | "now" | null }} Period */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const YEAR = String.raw`(?:19|20)\d{2}(?!\d)`;
const DAY = String.raw`(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,? ?|(?:0?[1-9]|1[0-2]) ?[/.] ?)?${YEAR}|(?:19|20)\d{2}[-/.](?:0[1-9]|1[0-2])(?!\d)`;
const PERIOD = String.raw`(?:(since) )?(${DAY})(?:(\s*(?:-+|[–—]|\b(?:to|until|till)\b)\s*)(?:(${DAY})|((?:to |till )?(?:present|current|now|today|ongoing|date)\b)|(?=$)))?`;
const WHOLE = new RegExp(`^${PERIOD}$`, "i");
const EVERY = new RegExp(String.raw`(?<![\p{L}\p{N}/.-])(?:${PERIOD})(?![\p{L}\p{N}/.-])`, "giu");

/** @param {string} words @returns {Day | null} */
function readDay(words) {
  const [, year, iso] = words.match(/^(\d{4})[-/.](\d\d)$/) ?? [];
  if (year) return Number(iso) > Number(year.slice(2)) ? null : { year, month: Number(iso) }; // "2008-12" can be four years too
  const at = MONTHS.findIndex((name) => words.toLowerCase().startsWith(name.toLowerCase())) + 1;
  return { year: words.slice(-4), month: at || Number(words.match(/^(\d{1,2}) ?[/.]/)?.[1]) || null };
}
/** What these dates say, or null when they can be read in two ways or in none. @param {unknown} words @returns {Period | null} */
export function readPeriod(words) {
  const [, since, first, dash, last, open] = String(words ?? "").replaceAll("**", "").trim().match(WHOLE) ?? [];
  const [from, to] = [first && readDay(first), last && readDay(last)];
  if (!from || to === null) return null;
  return { from, to: to || (open || dash || since ? "now" : null) };
}
const saidDay = (/** @type {Day} */ { year, month }) => (month ? `${MONTHS[month - 1]} ${year}` : year);
/** The one way: "Apr 2024 – Nov 2026". What cannot be read for certain stays as it is. @param {string} words */
export function inOneWay(words) {
  const period = readPeriod(words);
  return !period ? words : [period.from, ...(period.to ? [period.to] : [])].map((day) => (day === "now" ? "Present" : saidDay(day))).join(" – ");
}
/** The same for all ways to write one period. @param {unknown} words */
export const periodKey = (words) => (readPeriod(words) ? inOneWay(String(words)) : String(words ?? "")).toLowerCase().replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
/** The other ways in which a text writes these dates. @param {string} text @param {string} words */
export const otherWays = (text, words) => (readPeriod(words) ? [...new Set([...text.matchAll(EVERY)].map(([found]) => found))].filter((found) => found !== words && periodKey(found) === periodKey(words)) : []);

/** How these dates are written, as far as it can be seen: "May" is long and short, and "10/2024" says nothing of a nought before a 9. @param {string} words @returns {string[]} */
function wayOf(words) {
  const [, , first, dash, last, open] = words.trim().match(WHOLE) ?? [];
  const days = [first, last].filter(Boolean).flatMap((day) => {
    const [, month, dot] = day.match(/^([a-z]+)(\.?)/i) ?? [];
    if (month) return ["month word", ...(/^may$/i.test(month) ? [] : [`length ${/^(?:sept|\w{3})$/i.test(month) ? "short" : "long"}${dot}`])];
    const sign = day.match(/[-/.]/)?.[0];
    return !sign ? [] : [`month ${/^\d{4}/.test(day) ? "last" : "first"} ${sign}`, ...(/^0/.test(day) ? ["nought yes"] : /^\d\D/.test(day) ? ["nought no"] : [])];
  });
  return [...days, ...(dash ? [`dash ${dash.replace(/\s+/g, "_")}`] : []), ...(open ? [`open ${open}`] : [])];
}

const DATED = { experience: "dates", education: "year", certifications: "year", awards: "year", projects: "badge" };
/** The page with all its dates written one way. When theirs are alike already, theirs stay. @template {Record<string, any>} T @param {T} cv @returns {T} */
export function datesAlike(cv) {
  const lists = Object.entries(DATED).filter(([kind]) => Array.isArray(cv[kind]));
  const ways = new Set(lists.flatMap(([kind, fact]) => cv[kind].flatMap((/** @type {any} */ one) => (readPeriod(one?.[fact]) ? wayOf(String(one[fact])) : []))));
  if (new Set([...ways].map((way) => way.split(" ")[0])).size === ways.size) return cv;
  return { ...cv, ...Object.fromEntries(lists.map(([kind, fact]) => [kind, cv[kind].map((/** @type {any} */ one) => (readPeriod(one?.[fact]) ? { ...one, [fact]: inOneWay(String(one[fact])) } : one))])) };
}
