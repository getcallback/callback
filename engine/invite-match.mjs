/**
 * invite-match.mjs: when two spellings name the same company, and what an invite says about the interview.
 *
 * normalizeCompanyName() and companySimilarity() compare a name from an email, a job post or a spreadsheet
 * with the names in the tracker. isAIInterviewerPlatform() and extractConstraints() read an invite for the
 * things a person has to know before the day. They only report what the text says.
 */

import { LEGAL_SUFFIXES, GENERIC_DESCRIPTORS, CJK_LEGAL_FORMS, foldCompanyText, foldLatin1Accents, stripNationalAssociation } from './tracker-utils.mjs';

/**
 * Normalize a company name for matching: lowercase, strip punctuation and
 * parentheticals, collapse whitespace, chain-strip trailing legal-entity
 * suffixes (so "Acme Technologies Inc." reduces to "acme technologies"),
 * then strip at most one trailing generic descriptor word. Deliberately
 * stricter than normalizeCompany in tracker-utils.mjs (which only lowercases
 * and strips punctuation): invite emails quote company names more loosely
 * than tracker rows quote each other, so matching across the two sources
 * needs the extra suffix-stripping that same-source dedup does not.
 *
 * Generic descriptors are deliberately stripped only once (not chained) and
 * only after legal suffixes, so two distinct companies that happen to both
 * end in a generic word (e.g. "Data Solutions" vs "Data Corp") do not
 * collapse to the same "data" key — see issue discussion.
 *
 * @param {string} name
 * @returns {string}
 */
const CJK_PAREN_FORMS = [
  ['(株)', '株式会社'],
  ['(有)', '有限会社'],
  ['(同)', '合同会社'],
  ['(資)', '合資会社'],
  ['(名)', '合名会社'],
];

/**
 * Strip CJK legal-entity forms only from the leading/trailing edges of an
 * already normalized key, recording any stripped forms in `collected`.
 */
export function stripCjkEdgeForms(rawKey, collected = null) {
  let key = String(rawKey ?? '').trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const form of CJK_LEGAL_FORMS) {
      const prefixRe = new RegExp(`^${form}\\s*`);
      const suffixRe = new RegExp(`\\s*${form}$`);
      if (prefixRe.test(key)) {
        if (collected) collected.push(form);
        key = key.replace(prefixRe, '').trim();
        changed = true;
      }
      if (suffixRe.test(key)) {
        if (collected) collected.push(form);
        key = key.replace(suffixRe, '').trim();
        changed = true;
      }
    }
  }
  return key;
}

// Each dotted initialism as written ("s.a.", "n.a.s.a.", "g.m.b.h."), its
// letters joined. The dots say which letters belong together, and the key
// loses them: by the strip loop every dot is a space.
const DOTTED_GROUP_RE = /(?<![\p{L}\p{N}])(?:\p{L}\.)+\p{L}?(?![\p{L}\p{N}])/gu;

function dottedGroups(text) {
  return [...text.matchAll(DOTTED_GROUP_RE)].map((match) => match[0].replace(/\./g, ''));
}

// The key without a dotted legal form at its end, or the key itself. A dotted
// form reaches the strip loop as single letters ("acme s a"). It is stripped
// only as whole groups from the end, the longest first: "Plan B S.A." keeps its
// undotted "b", "Acme S.A.S." strips "sas" rather than "as", and "Acme
// N.A.S.A." keeps every letter, since "nasa" spells no form and "S.A." is only
// part of its group. A name made only of initials ("S.A.S.", "G.m.b.H.") is a
// name, not a form, and stays.
function stripDottedForm(key, groups) {
  const tokens = key.split(' ');
  if (tokens.every((token) => [...token].length === 1)) return key;
  let run = 0;
  while (run < tokens.length && [...tokens[tokens.length - 1 - run]].length === 1) run++;
  const letters = tokens.slice(tokens.length - run).join('');
  const tails = [];
  let tail = '';
  for (let i = groups.length - 1; i >= 0; i--) {
    tail = groups[i] + tail;
    if (!letters.endsWith(tail)) break;
    tails.push(tail);
  }
  for (const form of tails.reverse()) {
    if ([...form].length >= 2 && LEGAL_SUFFIXES.includes(form)) return tokens.slice(0, -[...form].length).join(' ');
  }
  return key;
}

