// The menu of a computer and the one of a phone both read this list, so a page has one name and one place.
export const MENU = /** @type {const} */ ([
  { href: "/", label: "Today" },
  { href: "/jobs", label: "Jobs" },
  { href: "/companies", label: "Companies" },
  { href: "/applications", label: "Applications" },
  { href: "/interviews", label: "Interviews" },
  { href: "/you", label: "You" },
]);

/** What a phone keeps in reach of the thumb. The rest is under More. @type {readonly string[]} */
export const IN_REACH = ["/", "/jobs", "/applications", "/interviews"];

export const SETTINGS = /** @type {const} */ ({ href: "/settings", label: "Settings" });

/** One press away from everywhere, because the phone does not wait. It lies under Applications and is a place of its own. */
export const CALL = /** @type {const} */ ({ href: "/applications/call", label: "A recruiter is calling" });

/** @param {string} href @param {string} pathname */
export function isHere(href, pathname) {
  if (pathname === CALL.href) return href === CALL.href;
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

