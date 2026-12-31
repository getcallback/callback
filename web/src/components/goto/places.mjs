/** The places that "Go to" leads to whatever is on the computer: the six of the menu, the call, and the parts of a page that people look for by name. */
import { CALL, MENU, SETTINGS } from "../../lib/nav-destinations.mjs";

/** @typedef {import("./find.mjs").Item} Item */
/** @param {string} id @param {string} name @param {string} also @param {string} [more] @param {string} [key] @returns {Item} */
const place = (id, name, also, more, key) => ({ kind: "place", id, name, ...(more && { more }), ...(also && { also: also.split(" ") }), ...(key && { key }) });

/** The six places, which the window of a Mac has on ⌘1 to ⌘6. */
export const SIX = MENU.map(({ href, label }, at) => place(href, label, "", undefined, `mod+${at + 1}`));

/** What cannot be undone is not done from here. These lines lead to where it is explained. */
export const PLACES = [
  ...SIX,
  place(CALL.href, CALL.label, "call phone ringing hr who"),
  place(SETTINGS.href, SETTINGS.label, "preferences options", undefined, "mod+,"),
  place("/applications?wrote", "Paste what a company wrote", "reply email message answer", "Applications"),
  place("/applications/messages", "Follow-ups", "follow up remind chase", "Applications"),
  place("/jobs/alerts", "Your job alerts", "linkedin naukri indeed email", "Jobs"),
  place("/jobs/links", "Jobs on sites I may not read", "links open yourself amazon wellfound", "Jobs"),
  place("/you/cv", "Your CV", "resume lebenslauf edit", "You"),
  place("/you/work", "Your work", "projects stories experience add", "You"),
  place("/you/profiles", "Your profiles", "linkedin naukri", "You"),
  place("/you/talk", "A talk about your work", "questions", "You"),
  place("/you#people", "People who can help", "contacts referral connections linkedin friends", "You"),
  place("/activity", "Activity", "history log working done"),
  place("/settings#claude", "Claude", "account plan sign login limit", "Settings"),
  place("/settings#morning", "Mornings", "every morning schedule daily time alert", "Settings"),
  place("/settings#email", "Email", "gmail outlook apple mail inbox answers replies connect folder", "Settings"),
  place("/settings#break", "Take a break", "pause holiday vacation stop", "Settings"),
  place("/settings#where", "Where I look", "companies job boards sources watch portals sites", "Settings"),
  place("/settings#general", "Light or dark", "theme appearance mode night general", "Settings"),
  place("/settings#privacy", "Privacy", "what leaves computer data private", "Settings"),
  place("/settings#copy", "Save a copy", "keep backup restore export", "Settings"),
  place("/settings#report", "Report a problem", "help bug support contact", "Settings"),
  place("/settings#update", "Update Callback", "version new upgrade", "Settings"),
];