function stripEdgeFormsAndCollect(name) {
  const folded = foldCompanyText(name);
  const articleFolded = /^the(?:\s+|[^\p{L}\p{N}\p{Ps}]+)(?=\S)/iu.test(foldLatin1Accents(name));
  // Folding "The" off "The (US)" leaves only a parenthetical, which the strip
  // below empties; keep the original so a bare "The" keeps a non-empty key.
  const pre = (folded.replace(/\([^)]*\)/g, '').trim() ? folded : String(name ?? ''))
    // NFKC before folding so full-width and half-width spellings of the same
    // name compare equal, matching the shared normalizeTextKey() contract.
    .normalize('NFKC')
    .toLowerCase()
    .trim();

  const cjkForms = [];
  // Capture edge parenthesized CJK legal abbreviations (e.g. "ABC（株）" / "（株）ABC")
  // before removing parentheticals so 株式会社 stays distinguishable from bare names
  // without misclassifying interior parentheticals inside a name.
  for (const [abbr, full] of CJK_PAREN_FORMS) {
    if (pre.startsWith(abbr) || pre.endsWith(abbr)) cjkForms.push(full);
  }

  const unparenthesized = stripNationalAssociation(pre.replace(/\([^)]*\)/g, ' '));
  const groups = dottedGroups(unparenthesized);
  let key = unparenthesized
    .replace(/&/g, ' and ')
    // Letters and digits of ANY script, not just [a-z0-9]: the Latin-only
    // class DELETED every non-Latin name, so アクメ株式会社 and Яндекс both
    // produced '' and matched nothing. Combining marks are kept for the same reason normalizeTextKey
    // keeps them: Indic matras have no precomposed form.
    .replace(/[^\p{L}\p{M}\p{N} ]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Legal forms strip from the two ENDS of the key, never from the middle:
  // "Foo 株式会社 Bar" names a company that has the form inside it, and dropping
  // it made that key equal to "Foo Bar". A CJK form glues to the name without a
  // space ("アクメ株式会社"), so it is anchored at ^ or $ with optional spaces
  // rather than matched as a trailing token. CJK forms and Latin suffixes share
  // one loop, so a mixed name ("Acme 株式会社 Inc", "株式会社ABC Co") strips
  // whichever end form is exposed next until none is left.
  let changed = true;
  let dottedStripped = false;
  while (changed) {
    changed = false;
    const afterCjk = stripCjkEdgeForms(key, cjkForms);
    const cjkStripped = afterCjk !== key;
    if (cjkStripped) {
      key = afterCjk;
      changed = true;
    }
    for (const suffix of LEGAL_SUFFIXES) {
      const re = new RegExp(`\\s${suffix}$`);
      if (re.test(key)) {
        key = key.replace(re, '').trim();
        changed = true;
      }
    }
    // The dotted spelling of a form, once per name. companiesMatchIgnoringCorporateForm()
    // joins the whole dotted tail into one word through collapseInitialisms(),
    // so "Acme S.A. S.A." ("sasa") is no form there, and it is not stripped
    // down to "acme" here either.
    const undotted = dottedStripped ? key : stripDottedForm(key, groups);
    if (undotted !== key) {
      key = undotted;
      dottedStripped = true;
      changed = true;
    }
    // A legal form can expose "N.A." (already punctuation-folded to "n a").
    const afterNa = key.replace(/(?<=\b(?:bank|trust))\s+(?:n a|na)$/, '');
    if (afterNa !== key) {
      key = afterNa;
      changed = true;
    }
    // A CJK edge form can expose a leading "The".
    const afterThe = cjkStripped || !articleFolded ? key.replace(/^the\s+(?=\S)/, '') : key;
    if (afterThe !== key) {
      key = afterThe;
      changed = true;
    }
  }

  // Legal-form removal left a name that was only "The" plus a form: keep
  // the bare article, as before folding existed, so the key is not empty.
  if (articleFolded && (!key || LEGAL_SUFFIXES.includes(key))) key = 'the';

  for (const word of GENERIC_DESCRIPTORS) {
    const re = new RegExp(`\\s${word}$`);
    if (re.test(key)) {
      key = stripCjkEdgeForms(key.replace(re, '').trim(), cjkForms)
        .replace(/(?<=\b(?:bank|trust))\s+(?:n a|na)$/, '');
      break;
    }
  }

  return {
    key,
    cjkFormKey: cjkForms.length ? [...new Set(cjkForms)].sort().join('|') : null,
  };
}

