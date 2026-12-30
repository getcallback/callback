/** What a list can open: a job, some jobs side by side, a company, or something on Interviews. The rest of an address says how the list is filtered. */
const ITEMS = ["job", "compare", "company", "application", "round", "story", "past", "open"];

/** The part of the page an address names after its "#", or "". A "%" that stands for no letter is only a "%". @param {string} hash */
export function partNamed(hash) {
  const name = hash.slice(1);
  try { return decodeURIComponent(name); } catch { return name; }
}

/** Do these two addresses ask for the same? A space is "+" in one and "%20" in the other. @param {string} a @param {string} b */
export const sameQuery = (a, b) => new URLSearchParams(a).toString() === new URLSearchParams(b).toString();

/** The item an address has open, or "" when it shows only the list. @param {string} query */
export function opened(query) {
  const address = new URLSearchParams(query);
  return ITEMS.map((name) => address.get(name)).filter(Boolean).join(" ");
}

/** An application is a page of its own that stands beside its list. @param {string} path */
export const besideList = (path) => /^\/applications\/(?:\d+|offers)$/.test(path);
