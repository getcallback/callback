/** What employers' pages say once an application has gone in. Only looked for after the form is gone, so a post that thanks people beforehand does not count. */
const SENT = [
  /\bthank(?:s| you)(?: very much| so much)? for (?:applying|submitting|your (?:application|submission|interest))\b/i,
  /\b(?:your )?application (?:has been |was |is |has )?(?:successfully )?(?:submitted|received|sent|complete)\b/i,
  /(?<!\bnot )\breceived your (?:job )?application\b/i,
  /\byou(?:'ve| have)? (?:successfully )?applied\b/i,
];

/** The words that say it went in, or null. @param {string} text what the page shows now */
export const saysSent = (text) => {
  const plain = text.replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ");
  return SENT.map((words) => plain.match(words)?.[0]).find(Boolean) ?? null;
};
