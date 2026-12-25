/** What a list can open: a job, a company, or something on Interviews. The rest of an address says how the list is filtered. */
const ITEMS = ["job", "company", "application", "round", "story", "past", "open"];

/** Do these two addresses ask for the same? A space is "+" in one and "%20" in the other. @param {string} a @param {string} b */
export const sameQuery = (a, b) => new URLSearchParams(a).toString() === new URLSearchParams(b).toString();

/** The item an address has open, or "" when it shows only the list. @param {string} query */
export function opened(query) {
  const address = new URLSearchParams(query);
  return ITEMS.map((name) => address.get(name)).filter(Boolean).join(" ");
}
