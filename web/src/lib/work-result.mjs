/** Where the result of a finished piece of work is, and whether they have still to see it. */

import { unnamed } from "./applications.mjs";
import { waitWords } from "./when-back.mjs";

/** @typedef {{ id: string, kind: string, subject: string, label: string, status: string, endedAt?: string, seen?: boolean, final?: boolean, input?: { auto?: boolean } | null, result?: Record<string, unknown> | null }} Item */

const company = (/** @type {string} */ name) => `/companies?company=${encodeURIComponent(name)}`;

/** @param {Pick<Item, "kind" | "subject" | "result">} item @returns {[href: string, label: string] | null} */
export function resultOf({ kind, subject, result }) {
  if (result?.report) return [`/applications/${result.report}`, "Open the application"];
  if (kind === "alert") return ["/jobs/alerts", "See the jobs"];
  if (kind === "reply") return [`/applications/${Number(subject)}`, "See what they wrote"];
  if (kind === "mail") return ["/settings#emails", "See your folder"];
  if (kind === "gmail") return ["/settings#gmail", "See your Gmail"];
  if (result?.job) return [`/jobs?job=${result.job}`, "See the job"];
  if (kind === "ask") return result?.friend ? ["/you#people", "Read your note"] : [company(String(result?.company)), "Read the message"];
  if (/^(research|pitch)$/.test(kind)) return [company(subject), "See what I found"];
  if (/^(morning|find|read|wider)$/.test(kind)) return ["/jobs", "See the jobs"];
  if (/^(message|people|offer|reason|pay|settle|test|check)$/.test(kind)) return [`/applications/${Number(subject)}`, "Open the application"];
  if (kind === "weigh") return ["/applications/offers", "See your offers"];
  if (kind === "interview") return ["/interviews", "See your interviews"];
  if (kind === "plan") return [`/interviews?application=${Number(subject)}`, "Read your plan"];
  if (kind === "skills") return ["/you#learn", "See what to learn"];
  if (kind === "lines") return result?.lines?.length ? ["/you/talk", "Read them"] : result?.stories ? ["/you/work", "Read it"] : ["/you#told", "See what you told me"];
  if (kind === "work") return ["/you/work", "See what I found"];
  if (kind === "profiles") return ["/you/profiles", "Read them"];
  return /^[0-9a-f]{12}$/.test(subject) ? [`/jobs?job=${subject}`, "See the job"] : null;
}

/** What a piece of work is called wherever they read it. "?" stands for an employer that the post does not name. @param {Pick<Item, "kind" | "label">} item */
export const nameOf = ({ kind, label }) => (kind === "prepare" ? label.replace(/^\?(?=: application$)/, "an application").replace(/^(.+): application$/, "Getting $1 ready") : label.replace(/^\?(?=:|$)/, "Company not named"));

/** What to show of the work. Filing how an application ended, choosing what to ask them and listing jobs on sites that I may not read are my own bookkeeping, so they are said only when they fail. @template {Pick<Item, "kind" | "status">} T @param {T[]} work */
export const worthSaying = (work) => work.filter(({ kind, status }) => !/^(links|outcome|talk)$/.test(kind) || status === "failed");

/** What stands under Applications before the first one is there. @param {{ status: string, company: string, error?: string | null }[]} making */
export function firstsWords(making) {
  const [firsts, wait, each] = making.length > 1 ? ["applications", "wait", "Each one is"] : ["application", "waits", "It is"];
  return making.every(({ status }) => status === "waiting") ? { title: `Your first ${firsts} ${wait} for Claude.`, why: waitWords(making[0].error) }
    : { title: `I am getting your first ${firsts} ready.`, why: `${making.map(({ company }) => company).join(", ")}. ${each} here once its CV and letter are done.` };
}

/** What ended before it was done, and not because they stopped it. A look in their Gmail comes again by itself, so it is said only when it cannot. @template {Pick<Item, "kind" | "status" | "final"> & { stopped?: boolean }} T @param {T[]} work */
export const brokeOff = (work) => worthSaying(work).filter(({ kind, status, stopped, final }) => status === "failed" && !stopped && (kind !== "gmail" || final));

/** The work that broke off for the job a step of Today is about. Two lines for one job read as two. @template {Pick<Item, "kind" | "label">} T @param {{ kind: string, company: string }} step @param {T[]} broke */
export const stoppedFor = (step, broke) => (step.kind === "looked" ? broke.find(({ kind, label }) => kind === "prepare" && label === `${step.company}: application`) : undefined);

