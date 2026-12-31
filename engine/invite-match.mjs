/**
 * Whether two spellings name the same company, and what an interview invite asks of the person. It only
 * reports what the text says.
 */

import { LEGAL_SUFFIXES, GENERIC_DESCRIPTORS, CJK_LEGAL_FORMS, foldCompanyText, foldLatin1Accents, foldPrivateLimited, stripNationalAssociation } from './tracker-utils.mjs';

const CJK_PAREN_FORMS = [
  ['(株)', '株式会社'],
  ['(有)', '有限会社'],
  ['(同)', '合同会社'],
  ['(資)', '合資会社'],
  ['(名)', '合名会社'],
];

/** Takes CJK legal forms off both ends and adds them to `collected`. */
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

// Initials with dots ("s.a.", "g.m.b.h."), each group joined. Later every dot is a space, and nobody can
// tell which letters belong together.
const DOTTED_GROUP_RE = /(?<![\p{L}\p{N}])(?:\p{L}\.)+\p{L}?(?![\p{L}\p{N}])/gu;

function dottedGroups(text) {
  return [...text.matchAll(DOTTED_GROUP_RE)].map((match) => match[0].replace(/\./g, ''));
}

// Takes a legal form with dots off the end, as whole groups and the longest first: "Acme S.A.S." loses
// "sas" and not "as", "Plan B S.A." keeps its "b", and "Acme N.A.S.A." keeps all. A name of initials
// only ("S.A.S.") stays.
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
  const folded = foldCompanyText(foldPrivateLimited(name));
  const articleFolded = /^the(?:\s+|[^\p{L}\p{N}\p{Ps}]+)(?=\S)/iu.test(foldLatin1Accents(name));
  // "The (US)" would become empty, so then the original stays.
  const pre = (folded.replace(/\([^)]*\)/g, '').trim() ? folded : String(name ?? ''))
    // Full-width and half-width letters are the same name.
    .normalize('NFKC')
    .toLowerCase()
    .trim();

  const cjkForms = [];
  // Before the brackets go: ABC（株） is 株式会社 and not a bare name.
  for (const [abbr, full] of CJK_PAREN_FORMS) {
    if (pre.startsWith(abbr) || pre.endsWith(abbr)) cjkForms.push(full);
  }

  const unparenthesized = stripNationalAssociation(pre.replace(/\([^)]*\)/g, ' '));
  const groups = dottedGroups(unparenthesized);
  let key = unparenthesized
    .replace(/&/g, ' and ')
    // Letters of every script, or アクメ and Яндекс become ''. Marks too: Indian vowel signs have no other form.
    .replace(/[^\p{L}\p{M}\p{N} ]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Legal forms go from the two ends only: "Foo 株式会社 Bar" is not "Foo Bar". One loop for both kinds,
  // because taking one off can uncover the next ("Acme 株式会社 Inc").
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
    // Only once: companiesMatchIgnoringCorporateForm() does not read "Acme S.A. S.A." as "acme" either.
    const undotted = dottedStripped ? key : stripDottedForm(key, groups);
    if (undotted !== key) {
      key = undotted;
      dottedStripped = true;
      changed = true;
    }
    // "N.A." after a bank's name, which can stand at the end only now.
    const afterNa = key.replace(/(?<=\b(?:bank|trust))\s+(?:n a|na)$/, '');
    if (afterNa !== key) {
      key = afterNa;
      changed = true;
    }
    // A CJK form in front can hide a "The".
    const afterThe = cjkStripped || !articleFolded ? key.replace(/^the\s+(?=\S)/, '') : key;
    if (afterThe !== key) {
      key = afterThe;
      changed = true;
    }
  }

  // Only "The" and a legal form were there: keep "the", so the key is not empty.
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

/**
 * A company name for comparing an invite with the tracker: lowercase, without punctuation, brackets and
 * legal forms ("Acme Technologies Inc." gives "acme technologies"). Looser than normalizeCompany in
 * tracker-utils.mjs, because emails write names freely. A general last word goes only once, after the
 * legal forms.
 * @param {string} name
 * @returns {string}
 */
export function normalizeCompanyName(name) {
  return stripEdgeFormsAndCollect(name).key;
}

/**
 * The CJK legal forms at the ends of a name, or null. 株式会社 and 合同会社 are two companies, while a name
 * without a form matches either.
 */
export function extractCjkLegalForms(name) {
  return stripEdgeFormsAndCollect(name).cjkFormKey;
}

// A link to this host, not a lookalike (`notalex.com`), an email address, or a part of another address
// (`https://example.com/alex.com`, `?next=alex.com`).
const hostLink = (host) => new RegExp(`(?:^|[^\\w@./?=&#-])(?:https?:\\/\\/)?(?:[\\w-]+\\.)?${host}(?::\\d{1,5})?(?:[/?#\\s]|$)`, 'i');
const HUMAN_CALL_LINKS = ['zoom\\.us', 'teams\\.(?:microsoft|live)\\.com', 'meet\\.google\\.com'].map(hostLink);
const AI_INTERVIEWER_LINK = hostLink('alex\\.com');

