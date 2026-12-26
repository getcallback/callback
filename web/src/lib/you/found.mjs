/** What I can read of their work, as a list to tick. */
import { dayWords } from "../interviews/words.mjs";

/**
 * @typedef {{ id: string, name: string, owner: string | null, own: boolean, private: boolean | null, mine: number, last: string | null, about: string | null, onCv: boolean, read: boolean }} Repo
 * @typedef {{ id: string, name: string, last: string, read: boolean, work: boolean }} Paper
 * @typedef {{ id: string, name: string, about: string, on: boolean }} Choice
 * @typedef {{ name: string, note: string, items: Choice[] }} Group
 */

/** As many as I read in one go. */
export const AT_ONCE = 40;
/** Fewer changes than this are seldom worth a line. */
const ENOUGH = 5;

const facts = (/** @type {(string | false | null)[]} */ ...all) => all.filter(Boolean).join(" · ");
const when = (/** @type {string} */ day, /** @type {Date | undefined} */ today) => { const words = dayWords(day, today); return /^(?:Today|Yesterday|Tomorrow)$/.test(words) ? words.toLowerCase() : `on ${words}`; };
const changes = (/** @type {number} */ n) => `${n.toLocaleString("en-US")} ${n === 1 ? "change" : "changes"} by you`;

/**
 * Their own repositories are ticked, when there is something in them that I have not read and the CV does not name. Work that belongs to somebody else is theirs to tick.
 * @param {{ repos: Repo[], papers?: Paper[] }} list @param {Date} [today] @returns {Group[]}
 */
export function groupsOf({ repos, papers = [] }, today) {
  let room = AT_ONCE;
  const tick = (/** @type {boolean} */ worth) => worth && room-- > 0;
  const by = Object.entries(Object.groupBy(repos, (repo) => (repo.own ? "" : repo.owner ?? "")));
  const groups = by.sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : 0)).map(([owner, items = []]) => ({
    name: owner || "Your own repositories",
    note: owner ? "Not your own, so I leave its names out of your lines. Tick it only if you may tell others about the work." : "",
    items: items.map((repo) => ({
      id: repo.id, name: repo.name, on: tick(repo.own && !repo.read && !repo.onCv && repo.mine >= ENOUGH),
      about: facts(changes(repo.mine), repo.last && `last ${when(repo.last, today)}`, repo.private && "private", repo.onCv && "on your CV", repo.read && "I have read it"),
    })),
  }));
  return papers.length ? [...groups, { name: "Documents", note: "", items: papers.map((paper) => ({ id: paper.id, name: paper.name, on: tick(paper.work && !paper.read), about: facts(`changed ${when(paper.last, today)}`, paper.read && "I have read it") })) }] : groups;
}

/** A place on this computer that they put in the box, or null when they told me something. @param {string} text */
export const placeIn = (text) => (/^"?(?:~(?:[\\/]|$)|\/(?!\/)|[A-Z]:\\)[^\n]*$/i.test(text.trim()) && !/\.\s+\S/.test(text) ? text.trim() : null);
