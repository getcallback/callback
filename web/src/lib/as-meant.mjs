import { isMapping } from "./portals-config.mjs";

/** What holds more than one thing in portals.yml and config/profile.yml. */
const LISTS = new Set(["tracked_companies", "job_boards", "positive", "negative", "allow", "always_allow", "block", "block_hard", "primary", "superpowers", "authorized_in", "needs_visa_in", "open_permit_in"]);
const withLists = (/** @type {Record<string, any>} */ part) => Object.fromEntries(Object.entries(part).map(([name, value]) => [name, LISTS.has(name) && value !== null ? [value].flat().filter((one) => one !== null) : value]));

/**
 * portals.yml or config/profile.yml as the person meant it, who can change both by hand: a part they emptied is not there, and one word where a list stands is a list of one.
 * @param {any} doc from loadYaml @returns {Record<string, any>}
 */
export const asMeant = (doc) => (isMapping(doc) ? Object.fromEntries(Object.entries(withLists(doc)).filter(([, part]) => part !== null).map(([name, part]) => [name, isMapping(part) ? withLists(part) : part])) : {});
