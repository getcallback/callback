// Finds the thing a "left out" note talks about, in the approved CV or cv.md, so one click can put it on the page. The last part does the same for all that their history has and the page has not.
import { KEYS, addAfter, hide, isBlank, linesOf, overlap, projectLines, relook } from "./edits.mjs";
import { plain } from "./paper.mjs";
import { datesAlike, periodKey } from "./periods.mjs";

/** @typedef {import("./types").Cv} Cv @typedef {import("./types").Extra} Extra @typedef {import("./types").History} History */

const SECTIONS = [[/experience|employment/i, "experience"], [/project|experiment|case.?stud|open.?source/i, "projects"], [/publication|talk|award|hono/i, "awards"], [/certif|\bcourses\b/i, "certifications"], [/skill/i, "skills"]];
const flat = (text) => text.toLowerCase().replace(/[–—]|--/g, "-").replace(/\s+/g, " ");
const LINK = /\s*\[[^\]]*\]\((https?:[^)\s]+)\)\s*\.?\s*$/;

function readBullet(kind, text, job) {
  const url = LINK.exec(text)?.[1];
  const bare = text.replace(LINK, "").trim();
  if (kind === "experience") return job && { job, entry: text };
  if (kind === "certifications") return { entry: { title: bare, ...(url ? { url } : {}) } };
  if (kind === "awards") {
    const [title, org] = text.split(/\s+(?:--|—|–)\s+/);
    return { entry: { title, ...(org ? { org } : {}) } };
  }
  const [, name, date, about] = /^\*\*(.+?):?\*\*\s*(?:\(([^)]*\d[^)]*)\))?\s*(?:--|—|–|:)?\s*(.*)$/s.exec(bare) ?? [null, bare, null, ""];
  if (kind === "skills") return { entry: { category: name, items: about.replace(/,(?![^(]*\))\s*/g, " | ") } };
  const [tool, ...what] = name.split(/:\s*/);
  return { entry: { name: `${url ? `[${tool}](${url})` : tool}${what.length ? `: ${what.join(": ")}` : ""}`, ...(date ? { badge: date } : {}), description: about } };
}

const textOf = (kind, entry) => (typeof entry === "string" ? entry : [entry.name, entry.title, ...projectLines(entry), entry.category, entry.items, kind === "awards" ? entry.org : ""].filter(Boolean).join(" "));

/** Everything in their history that could go on a CV. @param {string} markdown cv.md @param {Cv} approved @returns {Extra[]} */
export function historyOf(markdown, approved) {
  const jobs = approved.experience.map((job) => ({ ...job, bullets: [] }));
  const found = approved.experience.flatMap((job, n) => job.bullets.map((entry) => ({ list: "experience", job: jobs[n], entry })));
  for (const list of ["projects", "awards", "certifications", "skills"]) for (const entry of approved[list] ?? []) found.push({ list, job: null, entry });
  let kind = null, heading = "", inList = false;
  for (const line of markdown.split("\n")) {
    if (/^## /.test(line)) { kind = SECTIONS.find(([name]) => name.test(line))?.[1] ?? null; heading = ""; continue; }
    if (!kind || !line.trim()) continue;
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)?.[1];
    if (!bullet) { heading = inList ? line : `${heading}\n${line}`; inList = false; continue; }
    inList = true;
    const about = flat(heading);
    const read = readBullet(kind, bullet, jobs.find((job) => about.includes(flat(job.company)) && about.includes(flat(job.dates))));
    if (read) found.push({ list: kind, job: null, ...read });
  }
  return /** @type {Extra[]} */ (found.map((extra) => ({ ...extra, text: plain(textOf(extra.list, extra.entry)) })));
}

const missingSkills = (cv, items) => items.split(" | ").filter((skill) => !cv.skills?.some((row) => row.items.toLowerCase().includes(skill.toLowerCase())));

/**
 * Where a left-out note stands now: "on" the page, "off" it and ready to go back, or a "detail" of
 * something that is on the page, which takes a rewrite.
 * @param {Cv} cv @param {string} what @param {Extra | null} extra @returns {"on" | "off" | "detail"}
 */
