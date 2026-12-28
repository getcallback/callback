/**
 * sensitive-questions.mjs - the questions this system never answers for the user.
 *
 * Legal, visa, work-authorization, salary and demographic questions are the
 * candidate's own to answer. That has always been the rule, and until now it
 * rested entirely on the planner honouring one bullet in its prompt and setting
 * needs_confirmation on those fields. That is the planner agreeing to refuse.
 *
 * A planner that returns needs_confirmation:false instead - a refusal arriving
 * as a fluent, confident, entirely invented sentence about the candidate's
 * immigration status or pay - had its value used: typed into a real employer's
 * form, or written into a report and re-read before the next application. A
 * prompt instruction is not an enforcement point.
 *
 * So the rule is a predicate, tested, applied at every point where a generated
 * answer could reach a field. It is the same defense-in-depth the apply flow
 * already applied to legal consent checkboxes, generalized from one bespoke
 * regex at one call site to one policy every caller shares. Callers must not
 * re-implement it; a second copy is a second thing to forget.
 *
 * The list leans deliberately wide. A false positive costs the candidate one
 * answer they were going to write themselves anyway. A false negative is an
 * invented answer about their immigration status sent to an employer, and it
 * looks exactly like a real one until after it has been sent.
 *
 * Plain .mjs and no imports: `web/`'s
 * test runner is `node --test tests/**\/*.test.mjs`, so a .ts file or one
 * reaching through the `@/` alias cannot be tested at all.
 */

/**
 * @typedef {"visa" | "work-authorization" | "salary" | "demographic" | "legal" | "consent"} SensitiveCategory
 */

/**
 * Category patterns, in the order they are tried.
 *
 * No `g` flag on any of them, deliberately: a `g` regex carries `lastIndex`
 * between `.test()` calls, so a shared module-level pattern would start matching
 * every other question. That failure is silent and intermittent, which is the
 * worst possible shape for a guard whose whole job is to never miss one.
 *
 * @type {Array<{category: SensitiveCategory, pattern: RegExp}>}
 */
export const SENSITIVE_PATTERNS = [
  {
    // Immigration status. "sponsor" carries the near-universal phrasing "will you
    // now or in the future require sponsorship for employment".
    category: "visa",
    pattern:
      /\b(visas?|sponsorship|sponsor|immigration|work permits?|h-?1-?b|tn visa|green card|citizenship|citizen of|nationality|residency status|permanent resident)\b/i,
  },
  {
    // Right to work. Written as prefixes rather than whole words because the
    // forms spell it a dozen ways ("authorised", "authorization", "authorized").
    category: "work-authorization",
    pattern:
      /(\bwork authoris|\bwork authoriz|\bemployment authoris|\bemployment authoriz|\bauthoris(?:ed|ation) to work|\bauthoriz(?:ed|ation) to work|\blegally (?:able|entitled|authoris|authoriz)|\bright to work\b|\beligib(?:le|ility) to work)/i,
  },
  {
    // Pay. "compensation" is included knowing it also catches a question about
    // designing someone else's comp plan; that answer is one the candidate can
    // write, and the alternative is an invented salary expectation.
    //
    // Every compound takes an optional plural: "expectation" ends in a word
    // character, so the trailing \b makes the singular alone miss "pay
    // expectations" - the phrasing real forms actually use - while "salary
    // expectations" only ever matched by accident of the bare `salary`.
    category: "salary",
    pattern:
      /\b(salary|salaries|compensation|remuneration|current pay|expected pay|desired pay|salary expectations?|pay expectations?|pay range|expected rate|desired rate|rate expectations?|hourly rate|day rate|ctc|cost to company|equity expectations?|bonus expectations?)\b/i,
  },
  {
    // Protected characteristics, plus the self-identification blocks that carry
    // them. Accommodation and medical questions sit here for the same reason.
    category: "demographic",
    pattern:
      /\b(gender|sex|race|racial|ethnicity|ethnic|disabilit(?:y|ies)|veterans?|sexual orientation|pronouns|marital status|religion|religious|date of birth|birth ?date|your age|age range|age group|how old are you|eeoc?|equal (?:employment )?opportunity|protected (?:veteran|class)|self-?identif|reasonable accommodation|adjustments? (?:we can|to (?:assist|help|support)|(?:for|during) (?:the|your|an?) (?:interview|hiring|application))|medical condition|pregnan)/i,
  },
  {
    // Background and legal history.
    category: "legal",
    pattern:
      /\b(criminal|convicted|convictions?|felony|felonies|misdemeanou?rs?|background check|drug (?:test|screen)|security clearance|clearance level|non-?compete|non-?disclosure|nda|terminated for cause|arrested|lawsuits?|litigation)\b/i,
  },
  {
    // Consent and agreement. An affirmative acceptance is the human's to give,
    // never the system's. This category is what the apply flow's original
    // consent-checkbox regex covered, and it must stay a superset of it: a
    // checkbox labelled only "Terms *" was caught by that regex's bare `terms`.
    //
    // The lookbehind is what makes keeping that word affordable. This predicate
    // now runs on free-text questions too, and "In terms of impact, what are you
    // proudest of?" is an ordinary question that must stay draftable. Excluding
    // the one idiom keeps the label coverage without eating the question.
    category: "consent",
    pattern:
      /\b(i (?:have )?read|i agree|i consent|i accept|consent to|(?:be|being) recorded|privacy (?:notice|policy|statement)|(?<!\bin )terms\b|gdpr|data protection|personal (?:information|data) (?:policy|protection)|processing of (?:my |your )?personal (?:data|information))\b/i,
  },
];

