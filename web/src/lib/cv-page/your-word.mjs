// A fact put right on their main CV, and the line of their history that has to say it too.
import { getAt, linesOf, overlap, removeItem, setAt, sizeOf, tidy } from "./edits.mjs";
import { changeHistory, readHistory } from "../you/history.mjs";
import { plain } from "./paper.mjs";
import { otherWays } from "./periods.mjs";

/** @typedef {import("./types").Cv} Cv @typedef {{ path: string, start: string, was: string, now: string }} Right `start` is what stands before the words in the file: the sign of a list, and the name of a project. */

/** Lines that stand in one list: the points of one job, or what each project is. */
const placeOf = (/** @type {Cv} */ cv, /** @type {string} */ path) => {
  const [, job] = path.match(/^experience\.(\d+)\.bullets\.\d+$/) ?? [];
  if (job) return ["company", "role"].map((key) => cv.experience[Number(job)][key]).join("|");
  const [, project] = path.match(/^projects\.(\d+)\.description$/) ?? [];
  return project ? `project|${plain(cv.projects[Number(project)].name)}` : /^awards\.\d+\.title$/.test(path) ? "awards" : null;
};

/** What the line at `path` said before they changed it. Null when it is new, or when two lines could be the one. @param {Cv} stored @param {Cv} sent @param {string} path @returns {string | null} */
export function saidBefore(stored, sent, path) {
  const place = placeOf(sent, path);
  const now = linesOf(sent);
  const kept = new Set(now.map(({ text }) => plain(tidy(text))));
  const words = now.find((line) => line.path === path)?.text ?? "";
  if (!place || linesOf(stored).some(({ text }) => plain(text) === plain(tidy(words)))) return null;
  const [best, next] = linesOf(stored).filter((line) => placeOf(stored, line.path) === place && !kept.has(plain(line.text)))
    .map(({ text }) => ({ text, score: Math.min(overlap(text, words), overlap(words, text)) })).sort((a, b) => b.score - a.score);
  return best?.score >= 0.6 && best.score !== next?.score ? best.text : null;
}

/** The page without what they say is not true: the words before it are back, and what was never there goes. @param {Cv} stored @param {Cv} cv @param {import("./types").Problem} problem @returns {Cv} */
export function takeOut(stored, cv, { path, before }) {
  if (!path) return cv;
  if (before !== undefined && /^(?:experience|education|certifications)\.\d+\.\w+$/.test(path)) return setAt(cv, path, before);
  const item = path.match(/^.+\.\d+(?=\.\w+$|$)/)?.[0] ?? null;
  const list = item?.replace(/\.\d+$/, "") ?? "";
  const there = !item || sizeOf(stored, list) === sizeOf(cv, list) ? getAt(stored, path) : null;
  const was = saidBefore(stored, cv, path) ?? (there && !linesOf(cv).some(({ text }) => text === there) ? there : null);
  if (was) return setAt(cv, path, was);
  return item && !/\.(?:description|badge|tech|org|year|category)$/.test(path) ? removeItem(cv, item) : setAt(cv, path, "");
}

/** The change to their history that says what the line at `path` says now. Null when the history does not have the old words, to the letter and once. @param {Cv} stored @param {Cv} sent @param {string} path @param {string} history @returns {Right | null} */
export function rightAt(stored, sent, path, history) {
  const before = saidBefore(stored, sent, path);
  const now = tidy(linesOf(sent).find((line) => line.path === path)?.text);
  if (!before || !now) return null;
  const bare = (/** @type {string} */ text) => text.replaceAll("**", "").trim();
  const project = path.startsWith("projects.");
  const found = history.split(/\r?\n/).flatMap((line) => {
    const start = line.match(project ? /^[-*+•]\s+\*\*[^*]+\*\*\s*(?:\([^)]*\)\s*)?(?:--|\u2014|:)?\s*/ : /^[-*+•]\s+/)?.[0];
    return start && bare(line.slice(start.length)) === bare(before) ? [{ path, start, was: line.slice(start.length), now }] : [];
  });
  return found.length === 1 ? found[0] : null;
}

