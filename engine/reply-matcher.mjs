// Finds the application that an email answers, by fixed rules.

import { inviteEvidence, refusedInviteSpans } from './lib/invite-evidence.mjs';
import { isPlaceholderCompany } from './lib/placeholder-cell.mjs';
import { parseAppliedDate } from './followup-cadence.mjs';
import { companiesMatchIgnoringCorporateForm, LEGAL_SUFFIXES } from './tracker-utils.mjs';
import { normalizeTextKey } from './tracker-parse.mjs';

export function extractDomain(emailStr) {
  if (!emailStr) return null;
  const match = emailStr.match(/@([\w.-]+)/);
  return match ? match[1].toLowerCase() : null;
}

function withoutTrailingMailboxComments(from) {
  let end = from.length;
  while (from[end - 1] === ')') {
    let depth = 0;
    let index = end - 1;
    for (; index >= 0; index--) {
      const character = from[index];
      let start = index;
      while (from[start - 1] === '\\') start--;
      const escaped = (index - start) % 2 !== 0;
      if (escaped && index === end - 1) return from;
      index = start;
      if (escaped) continue;
      if (character === ')') depth++;
      if (character === '(' && --depth === 0) break;
    }
    if (depth !== 0) return from;
    end = index;
    while (end > 0 && /\s/.test(from[end - 1])) end--;
  }
  return from.slice(0, end);
}

// The first character of the domain stands alone, so a run of dots cannot be split in many ways.
const MAILBOX_RE = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/;

// `Name <address>` or `"Name" <address>`.
function splitAngleAddress(header) {
  const parts = /^([^<]*)<([^<>]+)>$/.exec(header);
  const name = parts && /^"?([^"]*)"?$/.exec(parts[1].trim());
  return name ? [header, name[1], parts[2]] : null;
}

/**
 * Splits a "From:" header into name and email. A value without an address is a name alone.
 * The sender writes this header, so every pattern here runs in linear time.
 */
export function parseFromHeader(from) {
  if (!from || !from.trim()) return { name: '', email: null };
  const trimmed = from.trim();
  const mailbox = withoutTrailingMailboxComments(trimmed);
  // RFC 5322: a quoted name may hold an escaped quote.
  const quoted = mailbox.match(/^"((?:[^"\\\r\n]|\\[\t\x20-\x7e])*)"\s*<([^<>]+)>$/);
  const angleMatch = quoted ?? splitAngleAddress(mailbox);
  if (angleMatch) {
    const name = quoted ? quoted[1].replace(/\\(.)/g, '$1') : angleMatch[1];
    const email = angleMatch[2].trim();
    return {
      name: name.trim(),
      email: MAILBOX_RE.test(email) ? email.toLowerCase() : null,
    };
  }
  if (MAILBOX_RE.test(mailbox)) {
    return { name: '', email: mailbox.toLowerCase() };
  }
  return { name: trimmed, email: null };
}

function normalizeStr(s) {
  return (s || '').toLowerCase().replace(/\s+/g, '');
}

function normalizeChinese(s) {
  return (s || '')
    .replace(/有限公司/g, '')
    .replace(/公司/g, '')
    .replace(/股份/g, '')
    .replace(/集团/g, '')
    .trim();
}

const SHORT_NAME_MAX = 3;

// These scripts put no clear space between words.
const CJK_NAME_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const JOINED_NAME_RE = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

// Korean, Marathi and Bengali attach particles and case endings to a name.
const COMPANY_SUFFIXES = [
  [/\p{Script=Hangul}/u, '(?:의|이|가|은|는|을|를|에|에서|에게|께|께서|과|와|으로|로|도|만|부터|까지|입니다|이에요|예요)?'],
  [/\p{Script=Devanagari}/u, '(?:मध्ये|मधून|कडून|कडे|साठी|पासून|पर्यंत|चा|ची|चे|च्या|ला|ने)?'],
  [/\p{Script=Bengali}/u, '(?:তে|কে|এর|ের|র|এ|ে|য়|য়)?'],
];

