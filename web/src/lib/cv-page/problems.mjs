// The engine's fact check in the user's words: which line, and why it cannot stay. Without a `why`, or when it is `open`, it can once their history has it.
import { inDigits } from "../money.mjs";
import { factsIn, getAt, linesOf } from "./edits.mjs";
import { onPage, plain } from "./paper.mjs";
import { CAN_GO } from "./your-word.mjs";

/** The check says "1300 nurses" and "2 wards" where the line says "1,300 nurses" and "two wards". */
export const flat = (text) => inDigits(plain(text)).toLowerCase().replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(/[^\p{L}\p{N}%$.]+/gu, " ").trim();

const asNew = (value) => [`“${value}” is new to me. Is it true?`];
const theySay = (source) => (source ? `Your work says: “${source}”` : "Use the verb from Your work.");
const REASONS = {
  metric: asNew, tool: asNew, award: asNew,
  employer: (value) => [`Your work does not mention “${value}”. Is it true?`],
  title: (value) => [`Your work does not say that you were “${value}”. Is it true?`],
  authorship: (value) => [`Your work does not say you made “${value}”. Is it true?`],
  scope: (value, source) => [`“${value}” claims more than Your work does. Is it true?`, theySay(source)],
  drift: (value, source) => [`“${value}” is not what Your work says. Is it true?`, theySay(source)],
  hidden: (value) => [`Your work marks “${value}” as private.`, "Take it out."],
  "ask-first": (value) => [`Your work says to ask before using “${value}”.`, "Take it out, or change that note in Your work."],
};

/** What an entry of a list cannot be without. Saving leaves out one that lacks it, so with other words in it they are asked first. @type {[string, string, string, string][]} */
const NEEDS = [
  ["projects", "name", "A project has no name.", "Write one, or take the project off the page."],
  ["awards", "title", "An award or talk has no title.", "Write one, or take it off the page."],
  ["skills", "items", "A row of skills has no skill in it.", "Write one, or take the row off the page."],
  ["more", "lines", "Your own section has no line under its name.", "Write one, or take the section off the page."],
];

const MONTHS = ["jan", "feb", "mar mär", "apr", "may mai", "jun", "jul", "aug", "sep", "oct okt", "nov", "dec dez"];
/** "2022 - 2020", "Aug 2021 - Mar 2021" and "08/2021 - 03/2021" end before they begin. A month I cannot read counts for nothing. @param {string} [dates] */
export function runsBackwards(dates = "") {
  const at = "(?:(\\p{L}{3}|\\d{1,2})(?:\\p{L}*\\.? |[/.]))?((?:19|20)\\d\\d)";
  const [, month, from, last, to] = plain(String(dates)).match(new RegExp(`(?<!\\d)${at} *(?:[-–—]|to|until|bis) *${at}(?!\\d)`, "iu")) ?? [];
  const [first, second] = [month, last].map((name = "-") => (/\d/.test(name) ? name - 1 : MONTHS.findIndex((one) => one.includes(name.toLowerCase()))));
  return Boolean(to) && (to < from || (to === from && second >= 0 && second < first));
}

