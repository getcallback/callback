/** What employers' pages say once an application has gone in. Thanks for "your interest" say nothing: a second page of a form, or a closed job, says that too. */
const SENT = [
  /\bthank(?:s| you)(?: very much| so much)? for (?:applying|submitting|your (?:job )?(?:application|submission))\b/i,
  /\bapplication (?:has been|was) (?:successfully )?(?:submitted|received|sent)\b/i,
  /^application (?:successfully )?submitted$/i,
  /\breceived your (?:job )?application\b/i,
  /\byou(?:'ve| have)? successfully applied\b/i,
];
/** Before those words, one of these says that it has not happened, or not yet. */
const NOT_YET = /\b(?:once|when|after|if|until|before|unless|not|cannot|never|no|sure|confirm|whether)\b|n't\b/i;

/** The words that say it went in, or null. @param {string} text what the page shows now */
export const saysSent = (text) => {
  for (const sentence of text.replace(/[\u2018\u2019]/g, "'").split(/[\n.!?]+/)) {
    const plain = sentence.replace(/\s+/g, " ").trim();
    const said = SENT.map((words) => plain.match(words)).find(Boolean);
    if (said && !NOT_YET.test(plain.slice(0, said.index))) return said[0];
  }
  return null;
};