// A combining mark (\p{M}) is part of a word: "data" is not in "datá". checkCompanyMatch, LATIN_WORD_RE and the trim in
// checkRoleMatch hold the same rule: change all four together.
function matchesOnWordBoundary(text, needle, allowCompactSpacing = false, suffixPattern = '') {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = allowCompactSpacing ? escaped.replace(/\s+/g, '\\s*') : escaped;
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${pattern}${suffixPattern}(?![\\p{L}\\p{M}\\p{N}])`, 'iu').test(text);
}

// A name in capitals shows no word break (NORTHSTAR), so two words count only when together they are the whole name.
function matchesSpacedUppercaseCompany(text, company) {
  if (!/^[A-Z]{4,}$/.test(company)) return false;
  for (const [, first, second] of text.matchAll(/(?<![\p{L}\p{M}\p{N}])([a-z]{2,})(?=\s+([a-z]{2,})(?![\p{L}\p{M}\p{N}]))/giu)) {
    if ((first + second).toUpperCase() === company) return true;
  }
  return false;
}

export function checkCompanyMatch(text, company, { allowAttachedSuffix = true, allowUppercaseSpacing = true } = {}) {
  if (!company || !text || isPlaceholderCompany(company)) return false;
  company = company.trim();

  const wordMaterial = company.replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  const isShortName = Array.from(wordMaterial).length <= SHORT_NAME_MAX;
  const isCjkName = CJK_NAME_RE.test(company);
  if (isCjkName || (!isShortName && JOINED_NAME_RE.test(company))) {
    if (text.toLowerCase().includes(company.toLowerCase())) return true;
    const compactCompany = normalizeStr(company);
    if (compactCompany.length > 2 && normalizeStr(text).includes(compactCompany)) return true;

    const cjkStem = isCjkName ? normalizeChinese(company) : '';
    if (cjkStem.length >= 2 && text.includes(cjkStem)) return true;
  } else {
    // The space can differ where the name has a separator or a capital inside (NorthStar).
    if (company.length > MAX_BOUNDARY_NEEDLE) return false;
    const suffixPattern = allowAttachedSuffix
      ? COMPANY_SUFFIXES.find(([script]) => script.test(company))?.[1] ?? ''
      : '';
    const needle = isShortName ? company : company.replace(/(?<=\p{Ll})(?=\p{Lu})/gu, ' ');
    if (matchesOnWordBoundary(text, needle, !isShortName, suffixPattern)) return true;
    if (isShortName) return false;
    // Lowercased in full as well, for letters such as İ, which becomes i and a combining dot.
    if (matchesOnWordBoundary(text.toLowerCase(), needle.toLowerCase(), true, suffixPattern)) return true;
    if (allowUppercaseSpacing && matchesSpacedUppercaseCompany(text, company)) return true;
  }

  // The tracker says "Acme Inc.", the mail says "Acme".
  return corporateFormStems(company).some(stem => textHasTokenRun(text, stem));
}

// Only legal forms. Words like "Solutions" may not go here: "Data Solutions Inc." would shrink to "data".
const LEGAL_FORM_WORDS = new Set(LEGAL_SUFFIXES);

// The shorter forms of a company that still mean the same employer: "Acme Holdings Inc." gives "acme holdings". The shared
// rule has a minimum length, so "HP Inc." gives nothing.
function corporateFormStems(company) {
  const tokens = normalizeTextKey(company, ' ').split(' ').filter(Boolean);
  const stems = [];
  for (let k = tokens.length - 1; k >= 1; k--) {
    const stem = tokens.slice(0, k).join(' ');
    if (companiesMatchIgnoringCorporateForm(stem, company, LEGAL_FORM_WORDS)) stems.push(stem);
  }
  return stems;
}

// A URL with a scheme, an email address, or a bare hostname with its port and path.
const ADDRESS_OR_HOST_RE = /[a-z][a-z\d+.-]*:\/\/[^\s<>()"']*|[^\s<>()"',;]+@[^\s<>()"',;]+|(?:[\p{L}\p{M}\p{N}-]+\.)+\p{L}{2,}(?::\d+)?(?:[/?#][^\s<>()"']*)?/giu;

// Finds the stem as whole words: in "applying to Acme!", not in "Acmecorp". Addresses and hostnames go first: a domain
// that shares the first word of a company proves nothing here.
function textHasTokenRun(text, stem) {
  const words = text.replace(ADDRESS_OR_HOST_RE, ' ');
  const tokens = normalizeTextKey(words, ' ').split(' ').filter(Boolean).join(' ');
  return ` ${tokens} `.includes(` ${stem} `);
}

// Words of every recruiter's signature. Alone they never prove a role.
const GENERIC_ROLE_WORDS = new Set([
  'talent', 'acquisition', 'specialist', 'coordinator', 'operations',
  'recruiter', 'recruiting', 'human', 'resources', 'people'
]);

// Chinese titles have no spaces: "python开发工程师" is a phrase, not one word.
const CJK_RE = /[一-鿿㐀-䶿]/;

// A word that the whole-word rule may judge. \p{M} is needed: "İ" becomes i and a mark that is not Script=Latin.
const LATIN_WORD_RE = /^[\p{Script=Latin}\p{M}\p{N}]+$/u;

// V8 throws when it compiles a long needle with the flags `iu`. The exact limit differs, so this stays far below it.
const MAX_BOUNDARY_NEEDLE = 128;

// A title of one word ("Engineer") is too weak to stand alone. A Chinese title without a space can be a whole phrase.
function isSingleWordRole(role) {
  const parts = role.split(/[\s_\\/()-]+/).filter(Boolean);
  return parts.length === 1 && !CJK_RE.test(parts[0]);
}

// The whole title stands in the text, so no company or domain has to confirm it.
export function checkRoleMatchExact(text, role, { bounded = false } = {}) {
  if (!role || !text) return false;
  if (isSingleWordRole(role)) return false;

  const tNorm = normalizeStr(text);
  const rNorm = normalizeStr(role);
  // A title of spaces becomes '', and includes('') is always true.
  if (!rNorm) return false;
  if (bounded) {
    const needle = role.trim().replace(/\s+/g, ' ');
    return needle.length <= MAX_BOUNDARY_NEEDLE && matchesOnWordBoundary(text.replace(/\s+/g, ' '), needle);
  }
  if (tNorm.includes(rNorm)) return true;

  // Chinese titles without their symbols.
  const cleanRole = role.replace(/[\s_\\/()-]+/g, '');
  if (cleanRole.length > 2 && tNorm.includes(cleanRole.toLowerCase())) return true;

  return false;
}

export function checkRoleMatch(text, role) {
  if (!role || !text) return false;

  if (checkRoleMatchExact(text, role)) return true;

  const tNorm = normalizeStr(text);

  // One word of the title that says something, like "python开发工程师" in "PY01_python开发工程师".
  const roleParts = role.split(/[\s_\\/()-]+/);
  for (const part of roleParts) {
    if (part.length <= 3) continue;

    // Without the punctuation around it ("Director,"). `stripped` keeps its case for the matcher, because toLowerCase()
    // turns "İ" into two characters that the matcher does not find in the text. `bare` is only for the checks below.
    const stripped = part.replace(/^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, '');
    const bare = stripped.toLowerCase();

    // Whole words only for Latin letters ("Analytic" is not in "Analytics"). Japanese has no spaces, and Korean attaches
    // particles to the noun, so other scripts keep the search for a part of the text, on the untrimmed `part`.
    if (!LATIN_WORD_RE.test(bare) || stripped.length > MAX_BOUNDARY_NEEDLE) {
      if (!GENERIC_ROLE_WORDS.has(part.toLowerCase()) && tNorm.includes(normalizeStr(part))) return true;
      continue;
    }

    // Checked again without punctuation: "AI!!" is short, and "Recruiter," is a generic word.
    if (bare.length <= 3 || GENERIC_ROLE_WORDS.has(bare)) continue;

    if (matchesOnWordBoundary(text, stripped)) {
      return true;
    }
  }

  return false;
}

// Mail from these hosts names a vendor, never an employer.
const SHARED_DOMAINS = [
  'linkedin.com',
  'applytojob.com',
  'greenhouse.io',
  'lever.co',
  'icims.com',
  'myworkday.com',
  'ashbyhq.com',
  'smartrecruiters.com',
  'taleo.net',
  'successfactors.com',
  'gmail.com',
  'outlook.com',
  'yahoo.com',
  'hotmail.com'
];

// A hostname, and not the end of a sentence ("gaps."), a number ("3.34.5.") or a path ("output/cv-2026-06-23.pdf").
const DOMAIN_SHAPE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,63}$/;

// Files that Callback names in notes. Some endings are real domains too ("cv.md" reads as one from Moldova). io, co, ai,
// sh, me, dev and app are not here: many employers use them.
const FILE_EXTENSIONS = [
  'pdf', 'md', 'doc', 'docx', 'txt', 'html', 'htm',
  'png', 'jpg', 'jpeg', 'csv', 'tsv', 'json', 'yaml', 'yml', 'mjs'
];

function isUsableDomain(domain) {
  if (!DOMAIN_SHAPE.test(domain)) return false;
  if (FILE_EXTENSIONS.includes(domain.slice(domain.lastIndexOf('.') + 1))) return false;
  return !SHARED_DOMAINS.some(shared => domain === shared || domain.endsWith(`.${shared}`));
}

function addDomain(domains, value) {
  const domain = (value || '').toLowerCase();
  if (isUsableDomain(domain)) domains.add(domain);
}

export function getAppDomains(app) {
  const domains = new Set();
  
  if (app.notes) {
    const emails = app.notes.match(/[\w.-]+@[\w.-]+\.\w+/g) || [];
    for (const email of emails) {
      addDomain(domains, extractDomain(email));
    }
    // Domains without an address, like "ATS: lever.co".
    const words = app.notes.split(/\s+/);
    for (const w of words) {
      if (w.includes('.') && !w.includes('@')) {
        // Only the ends are trimmed. Without its "/", a path like "output/cv-2026-06-23.pdf" would read as one hostname.
        addDomain(domains, w.replace(/^[^A-Za-z0-9]+/, '').replace(/[^A-Za-z0-9]+$/, ''));
      }
    }
  }

  // A guess: companyname.com. "?" is an employer that nobody named.
  const cNorm = normalizeStr(app.company);
  if (cNorm && cNorm !== '?') {
    addDomain(domains, `${cNorm}.com`);
    addDomain(domains, `${cNorm}.co`);
    addDomain(domains, `${cNorm}.io`);
  }

  return Array.from(domains);
}

// A rejection for a whole company is safe only for applications that were there when the email came. A date is one moment.
// `~YYYY-MM` is a whole month, and the whole month must be before the email. Any other form gives null.
function comparableDateRange(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  const approximate = value.match(/^~(\d{4})-(\d{2})$/);
  if (approximate) {
    const year = Number(approximate[1]);
    const month = Number(approximate[2]);
    if (month < 1 || month > 12) return null;
    return {
      earliest: Date.UTC(year, month - 1, 1),
      latest: Date.UTC(year, month, 1) - 1,
    };
  }
  const calendarDate = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/i);
  let calendarInstant = null;
  if (calendarDate) {
    const year = Number(calendarDate[1]);
    const month = Number(calendarDate[2]);
    const day = Number(calendarDate[3]);
    calendarInstant = Date.UTC(year, month - 1, day);
    const date = new Date(calendarInstant);
    if (
      date.getUTCFullYear() !== year
      || date.getUTCMonth() !== month - 1
      || date.getUTCDate() !== day
    ) return null;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return { earliest: calendarInstant, latest: calendarInstant };
  }
  // Without a zone the time would depend on this computer.
  if (
    /^\d{4}-\d{2}-\d{2}T/i.test(value)
    && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)
  ) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  return { earliest: parsed, latest: parsed };
}

function candidateReceivedAt(cand) {
  const value = cand?.received_at ?? cand?.receivedAt ?? cand?.email_date ?? cand?.date;
  const range = comparableDateRange(value);
  // A date alone gives no time of day, so its last moment counts.
  if (range && /^\d{4}-\d{2}-\d{2}$/.test(String(value).trim())) {
    return { ...range, latest: range.earliest + 86400000 - 1 };
  }
  return range;
}

const CALENDAR_DATE_SHAPE = /^\d{4}-\d{2}-\d{2}(?:T.*)?$/i;

function canonicalStatus(raw) {
  return String(raw ?? '').replace(/\*\*/g, '').trim().toLowerCase();
}

function companyKey(raw) {
  return normalizeStr(normalizeChinese(String(raw ?? ''))).replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
}

function sameCompany(a, b) {
  const ka = companyKey(a);
  return Boolean(ka) && (ka === companyKey(b) || companiesMatchIgnoringCorporateForm(a, b));
}

// 1 when all are one employer, 0 when none has a name, 2 for more. Every pair is compared: "Acme Solutions" and "Acme
// Technologies" both match "Acme", but not each other.
function countDistinctCompanies(companies) {
  const named = companies.filter(c => companyKey(c));
  if (named.length === 0) return 0;
  for (let i = 0; i < named.length; i++) {
    for (let j = i + 1; j < named.length; j++) {
      if (!sameCompany(named[i], named[j])) return 2;
    }
  }
  return 1;
}

function companyWideEligible(app, emailRange) {
  if (!emailRange || !['applied', 'evaluated'].includes(canonicalStatus(app?.status))) return false;
  const appliedRange = comparableDateRange(app?.date);
  if (!appliedRange) return false;
  return appliedRange.latest <= emailRange.earliest;
}

export function matchCandidates(candidates, apps) {
  const results = [];
  
  for (const cand of candidates) {
    const messageFields = [cand.subject || '', cand.body_snippet || ''];
    const messageText = messageFields.join(' ');
    const textFields = [cand.from || '', ...messageFields];
    const textContext = textFields.join(' ');
    const { email } = parseFromHeader(cand.from);
    const fromDomain = email?.split('@')[1];
    const hasValidSenderDomain = fromDomain && DOMAIN_SHAPE.test(fromDomain);
    const receivedAt = cand.received_at ?? cand.receivedAt ?? cand.email_date ?? cand.date;
    const emailRange = CALENDAR_DATE_SHAPE.test(String(receivedAt ?? '').trim()) ? candidateReceivedAt(cand) : null;
    const latestReceipt = emailRange && emailRange.latest
      + (/^\d{4}-\d{2}-\d{2}$/.test(String(receivedAt).trim()) ? 12 * 3600000 : 0);
    
    let bestMatches = [];
    let highestScore = -1;
    let anyRoleMatch = false;
    const excludedRoles = [];
    const possibleMatches = [];
    
    for (const app of apps) {
      const isCompanyMatch = textFields.some(text => checkCompanyMatch(text, app.company));
      const hasDomainMatch = hasValidSenderDomain
        && getAppDomains(app).some(d => fromDomain === d || fromDomain.endsWith(`.${d}`));
      const usesAttachedSuffix = isCompanyMatch
        && !textFields.some(text => checkCompanyMatch(text, app.company, { allowAttachedSuffix: false }));
      const usesInferredName = isCompanyMatch && (usesAttachedSuffix || !textFields.some(text =>
        checkCompanyMatch(text, app.company, { allowAttachedSuffix: false, allowUppercaseSpacing: false })));
      // A part of a title needs the company or the domain. A company that is only inferred needs the full title in the
      // message itself.
      const isRoleExactMatch = checkRoleMatchExact(textContext, app.role);
      const isRolePartialMatch = !isRoleExactMatch && checkRoleMatch(textContext, app.role);
      const namesRole = isRoleExactMatch || (isRolePartialMatch && (isCompanyMatch || hasDomainMatch));
      const hasBoundedRole = usesInferredName && !hasDomainMatch
        && messageFields.some(text => checkRoleMatchExact(text, app.role, { bounded: true }));
      const isRoleMatch = usesInferredName && !hasDomainMatch ? hasBoundedRole : namesRole;
      if (isRoleExactMatch || isRolePartialMatch || hasBoundedRole) anyRoleMatch = true;

      // The tracker's date is the day of the evaluation. Only a note about sending tells when the application went out.
      const appliedDate = emailRange && parseAppliedDate(app.notes, { requireValidCalendarDate: true, requireExactDate: true, requireUnambiguousDate: true });
      const appRange = appliedDate && comparableDateRange(appliedDate);
      // Notes have no time zone, so this allows UTC+14 when it was sent and UTC-12 when the mail came.
      if (appRange && appRange.earliest - 14 * 3600000 > latestReceipt) {
        // Even a weak mention of a newer role can rule out the others.
        if (namesRole || hasBoundedRole) {
          excludedRoles.push(app.role);
        }
        continue;
      }
      let score = 0;
      let signals = [];
      let companyHint = '';
      let roleHint = '';
      
      if (isCompanyMatch) {
        // A plain mention wins over one with a suffix.
        score += usesAttachedSuffix ? 1.75 : 2;
        signals.push('company-name');
        companyHint = app.company;
      }

      if (hasDomainMatch) {
        score += 2;
        signals.push('sender-domain');
        companyHint = companyHint || app.company;
      }

      if (isRoleMatch) {
        score += 1.5;
        signals.push('role-title');
        roleHint = app.role;
      }

      // Only makes a match doubtful. Never a reason to choose this application.
      if (!isCompanyMatch && checkCompanyMatch(messageText, app.company)) {
        possibleMatches.push({ applicationNum: app.num, score: score + 2 });
      } else if (usesInferredName && !isRoleMatch
        && checkRoleMatchExact(messageText, app.role, { bounded: true })) {
        possibleMatches.push({ applicationNum: app.num, score: score + 1.5 });
      }

      const postAppKeywords = ['interview', 'offer', 'rejection', '邀您面试', '简历通过', 'next steps', 'update on your application'];
      const strongSignals = ['interview_invite', 'offer', 'rejection'];
      const hasPostAppKeyword = (cand.signal && strongSignals.includes(cand.signal)) 
        || postAppKeywords.some(k => textContext.toLowerCase().includes(k.toLowerCase()));
      
      if (hasPostAppKeyword && (isCompanyMatch || hasDomainMatch)) {
         signals.push('post-application-keyword');
      }

      if (score > 0) {
        let confidence = 'low';
        if ((isCompanyMatch || hasDomainMatch) && isRoleMatch) {
          confidence = 'high';
        } else if ((isCompanyMatch || hasDomainMatch) && hasPostAppKeyword) {
          confidence = 'high';
        } else if (isCompanyMatch || hasDomainMatch) {
          confidence = 'medium';
        } else if (isRoleMatch) {
          confidence = 'low';
        }
        
        const matchInfo = {
          message_id: cand.message_id,
          company_hint: companyHint || app.company,
          role_hint: roleHint || app.role,
          application_num: app.num,
          confidence,
          signals: Array.from(new Set(signals)),
          score
        };
        
        if (score > highestScore) {
          highestScore = score;
          bestMatches = [matchInfo];
        } else if (score === highestScore) {
          bestMatches.push(matchInfo);
        }
      }
    }
    
    const competingApplication = possibleMatches.some(possible => possible.score >= highestScore
      && bestMatches.some(match => possible.applicationNum !== match.application_num));
    const soleRole = bestMatches.length === 1 ? bestMatches[0].role_hint : '';
    // A short title inside the excluded one ("Engineer" in "Data Engineer") proves nothing for the one that is left.
    const nestedExcludedRole = excludedRoles.some(role => checkRoleMatchExact(textContext, role)
      && checkRoleMatchExact(role, soleRole) && !checkRoleMatchExact(soleRole, role));
    if (bestMatches.length === 1 && !competingApplication
      && (!excludedRoles.length || (checkRoleMatchExact(textContext, soleRole) && !nestedExcludedRole))) {
      const match = bestMatches[0];
      delete match.score;
      results.push(match);
    } else if (bestMatches.length > 0) {
      const tiedApps = bestMatches
        .map(match => apps.find(app => app.num === match.application_num))
        .filter(Boolean);
      const tiedCompanyCount = countDistinctCompanies(tiedApps.map(app => app.company));
      const emailRange = candidateReceivedAt(cand);
      const isRejection = classifyReply(cand).type === 'Rejected';
      const eligible = tiedApps.filter(app => companyWideEligible(app, emailRange));

      if (isRejection && !competingApplication && !anyRoleMatch && tiedCompanyCount === 1 && eligible.length > 0) {
        results.push({
          message_id: cand.message_id,
          company_hint: eligible[0].company,
          role_hint: '',
          application_num: null,
          application_nums: eligible.map(app => app.num),
          confidence: 'medium',
          signals: ['company-wide-rejection'],
        });
      } else {
        results.push({
          message_id: cand.message_id,
          company_hint: cand.from,
          role_hint: '',
          application_num: null,
          confidence: 'low',
          signals: ['ambiguous-match'],
        });
      }
    } else {
      results.push({
        message_id: cand.message_id,
        company_hint: fromDomain || cand.from,
        role_hint: '',
        application_num: null,
        confidence: 'low',
        signals: ['no-match']
      });
    }
  }
  
  return results;
}

// French. The patterns read folded text: lower case, no accents, plain apostrophes.
//
// A French receipt often tells what may happen later ("si votre profil correspond, nous vous contacterons pour un
// entretien"). FRENCH_CONDITIONAL finds that wording, and it takes away only what stands in the same sentence.
const FRENCH_CONDITIONAL = /\bsi (?:votre|vous|nous)\b|\bs'il\b|\bsans (?:reponse|retour|nouvelles) de (?:notre|ma) part\b|\bconsider(?:ez|er) que\b|\blorsque\b|\bdes que\b/;
const FRENCH_REJECTION = [
  // One word may stand before "pas". "Nous ne manquerons pas de donner suite" promises an answer, so that verb is not here.
  /\b(?:ne |n')(?:donnerons|donnons|pouvons|pourrons|allons|souhaitons|sommes) (?:\S+ )?(?:pas|plus) (?:en mesure de )?(?:donner )?(?:de |une )?suite\b/,
  /\bde ne pas donner (?:de |une )?suite\b/,
  /\bpas (?:ete )?retenue?s?\b/,
  /\bpoursuivre (?:\S+ ){0,4}avec (?:d'autres|un autre|une autre) (?:candidat|profil)/,
  /\ble poste (?:a ete|est desormais|est deja) pourvu/,
];
const FRENCH_OFFER = [
  /\b(?:promesse|proposition) d'embauche\b/,
  /\blettre d'offre\b/,
  /\bproposition de contrat\b/,
  /\bplaisir de vous proposer (?:le|ce) poste\b/,
];
// An offer after a refusal in the same sentence is a refused one. The verb must be one that refuses: "n'hésitez pas à
// consulter" and "n'oubliez pas de signer" carry the offer.
const FRENCH_NEGATION = /\b(?:ne |n')(?:pouvons|pourrons|sommes|serons|allons|souhaitons|envisageons|ferons|adresserons|proposerons|transmettrons|donnerons|donnons) (?:\S+ )?(?:pas|plus)\b|\baucune\b/;
const FRENCH_AUTO = [
  /\bbien recu votre candidature\b/,
  /\baccuse de reception\b/,
  /\breponse automatique\b/,
  /\bvotre candidature a bien ete (?:recue|enregistree|transmise|prise en compte)\b/,
  /\bconfirmation de (?:votre )?candidature\b/,
  // No answer within some days means no.
  /\bsans (?:reponse|retour|nouvelles) de (?:notre|ma) part\b[^.!?;]*\bconsider(?:ez|er) que votre candidature\b/,
];
// The same in German, Dutch, Spanish, Portuguese, Italian, Japanese and Korean.
const OTHER_RECEIPT = new RegExp([
  String.raw`\b(?:eingang|erhalt) (?:ihrer|deiner) bewerbung\b|\b(?:ihre|deine) bewerbung (?:(?:ist|wurde) )?(?:bei uns )?(?:gut |erfolgreich )?(?:eingegangen|erhalten|übermittelt)|\bbewerbung(?:sunterlagen)? (?:dankend |gerade |erfolgreich )?erhalten\b|\beingangsbestätigung\b`,
  String.raw`\b(?:je|jouw|uw) sollicitatie (?:is )?(?:in goede orde |goed )?ontvangen\b|\bontvangst van (?:je|jouw|uw) sollicitatie\b`,
  String.raw`\bhemos recibido (?:tu|su) (?:solicitud|candidatura|postulaci[oó]n)|\brecebemos (?:a )?(?:sua|tua) (?:candidatura|inscrição)|\babbiamo ricevuto la (?:tua|sua) candidatura`,
  String.raw`応募(?:書類)?(?:を|が|は)?(?:確かに|正常に)?(?:受け?付け?|受領|拝受|完了)|지원(?:서|이|하신 내용)?[^.!?]{0,12}(?:접수|제출|완료)`,
].join('|'), 'iu');
// Beside one of these it may be a no or an invitation. No other word list here reads these languages, so then nothing is said.
const MORE_THAN_A_RECEIPT = /leider|bedauer|absage|nicht weiter|ander\w* (?:kandidat|bewerber|candidat)|einlad|kennenlern|gespräch|termin|aufgabe|\btest|helaas|niet verder|gesprek|afspraak|uitnodig|opdracht|lament|infelizmente|purtroppo|spiacent|otr[oa]s candidat|outr[oa]s candidat|altri candidat|entrevista|colloquio|prueba|prova|oferta|proposta|残念|見送|不採用|添いかね|面接|面談|日程|テスト|課題|内定|아쉽|안타깝|불합격|모시지|면접|일정|과제|테스트|합격/iu;
const FRENCH_ACTION = [
  /\btest technique\b/,
  /\bcas pratique\b/,
  /\b(?:evaluation|questionnaire) en ligne\b/,
  /\bmerci de (?:remplir|completer)\b/,
];
// These say that an interview is offered or set, so they win over the wording of a receipt.
const FRENCH_INVITATION = [
  /\bvous rencontrer\b/,
  /\b(?:convier|inviter|convoquer) a un (?:premier )?entretien\b/,
  /\bvous proposer un (?:premier )?(?:entretien|echange)\b/,
  /\b(?:planifier|organiser|fixer|programmer) un (?:premier )?entretien\b/,
  /\bvotre (?:premier )?entretien (?:\S+ ){0,2}(?:est|a ete) (?:confirme|planifie|fixe|programme)\b/,
  /\b(?:seriez|etes)-vous disponible\b/,
];
// A receipt can describe the process with these ("notre processus comprend un entretien téléphonique"), so they count
// only when the message is no receipt.
const FRENCH_INTERVIEW_FORMAT = [
  /\bentretien (?:telephonique|en visio|video|en presentiel)\b/,
  /\bechange telephonique\b/,
];

function foldFrench(text) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[‘’ʼ`]/g, "'").replace(/\s+/g, ' ');
}