/** What a CV cannot be without, before anything is checked: the first thing they left empty, or a date that cannot be. @param {import("./types").Cv} stored @param {import("./types").Cv} sent @returns {import("./types").Problem | null} */
export function missingOn(stored, sent) {
  const empty = (text) => !plain(String(text ?? "")).trim();
  if (empty(sent.candidate?.name)) return { path: "candidate.name", title: "Your name is not on the page.", why: "Write it at the top." };
  if (empty(sent.candidate?.title) && !empty(stored.candidate.title)) return { path: "candidate.title", title: "There is nothing under your name.", why: "Write the job title you go by." };
  const nameless = (Array.isArray(sent.more) ? sent.more : []).findIndex(({ name, lines }) => empty(name) && lines.some((words) => !empty(words)));
  if (nameless >= 0) return { path: `more.${nameless}.name`, title: "Your own section has no name.", why: "Write one above its lines, such as “Volunteering”." };
  const none = (value) => [value ?? ""].flat().every(empty);
  for (const [kind, fact, title, why] of NEEDS) {
    const at = onPage(sent, kind) || kind === "more" ? [sent[kind] ?? []].flat().findIndex((entry) => none(entry?.[fact]) && Object.entries(entry ?? {}).some(([key, value]) => key !== "id" && !none(value))) : -1;
    if (at >= 0) return { path: `${kind}.${at}.${fact === "lines" ? (sent.more[at].lines?.length ? "lines.0" : "name") : fact}`, title, why };
  }
  for (const [kind, fact] of [["experience", "dates"], ["education", "year"]]) {
    const at = (sent[kind] ?? []).findIndex((entry) => runsBackwards(entry?.[fact]));
    if (at >= 0) return { path: `${kind}.${at}.${fact}`, title: `“${plain(sent[kind][at][fact])}” ends before it begins.`, why: "Write the first date first, or put the year right." };
  }
  for (const { path, was, now } of factsIn(sent).entries) {
    const gone = Object.keys(now).find((fact) => empty(now[fact]) && !CAN_GO.includes(fact));
    if (gone) return { path: path.replace(/[^.]+$/, gone), title: `“${plain(was[gone])}” is gone from the page.`, why: `Write it again, or take the whole ${path.startsWith("experience") ? "job" : "entry"} off the page.` };
  }
  return null;
}

/**
 * @param {{ invented?: string[], unsupportedFacts?: { kind: string, value: string, line?: string, sourceLine?: string, title?: string, why?: string }[], forbidden?: string[] }} facts
 * @param {import("./types").Cv} cv
 * @returns {(import("./types").Problem & { claim?: string })[]} `claim`: the words that are new, when a word of theirs can settle it
 */
export function inWords({ invented = [], unsupportedFacts = [], forbidden = [] }, cv) {
  const lines = linesOf(cv).map(({ path, text }) => ({ path, text: flat(text) }));
  const where = (...quotes) => {
    for (const quote of quotes.map((text) => flat(text ?? "")).filter(Boolean)) {
      const hit = lines.find(({ text }) => text && (text.includes(quote) || (text.length > 20 && quote.includes(text))));
      if (hit) return hit.path;
    }
    return null;
  };
  /** The check says "47 customers" where the line says "47 clients". The figure finds it, when only one line has it. */
  const withFigure = (value) => {
    const [figure] = flat(value).match(/\d+(?:[ .]\d+)*%?/) ?? [];
    const alone = figure && new RegExp(`(?<![\\d.] ?)${figure.replaceAll(".", "\\.")}(?! ?\\d)`);
    const has = lines.filter(({ text }) => alone && alone.test(text));
    return has.length === 1 ? has[0].path : null;
  };
  /** Their own words, and not the question I asked them, which stands in front of an answer in the file. */
  const theirs = (source) => source?.replace(/^[-*]\s+/, "").replaceAll("**", "").replace(/:?\s*\bAsked "[^]*$/, "");
  const say = (kind, value, quote, source) => {
    const path = where(quote, value) ?? (kind === "metric" ? withFigure(value) : null);
    // The check gives a whole line in small letters. They read it as it stands on the page.
    const own = path && plain(String(getAt(cv, path) ?? ""));
    const [title, why = ""] = (REASONS[kind] ?? REASONS.metric)(own && flat(own).replace(/\.$/, "") === flat(value) ? own : value, theirs(source));
    const open = kind === "drift" || kind === "scope";
    return { path, title, why, ...(open && { open }), ...((open || !why) && { claim: value }) };
  };
  return [
    ...invented.map((value) => say("metric", value)),
    ...unsupportedFacts.map(({ kind, value, line, sourceLine, title, why }) => (kind === "headline" ? { path: "candidate.title", title: title ?? "", why: why ?? "" } : say(kind, value, line, sourceLine))),
    ...forbidden.map((value) => ({ path: where(value), title: `You asked me to keep “${value}” out of your CV.`, why: "Take it out." })),
  ];
}
