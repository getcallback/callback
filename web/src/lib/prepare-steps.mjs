/** Getting an application ready, part by part in the order I do it: the words before, while and after, and what the agent (agent/tasks.mjs) says while it is on it. */
const PARTS = [
  { does: ["Read the post", "Reading the post", "Read the post"], says: /^(?:Starting|Opening the post|Looking for this job|Reading the post)/ },
  { does: ["Look into the company", "Looking into the company", "Looked into the company"], says: /^Researching / },
  { does: ["Compare the job with your CV", "Comparing the job with your CV", "Compared the job with your CV"], says: /^Comparing the job/ },
  { does: ["Write your CV for it", "Writing your CV for it", "Wrote your CV for it"], says: /^(?:Writing the CV|Checking the CV|Fixing the CV|Giving each line|Reading your CV)/ },
  { does: ["Write the letter and answers", "Writing the letter and answers", "Wrote the letter and answers"], says: /^Writing the letter/ },
];

/**
 * Where I am with an application, from what I say I am on. What comes before is done: I never go on without it, now or on an earlier day.
 * @param {string | null | undefined} step @param {string} [company]
 * @returns {{ words: string, more: string | null, done: boolean | null }[]} `more`: what I am on at this moment, when it says more than the part. `done`: null when I have not begun it.
 */
export function prepareSteps(step, company) {
  const at = Math.max(0, PARTS.findIndex(({ says }) => says.test(step || "Starting")));
  return PARTS.map(({ does }, i) => {
    const words = does[Math.sign(at - i) + 1].replace("the company", () => (company && company !== "?" ? company : "the company"));
    return { words, more: i === at && /^(?:Checking|Fixing|Giving|Reading your|Looking for)/.test(step ?? "") ? `${step}.` : null, done: i < at || (i === at ? false : null) };
  });
}