// A dot after one letter or a title ("M. Dupont", "Dr", "S.A.") ends no sentence.
const FRENCH_SENTENCE_END_RE = /[!?;]|(?<!(?:^|[\s(])(?:mme|mlle|mm|mr|dr|pr|me|st|ste|cf|ex|\p{L}))\./gu;

// The first value in a sorted list that is at least `at`, or Infinity.
function firstFrom(sorted, at) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < at) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length ? sorted[lo] : Infinity;
}

// The sentence around a match. `clauseAfter` ends at the next comma: a condition after that starts a clause of its own.
function frenchSentence(text, start, end, ends = [...text.matchAll(FRENCH_SENTENCE_END_RE)].map((m) => m.index), window = Infinity, marks = null) {
  let lo = 0;
  let hi = ends.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ends[mid] < start) lo = mid + 1;
    else hi = mid;
  }
  const from = lo > 0 ? ends[lo - 1] + 1 : 0;
  while (lo < ends.length && ends[lo] < end) lo++;
  const sentenceEnd = lo < ends.length ? ends[lo] : text.length;
  const to = Math.min(sentenceEnd, end + window);
  const rest = text.slice(end, to);
  const comma = rest.indexOf(',');
  const ctx = {
    sentence: text.slice(from, to),
    prefix: text.slice(from, start),
    clauseAfter: comma === -1 ? rest : rest.slice(0, comma),
  };
  // `window` shortens the text that is read, not the clause: a condition further on still governs the match.
  if (marks) {
    const clauseEnd = Math.min(firstFrom(marks.commas, end), sentenceEnd);
    ctx.conditionAfter = firstFrom(marks.conditions, end) < clauseEnd;
  }
  return ctx;
}