export function standing(cv, what, extra) {
  if (extra?.list === "certifications") return cv.certifications?.some((cert) => cert.title === /** @type {any} */ (extra.entry).title) ? "on" : "off";
  if (extra?.list === "skills") return missingSkills(cv, /** @type {any} */ (extra.entry).items).length ? "off" : "on";
  const items = [...cv.experience.flatMap((job) => job.bullets), ...(cv.projects ?? []).map((project) => textOf("projects", project)), ...(cv.awards ?? []).map((award) => textOf("awards", award))];
  if (items.some((text) => overlap(what, text) >= 0.8)) return "on";
  return extra && !linesOf(cv).some(({ path, text }) => plain(text).length > 15 && !path.startsWith("skills") && overlap(text, extra.text) >= 0.6) ? "off" : "detail";
}

/** @param {string} what @param {Extra[]} history @returns {Extra[]} the things it names, or [] when it is only a detail */
export function namedIn(what, history) {
  if (/^skills?\s*:/i.test(what)) {
    const names = what.replace(/^skills?\s*:\s*/i, "").split(/,\s*|\s+and\s+/).map((name) => name.trim()).filter(Boolean);
    const rows = history.filter((extra) => extra.list === "skills").map((extra) => ({ extra, hits: names.filter((name) => extra.text.toLowerCase().includes(name.toLowerCase())).length })).sort((a, b) => b.hits - a.hits);
    const items = names.map((name) => name[0].toUpperCase() + name.slice(1)).join(" | ");
    return [{ list: "skills", job: null, text: items, entry: { category: /** @type {any} */ (rows[0]?.extra.entry)?.category ?? "Skills", items } }];
  }
  const certificates = history.filter((extra) => extra.list === "certifications" && what.toLowerCase().includes(extra.text.toLowerCase()));
  if (certificates.length) return [...new Map(certificates.map((extra) => [extra.text, extra])).values()];
  const [best] = history.filter((extra) => extra.list !== "skills" && extra.list !== "certifications").map((extra) => ({ extra, score: overlap(what, extra.text) })).sort((a, b) => b.score - a.score);
  return best?.score >= 0.6 ? [best.extra] : [];
}

/** Put it where it belongs: its own job, its own section, or the skills row on the same subject. @param {Cv} cv @param {Extra} extra @returns {{ cv: Cv, item: string }} */
export function putOnPage(cv, extra) {
  const put = placed(cv, extra);
  return { ...put, cv: relook(cv, datesAlike(put.cv)) };
}
/** @param {Cv} cv @param {Extra} extra @returns {{ cv: Cv, item: string }} */
function placed(cv, extra) {
  if (extra.list === "experience") {
    const at = cv.experience.findIndex((job) => job.role === extra.job?.role && periodKey(job.dates) === periodKey(extra.job?.dates));
    if (at >= 0) {
      const bullets = [...cv.experience[at].bullets.filter(Boolean), /** @type {string} */ (extra.entry)];
      return { cv: { ...cv, experience: cv.experience.map((job, n) => (n === at ? { ...job, bullets } : job)) }, item: `experience.${at}.bullets.${bullets.length - 1}` };
    }
    // shortcut: a job left out altogether goes back last, which is right while only the oldest jobs are ever left out.
    return { cv: { ...cv, experience: [...cv.experience, { .../** @type {any} */ (extra.job), bullets: [extra.entry] }] }, item: `experience.${cv.experience.length}.bullets.0` };
  }
  const all = /** @type {any[]} */ (cv[extra.list] ?? []);
  if (extra.list === "skills") {
    const { category, items } = /** @type {{ category: string, items: string }} */ (extra.entry);
    const entry = { category, items: missingSkills(cv, items).join(" | ") };
    const row = all.findIndex((skill) => overlap(entry.category, skill.category ?? "") >= 0.5 || overlap(skill.category ?? "", entry.category) >= 0.5);
    if (row >= 0) return { cv: { ...cv, skills: all.map((skill, n) => (n === row ? { ...skill, items: `${skill.items} | ${entry.items}` } : skill)) }, item: `skills.${row}` };
    return { cv: { ...cv, skills: [...all, entry] }, item: `skills.${all.length}` };
  }
  return { cv: { ...cv, [extra.list]: [...all, extra.entry] }, item: `${extra.list}.${all.length}` };
}