/** Whether a figure or a name of the old words is gone. A yes to the new ones, told beside the old, would leave both in their history. @param {string} before @param {string} now */
export function swaps(before, now) {
  const named = (/** @type {string} */ text) => plain(text).trim().slice(1).match(/[\p{Lu}\p{N}][\p{L}\p{N}.,%+#]*(?<![.,])/gu) ?? [];
  const kept = new Set(named(now));
  return named(before).some((word) => !kept.has(word));
}

/** A job can do without these. */
export const CAN_GO = ["location", "description", "year"];
/**
 * Their history with a fact of one job, school or certificate put right: only in the part above its first point, which says who and when. The same history when it says all of this already, their place and their marks too. Null when no entry has the old facts, more than one has, or the old words do not stand there once.
 * @param {string} history @param {Record<string, string>} was all its facts, as they were @param {Record<string, string>} now the ones that changed @returns {string | null}
 */
export function factPutRight(history, was, now) {
  const dated = "dates" in was ? "dates" : "year";
  return putRight(history, was, now) ?? otherWays(history, was[dated] ?? "").reduce((/** @type {string | null} */ right, way) => right ?? putRight(history, { ...was, [dated]: way }, now), null);
}
/** @param {string} history @param {Record<string, string>} was @param {Record<string, string>} now @returns {string | null} */
function putRight(history, was, now) {
  /** The words as the file may write them: any dash, any space, with or without bold. */
  const written = (/** @type {string} */ words) => new RegExp(`(?<![\\p{L}\\p{N}])${plain(words).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s*-+\s*/g, "\\s*(?:-+|[–—])\\s*").replace(/ +/g, "\\s+")}(?![\\p{L}\\p{N}])`, "iu");
  const headOf = (/** @type {string} */ text) => { const [first, ...rest] = text.split("\n"); const point = rest.findIndex((line) => /^\s*[-*+•]\s/.test(line)); return [first, ...(point < 0 ? rest : rest.slice(0, point))].join("\n"); };
  const saying = (/** @type {Record<string, string>} */ facts) => { const known = Object.entries(facts).filter(([fact, words]) => words && ["company", "role", "dates", "title", "org", "year"].includes(fact)).map(([, words]) => written(words)); return readHistory(history).flatMap(({ items }) => items).filter(({ text }) => known.every((words) => words.test(headOf(text)))); };
  const found = saying(was);
  // They put it right there first, and only the page is behind. "Senior Engineer" holds "Engineer", so what was there before may still seem to stand there.
  const there = saying({ ...was, ...now }).filter(({ text }) => Object.values(now).every((words) => !words || written(words).test(text)));
  const behind = (/** @type {string} */ text) => found.length > 0 && Object.entries(now).some(([fact, words]) => !words || (was[fact] && written(was[fact]).test(written(was[fact]).test(words) ? headOf(text).replace(new RegExp(written(words), "giu"), "\u0000") : headOf(text))));
  if (there.length === 1 && !behind(there[0].text)) return history;
  if (found.length !== 1) return null;
  const [{ text }] = found;
  let head = headOf(text);
  for (const [fact, words] of Object.entries(now)) {
    if (!was[fact] || (!words && !CAN_GO.includes(fact))) return null;
    // "Berlin" is also in "Berlin Labs", which stays as it is.
    const longer = Object.values(was).filter((other) => plain(other).length > plain(was[fact]).length && written(was[fact]).test(other));
    const bare = longer.reduce((text, other) => text.replace(new RegExp(written(other), "giu"), (found) => "\u0000".repeat(found.length)), head);
    const [at, again] = bare.matchAll(new RegExp(written(was[fact]), "giu"));
    if (!at || again) return null;
    const [before, after] = [head.slice(0, at.index), head.slice(at.index + at[0].length)];
    // With nothing in its place, what held it goes too: its brackets, or the dash or comma before it.
    head = words ? before + words + after : /\($/.test(before) && /^\)/.test(after) ? before.replace(/\s*\($/, "") + after.slice(1) : before.replace(/\s*(?:-+|[–—,|·])?\s*$/, "") + after;
  }
  return changeHistory(history, text, head + text.slice(headOf(text).length));
}