// The first match of each pattern that passes `keep`. What ends a sentence is found once per text, so a long reply with
// many matches is not read again and again.
function frenchMatches(patterns, folded, keep = () => true, window = Infinity) {
  const hits = [];
  let ends = null;
  let marks = null;
  for (const re of patterns) {
    for (const m of folded.matchAll(new RegExp(re.source, `${re.flags}g`))) {
      ends ??= [...folded.matchAll(FRENCH_SENTENCE_END_RE)].map((e) => e.index);
      if (window !== Infinity) {
        marks ??= {
          commas: [...folded.matchAll(/,/g)].map((e) => e.index),
          conditions: [...folded.matchAll(new RegExp(FRENCH_CONDITIONAL.source, 'g'))].map((e) => e.index),
        };
      }
      if (keep(frenchSentence(folded, m.index, m.index + m[0].length, ends, window, marks))) {
        hits.push(m[0]);
        break;
      }
    }
  }
  return hits;
}

const outsideCondition = ({ prefix, clauseAfter, conditionAfter }) => !FRENCH_CONDITIONAL.test(prefix)
  && !(conditionAfter ?? FRENCH_CONDITIONAL.test(clauseAfter));
const affirmed = ({ prefix }) => !FRENCH_NEGATION.test(prefix);
const negated = ({ prefix }) => FRENCH_NEGATION.test(prefix);