export function normalizeCompanyName(name) {
  return stripEdgeFormsAndCollect(name).key;
}

/**
 * Canonical key of explicit CJK edge legal forms on `name` (e.g. '株式会社',
 * '合同会社'), or null when none are present. Used so 株式会社 and 合同会社
 * are never merged as the same legal entity while bare names still match either.
 */
export function extractCjkLegalForms(name) {
  return stripEdgeFormsAndCollect(name).cjkFormKey;
}

export function hasConflictingCjkLegalForm(nameA, nameB) {
  const formA = extractCjkLegalForms(nameA);
  const formB = extractCjkLegalForms(nameB);
  return Boolean(formA && formB && formA !== formB);
}

// --- What an invite says about the interview ---

// Each pattern needs a proper host boundary: an optional scheme and one
// subdomain label ahead of the host, a real boundary character (or the start)
// before that, and an optional port with a path, query, fragment or space (or
// the end) after it. So a lookalike host (`notalex.com`), an email address
// (`support@alex.com`), a path (`https://example.com/alex.com`) and a query
// value (`?next=alex.com`) do not count.
const hostLink = (host) => new RegExp(`(?:^|[^\\w@./?=&#-])(?:https?:\\/\\/)?(?:[\\w-]+\\.)?${host}(?::\\d{1,5})?(?:[/?#\\s]|$)`, 'i');
const HUMAN_CALL_LINKS = ['zoom\\.us', 'teams\\.(?:microsoft|live)\\.com', 'meet\\.google\\.com'].map(hostLink);
const AI_INTERVIEWER_LINK = hostLink('alex\\.com');

/**
 * Whether the candidate will talk to a program and not to a person. True only
 * for a link to Alex, whose interviews are led by AI. Alex also sends invites
 * for rounds with people, so an invite that carries a Zoom, Teams or Meet link
 * too answers false. HireVue is left out: recorded, human and AI interviews all
 * share one host there, and naming one of them would be a guess.
 *
 * @param {string} text - Raw pasted invite/scheduling text.
 * @returns {boolean}
 */
export function isAIInterviewerPlatform(text) {
  if (!text) return false;
  return AI_INTERVIEWER_LINK.test(text) && !HUMAN_CALL_LINKS.some((link) => link.test(text));
}

// Phrase matching only (zero-token, no network). Each detector is deliberately
// narrow: a condition is reported only when the invite says it.

const NAME = "[\\p{Lu}][\\p{L}'.-]*(?:\\s+[\\p{Lu}][\\p{L}'.-]*){0,3}";
const DASH = "\\s*[-\\u2013\\u2014,]\\s*";
// "with Jordan Reyes - Director of X and Sam Ito - Manager of Y"
const PANEL_LINE = new RegExp(`\\bwith\\s+(${NAME}${DASH}[^\\n]+)`, 'u');
const PANEL_SPLIT = new RegExp(`\\s+and\\s+(?=${NAME}${DASH})`, 'u');