const PAY = String.raw`(?:salar(?:y|ies)|ctc|cost to company|compensation|remuneration|wages?|lpa|stipend|day rate|hourly rate)`;
/** Words that mean pay only beside "current", or with "at your last job". */
const PART_OF_PAY = String.raw`(?:package|fixed|variable|base|basic|bonus|gross|net|comp|tc|ote|rate|pay|income|earnings|equity|esops?|allowances?|hike|increment)`;
const IN_HAND = String.raw`(?:in[- ]?hand|take[- ]?home)\b(?! (?:test|task|assign|exerc|project|challenge|cod|interview|work))`;
const NOW = String.raw`(?:current(?:ly)?|curr|present(?:ly)?|existing|previous(?:ly)?|prior|former(?:ly)?|latest|last|past|(?:most )?recent(?:ly)?)`;
/** What they want to earn is another question. */
const WANTED = /\b(?:expect\w*|desire[ds]?|want|target\w*|ideal|prefer\w*|hop(?:e|ing)|looking|seeking|ask(?:ing)?|requir\w*|minimum|range|accept\w*|negotiab\w*|proposed|offer(?:s|ed|ing)?|would|like)\b/;
const PAY_NOW = [
  new RegExp(String.raw`\b${PAY}\b[^]*\b(?:${NOW}|now|today|at (?:the|this) moment|history|draw(?:n|ing)|drew|(?<!\b(?:to|would) )earn\w*|making)\b|\b(?:${NOW}|now|today|at (?:the|this) moment|draw(?:n|ing)|drew|(?<!\b(?:to|would) )earn\w*|making)\b[^]*\b${PAY}\b`),
  new RegExp(String.raw`\b${NOW}[\s(&/]+(?:(?:expected|drawn|annual|yearly|monthly|total|average|cash|job|and|fixed|variable|base|basic|gross|net)[\s(+&/-]+)*${PART_OF_PAY}\b(?=\s*(?:$|[^\w\s]|(?:and|or|in|per|with|at|before|after|including|excluding|components?|amount|figure|structure|pay|percent\w*|package|is|was|from|for|as)\b))`),
  new RegExp(String.raw`\b${NOW} (?:(?:monthly|annual|net|fixed) )*${IN_HAND}`),
  /\b(?:package|fixed|pay|income|bonus|earnings|comp)\b[^.?!]{0,20}(?:\b(?:now|currently|today|at (?:the|this) moment|at present|history)\b|\((?:current|present|last|existing)\)|\b(?:at|in|from|with) your (?:current|present|last|previous|prior|existing|most recent) (?:\w+ )?(?:job|role|employer|company|position|organi[sz]ation|work)\b)/,
  /\b(?:how much|what)(?: money)? (?:do|did|are|were|have) you (?:(?:currently|presently|now|actually|usually|being|been|get|getting|take|taking) )*(?:earn(?:ed|ing)?|ma(?:k(?:e|ing)|de)(?! (?:of|use|sure|with|from|for|a|an|the)\b)|paid|draw(?:n|ing)?|drew|home|on (?:now|today|currently|at (?:the|this) moment))\b|\bwhat are you (?:currently|presently|now) on\b/,
  /\b(?:what|how much) you(?:'re| are| were)? (?:(?:currently|presently|now|being) )*(?:earn(?:ed|ing)?|paid|draw(?:n|ing)?|make(?! \w))\b|\b(?:currently|presently|now) (?:earn(?:ing)?|drawing|(?:being |getting )?paid|making(?=\s*(?:$|[^\w\s]|per\b)))/,
  /\blast drawn\b|\bcctc\b|\b(?:pay|salary|wage) ?(?:slips?|stubs?)\b|\bunvested\b/,
  // What they are paid in Germany, where the word for it is part of a longer one.
  /(?:aktuell|derzeit|jetzig|bisherig|letzt|momentan|gegenwärtig|heutig|zuletzt|vorherig|früher)[^]*(?:gehalt|vergütung|einkommen|lohn|bezüge|verdienst)(?![\p{L}])|(?:gehalt|vergütung|einkommen|lohn|bezüge|verdienst)(?![\p{L}])[^]*(?:aktuell|derzeit|bisherig|letzt|momentan|gegenwärtig|zuletzt)|\b(?:was|wie ?viel)\b(?![^.?!]*(?:möcht|woll|würd))[^.?!]{0,20}\bverdien/u,
];
/** Asked with none of the words for what they want, these too mean the pay they have. */
const PAY_THEY_HAVE = [
  new RegExp(String.raw`\bwhat(?:'s| is| was) your (?:[\w-]+ ){0,2}(?:${PAY}|package|pay|income|earnings)\b`),
  new RegExp(String.raw`\b(?:final|ending|leaving|starting) (?:${PAY}|pay)\b`),
  /\b(?:fixed|variable) (?:and variable )?(?:pay|salary|ctc|components?|compensation|package)\b/,
  new RegExp(String.raw`(?:^\W*|\b(?:your|monthly|annual|net|fixed|salary|pay|ctc|amount|total) )${IN_HAND}`),
  /\b(?:in[- ]?hand|take[- ]?home) (?:salary|pay|ctc|amount|compensation|monthly|per month)\b/,
];

/**
 * Whether a question asks what they earn now or earned before. That is theirs to give, to one employer at a time: it goes into no note and no
 * text that I write, and on another form it waits for them. The words of India, the US, the UK and Germany.
 * @param {string} text
 */
export function asksPresentPay(text) {
  const q = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/\b(?:[a-z]\.){2,}/g, (short) => `${short.replaceAll(".", "")} `).replace(/\s+/g, " ");
  return PAY_NOW.some((way) => way.test(q)) || (!WANTED.test(q) && PAY_THEY_HAVE.some((way) => way.test(q)));
}

/**
 * Which sensitive category a question or field label falls into, if any.
 *
 * @param {string} text The question or label as the employer wrote it.
 * @returns {SensitiveCategory | null} The category, or null when nothing matches.
 */
export function sensitiveCategory(text) {
  const s = String(text ?? "");
  if (!s.trim()) return null;
  for (const { category, pattern } of SENSITIVE_PATTERNS) {
    if (pattern.test(s)) return category;
  }
  return asksPresentPay(s) ? "salary" : null;
}

/**
 * Whether this question or field must never be auto-answered.
 *
 * @param {string} text The question or label as the employer wrote it.
 * @returns {boolean}
 */
export function isSensitiveQuestion(text) {
  return sensitiveCategory(text) !== null;
}
