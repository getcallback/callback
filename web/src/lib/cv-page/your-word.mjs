// A fact put right on their main CV, and the line of their history that has to say it too.
import { linesOf, overlap, tidy } from "./edits.mjs";
import { plain } from "./paper.mjs";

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