const CONSTRAINT_DETECTORS = [
  // The prohibition must sit in the same sentence as the AI-tool mention.
  { key: 'no-ai', test: t => /\b(?:ai|artificial intelligence|chatgpt|copilot|generative)\b[^.\n]{0,120}\b(?:not (?:be )?(?:permitted|allowed)|(?<!\bnot\s)(?<!n't\s)(?<!\bno longer\s)(?:prohibited|forbidden)|not be used)\b/i.test(t)
      || /\b(?:not (?:be )?(?:permitted|allowed)|prohibited|forbidden|may not use|do not use|must not use)\b[^.\n]{0,80}\b(?:ai|artificial intelligence|chatgpt|copilot)\b/i.test(t) },
  { key: 'recorded', test: t => /\b(?:will|may) be (?:audio[- ]?|video[- ]?)?recorded\b|\bwe (?:will|may) record\b|\bthis (?:interview|call|session|meeting) is (?:being )?recorded\b/i.test(t) },
  { key: 'no-recording', test: t => /\b(?:recording|recordings)\b[^.\n]{0,60}\b(?:not (?:be )?(?:permitted|allowed)|prohibited)\b|\b(?:do not|don't|may not|must not) (?:record|screenshot)\b|\bno recording\b/i.test(t) },
  { key: 'camera-required', test: t => /\bcamera\b[^.\n]{0,40}\b(?:(?<!\bnot\s)(?<!n't\s)(?<!\bno longer\s)(?:required|mandatory)|must be on|on throughout)\b|\b(?:required|must|please) (?:to )?(?:have|keep|turn on|enable)\b[^.\n]{0,30}\b(?:camera|video on)\b|\bvideo (?:must be|required)\b/i.test(t) },
  { key: 'test-link', test: t => /\b(?:test|check|try)\b[^.\n]{0,40}\b(?:link|connection|audio|video|setup)\b[^.\n]{0,40}\b(?:before(?:hand)?|ahead of|in advance|prior to)\b/i.test(t) },
  { key: 'id-required', test: t => /\b(?:photo |government[- ]issued |valid )?(?:id|identification)\b[^.\n]{0,40}\b(?:(?<!\bnot\s)(?<!n't\s)(?<!\bno longer\s)required|must|will be (?:checked|verified|requested))\b|\b(?:bring|have|present|show)\b[^.\n]{0,40}\b(?:photo id|government[- ]issued id|identification)\b/i.test(t) },
];

// Untitled list: "with Jordan Reyes and Sam Ito" / "with A B, C D and E F".
// Product and platform words are not interviewers.
const PANEL_UNTITLED = new RegExp(`\\bwith\\s+(${NAME}(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)${NAME}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)${NAME})*)`, 'u');
const NOT_A_PERSON = /\b(?:teams|zoom|google|meet|microsoft|webex|skype|outlook|calendar|link|phone|video|camera|team|hr|recruiter|us|me)\b/i;
function namesPanel(text) {
  const titled = text.match(PANEL_LINE)?.[1].replace(/[.\s]+$/, '').split(PANEL_SPLIT).filter((part) => part.trim()) ?? [];
  if (titled.length >= 2) return true;
  const names = text.match(PANEL_UNTITLED)?.[1].split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*/).map((name) => name.replace(/[.\s]+$/, '')).filter(Boolean) ?? [];
  return names.length >= 2 && !names.some((name) => NOT_A_PERSON.test(name));
}

/**
 * The conditions an invite sets, in a fixed order: no-ai, recorded, no-recording,
 * camera-required, test-link, id-required, panel (more than one interviewer).
 *
 * @param {string} text
 * @returns {string[]}
 */
export function extractConstraints(text) {
  if (!text || typeof text !== 'string') return [];
  const found = CONSTRAINT_DETECTORS.filter(({ test }) => test(text)).map(({ key }) => key);
  return namesPanel(text) ? [...found, 'panel'] : found;
}