// An invitation that the reply refuses, or puts off to a later role. The refusal must stand right before the invitation,
// with at most an adverb or a short aside between them: "nous ne pourrons pas vous recevoir lundi et vous proposons un
// entretien mardi" invites.
const FRENCH_INVITE_WINDOW = 300;
const FRENCH_ADVERB = String.raw`(?:malheureusement|toutefois|cependant|neanmoins|helas|encore|actuellement|aujourd'hui|donc|pour le moment|pour l'instant|a ce stade|a ce jour)`;
const FRENCH_ASIDE = String.raw`(?:, [^,]{1,60},)?`;
// Not the verbs of FRENCH_NEGATION, which serve offers: recruiters also write "je", "on" and conditionals. A verb of
// "pouvoir" can stand without "pas" in a formal letter.
const FRENCH_REFUSING_VERB = String.raw`(?:decide|decidee?s?|decidons|choisi|choisie?s?|regret|regrette|regrettons|regrettent|desolee?s?|navree?s?|preferons|prefere|preferent|preferions|prefererions)`;
const FRENCH_REFUSED_TAIL = new RegExp(String.raw`(?:` + [
  String.raw`\b(?:ne |n')(?:nous )?(?:pouvons|pourrons|pourrions|peux|peut|pourrai|pourrais|pourra|pourrait|saurions|sommes|serons|serions|suis|serai|serais|est|sera|serait|allons|vais|va|souhaitons|souhaite|envisageons|ferons|adresserons|proposerons|transmettrons|donnerons|donnons)${FRENCH_ASIDE} (?:${FRENCH_ADVERB}${FRENCH_ASIDE} )?(?:pas|plus)`,
  String.raw`\b(?:ne |n')(?:pouvons|pourrons|pourrions|peux|peut|pourrai|pourrais|pourra|pourrait|saurions)(?: ${FRENCH_ADVERB})?`,
  String.raw`\bn'avons (?:pas|plus) pu`,
  // "décidé de ne pas vous convier". Only after a decision or a regret: "il serait dommage de ne pas vous rencontrer"
  // invites.
  String.raw`\b${FRENCH_REFUSING_VERB}\b${FRENCH_ASIDE} (?:de )?ne (?:(?:pas|plus) )?(?:pouvoir|etre en mesure)`,
  String.raw`\b${FRENCH_REFUSING_VERB}\b${FRENCH_ASIDE} (?:de )?ne (?:pas|plus)`,
  // "..., ni un échange téléphonique" goes on with the refusal before it.
  String.raw`\bni(?: un| une| d'| de)?`,
].join('|') + String.raw`)(?:,? ${FRENCH_ADVERB})?${FRENCH_ASIDE}(?: pouvoir| etre en mesure)?(?: en mesure| possible)?${FRENCH_ASIDE}(?: de| d')?(?: vous)?`
  // The format can follow the refused verb: "ne pouvons pas vous proposer un entretien téléphonique".
  + String.raw`(?: (?:proposer|organiser|planifier|fixer|programmer|accorder) (?:un |d'|de )(?:premier )?| (?:rencontrer|recevoir) (?:en|par|pour un|lors d'un))? ?$`);
