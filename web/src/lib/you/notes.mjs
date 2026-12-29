/**
 * What the agent knows about the user, as the You page shows it and changes it. The facts live in config/profile.yml, and
 * the agent reads modes/_profile.md and modes/_brief.md before it judges a job, so a change has to reach all three.
 */
import * as yaml from "js-yaml";
import { asMeant } from "../as-meant.mjs";
import { loadYaml } from "../core/yaml-document.mjs";
import { inDigits, moneyIn, readPay } from "../money.mjs";
import { placeName } from "../place-names.mjs";
import { patchProfileText } from "../profile-yaml-edit.mjs";
import { USPS_STATES } from "../us-states.mjs";
import { inEnglish } from "./in-english.mjs";
import { isDay } from "./start.mjs";

const RULES = "Dealbreakers (hard no)";
const ROLES = "Your Target Roles";
const PLACES = "Your Location Policy";
const PAY = "Your Comp Targets";
const HAPPY = /^- [^"]*?\baccept:?\**\s+(.+?)\.?(?:\*\*|\.\s|$)/i;
/** What they earn now, or earned last, as the first meeting writes it (`notesFor`). */
const EARNS = /^- \*\*Current pay:\*\* (.+?)\. Private/;
// The lowest pay has its own private line on the page, so it is not shown again among the rules.
const POINT = /^(?:[-*+]|\d+[.)]) +/;
const FLOOR_RULE = new RegExp(`${POINT.source}\\**walk-?away`, "i");

const FIELDS = {
  roles: ["target_roles", "primary"],
  places: ["compensation", "location_flexibility"],
  goal: ["compensation", "target_range"],
  floor: ["compensation", "minimum"],
  strengths: ["narrative", "superpowers"],
  years: ["candidate", "years_of_experience"],
  notice: ["cover_letter", "notice_period_days"],
  pages: ["cv", "max_pages"],
  name: ["candidate", "full_name"],
  email: ["candidate", "email"],
  phone: ["candidate", "phone"],
  location: ["candidate", "location"],
  linkedin: ["candidate", "linkedin"],
  github: ["candidate", "github"],
  portfolio: ["candidate", "portfolio_url"],
  street: ["location", "street"],
  postcode: ["location", "postcode"],
  state: ["location", "state"],
};
/** Bangalore is Bengaluru, and Springfield in Illinois is not the one in Missouri. */
function sameTown(/** @type {string} */ one, /** @type {string} */ other) {
  const [[city, region], [town, county]] = [one, other].map((place) => place.split(",").map((part) => part.trim().toLowerCase()));
  const [was, is] = [region, county].map((name) => USPS_STATES.find((state) => state.includes(name))?.[0]);
  return placeName(city) === placeName(town) && (!was || !is || was === is);
}
/** The ones that are also printed on every CV. */
export const DETAILS = ["name", "email", "phone", "location", "linkedin", "github", "portfolio"];
/** Where they live beyond the city. Only forms ask for it, so it stands in none of the notes that the agent reads, and on no CV. */
export const ADDRESS = /** @type {const} */ (["street", "postcode", "state"]);
export const LISTS = ["roles", "rules", "strengths"];
export const KEYS = [...Object.keys(FIELDS), "happy", "current", "rules"];

