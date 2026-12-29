/** What "Go to" finds while they type: places, their applications, companies, jobs, rounds, what they told me, and what can be done on the page. */
import { searchable } from "../../lib/search.mjs";

/** @typedef {"place" | "application" | "company" | "job" | "round" | "fact" | "command"} Kind */
/** @typedef {{ kind: Kind, id: string, name: string, more?: string, tile?: string, also?: string[], same?: string, key?: string }} Item `also`: other names for it, which are never shown. `id`: the address, or the name of a command. `same`: another address of it. */
/** @typedef {{ item: Item, name: string[], tight: string, rest: string[], also: string[] }} Entry an item with its words as they are compared */

/** More rows than this are a list to read. */
export const ROWS = 8;
/** What stands first when two fit equally well. Of one thing no more than `most`, or one word such as "engineer" would fill every row with jobs. @type {Record<Kind, number>} */
const ORDER = { place: 0, application: 1, company: 2, job: 3, round: 4, fact: 5, command: 6 };
/** @type {Partial<Record<Kind, number>>} */
const MOST = { company: 3, job: 4 };

/** @param {string} text */
const wordsOf = (text) => searchable(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Once for each list, so that a letter costs nothing but the comparing. @param {Item[]} items @returns {Entry[]} */
export const toFind = (items) => items.map((item) => {
  const name = wordsOf(item.name);
  return { item, name, tight: name.join(""), rest: wordsOf(item.more ?? ""), also: (item.also ?? []).map((other) => wordsOf(other).join("")) };
});

/** Whether one letter is wrong, missing, too many, or two have changed places. @param {string} typed @param {string} word */
function almost(typed, word) {
  if (typed === word) return true;
  let from = 0;
  while (from < typed.length && typed[from] === word[from]) from += 1;
  const [a, b] = [typed.slice(from), word.slice(from)];
  return a.slice(1) === b.slice(1) || a.slice(1) === b || a === b.slice(1) || (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2));
}
/** The word they meant begins with what they typed, but for one slip. Short words have too many neighbours. @param {string} typed @param {string} word */
const slipped = (typed, word) => typed.length > 3 && typed[0] === word[0] && [-1, 0, 1].some((more) => typed.length + more <= word.length && almost(typed, word.slice(0, typed.length + more)));

/** @param {string[]} typed @param {string[]} words @param {(typed: string, word: string) => boolean} fits */
const all = (typed, words, fits) => typed.every((one) => words.some((word) => fits(one, word)));
/** @param {string} typed @param {string} word */
const begins = (typed, word) => word.startsWith(typed);

/** How well it fits, best first, or -1. @param {string[]} typed @param {string} tight @param {Entry} entry */
function fit(typed, tight, { name, tight: whole, rest, also }) {
  if (whole.startsWith(tight) || also.some((other) => other.startsWith(tight))) return 0;
  if (all(typed, name, (one, word) => one === word)) return 1;
  if (all(typed, name, begins)) return 2;
  if (typed.length === 1 && name.length > 1 && tight.length > 1 && name.map((word) => word[0]).join("").startsWith(tight)) return 3; // "tcs" is Tata Consultancy Services
  return all(typed, [...name, ...rest, ...also], begins) ? 4 : -1;
}

/**
 * The best rows for these letters. One slip is forgiven only when nothing fits as it is typed. `count` is how many fit in all.
 * @param {Entry[]} entries @param {string} text @returns {{ items: Item[], count: number }}
 */
export function find(entries, text) {
  const typed = wordsOf(text);
  if (!typed.length) return { items: [], count: 0 };
  const tight = typed.join("");
  let found = entries.map((entry, at) => ({ entry, at, how: fit(typed, tight, entry) })).filter(({ how }) => how >= 0);
  if (!found.length) {
    /** @type {Map<string, boolean>} thousands of jobs share their words */
    const known = new Map();
    /** @param {string} one @param {string} word */
    const near = (one, word) => {
      const key = `${one} ${word}`;
      if (!known.has(key)) known.set(key, begins(one, word) || slipped(one, word));
      return /** @type {boolean} */ (known.get(key));
    };
    found = entries.map((entry, at) => ({ entry, at, how: all(typed, entry.name, near) ? 5 : all(typed, [...entry.name, ...entry.rest], near) ? 6 : -1 })).filter(({ how }) => how >= 0);
  }
  found.sort((a, b) => a.how - b.how || ORDER[a.entry.item.kind] - ORDER[b.entry.item.kind] || a.at - b.at);
  /** @type {Partial<Record<Kind, number>>} */
  const have = {};
  const first = found.filter(({ entry: { item } }) => (have[item.kind] = (have[item.kind] ?? 0) + 1) <= (MOST[item.kind] ?? ROWS));
  const rows = first.length < ROWS ? [...first, ...found.filter((one) => !first.includes(one))].slice(0, ROWS).sort((a, b) => found.indexOf(a) - found.indexOf(b)) : first.slice(0, ROWS);
  return { items: rows.map(({ entry }) => entry.item), count: found.length };
}

const LINK = /^(?:https?:\/\/\S+|www\.\S+|(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S*)$/i;
/** Longer than the name of anything here. */
const A_NAME = 80;
/** "Can we talk at 3 pm?" and "oakline called, next round friday 4 pm with the team lead", but not "Sr. Engineer, Acme Inc." @param {string} words */
const isSentence = (words) => wordsOf(words).length > (/[.!?](?:\s|$)/.test(words) ? 5 : 10);
/** Whether these letters are something to look at and no name to look for. @param {string} text */
export const isPaste = (text) => { const words = text.trim(); return LINK.test(words) || words.length > A_NAME || words.includes("\n") || isSentence(words); };
/** Whether what they typed and nothing is called may be something that a company said. @param {string} text */
export const mayBePaste = (text) => text.trim().split(/\s+/).length > 2;