/** Am I looking for new jobs with this? @param {Pick<Item, "kind" | "status">} item */
const LOOKS = /^(morning|find|read|look|first)$/;
export const isLook = ({ kind, status }) => LOOKS.test(kind) && /^(queued|running)$/.test(status);
/** An application, or a part of one, that is not there yet. @param {Pick<Item, "kind" | "status">} item */
export const isMaking = ({ kind, status }) => /^(prepare|cv|letter)$/.test(kind) && /^(queued|running|waiting)$/.test(status);
/** One that goes on by itself once Claude or the internet is back. */
export const waitsToLook = ({ kind, status }) => LOOKS.test(kind) && status === "waiting";

/** What they asked for and Today says nowhere else. An application, a message and an offer are steps there already. @type {Record<string, (company: string, result: Record<string, unknown>) => string>} */
const READY = {
  alert: (_, { jobs, added }) => (jobs ? `I read your job alert. It names ${jobs === 1 ? "1 job" : `${jobs} jobs`}, and ${added || "none"} ${Number(added) > 1 ? "are" : "is"} new on your list.` : "I read the email you gave me, and found no jobs in it."),
  // One I began by myself and that my study stopped, after Today had called it a good job.
  prepare: (at) => `I looked closer at ${at}, and it is no clear yes any more.`,
  // What I read there by myself is news only when it needs them.
  mail: (_, { asks }) => (!asks ? "" : asks === 1 ? "An email you saved waits for you to say where it belongs." : `${asks} emails you saved wait for you to say where they belong.`),
  gmail: (_, { asks }) => (!asks ? "" : asks === 1 ? "An email in your Gmail waits for you to say which application it is about." : `${asks} emails in your Gmail wait for you to say which application they are about.`),
  reply: (at) => `${at} said no. It is with the closed ones now.`,
  add: (_, result) => (result?.name ? `I read the job you added: ${result.name}.` : "I read the job you added."), evaluate: (at, { score, was }) => (!was ? `I studied the job at ${at}.` : `I weighed the job at ${at} again, and ${was === score ? `it stays at ${Number(score).toFixed(1)}` : `it went from ${Number(was).toFixed(1)} to ${Number(score).toFixed(1)}`}.`), research: (at) => `I read about ${at}.`, pitch: (at) => `The job you could propose to ${at} is written.`,
  cv: (at, { kept }) => (kept ? `I wrote your CV for ${at} again. The new one did not read better, so the one you had stays.` : `Your new CV for ${at} is ready.`), review: (at) => `I read your CV as the hiring manager at ${at} would.`, letter: (at) => `Your new letter and answers for ${at} are ready.`,
  test: (at) => `The plan for the test from ${at} is ready.`, check: (at) => `I compared your work with the task from ${at}.`, skills: () => "I found what to learn next.", lines: (_, { lines, stories }) => (lines?.length ? "New lines for your CV wait for your yes." : stories ? "A new story for your interviews waits for your yes." : "I saved what you told me. It gave no new line for your CV."), profiles: () => "Your profiles for other sites are written.",
  work: (_, { lines, stories, questions }) => (lines ? `I looked through your work and found ${lines === 1 ? "a line" : `${lines} lines`} for your CV.` : stories ? `I looked through your work and found ${stories === 1 ? "a story" : `${stories} stories`} for your interviews.` : `I looked through your work and found no new line for your CV.${questions ? " I have questions about it." : ""}`),
  weigh: () => "I weighed your offers against what you want.",
  ask: (at) => `Your message to someone at ${at} is written.`,
};
/** After this it is old news, and Activity still has it. */
const NEWS_FOR_MS = 3 * 86_400_000;

/**
 * Finished work they have not opened yet, newest first.
 * @param {Item[]} work @param {number} [now]
 */
export const newsIn = (work, now = Date.now()) => work.flatMap((item) => {
  // A note to a friend has a step of its own on Today. What a company wrote has one too, but for a no that I saved from their folder of emails.
  const result = item.status === "done" && READY[item.kind] && (item.kind === "reply" ? item.result?.no : item.kind === "prepare" ? item.result?.why : !item.input?.auto) && !item.result?.friend ? resultOf(item) : null;
  if (!result || !(now - Date.parse(item.endedAt ?? "") < NEWS_FOR_MS) || item.seen) return [];
  const say = READY[item.kind](item.label.split(":")[0], item.result ?? {});
  return say ? [{ key: item.id, at: item.endedAt ?? "", say: unnamed(say), ...(item.kind === "prepare" && { why: String(item.result?.why) }), href: result[0], label: result[1] }] : [];
}).sort((a, b) => b.at.localeCompare(a.at));

/** Are they on the page a link leads to? @param {string} href @param {string} path @param {{ get(name: string): string | null }} search */
export function isAt(href, path, search) {
  const [page, query] = href.split("#")[0].split("?");
  return page === path && [...new URLSearchParams(query)].every(([name, value]) => search.get(name) === value);
}