const DAYS = { d: 1, w: 7, m: 30, y: 365 };
/** They have no job to leave, whatever length stands beside it: "laid off two months ago". */
const NO_JOB = /\b(?:laid off|let go|redundan(?:t|cy)|unemployed|between (?:jobs|roles)|out of work|(?:not|no longer|stopped) (?:currently )?(?:working|employed)|no (?:current )?(?:job|employer)|not have a job|(?:already|have) left|I (?:just )?left|(?:left|quit|lost) my (?:last )?job|last day was|(?:job|contract) (?:has )?ended|(?:was|were|got|been) (?:just )?(?:fired|sacked|dismissed|terminated))\b/i;
/** It has still to happen: "I will be laid off in March", "once I have left". */
const NOT_YET = /\b(?:will|going to|about to|being|getting|once|when|after|until|if)\b/i;
/** They are told to go, and still work there: "my last day is 15 January", "my notice runs until March". */
const STILL_THERE = /^(?!.*\b(?:was|ended|ran|today|no|without)\b).*(?:\blast (?:working )?day\b|\bnotice\b.*(?:\b(?:runs?|running|ends?|lasts?|until|till)\b|\d)|\b(?:serving|working|on) (?:out )?(?:my |the )?notice\b)/i;
/** Each thing they say, by itself: "I was laid off in May" and "from August". */
const partsOf = (/** @type {string} */ said) => said.split(/(?:[.,;]\s*|\s+)(?:and|but|so)\s+|[.,;]\s+/i);
const saysLeft = (/** @type {string} */ part) => NO_JOB.test(part) && !NOT_YET.test(part);
const stillThere = (/** @type {string} */ said) => partsOf(said).some((part) => STILL_THERE.test(part));
/** Do they say that they have no job to leave? @param {string} said */
export const hasLeft = (said) => partsOf(said).some(saysLeft) && !stillThere(said);
const AT_ONCE = /\b(?:now|immediate(?:ly)?|at once|(?:right|straight) away|any ?time|no notice)\b|^(?:none|nil|no)\b\W*$/i;
// The word has to end there: "and" is not "an d", a day, and "I am" not "a m", a month.
const COUNT = "\\d+(?:[.,]\\d+)?|(?:half )?an?(?![a-z])";
/** "One calendar month", "30 working days". */
const WHOLE = "(?:calendar|working|business|full|whole|clear|complete|consecutive)";
const LENGTH = new RegExp(`\\b(?:(?:${COUNT})\\s*(?:-|–|to|or)\\s*)?(${COUNT})(\\s+and\\s+a\\s+half)?[\\s-]*(?:${WHOLE}[\\s-]+)?(d(?:ays?)?|w(?:(?:ee)?ks?)?|m(?:onths?|n?ths?|os?)?|y(?:ea)?r?s?)\\b`, "i");
/** A number is days when nothing beside it says that it is something else: "60" and "90, negotiable", but not "after Q2", "the 15th", "3 terms", "15/1" or "30-60". */
const ALONE = /(?<![-/’'\d.\p{L}]|\d[-–/\s]+|\b(?:week|month|day|quarter|phase)\s)\d+(?![\d\p{L}]|[.,]\d|[-–/\s]+\d)(?!\s*(?!(?:notice|period|and|but|or|if|as|with|for|per|from|after|negotiable|maximum|max|minimum|at|in|once)\b)\p{L})/iu;
const inDays = (/** @type {string[]} */ [length, count, half, unit]) => {
  const many = (/^half/i.test(count) ? 0.5 : /^an?$/i.test(count) ? 1 : Number(count.replace(",", "."))) + (half ? 0.5 : 0);
  return many * (/working|business/i.test(length) ? 7 / 5 : 1) * DAYS[/** @type {keyof typeof DAYS} */ (unit[0].toLowerCase())]; // five working days are a week
};
/** Their notice in days, from their own words: the first length they name, with what is added to it ("1 month 15 days"), and the longer end of a range. 0 when they can start at once or have no job to leave, null when they name none. @param {string} said */
export function noticeDays(said) {
  if (hasLeft(said)) return 0;
  const words = inDigits(inEnglish(said)).replace(new RegExp(`${LENGTH.source}\\s+ago\\b`, "gi"), "") // "2 weeks ago" is no notice
    .replace(/\b(\d+) ?\( ?\1 ?\)/g, "$1") // "three (3) months", as a contract says it
    .replace(/\ban? (day|week|month) or 2\b/gi, "2 $1s");
  const first = words.match(LENGTH);
  if (!first && AT_ONCE.test(said)) return 0;
  let days = first ? inDays(first) : Number(words.match(ALONE)?.[0] ?? NaN);
  if (first) {
    const rest = words.slice(/** @type {number} */ (first.index) + first[0].length);
    const [gap, or] = /** @type {RegExpMatchArray} */ (rest.match(/^\s*(?:(-|–|to|or)|and|plus|[+&])?\s*/i));
    const next = rest.slice(gap.length).match(LENGTH);
    const more = next?.index === 0 ? inDays(next) : 0;
    if (or) days = Math.max(days, more);
    else if (more < days) days += more;
  }
  return days <= 365 ? Math.round(days) : null;
}
/** The length they call their notice: 30 in "30 days notice, and then my visa, so maybe 3 months". @param {string} said */
export const namedNotice = (said) => partsOf(said).filter((part) => /\bnotice\b/i.test(part)).map(noticeDays).find((days) => days !== null) ?? null;
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
/** "June 2027", "15 June", "in May", "2027-06-15", "15-06-2027". */
const A_DATE = new RegExp(`\\b\\d{4}-\\d{2}\\b|\\b\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{2,4}\\b|\\b${MONTH}\\b[.,]?\\s*(?:['’]?\\d|$)|\\d(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b|\\b(?:in|by|from|until|till|after|early|mid|late|of)[\\s-]+${MONTH}\\b`, "i");
const NOT_A_LENGTH = "(?![\\s-]*(?:days?|weeks?|months?)\\b)";
/** A day with its month, in each order people write it: "31st of June 2027", "Feb. 30", "2027-02-31", "31/02/2027". */
const A_DAY = new RegExp(`(?<!\\d)(?<d>[0-3]?\\d)(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?<m>${MONTH})\\b(?:[.,]?\\s+(?<y>\\d{4}))?|\\b(?<m2>${MONTH})\\b\\.?\\s+(?<d2>[0-3]?\\d)(?:st|nd|rd|th)?\\b${NOT_A_LENGTH}(?:,?\\s+(?<y2>\\d{4}))?|\\b(?<iso>\\d{4}-\\d\\d-\\d\\d)\\b|(?<![-\\d/.])(?<one>\\d{1,2})[-/.](?<two>\\d{1,2})[-/.](?<y3>\\d{4}|\\d\\d)(?!\\d)`, "gi");
const MONTHS = "janfebmaraprmayjunjulaugsepoctnovdec";
/** Without a year it can be a leap year. @param {string | number} day @param {string | number} month @param {string} [year] */
const isReal = (day, month, year = "2028") => isDay(`${year.padStart(4, "20")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
/** What to say to a day that no calendar has, such as 31 February, or "" when there is none in it. @param {string} said */
export function noSuchDay(said) {
  for (const { 0: words, groups: g = {} } of inEnglish(said).matchAll(A_DAY)) {
    const [day, month] = [g.d ?? g.d2, g.m ?? g.m2];
    const real = g.iso ? isDay(g.iso) : month ? isReal(day, MONTHS.indexOf(month.slice(0, 3).toLowerCase()) / 3 + 1, g.y ?? g.y2) : isReal(g.one, g.two, g.y3) || isReal(g.two, g.one, g.y3);
    if (!real) return `There is no ${words.replace(/\b[a-z](?=[a-z]{2})/, (letter) => letter.toUpperCase())}. Write the day again, or only the month.`;
  }
  return "";
}
/** "next summer", "after my defence", "in 2027". */
const A_TIME = /\b20\d\d\b|\b(?:spring|summer|autumn|fall|winter)\b|\b(?:after|once|when|until)\s+\w/i;
/**
 * When they can start, from their own words: their notice in days, or else the month, the day or the event as they said it. Null when it is neither.
 * It goes on forms, so how or when they left the last job is no part of it. @param {string} said @returns {number | string | null}
 */
export function startWhen(said) {
  if (noSuchDay(said)) return null;
  const english = inEnglish(said);
  // Half in English is worse than their own words.
  if (english !== said) { const when = startWhen(english); return typeof when === "string" && (hasMore(when) || THEIRS.test(when)) ? said.trim() : when; }
  const parts = partsOf(said), others = parts.filter((part) => !saysLeft(part));
  if (!hasLeft(said)) {
    const words = (others.length < parts.length ? others.join(", ") : said).replace(new RegExp(`^.*${NO_JOB.source}\\s*`, "i"), "").trim();
    return A_DATE.test(words) ? words : noticeDays(said) ?? (A_TIME.test(words) ? words : null);
  }
  return others.find((part) => !/\b(?:ago|since|was|ended|ran)\b/i.test(part) && (A_DATE.test(part) || LENGTH.test(part) || A_TIME.test(part)))?.trim() ?? 0;
}
/** The words of an answer that is a length of time and no more: "I can start in 2 months", "60 days after you sign". */
const PLAIN = /^(?:and|can|could|may|will|would|able|start|starting|join|joining|begin|have|has|need|give|serve|notice|period|about|around|after|from|the|you|your|sign|signing|now|once|right|straight|away|immediate(?:ly)?|any|time|left|none|days?|weeks?|months?|that|with|for|per|already|just|only)$/i;
/** A short word of another language: "im", "en", "ab". */
const THEIRS = /(?<!\p{L})(?!(?:in|by|on|of|at|to|or|if|my|st|nd|rd|th)(?!\p{L}))\p{L}{2}(?!\p{L})/iu;
/** Is there a word that says more than when? @param {string} words */
const hasMore = (words) => Boolean(words.replace(new RegExp(`\\b${MONTH}\\b`, "gi"), " ").match(/\p{L}{3,}/gu)?.some((word) => !PLAIN.test(word)));
/** All they said about when they can start, when a number of days or one part of it leaves something out: "3 months to the end of a month". "" when it does not. It goes on forms, so it is without how or when they left the last job. @param {string} said */
export function startInFull(said) {
  const when = startWhen(said);
  const parts = partsOf(said), fit = parts.filter((part) => !NO_JOB.test(part) && !/\b(?:ago|since|was|ended|ran)\b/i.test(part));
  const words = fit.length < parts.length ? fit.join(", ") : said.trim();
  const rest = typeof when === "string" ? inEnglish(words).replace(inEnglish(when), "") : inDigits(inEnglish(words)).replace(new RegExp(LENGTH.source, "gi"), " ");
  return hasMore(rest) ? words : "";
}
/** The fields that is kept in: the days, and their own words when those say more. With a day they named, a notice of 0 says that they have no job to leave. `left_company` is true until I know which one they left. @param {number | string} said @param {unknown} [before] the notice kept so far */
export function startFields(said, before) {
  const when = startWhen(String(said));
  const left = hasLeft(String(said));
  const more = when === null ? "" : startInFull(String(said));
  return { ...(typeof when === "number" ? { notice_period_days: when, start_from: more } : { notice_period_days: (before === 0 && !stillThere(String(said))) || left ? 0 : "", start_from: more || (when ?? "") }), ...(left && { left_company: true }) };
}
/** The years someone means by "5.5 yrs", "five", "6+" or "9 months", or null. @param {string} said */
export function yearsOf(said) {
  const [, count = NaN, months] = inDigits(said).match(/^(\d+(?:\.\d+)?)\+?(?: ?(?:years?|yrs?|(months?)))?(?: of experience)?$/i) ?? [];
  const years = months ? Math.round((Number(count) * 100) / 12) / 100 : Number(count);
  return years <= 60 ? years : null;
}

/** The lines of one "## " section: where it starts, and where the next one does. */
function sectionAt(lines, heading) {
  const start = lines.findIndex((line) => line.startsWith("## ") && line.slice(3).trim().startsWith(heading));
  if (start < 0) return null;
  const next = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  return { start, end: next < 0 ? lines.length : next };
}

const plain = (words) => words.replace(/\*\*|`/g, "").trim();
const rule = (point) => plain(point.replace(POINT, "").replace(/\s*\n\s*(?:[-*+] +)?/g, " ")).replace(/\s*data\/blacklist\.md holds the names\./, "");
/** The points of a list, however they wrote it, each with the lines below that belong to it. */
const pointsOf = (lines, at) => lines.slice(at?.start ?? 0, at?.end ?? 0).reduce((points, line, i, all) => {
  if (POINT.test(line)) points.push(line);
  else if (points.length && /^\s+\S/.test(line) && all[i - 1].trim()) points.push(`${points.pop()}\n${line}`);
  return points;
}, /** @type {string[]} */ ([]));
const bulletsOf = (lines, at) => (at ? lines.slice(at.start, at.end).filter((line) => line.startsWith("- ")) : []);

/** @param {string} profileText @param {string} notes the text of modes/_profile.md */
export function readNotes(profileText, notes) {
  const doc = asMeant(loadYaml(profileText));
  const at = (key) => doc[FIELDS[key][0]]?.[FIELDS[key][1]];
  const lines = notes.split(/\r?\n/);
  const pay = (mark) => plain(bulletsOf(lines, sectionAt(lines, PAY)).map((line) => line.match(mark)?.[1]).find(Boolean) ?? "");
  return {
    roles: (at("roles") ?? []).map(String), places: String(at("places") ?? ""), goal: String(at("goal") ?? ""), floor: String(at("floor") ?? ""),
    happy: pay(HAPPY), current: pay(EARNS), strengths: (at("strengths") ?? []).map(String), years: at("years") ?? null, doctorate: doc.candidate?.doctoral_years ?? null, pages: Number(at("pages")) >= 2 ? 2 : 1, notice: doc.cover_letter?.start_from ? String(doc.cover_letter.start_from) : [null, undefined, ""].includes(at("notice")) ? "" : at("notice") === 0 ? (doc.location?.needs_visa_in?.length ? "No notice to serve" : "Now") : `${at("notice")} days after you sign`,
    ...Object.fromEntries([...DETAILS, ...ADDRESS].map((key) => [key, String(at(key) ?? "")])),
    rules: pointsOf(lines, sectionAt(lines, RULES)).filter((line) => !FLOOR_RULE.test(line)).map(rule),
  };
}

/** Put one line in a section: over the line that starts with `mark` when there is one, else at its end. */
export function setLine(text, heading, mark, line) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const at = sectionAt(lines, heading);
  if (!at) return `${text.trimEnd()}${eol}${eol}## ${heading}${eol}${eol}${line}${eol}`;
  const old = lines.findIndex((l, i) => i > at.start && i < at.end && (mark instanceof RegExp ? mark.test(l) : l.startsWith(mark)));
  if (old >= 0) lines[old] = line;
  else {
    let end = at.end;
    while (end > at.start + 1 && !lines[end - 1].trim()) end -= 1;
    lines.splice(end, 0, ...(lines[end - 1].startsWith("- ") === line.startsWith("- ") && end > at.start + 1 ? [line] : ["", line]));
  }
  return lines.join(eol);
}

/** The hard rules, with a line the user left alone kept exactly as it was written. */
function setRules(notes, rules) {
  const lines = notes.split("\n");
  const at = sectionAt(lines, RULES);
  if (!at) return `${notes.trimEnd()}\n\n## ${RULES}\n\n${rules.map((words) => `- ${words}`).join("\n")}\n`;
  const points = pointsOf(lines, at);
  const written = new Map(points.map((point) => [rule(point), point]));
  const first = lines.findIndex((line, i) => i > at.start && i < at.end && POINT.test(line));
  const theirs = points.flatMap((point) => point.split("\n"));
  const kept = lines.slice(at.start, at.end).filter((line) => line !== theirs[0] || !theirs.shift());
  const block = [...rules.map((words) => written.get(words) ?? `- ${words}`), ...points.filter((point) => FLOOR_RULE.test(point))];
  const before = first < 0 ? kept.length : first - at.start;
  while (kept.length > before && !kept.at(-1).trim()) kept.pop();
  return [...lines.slice(0, at.start), ...kept.slice(0, before), ...(first < 0 ? [""] : []), ...block, ...kept.slice(before), "", ...lines.slice(at.end)].join("\n");
}

// A figure can be both the goal and the lowest: each change stays on the lines about its own.
const LOWEST = /walk-?\s?away|never (?:go )?below|at least|minimum|floor|lowest/i;
/** What they earn, or would accept, can be the same figure as the goal. */
const OTHER_PAY = /\b(?:current|present|last|previous) (?:ctc|pay|salary|package|compensation)\b|\bI(?: now| still| currently| only)* (?:earn|make|get|draw)\b|\b(?:earned|earning|drew|drawing|last drawn|in[- ]hand|take[- ]home|now (?:at|on)|offered)\b|^\W*ctc\b/i;
const ASKED = /\b(?:target|want|ask|expect|looking|hoping)/i;
/** A change of a line that leaves the words in quotes alone: they said those on a day, and they stay as they were said. @param {string} line @param {(part: string) => string} edit */
const besideQuotes = (line, edit) => line.split(/("[^"]*")/).map((part, i) => (i % 2 ? part : edit(part))).join("");

/** Where the notes repeat a pay figure, say the new one. A bare number may mean something else, so it is left, and `old` says that one was. */
function movePay(text, from, to, isAbout) {
  const [[was], [now]] = [moneyIn(from), moneyIn(to)];
  if (!was || !now || from === to) return { text, moved: 0, old: false };
  const bare = new RegExp(`(?<![\\d.,])${from.match(/\d[\d.,]*\d|\d/)[0].replaceAll(".", "\\.")}(?![\\d%]|[.,]\\d)`);
  // "€2,000 a month" becomes "€30,000 a year" as a whole, or the note would say "€30,000 a month".
  const [before, after] = [from, to].map((words) => readPay(words, { own: true })?.per);
  const same = (one) => !one.bare && one.low === was.low && one.high === was.high && before === after;
  let moved = 0;
  let old = false;
  const lines = text.split("\n").map((line) => {
    // "Now at 40 LPA, want 40 LPA" is about both, so it stays, and the new figure gets a line of its own.
    if (!isAbout(line)) { old ||= ASKED.test(line) && bare.test(line); return line; }
    const next = besideQuotes(line, (part) => {
      const whole = was.bare ? part : part.replaceAll(from, to);
      return whole !== part ? whole : moneyIn(part).filter(same).reduceRight((all, one) => all.slice(0, one.at) + now.said + all.slice(one.at + one.said.length), part);
    });
    if (next !== line) moved += 1;
    old ||= bare.test(next.replaceAll(to, "").replaceAll(now.said, ""));
    return next;
  });
  return { text: lines.join("\n"), moved, old };
}

/** Change one field of config/profile.yml and leave every other line as it is.
 * @param {string} profile @param {string} section @param {string} name @param {string | number | boolean | string[] | null} value */
export function setField(profile, section, name, value) {
  const doc = /** @type {Record<string, any>} */ (loadYaml(profile) ?? {});
  const expected = { ...doc, [section]: { ...doc[section], [name]: value } };
  return patchProfileText(profile, { [section]: { [name]: value } }, expected) ?? yaml.dump(expected, { lineWidth: 100, noRefs: true });
}

const TITLES = "**Job titles they want now:**";
const WHERE = "- **In their own words, and first when a line here disagrees:**";
const LIVES = "- **They live here now, whatever an older line says:**";
const WALK_AWAY = "- **Walk-away:**";
const ASK = "- **Pay to ask for now, in place of an older figure here:**";
const YEARS = "- **Years of experience:**";
const NEVER = "- **Their hard rules now, in place of older ones here:**";

/**
 * @param {{ profile: string, notes: string, brief: string }} files `brief` is "" when there is none
 * @param {string} key @param {string | number | string[]} value
 * @returns {{ files: { profile: string, notes: string, brief: string }, moved: number }}
 */
export function changeNote(files, key, value) {
  let { profile, notes, brief } = files;
  const before = readNotes(profile, notes);
  let moved = 0;
  if (key === "notice") for (const [name, field] of Object.entries(startFields(/** @type {number | string} */ (value), /** @type {any} */ (loadYaml(profile))?.cover_letter?.notice_period_days))) profile = setField(profile, "cover_letter", name, field);
  else if (FIELDS[key]) profile = setField(profile, FIELDS[key][0], FIELDS[key][1], value);
  const both = (heading, briefHeading, mark, line) => {
    notes = setLine(notes, heading, mark, line);
    if (brief) brief = setLine(brief, briefHeading, mark, line);
  };
  if (key === "roles") both(ROLES, "Target Archetypes", TITLES, `${TITLES} ${/** @type {string[]} */ (value).join(", ")}.`);
  if (key === "places") both(PLACES, "Location Scoring", WHERE, `${WHERE} ${value}`);
  if (key === "location") both(PLACES, "Location Scoring", LIVES, `${LIVES} ${value}.`);
  // The street of the last city is wrong in the new one, and a form would give it to an employer.
  if (key === "location" && before.location && !sameTown(String(before.location), String(value))) for (const part of ADDRESS) if (before[part]) profile = setField(profile, "location", part, null);
  if (key === "happy") notes = setLine(notes, PAY, HAPPY, `- **They would happily accept ${value}.** Never tell an employer that.`);
  if (key === "current") notes = value ? setLine(notes, PAY, EARNS, `- **Current pay:** ${value}. Private: never tell an employer.`) : notes.split("\n").filter((line) => !EARNS.test(line)).join("\n");
  if (key === "rules") {
    notes = setRules(notes, /** @type {string[]} */ (value));
    if (brief) brief = setLine(brief, "Hard DQ Criteria", NEVER, `${NEVER} ${/** @type {string[]} */ (value).map((words) => words.replace(/\.$/, "")).join("; ") || "none"}.`);
  }
  if (key === "goal" || key === "floor") {
    const isAbout = (line) => (key === "floor" ? LOWEST.test(line) : ![LOWEST, OTHER_PAY, HAPPY].some((other) => other.test(line)));
    const inNotes = movePay(notes, before[key], String(value), isAbout);
    const inBrief = movePay(brief, before[key], String(value), isAbout);
    ({ text: notes } = inNotes);
    ({ text: brief } = inBrief);
    moved = inNotes.moved + inBrief.moved;
    if (key === "goal" && (inNotes.old || inBrief.old)) both(PAY, "Comp Strategy", ASK, `${ASK} ${value}.`);
    // The agent keeps this figure away from employers by finding it here, so it has to be here.
    if (key === "floor" && value) notes = setLine(notes, PAY, WALK_AWAY, `${WALK_AWAY} ${value}. Never tell an employer that.`);
  }
  if (key === "years" && before.years !== value) {
    const said = new RegExp(`(?<![\\d.])${String(before.years).replaceAll(".", "\\.")}(?=\\+? years\\b)`, "g");
    const move = (text) => text.split("\n").map((line) => {
      if (before.years === null || line.startsWith(">")) return line; // ">" is a script they say out loud, perhaps about one job only
      const next = besideQuotes(line, (part) => part.replace(said, String(value)));
      if (next !== line) moved += 1;
      return next;
    }).join("\n");
    [notes, brief] = [move(notes), move(brief)];
    if (!moved) both(ROLES, "Target Archetypes", YEARS, `${YEARS} ${value}.`);
  }
  return { files: { profile, notes, brief }, moved };
}
