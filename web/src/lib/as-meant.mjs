import { isMapping } from "./portals-config.mjs";

/** What holds more than one thing in portals.yml and config/profile.yml: entries, or words. */
const ENTRIES = new Set(["tracked_companies", "job_boards"]);
const LISTS = new Set(["positive", "negative", "allow", "always_allow", "block", "block_hard", "primary", "superpowers", "authorized_in", "needs_visa_in", "open_permit_in"]);
/** What is read as words, whatever YAML makes of it: a bare 2026 is a number, and a bare yes is not a text. */
const WORDS = new Set(["full_name", "title", "headline", "country", "city"]);
const words = (/** @type {any} */ value) => [value].flat(Infinity).filter((one) => one !== null && one !== undefined && typeof one !== "object").map(String);
const meant = (/** @type {string} */ name, /** @type {any} */ value) => {
  if (value === null) return value;
  if (ENTRIES.has(name)) return [value].flat().filter((one) => one !== null);
  if (LISTS.has(name)) return words(value);
  return WORDS.has(name) ? words(value).join(", ") : value;
};
const withLists = (/** @type {Record<string, any>} */ part) => Object.fromEntries(Object.entries(part).map(([name, value]) => [name, meant(name, value)]));

/**
 * portals.yml or config/profile.yml as the person meant it, who can change both by hand: a part they emptied is not there, one word where a list stands is a list of one, and a number where words stand is words.
 * @param {any} doc from loadYaml @returns {Record<string, any>}
 */
export const asMeant = (doc) => (isMapping(doc) ? Object.fromEntries(Object.entries(withLists(doc)).filter(([, part]) => part !== null).map(([name, part]) => [name, isMapping(part) ? withLists(part) : part])) : {});
