/** A study from before a job had parts of its own: one long text, written for scripts too. */

/** The fixed names in it, which the engine looks up, in the words the app uses. @type {Record<string, string>} */
const PLAIN = {
  "Role Summary": "The job", "Match with CV": "What they ask for, and your proof", "Level and Strategy": "Your level", "Comp and Demand": "Pay", "Customization Plan": "What to change in your CV",
  "Interview Plan": "Interview", "Posting Legitimacy": "Is it real?", "Verdict (lead)": "My view", "Risk Summary": "What could go wrong", "Score Evidence": "Where the score comes from",
  "Draft Application Answers (draft)": "Answers", "Keywords extracted": "Words from the post", "Keyword Coverage": "Which of those words your CV has", "Cover Letter Draft": "Letter",
};
/** Its own marks, as the page says them. @type {Record<string, string>} */
const MARKS = { critical: "Must have", high: "Important", preferred: "Nice to have", low: "Nice to have", strong: "You have it", partial: "Partly", missing: "Not shown", none: "Not shown" };
const inWords = (/** @type {string} */ line) => (line.startsWith("|") ? line.replace(/(?<=\| *)(critical|high|preferred|low|strong|partial|missing|none)(?= *\|)/gi, (mark) => MARKS[mark.toLowerCase()]) : line);

/** Without the title, the fields the page already shows, the section letters and the part only scripts read. `post`: the job post kept at its end. @param {string} report @returns {{ study: string, post: string | null }} */
export function forReading(report) {
  const [body, post = null] = report.replace(/\n## Machine Summary[\s\S]*$/, "").split(/\n## Job Description \(archived verbatim\)\n/);
  const study = body.replace(/^# .*\n+/, "").replace(/^(?:\*\*[^*\n]+:\*\*.*\n+)+/, "").replace(/^\s*---\s*\n/, "").replace(/^(#{2,3}) (?:[A-H]\) |Block [A-H]:? )/gm, "$1 ").replace(/^## (.+)$/gm, (line, name) => (PLAIN[name.trim()] ? `## ${PLAIN[name.trim()]}` : line)).split("\n").map(inWords).join("\n");
  return { study, post };
}
