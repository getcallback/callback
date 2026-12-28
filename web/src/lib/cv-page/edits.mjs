// Changes to a CV. Each takes the CV and returns a new one, so undo only has to keep the old ones.
import { joinLines, plain, splitLine } from "./paper.mjs";

/** @typedef {import("./types").Cv} Cv */

const keysOf = (path) => path.split(".").map((key) => (/^\d+$/.test(key) ? Number(key) : key));
export const getAt = (cv, path) => keysOf(path).reduce((value, key) => value?.[key], cv);

/** @param {Cv} cv @returns {Cv} */
export function setAt(cv, path, value) {
  const put = (node, [key, ...rest]) => {
    const copy = Array.isArray(node) ? [...node] : { ...node };
    copy[key] = rest.length ? put(node[key], rest) : value;
    return copy;
  };
  return put(cv, keysOf(path));
}

/** The list an item is in and its place there: "experience.0.bullets.2" is 2 in "experience.0.bullets". */
export function placeOf(item) {
  const dot = item.lastIndexOf(".");
  return { list: item.slice(0, dot), at: Number(item.slice(dot + 1)) };
}

const isBullet = (item) => /^(?:experience|projects)\.\d+\.bullets\.\d+$/.test(item);
const EMPTY = { projects: { name: "", description: "" }, awards: { title: "", org: "" }, skills: { category: "", items: "" }, competencies: "" };

/** @param {Cv} cv @returns {{ cv: Cv, item: string } | null} null when it is already at the end */
export function moveItem(cv, item, to) {
  const { list, at } = placeOf(item);
  const all = getAt(cv, list);
  if (to < 0 || to >= all.length || to === at) return null;
  const next = all.filter((_, n) => n !== at);
  next.splice(to, 0, all[at]);
  return { cv: setAt(cv, list, next), item: `${list}.${to}` };
}

/** A job keeps one empty bullet, so there is always a line to click. @param {Cv} cv */
export function removeItem(cv, item) {
  const { list, at } = placeOf(item);
  const next = getAt(cv, list).filter((_, n) => n !== at);
  return setAt(cv, list, next.length || !/^experience\.\d+\.bullets$/.test(list) ? next : [""]);
}

/** @param {Cv} cv @param {string} item @param {unknown} [value] empty unless given @returns {{ cv: Cv, item: string } | null} */
export function addAfter(cv, item, value) {
  const { list, at } = placeOf(item);
  const entry = value ?? (isBullet(item) ? "" : EMPTY[list]);
  if (entry === undefined) return null;
  const next = [...getAt(cv, list)];
  next.splice(at + 1, 0, entry);
  return { cv: setAt(cv, list, next), item: `${list}.${at + 1}` };
}

/** Enter inside a bullet: what is after the caret becomes the next bullet. @param {Cv} cv @param {string} item @param {number} offset */
export function splitBullet(cv, item, offset) {
  const [left, right] = splitLine(getAt(cv, item), offset);
  return addAfter(setAt(cv, item, left), item, right);
}

/** Backspace at the start of a bullet: it joins the one above. @param {Cv} cv */
export function joinWithPrevious(cv, item) {
  const { list, at } = placeOf(item);
  if (at === 0) return null;
  const above = getAt(cv, `${list}.${at - 1}`);
  const joined = joinLines(above, getAt(cv, item));
  return { cv: removeItem(setAt(cv, `${list}.${at - 1}`, joined), item), item: `${list}.${at - 1}`, offset: plain(above).length + (above && getAt(cv, item) && !/\s$/.test(above) ? 1 : 0) };
}

/** Every line that can be edited, in page order. @param {Cv} cv @returns {{ path: string, text: string }[]} */
export function linesOf(cv) {
  const lines = [];
  const add = (path) => { if (typeof getAt(cv, path) === "string") lines.push({ path, text: getAt(cv, path) }); };
  add("candidate.title");
  add("summary");
  cv.competencies?.forEach((_, n) => add(`competencies.${n}`));
  cv.experience.forEach((job, n) => { add(`experience.${n}.context`); job.bullets.forEach((_, b) => add(`experience.${n}.bullets.${b}`)); });
  cv.projects?.forEach((project, n) => { add(`projects.${n}.name`); add(`projects.${n}.description`); project.bullets?.forEach((_, b) => add(`projects.${n}.bullets.${b}`)); add(`projects.${n}.tech`); });
  cv.awards?.forEach((_, n) => { add(`awards.${n}.title`); add(`awards.${n}.org`); });
  cv.skills?.forEach((_, n) => { add(`skills.${n}.category`); add(`skills.${n}.items`); });
  return lines;
}

/** Whether a line leaves half a row white. One row may be shorter than two may end: a short line is quick to read. @param {{ rows: number, last: number } | null} row */
export const loose = (row) => Boolean(row) && row.last < (row.rows > 1 ? 0.5 : 0.6);

/** "In 2024", "March 2024" and "(2024)" are years. "2000 teachers" is not. */
const YEAR = /(?:\b(?:in|since|from|to|until|by|during|of|early|late|mid|spring|summer|autumn|fall|winter|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)\.?\s+|\()(?:19|20)\d\d\b/gi;
const FIGURE = /(?<![\p{L}\d.-])\d|\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|dozens?|half|third|quarter|halv(?:ed|ing)|doubl(?:ed|ing)|tripl(?:ed|ing)|twice|hundreds?|thousands?|millions?)\b/iu;
/** The lines about work that name no figure: the first to ask about, because a number is what an employer remembers. @param {Cv} cv @returns {{ path: string, text: string }[]} */
export const withoutFigure = (cv) => linesOf(cv).filter(({ path, text }) => /\.bullets\.|^projects\.\d+\.description$/.test(path) && text.split(/\s+/).length > 3 && !FIGURE.test(plain(text).replace(YEAR, "")));

