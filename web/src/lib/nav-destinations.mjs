// The menu, the search box and the assistant all read this list, so a page has one name and one place.
export const MENU = /** @type {const} */ ([
  { href: "/", label: "Today" },
  { href: "/jobs", label: "Jobs" },
  { href: "/companies", label: "Companies" },
  { href: "/applications", label: "Applications" },
  { href: "/interviews", label: "Interviews" },
  { href: "/you", label: "You" },
]);

export const SETTINGS = /** @type {const} */ ({ href: "/settings", label: "Settings" });

/** @param {string} href @param {string} pathname */
export function isHere(href, pathname) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