/** Their history as `firstCv` reads it has no bold words. These are the same lines as they stand in the file. @param {string} markdown cv.md @param {History} read @returns {History} */
export function inBold(markdown, read) {
  const lines = new Map(markdown.split(/\r?\n/).flatMap((line) => {
    const words = /^\s*[-*•]\s+(.*)$/.exec(line)?.[1];
    return words?.includes("**") ? [words, words.replace(/^\*\*.+?\*\*\s*(?:\([^)]*\))?\s*(?:--|—|:)?\s*/, "")].map((text) => [plain(text), text]) : [];
  }));
  const bold = (/** @type {string} */ text) => lines.get(plain(text)) ?? text;
  return { ...read, experience: read.experience.map((job) => ({ ...job, bullets: job.bullets.map(bold) })), projects: read.projects?.map((project) => ({ ...project, description: bold(project.description ?? "") })) };
}

/** @typedef {{ list: "experience" | "projects" | "awards" | "certifications" | "education", at: number, name: string, about: string }} Off `at`: its place in that list of their history. */
const BACK = /** @type {const} */ (["experience", "projects", "education", "certifications", "awards"]);
/** Where each entry of their history stands in the same list of the page, or -1. @param {Cv} cv @param {History} history @param {Off["list"]} list @returns {number[]} */
function placesOn(cv, history, list) {
  const page = (cv[list] ?? []).map((/** @type {any} */ entry) => ({ ...entry, ...entry.was }));
  const says = (/** @type {any} */ entry, /** @type {string[]} */ facts) => flat(facts.map((fact) => periodKey(plain(entry[fact] ?? ""))).join("|"));
  const all = (/** @type {any} */ entry) => ["title", "org", "year", "name", "description"].map((fact) => entry[fact] ?? "").join(" ");
  const ways = list === "experience" ? [KEYS.experience, KEYS.experience.slice(0, 2)].map((facts) => (/** @type {any} */ one, /** @type {any} */ other) => says(one, facts) === says(other, facts))
    : [(/** @type {any} */ one, /** @type {any} */ other) => says(one, ["name", "title"]) === says(other, ["name", "title"]), (/** @type {any} */ one, /** @type {any} */ other) => overlap(all(one), all(other)) >= 0.8];
  const places = (history[list] ?? []).map(() => -1);
  for (const same of ways) places.forEach((place, n) => { if (place < 0) places[n] = page.findIndex((/** @type {any} */ entry, /** @type {number} */ at) => !places.includes(at) && same(history[list]?.[n], entry)); });
  return places;
}
/** What their history has and the page has not, or no more. @param {Cv} cv @param {History} history @returns {Off[]} */
export const offPage = (cv, history) => BACK.flatMap((list) => placesOn(cv, history, list).flatMap((place, at) => {
  if (place >= 0) return [];
  const { role, company, dates, name, badge, title, org, year } = /** @type {any} */ (history[list]?.[at]);
  return [{ list, at, name: plain(role || name || title), about: [company || org, dates || year || badge].filter(Boolean).join(", ") }];
}));
/** Put it back, between what stands before it and after it in their history. @param {Cv} cv @param {History} history @param {Off} off @returns {{ cv: Cv, item: string }} */
export function putBack(cv, history, { list, at }) {
  const page = hide({ ...cv, experience: cv.experience.filter((job) => !isBlank(job)) }, list, false);
  const all = /** @type {any[]} */ (page[list] ?? []);
  const after = placesOn(page, history, list).slice(at + 1).filter((place) => place >= 0);
  const to = after.length ? Math.min(...after) : all.length;
  const put = /** @type {{ cv: Cv, item: string }} */ (addAfter({ ...page, [list]: all }, `${list}.${to - 1}`, history[list]?.[at]));
  return { ...put, cv: relook(put.cv, datesAlike(put.cv)) };
}