/** What a project was: the line under its name, and its bullets. @param {{ description?: string, bullets?: string[] }} project @returns {string[]} */
export const projectLines = ({ description, bullets = [] }) => [description ?? "", ...bullets].filter(Boolean);

const words = (text) => new Set((plain(text).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.+#%]*/gu) ?? []).map((word) => word.replace(/\.+$/, "")).filter((word) => word.length > 3 || /\d/.test(word)));

/** How much of `text` is also in `other`, 0 to 1. */
export function overlap(text, other) {
  const wanted = words(text);
  if (!wanted.size) return 0;
  const found = words(other);
  return [...wanted].filter((word) => found.has(word)).length / wanted.size;
}

/** The line on the page that still says what `quote` says, after any edits. @param {Cv} cv @returns {string | null} */
export function lineSaying(cv, quote) {
  if (!quote) return null;
  const [best] = linesOf(cv).map(({ path, text }) => ({ path, score: plain(text) === plain(quote) ? 2 : overlap(quote, text) })).sort((a, b) => b.score - a.score);
  return best?.score >= 0.6 ? best.path : null;
}

/** Whether a need stands only in a list of words there. That a tool is named proves no work with it. @param {string | null} path what `lineSaying` found */
export const onlyListed = (path) => /^(?:skills|competencies)\./.test(path ?? "");

const asDates = (text) => plain(text).toLowerCase().replace(/[–—]/g, "-").replace(/\s+/g, "");
/** What proves a need when no line of `linesOf` says it, because it cannot be edited: when they worked ("4+ years"), or what they studied. @param {Cv} cv @returns {"dates" | "studies" | null} */
export function byFacts(cv, quote) {
  if (quote && [...(cv.education ?? []), ...(cv.certifications ?? [])].some((one) => overlap(quote, [one.title, one.org, one.year, one.description].join(" ")) >= 0.6)) return "studies";
  const parts = (quote ?? "").split(/[;\n]/).map(asDates).filter(Boolean);
  const worked = cv.experience.map((job) => asDates(job.dates));
  return parts.length > 0 && parts.every((part) => worked.includes(part)) ? "dates" : null;
}

export const tidy = (text) => String(text ?? "").replace(/\*\*(\s*)([^*]*?)(\s*)\*\*/g, (_, before, inner, after) => (inner ? `${before}**${inner}**${after}` : before || after)).replace(/\s+/g, " ").trim();
const tidyAll = (entry, keys) => Object.fromEntries(keys.map((key) => [key, tidy(entry[key])]).filter(([, value]) => value));
const tidyBullets = ({ bullets }) => (Array.isArray(bullets) ? bullets : []).slice(0, 40).map(tidy).filter(Boolean);
const jobKey = (job) => [job.company, job.role, job.dates].join("|");
const list = (value) => (Array.isArray(value) ? value.slice(0, 40).filter((entry) => entry && typeof entry === "object") : []);

/**
 * What the editor sent, laid over what it may not change. Contact details, jobs, their dates, education
 * and certificates come from `known`, the CVs and history on disk, whatever the request says.
 * @param {Cv} stored @param {Cv} sent @param {Cv[]} known @returns {Cv}
 */
export function withEdits(stored, sent, known) {
  const jobs = new Map(known.flatMap((cv) => cv.experience).map((job) => [jobKey(job), job]));
  const certificates = new Map(known.flatMap((cv) => cv.certifications ?? []).map((cert) => [cert.title, cert]));
  const { summary, competencies, ...rest } = stored;
  const named = new Set(list(sent.experience).map(jobKey));
  const unnamed = stored.experience.filter((job) => !named.has(jobKey(job)));
  /** The job as it is on disk. One whose name or date was put right after they opened the page is the job there that the page does not name. */
  const onDisk = (job) => {
    if (jobs.has(jobKey(job))) return jobs.get(jobKey(job));
    const alike = (other) => ["company", "role", "dates"].filter((fact) => other[fact] === job[fact]).length;
    const [closest] = unnamed.filter(alike).sort((a, b) => alike(b) - alike(a));
    return closest && unnamed.splice(unnamed.indexOf(closest), 1)[0];
  };
  const experience = list(sent.experience).map((job) => [job, onDisk(job)]).filter(([, found]) => found).map(([job, { context, ...facts }]) => {
    return { ...facts, ...tidyAll(job, ["context"]), bullets: tidyBullets(job) };
  });
  return {
    ...rest,
    candidate: { ...stored.candidate, title: tidy(sent.candidate?.title) },
    ...(tidy(sent.summary) ? { summary: tidy(sent.summary) } : {}),
    ...(competencies ? { competencies: (Array.isArray(sent.competencies) ? sent.competencies : []).map(tidy).filter(Boolean) } : {}),
    experience,
    projects: list(sent.projects).map((project) => ({ ...tidyAll(project, ["name", "badge", "description", "tech"]), ...(tidyBullets(project).length && { bullets: tidyBullets(project) }) })).filter((project) => project.name),
    skills: list(sent.skills).map((row) => tidyAll(row, ["category", "items"])).filter((row) => row.items),
    awards: list(sent.awards).map((award) => tidyAll(award, ["title", "org", "year", "url"])).filter((award) => award.title),
    certifications: list(sent.certifications).map((cert) => certificates.get(cert.title)).filter(Boolean),
  };
}