/**
 * Whether the person will talk to a program: true for a link to Alex without a Zoom, Teams or Meet link,
 * because Alex also invites to talks with people. HireVue uses one host for all kinds, so it is left out.
 * @param {string} text - Raw pasted invite/scheduling text.
 * @returns {boolean}
 */
export function isAIInterviewerPlatform(text) {
  if (!text) return false;
  return AI_INTERVIEWER_LINK.test(text) && !HUMAN_CALL_LINKS.some((link) => link.test(text));
}

// Narrow on purpose: only what the invite says.

const NAME = "[\\p{Lu}][\\p{L}'.-]*(?:\\s+[\\p{Lu}][\\p{L}'.-]*){0,3}";
const DASH = "\\s*[-\\u2013\\u2014,]\\s*";
// "with Jordan Reyes - Director of X and Sam Ito - Manager of Y"
const PANEL_LINE = new RegExp(`\\bwith\\s+(${NAME}${DASH}[^\\n]+)`, 'u');
const PANEL_SPLIT = new RegExp(`\\s+and\\s+(?=${NAME}${DASH})`, 'u');

const CONSTRAINT_DETECTORS = [
  // The ban must stand in the same sentence as the tool.
  { key: 'no-ai', test: t => /\b(?:ai|artificial intelligence|chatgpt|copilot|generative)\b[^.\n]{0,120}\b(?:not (?:be )?(?:permitted|allowed)|(?<!\bnot\s)(?<!n't\s)(?<!\bno longer\s)(?:prohibited|forbidden)|not be used)\b/i.test(t)
      || /\b(?:not (?:be )?(?:permitted|allowed)|prohibited|forbidden|may not use|do not use|must not use)\b[^.\n]{0,80}\b(?:ai|artificial intelligence|chatgpt|copilot)\b/i.test(t) },
  { key: 'recorded', test: t => /\b(?:will|may) be (?:audio[- ]?|video[- ]?)?recorded\b|\bwe (?:will|may) record\b|\bthis (?:interview|call|session|meeting) is (?:being )?recorded\b/i.test(t) },
  { key: 'no-recording', test: t => /\b(?:recording|recordings)\b[^.\n]{0,60}\b(?:not (?:be )?(?:permitted|allowed)|prohibited)\b|\b(?:do not|don't|may not|must not) (?:record|screenshot)\b|\bno recording\b/i.test(t) },
  { key: 'camera-required', test: t => /\bcamera\b[^.\n]{0,40}\b(?:(?<!\bnot\s)(?<!n't\s)(?<!\bno longer\s)(?:required|mandatory)|must be on|on throughout)\b|\b(?:required|must|please) (?:to )?(?:have|keep|turn on|enable)\b[^.\n]{0,30}\b(?:camera|video on)\b|\bvideo (?:must be|required)\b/i.test(t) },
  { key: 'test-link', test: t => /\b(?:test|check|try)\b[^.\n]{0,40}\b(?:link|connection|audio|video|setup)\b[^.\n]{0,40}\b(?:before(?:hand)?|ahead of|in advance|prior to)\b/i.test(t) },
  { key: 'id-required', test: t => /\b(?:photo |government[- ]issued |valid )?(?:id|identification)\b[^.\n]{0,40}\b(?:(?<!\bnot\s)(?<!n't\s)(?<!\bno longer\s)required|must|will be (?:checked|verified|requested))\b|\b(?:bring|have|present|show)\b[^.\n]{0,40}\b(?:photo id|government[- ]issued id|identification)\b/i.test(t) },
];

// "with Jordan Reyes and Sam Ito", without titles. Names of products are no people.
const PANEL_UNTITLED = new RegExp(`\\bwith\\s+(${NAME}(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)${NAME}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)${NAME})*)`, 'u');
const NOT_A_PERSON = /\b(?:teams|zoom|google|meet|microsoft|webex|skype|outlook|calendar|link|phone|video|camera|team|hr|recruiter|us|me)\b/i;
function namesPanel(text) {
  const titled = text.match(PANEL_LINE)?.[1].replace(/[.\s]+$/, '').split(PANEL_SPLIT).filter((part) => part.trim()) ?? [];
  if (titled.length >= 2) return true;
  const names = text.match(PANEL_UNTITLED)?.[1].split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*/).map((name) => name.replace(/[.\s]+$/, '')).filter(Boolean) ?? [];
  return names.length >= 2 && !names.some((name) => NOT_A_PERSON.test(name));
}

/**
 * What the invite asks, in the order of CONSTRAINT_DETECTORS, then `panel` (more than one interviewer).
 * @param {string} text
 * @returns {string[]}
 */
export function extractConstraints(text) {
  if (!text || typeof text !== 'string') return [];
  const found = CONSTRAINT_DETECTORS.filter(({ test }) => test(text)).map(({ key }) => key);
  return namesPanel(text) ? [...found, 'panel'] : found;
}
