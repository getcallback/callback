/** What the job search uses, from portals.yml, and the changes Settings makes to it. */
import * as yaml from "js-yaml";
import { isDeepStrictEqual } from "node:util";
import { asMeant } from "../as-meant.mjs";
import { loadYaml } from "../core/yaml-document.mjs";
import { isMapping, watchedCompanies } from "../portals-config.mjs";
import { patchProfileText } from "../profile-yaml-edit.mjs";

const strings = (/** @type {unknown} */ value) => (Array.isArray(value) ? value.map(String) : []);
/** "exact:Remote" and "word:ML" are how the scanner is told to match a word on its own. */
export const shown = (/** @type {string} */ entry) => entry.replace(/(^|\+\s+)(exact|word|stem):/g, "$1");

const AND = /(?:^|\s+)\+(?:\s+|$)/;
/** R and C are languages. Every other letter alone is part of almost any word. */
const LANGUAGE = /^[RC]$/;
/** The first entry the search cannot use: a letter alone, or a + without a word on both sides. @param {string[]} entries */
export const tooLoose = (entries) => entries.find((entry) => entry.split(AND).some((part) => !/[\p{L}\p{N}]/u.test(part) || (/^[\p{Script=Latin}\p{N}]$/u.test(part) && !LANGUAGE.test(part)))) ?? null;
/** "R" has to stand on its own, or it would match every title with an r in it. */
const alone = (/** @type {string} */ entry) => entry.split(AND).map((part) => (LANGUAGE.test(part) ? `word:${part}` : part)).join(" + ");

/** A company with two boards is one line, on if either is: the ones that are on come first. @template {{ name: string }} T @param {T[]} entries */
const once = (entries) => entries.filter((entry, i) => entries.findIndex(({ name }) => name === entry.name) === i);

/** @param {Record<string, any>} doc */
export function readSearch(doc) {
  const { title_filter: titles = {}, location_filter: places = {}, ...lists } = asMeant(doc);
  return {
    titles: strings(titles.positive).map(shown),
    places: [...new Set([...strings(places.always_allow), ...strings(places.allow)].map(shown))],
    companies: once(watchedCompanies(lists)),
    boards: once(watchedCompanies({ tracked_companies: lists.job_boards })),
  };
}

/** Lists edited as they are shown, written back with the scanner's own marks kept. @param {string[]} next @param {string[]} before */
const marked = (next, before) => next.map((entry) => before.find((old) => shown(old) === entry) ?? entry);

/**
 * `block` is what the search leaves out of a title. What they add in the search itself is kept as added `byHand`, so a change to what they want does not take it away.
 * @param {string} source @param {{ titles?: string[], places?: string[], block?: string[] }} change
 */
export function changeSearch(source, { titles, places, block }, { byHand = true } = {}) {
  const doc = /** @type {Record<string, any>} */ (loadYaml(source));
  /** @type {Record<string, Record<string, string[]>>} */
  const patch = {};
  if (titles) patch.title_filter = { positive: marked(titles, strings(doc.title_filter?.positive)).map(alone), ...(block && { negative: block }) };
  if (places) {
    const before = doc.location_filter ?? {};
    const always = strings(before.always_allow).filter((entry) => places.includes(shown(entry)));
    patch.location_filter = { ...(before.always_allow ? { always_allow: always } : {}), allow: marked(places, strings(before.allow)) };
  }
  if (byHand) {
    const now = readSearch(doc);
    const mine = Object.entries({ titles, places }).flatMap(([key, next]) => {
      const had = strings(doc.added_by_hand?.[key]);
      const has = next?.filter((entry) => had.includes(entry) || !now[/** @type {"titles" | "places"} */ (key)].includes(entry)) ?? had;
      return has.length || had.length ? [[key, has]] : [];
    });
    if (mine.length) patch.added_by_hand = Object.fromEntries(mine);
  }
  const expected = { ...doc, ...Object.fromEntries(Object.entries(patch).map(([section, values]) => [section, { ...doc[section], ...values }])) };
  return patchProfileText(source, patch, expected) ?? yaml.dump(expected, { lineWidth: 100, noRefs: true });
}

/** Turn one watched company or board on or off, touching only its own `enabled` lines. @param {string} source @param {"tracked_companies" | "job_boards"} section @param {string} name @param {boolean} on */
export function switchEntry(source, section, name, on) {
  const doc = /** @type {Record<string, any>} */ (loadYaml(source));
  const is = (/** @type {any} */ entry) => isMapping(entry) && String(entry.name).trim() === name;
  if (!doc[section]?.some(is)) return null;
  const expected = { ...doc, [section]: doc[section].map((/** @type {any} */ entry) => (is(entry) ? { ...entry, enabled: on } : entry)) };
  const lines = source.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`${section}:`));
  const next = lines.findIndex((line, i) => i > start && /^[^\s#-]/.test(line));
  const end = next < 0 ? lines.length : next;
  /** Entries sit at the depth of the first one. A list inside an entry is deeper. */
  const depth = lines.slice(start + 1, end).find((line) => /^\s*- /.test(line))?.match(/^\s*/)?.[0];
  for (let i = start + 1; i < end; i += 1) {
    const item = lines[i].match(/^(\s*)- /);
    if (item?.[1] !== depth) continue;
    let last = i + 1;
    while (last < end && !lines[last].startsWith(`${item[1]}- `)) last += 1;
    const [entry] = /** @type {any[]} */ (loadYaml(lines.slice(i, last).join("\n")) ?? []);
    if (!is(entry)) continue;
    const at = lines.findIndex((line, j) => j >= i && j < last && /^\s+(- )?enabled:/.test(line));
    if (at >= 0) lines[at] = lines[at].replace(/(enabled:\s*)[^\s#]+/, `$1${on}`);
    else lines.splice(i + 1, 0, `${item[1]}  enabled: ${on}`);
  }
  const text = lines.join("\n");
  try {
    if (isDeepStrictEqual(loadYaml(text), expected)) return text;
  } catch {
    // an entry written on one line; the whole file is written again below
  }
  return yaml.dump(expected, { lineWidth: 100, noRefs: true });
}

/** Put one board at the top of the list, leaving every other line as it is. @param {string} source @param {Record<string, unknown>} board */
export function addBoard(source, board) {
  const doc = /** @type {Record<string, any>} */ (loadYaml(source));
  const expected = { ...doc, job_boards: [board, ...(doc.job_boards ?? [])] };
  const lines = source.split("\n");
  const start = lines.findIndex((line) => /^job_boards:\s*(\[\s*\]\s*)?(#.*)?$/.test(line));
  if (start >= 0) lines[start] = lines[start].replace(/\[\s*\]/, "");
  const depth = lines.slice(start + 1).find((line) => /^\s*- /.test(line))?.match(/^\s*/)?.[0] ?? "  ";
  lines.splice(start + 1, 0, yaml.dump([board], { lineWidth: -1, noRefs: true }).trimEnd().split("\n").map((line) => depth + line).join("\n"));
  const text = start < 0 ? null : lines.join("\n");
  try {
    if (text && isDeepStrictEqual(loadYaml(text), expected)) return text;
  } catch {
    // a list written on one line; the whole file is written again below
  }
  return yaml.dump(expected, { lineWidth: 100, noRefs: true });
}