// A later role stands right after the invitation ("un entretien pour un futur poste"), or before it under a conditional.
// "Fixer une date ultérieurement pour vous rencontrer" and "votre futur manager" leave the invitation alone.
const FRENCH_LATER_ROLE = String.raw`(?:pour|lors d'|lors de|dans le cadre d'|dans le cadre de) ?(?:un|une|de|des|nos|notre|d'autres) (?:futur|future|futurs|futures|prochain|prochaine|prochains|prochaines) (?:poste|offre|opportunite|recrutement|besoin)s?\b(?! d(?:e |'))|a l'avenir\b(?! proche)|dans le futur(?= ?(?:[,.;:!?)]|$|pour\b|si\b|lorsqu|quand\b))`;
// A subject kept from the email that this one answers.
const FRENCH_REPLY_SUBJECT = /^\s*(?:re|tr|fw|fwd|ref)\s*:/;
const FRENCH_FUTURE_AFTER = new RegExp(String.raw`^[ ,]*(?:${FRENCH_LATER_ROLE})`);
const FRENCH_FUTURE_BEFORE = new RegExp(String.raw`\b(?:pourrions|pourrons|pourrait|pourraient|pourra|serions|serons susceptibles|sommes susceptibles)\b[^,:;]*\b(?:${FRENCH_LATER_ROLE}|(?:recontacter|revenir vers vous|reprendre contact)\b[^,:;]{0,40}\bulterieurement),? (?:pour|afin de) (?:vous )?$`);
// "Nous ne pourrons pas vous rencontrer lundi, mais nous vous proposons un entretien mardi". Counts only in a body that
// refuses an invitation: a receipt describes the process with the same words.
const FRENCH_INVITATION_NEW_SLOT = [
  /\bvous propos(?:ons|e|ent) un (?:premier |autre |nouvel )?(?:entretien|echange|creneau|rendez-vous)\b/,
  /\b(?:pouvez|pourriez|serez|seriez|etes)-vous (?:etre )?disponibles?\b/,
];
const liveFrenchInvite = (ctx) => {
  const near = ctx.prefix.slice(-FRENCH_INVITE_WINDOW);
  return !FRENCH_REFUSED_TAIL.test(near)
    && !FRENCH_FUTURE_BEFORE.test(near)
    && !FRENCH_FUTURE_AFTER.test(ctx.clauseAfter)
    && outsideCondition(ctx);
};

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * `text` with every refused invitation turned into spaces, so the offsets stay. ("We have decided not to invite you to
 * interview" holds the words of an invitation too.) The callers look for parts of the text, so a list of matches would
 * not help them.
 *
 * When the body refuses an invitation, the subject goes too: a reply keeps the subject "Interview invitation". Only an
 * invitation does that: "there is no deadline" refuses nothing that the subject asks for.
 *
 * @param {string} text
 * @param {string[]} keywords
 * @param {{start: number, end: number}} subject
 * @param {string[]} [subjectKeywords] the keywords whose refusal drops the subject
 * @returns {string}
 */
function withoutRefusedInvites(text, keywords, subject, subjectKeywords = keywords, options = {}) {
  const find = (kws) => kws.flatMap((kw) => [...text.matchAll(new RegExp(escapeRegExp(kw), 'gi'))]
    .map((m) => ({ start: m.index, end: m.index + m[0].length })));
  const refused = refusedInviteSpans(text, find(keywords), options);
  if (!refused.length) return text;
  const inSubject = (r) => r.start >= subject.start && r.end <= subject.end;
  const refusedInvitation = refused.some((r) => !inSubject(r))
    && refusedInviteSpans(text, find(subjectKeywords), options).some((r) => !inSubject(r));
  const blank = refusedInvitation ? [...refused, subject] : refused;
  let out = '';
  let at = 0;
  for (const { start, end } of blank.sort((a, b) => a.start - b.start)) {
    if (end <= at) continue;
    const from = Math.max(start, at);
    out += text.slice(at, from) + ' '.repeat(end - from);
    at = end;
  }
  return out + text.slice(at);
}

export function classifyReply(cand) {
  const subject = cand.subject || '';
  const body = cand.body_snippet || '';
  const text = `${cand.from || ''} ${subject} ${body}`;
  const subjectAt = String(cand.from || '').length + 1;
  const textLower = text.toLowerCase();
  const signal = cand.signal || '';

  const evidence = [];

  const check = (keywords, haystack = textLower) => {
    let found = false;
    for (const kw of keywords) {
      if (haystack.includes(kw.toLowerCase())) {
        evidence.push(kw);
        found = true;
      }
    }
    return found;
  };
  const folded = foldFrench(text);
  const checkFrench = (patterns, keep, haystack = folded, window = Infinity) => {
    const hits = frenchMatches(patterns, haystack, keep, window);
    evidence.push(...hits);
    return hits.length > 0;
  };
  // When the body refuses an invitation, an interview that only the subject names does not count.
  const frenchInvitePatterns = [...FRENCH_INVITATION, ...FRENCH_INTERVIEW_FORMAT];
  // The short checks come first: outsideCondition() reads the whole sentence.
  const frenchBodyRefuses = frenchMatches(frenchInvitePatterns, foldFrench(body), (ctx) => {
    const near = ctx.prefix.slice(-FRENCH_INVITE_WINDOW);
    return (FRENCH_REFUSED_TAIL.test(near) || FRENCH_FUTURE_BEFORE.test(near)
      || FRENCH_FUTURE_AFTER.test(ctx.clauseAfter)) && outsideCondition(ctx);
  }, FRENCH_INVITE_WINDOW).length > 0;
  // Only a subject that the reply kept goes. A new one ("Entretien reporté - seriez-vous disponible jeudi ?") counts.
  const keptSubject = FRENCH_REPLY_SUBJECT.test(foldFrench(subject));
  const foldedInvite = frenchBodyRefuses && keptSubject ? foldFrench(`${cand.from || ''} ${body}`) : folded;
  const frenchNewSlot = frenchBodyRefuses
    && frenchMatches(FRENCH_INVITATION_NEW_SLOT, foldedInvite, liveFrenchInvite, FRENCH_INVITE_WINDOW).length > 0;
  const frenchInvitation = frenchNewSlot
    || frenchMatches(FRENCH_INVITATION, foldedInvite, liveFrenchInvite, FRENCH_INVITE_WINDOW).length > 0;

  const noiseKeywords = [
    '邀请投递', '抢面试先机', '近期热招', '立即投递', '热招职位', '订阅职位', '职位推荐', '推荐职位',
    'job alert', 'invitation to apply', 'recommended jobs', 'newsletter', 'marketing digest', 'job recommendation', 'suggested jobs'
  ];

  // Never 'offer' alone: "unable to offer" is a rejection.
  const offerKeywords = [
    '录取通知书', '录用信', '录用通知', '录用', '薪资确认', '入职协议', '意向书',
    'offer letter', 'employment agreement', 'job offer', 'congratulations on the offer', 'compensation details', 'pleased to offer'
  ];

  const rejectionKeywords = [
    '很遗憾', '暂不匹配', '不合适', '未能进入下一轮', '感谢您的时间', '未通过', '不再考虑', '决定不推进',
    'unfortunately', 'not a match', 'not matching', 'decided not to proceed', 'decided not to move forward', 'not to move forward with', 'not to progress', 'will not be moving forward', 'position has been filled', 'role has been closed', 'unable to offer'
  ];

  const autoKeywords = [
    '自动回复', '收到您的申请', '申请已收到', '投递成功', '确认收到',
    'thank you for applying', 'application received', 'received your application', 'auto-confirmation', 'confirmation of application', 'automatic reply'
  ];

  const actionKeywords = [
    '补充信息', '提供信息', '完成测评', '在线测评', '笔试题', '做个测试', '截止日期前', '截止时间',
    'complete a form', 'provide information', 'finish an assessment', 'coding challenge', 'online test', 'respond by a deadline', 'pick a time', 'schedule a time', 'book a time',
    'complete assessment', 'take a test', 'assessment', 'coding test', 'deadline', 'fill out', 'complete the form', 'provide details', 'submit info'
  ];

  const interviewKeywords = [
    '邀您面试', '邀约面试', '微信小程序面试', 'AI微信小程序', '面试形式', '面试时间', '面试时长', '安排面试', '预约面试', '首轮面试', '视频面试', '电话面试', '现场面试', '面试邀请', '面试流程', '简历通过',
    'interview invitation', 'schedule an interview', 'scheduling link', 'ai interview', 'video interview', 'phone screen', 'onsite interview', 'final round', 'invite you to interview', 'interview request', 'interview schedule'
  ];

  const respondedKeywords = [
    '联系您', '回复您', '想沟通', '想聊聊', '进一步沟通',
    'would like to chat', 'reach out', 'connect with you', 'hiring manager responded'
  ];

  const isNoise = check(noiseKeywords);
  if (isNoise) {
    return {
      type: 'Noise',
      evidence: Array.from(new Set(evidence)),
      suggestedTrackerUpdate: 'none'
    };
  }

  // Before the offer: "we will not be sending an offer letter" holds "offer letter".
  const hasRejectionKeywords = check(rejectionKeywords)
    || checkFrench(FRENCH_REJECTION, outsideCondition)
    || checkFrench(FRENCH_OFFER, negated);
  const isRejected = signal === 'rejection' || hasRejectionKeywords;
  if (isRejected) {
    if (signal === 'rejection' && !evidence.includes('rejection')) evidence.push('rejection');
    return {
      type: 'Rejected',
      evidence: Array.from(new Set(evidence)),
      suggestedTrackerUpdate: 'Rejected'
    };
  }

  const hasOfferKeywords = check(offerKeywords) || checkFrench(FRENCH_OFFER, affirmed);
  const isOffer = signal === 'offer' || hasOfferKeywords;
  if (isOffer) {
    if (signal === 'offer' && !evidence.includes('offer')) evidence.push('offer');
    return {
      type: 'Offer',
      evidence: Array.from(new Set(evidence)),
      suggestedTrackerUpdate: 'Offer'
    };
  }

  // From here on a refused invitation is left out. The parts are joined with line breaks, so a refusal in the subject
  // does not run on into the body, and the offsets stay the same. A signal from the caller keeps the subject.
  const frenchDropsSubject = frenchBodyRefuses && keptSubject && signal !== 'interview_invite';
  const liveSubject = frenchDropsSubject ? ' '.repeat(subject.length) : subject;
  const replyText = `${cand.from || ''}\n${liveSubject}\n${body}`;
  const subjectSpan = { start: subjectAt, end: subjectAt + subject.length };
  const live = withoutRefusedInvites(replyText, [...interviewKeywords, ...actionKeywords], subjectSpan, interviewKeywords);
  const liveLower = live.toLowerCase();
  // Here a refusal ends at "until": "until you complete the assessment" still asks for the assessment.
  const requestLower = /\buntil\b/i.test(replyText)
    ? withoutRefusedInvites(replyText, [...interviewKeywords, ...actionKeywords], subjectSpan,
      interviewKeywords, { prerequisite: false }).toLowerCase()
    : liveLower;

  // A real invitation often opens with "thank you for your application", so what proves one (a calendar file, a booking
  // link, a time) comes before the check for a receipt. Dates are read from the day the email came.
  const received = new Date(cand?.received_at ?? cand?.receivedAt ?? cand?.email_date ?? cand?.date ?? NaN);
  const invite = inviteEvidence({ subject: frenchDropsSubject ? '' : subject, text: body, from: cand.from || '', ...(Number.isNaN(received.getTime()) ? {} : { date: received }) });
  // An interview that must still be booked is an action. A test that may come later ("si votre profil correspond") is none.
  const isAction = check(actionKeywords, requestLower) || checkFrench(FRENCH_ACTION, outsideCondition);
  if (invite.invite && invite.strong > 0 && !isAction) {
    return {
      type: 'Interview',
      evidence: Array.from(new Set([...evidence, ...invite.reasons])),
      suggestedTrackerUpdate: 'Interview'
    };
  }

  // A French receipt that goes on to invite is an invitation, and one that asks for something is an action.
  const isAuto = (signal !== 'interview_invite' && check(autoKeywords))
    || (!frenchInvitation && signal !== 'interview_invite' && !isAction && (checkFrench(FRENCH_AUTO) || (!MORE_THAN_A_RECEIPT.test(text) && check([text.match(OTHER_RECEIPT)?.[0]].filter(Boolean)))));
  if (isAuto && !invite.invite) {
    return {
      type: 'Auto-confirmation',
      evidence: Array.from(new Set(evidence)),
      suggestedTrackerUpdate: 'none'
    };
  }

  if (isAction) {
    const hasSchedulingWording = liveLower.includes('schedule') || liveLower.includes('pick a time') || liveLower.includes('book a time') || liveLower.includes('book a slot') ||
                                 liveLower.includes('choose a time') || liveLower.includes('select a time') || liveLower.includes('appointment') ||
                                 live.includes('预约') || live.includes('选择时间') || live.includes('选择面试') || live.includes('安排时间');
    return {
      type: 'Need Action',
      evidence: Array.from(new Set(evidence)),
      // An invitation that also asks for something stays an Interview.
      suggestedTrackerUpdate: (invite.invite || hasSchedulingWording || frenchInvitation) ? 'Interview' : 'Responded'
    };
  }

  const hasInterviewKeywords = check(interviewKeywords, liveLower)
    || checkFrench(frenchInvitePatterns, liveFrenchInvite, foldedInvite, FRENCH_INVITE_WINDOW)
    || (frenchBodyRefuses && checkFrench(FRENCH_INVITATION_NEW_SLOT, liveFrenchInvite, foldedInvite, FRENCH_INVITE_WINDOW));
  const isInterview = signal === 'interview_invite' || hasInterviewKeywords || invite.invite;
  if (isInterview) {
    if (signal === 'interview_invite' && !evidence.includes('interview_invite')) evidence.push('interview_invite');
    return {
      type: 'Interview',
      evidence: Array.from(new Set(invite.invite ? [...evidence, ...invite.reasons] : evidence)),
      suggestedTrackerUpdate: 'Interview'
    };
  }

  const hasRespondedKeywords = check(respondedKeywords);
  const isResponded = signal === 'update' || hasRespondedKeywords;
  if (isResponded) {
    if (signal === 'update' && !evidence.includes('update')) evidence.push('update');
    return {
      type: 'Responded',
      evidence: Array.from(new Set(evidence)),
      suggestedTrackerUpdate: 'Responded'
    };
  }

  const recruitingTerms = [
    'application', 'career', 'job', 'recruiter', 'hiring', 'interview', 'resume',
    '简历', '职位', '招聘', '应聘'
  ];
  const isRecruiting = recruitingTerms.some(term => textLower.includes(term.toLowerCase()));
  if (isRecruiting) {
    return {
      type: 'Unknown',
      evidence: [],
      suggestedTrackerUpdate: 'Needs Review'
    };
  }

  return {
    type: 'Unknown',
    evidence: [],
    suggestedTrackerUpdate: 'Needs Review'
  };
}

