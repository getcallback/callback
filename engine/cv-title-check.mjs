#!/usr/bin/env node

/**
 * cv-title-check.mjs — Zero-LLM job-title consistency checker.
 *
 * Tailoring legitimately reformulates bullets, the summary and framing for a
 * job. But nothing checked whether a job TITLE
 * survives that reformulation unchanged from cv.md's own canonical title for
 * the same job. A tailored CV stating a more senior-sounding title than
 * cv.md's for the exact same {company, dates} is a narrower, checkable failure
 * mode, distinct from legitimate duty/keyword reformulation — and a real risk
 * if ever cross-checked (LinkedIn, a prior CV, a background check, or an
 * interviewer asking directly).
 *
 * Input format (IMPORTANT — why this and not HTML or the rendered PDF):
 * whoever writes a CV already builds a compact JSON payload before any HTML
 * or PDF exists — `{ experience: [{ company, role, dates, ... }] }` — and
 * writes it to `/tmp/cv-{candidate}-{company}.json`. That payload is the
 * earliest point in the pipeline with company/title/dates as clean structured
 * fields, straight from the tailoring step, before `build-cv-html.mjs` ever
 * touches markup. Checking there means: no HTML/PDF text-scraping regressions
 * to maintain, and the check runs (and can stop bad output) BEFORE the fact
 * gate and PDF render.
 *
 * Matching rule (deliberately NOT fuzzy, per the issue): pair a tailored-CV
 * entry with a cv.md entry by {company, dates} — normalized on case/whitespace
 * only, via the same normalizeCompany() the rest of the tracker ecosystem uses
 * for company-name grouping (tracker-utils.mjs). Dates also fold translated
 * month names, "present" words and a trailing duration through an exact
 * lookup table (normalizeDates), so a CV tailored into another language
 * pairs with cv.md's dates. Title is the field being
 * checked, so it can never also be the matching key. An exact string match
 * (case/whitespace-normalized, no fuzzy similarity scoring) is a silent pass;
 * any other difference is a warning printed with both strings side by side so
 * the user can judge intentional framing vs. unintended drift. Entries that
 * cannot be paired (a JD-only role, a cv.md entry never carried into this
 * particular tailored CV, or a date phrasing that does not literally line up)
 * are reported separately as unmatched — never a mismatch. A {company, dates}
 * key that resolves to more than one entry on either side is reported as
 * ambiguous instead of comparing anything: silently keeping "the first" entry
 * would hide the rest of the group and risk pairing the wrong role.
 *
 * Warn-only, matching this project's human-in-the-loop philosophy, for
 * COMPLETED comparisons: never blocks, never edits cv.md or the tailored CV,
 * never exits non-zero for a title mismatch or an ambiguous group. Exit 1 is
 * reserved for the check not actually running to completion — a missing or
 * unreadable cv.md/payload, unparseable JSON, or an experience entry missing
 * company/role/dates (which would otherwise silently narrow the comparison
 * to only the complete entries and report a false clean bill of health).
 *
 * Usage:
 *   node engine/cv-title-check.mjs /tmp/cv-jane-doe-acme.json
 *   node engine/cv-title-check.mjs /tmp/cv-jane-doe-acme.json --summary
 */

import { readFileSync, existsSync, statSync } from 'fs';
import { join } from 'path';
import { normalizeCompany } from './tracker-utils.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { validateFlags } from './lib/cli-flags.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import {
  boldLineText, findExperienceSections, headingText, toPlainText, EXPERIENCE_HEADING_NAMES,
} from './lib/cv-markdown.mjs';

const CV_PATH = join(getCallbackRoot(), 'cv.md');

// ── cv.md experience parsing ────────────────────────────────────────
//
// cv.md's canonical shape (see templates/cv-example.md):
//
//   ### Company Name -- Location
//
//   **Job Title**
//   2020-2024
//
//   - bullet
//
// Company/location are split on the first " -- " (or " – " / " — ", the
// dashes some editors and Pandoc substitute); location is optional. The title
// is the next bolded line; dates are the next non-empty line after that. Any
// entry missing a bolded title or a dates line is skipped rather than
// guessed at — a checker that invents a comparison side is worse than one
// that reports nothing for that entry.
//
// Lines go through engine/lib/cv-markdown.mjs first, so the same entry written as
// Pandoc Markdown (`### **Acme** --- City`, `**Title**\`, `**2020 -- 2024**`,
// `## **[Professional Experience]{.smallcaps}**`) parses identically.
//
// The heading is also written the other way round in the wild —
// `### Job Title — Employer`, with the dates inside the bold line
// (`**Lyon | January 2021 – December 2025**`) instead of on a line of their
// own. Both halves of the canonical shape are still read exactly as before;
// the other order is taken only when the bold line says so, by holding a
// date range (a title line never does). Reading it by position instead
// swapped title and employer, took the first bullet as the dates, and left
// the entry unable to pair with its payload counterpart.

// `[text](url)` and `[text](url "title")` → `text`. Only inline links are
// rewritten; brackets without a following `(…)` stay as written.
function stripMarkdownLinks(text) {
  return String(text ?? '').replace(/\[([^\]]*)\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\)/g, '$1');
}

export function parseCvExperience(cvText) {
  const entries = [];

  // Only scan inside a recognized Experience section (engine/lib/cv-markdown.mjs's
  // EXPERIENCE_HEADING_NAMES), so an unrelated "### " heading elsewhere in
  // the CV (e.g. under Projects) never gets misread as a job.
  for (const lines of findExperienceSections(cvText)) {
    for (let i = 0; i < lines.length; i++) {
      const heading = headingText(lines[i], 3);
      if (heading === null) continue;

      const headingSep = /^(.+?)\s+[-–—]{1,2}\s+(.+)$/.exec(heading);
      const companyPart = headingSep ? headingSep[1] : heading;
      const otherPart = headingSep ? headingSep[2] : null;
      // A linked heading (`### [Acme](https://acme.com) — City`) names the
      // company by its link text; the raw markup never matched a payload's
      // plain company name, so every entry went unpaired.
      const company = toPlainText(stripMarkdownLinks(companyPart));
      if (!company) continue;

      // Walk forward for the bolded title line, then the dates line, skipping
      // blank lines. Stop at the next heading so a malformed entry never eats
      // the following one.
      let title = null;
      let dates = null;
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j];
        if (/^#{2,3}\s+/.test(next)) break;
        if (next.trim() === '') continue;
        if (title === null) {
          const bold = boldLineText(next);
          if (bold) {
            title = bold;
            continue;
          }
          // A cv.md entry may keep its dates on the title line instead of a
          // separate dates line: "**Title** (Июнь 2026 - настоящее время)".
          // Read that shape too; otherwise the entry is dropped and the whole
          // check degrades to "cv.md entries could not be parsed".
          const inline = next.match(/^(\*\*|__)(.+?)\1\s*[（(]\s*(.+?)\s*[)）]\s*$/);
          if (inline) {
            title = toPlainText(inline[2]);
            dates = toPlainText(inline[3]);
            break;
          }
          break; // first non-blank line after the heading must be the title
        }
        if (dates === null) {
          dates = toPlainText(next);
        }
        break;
      }

      // The heading is written in the other order in the wild too:
      // `### Delivery Manager — Acme Agency`, with the dates inside the bold
      // line (`**Lyon | January 2021 – December 2025**`) instead of on a line
      // of their own. Read by position, that heading named a job title as the
      // company, the bold dates line as the title and the first bullet as the
      // dates, so the entry could never pair with its payload counterpart.
      // The bold line says which order this is: a title line never carries a
      // date range. Only then is the heading read the other way round. The
      // entry needs no line after the bold one: it may end at EOF or at the
      // next heading, with `dates` still null. A following line that is itself
      // a date line keeps the canonical reading.
      if (title && otherPart && looksLikeDates(title) && !(dates && looksLikeDates(dates))) {
        const datePart = datesInBoldLine(title);
        // Two dated halves on the bold line ("Paris 2020 | 2021 – 2025") read
        // both ways: skip the entry rather than fall through to the canonical
        // push, which would name the job title as the company and the next
        // line as the dates.
        if (!datePart) continue;
        const employer = toPlainText(stripMarkdownLinks(otherPart));
        const role = toPlainText(stripMarkdownLinks(companyPart));
        if (employer && role) {
          entries.push({ company: employer, title: role, dates: datePart });
          continue;
        }
      }

      if (title && dates) entries.push({ company, title, dates });
    }
  }

  return entries;
}

// Whether the bold line under a heading reads as a date range rather than a
// job title. A range needs the shape of one: a year, a dash, and a second end
// (another year, "present", a month). Two year tokens with no range between
// them belong to the title ("Windows Server 2019/2022 Engineer"), and one year
// with no month or "present" word beside it does too: "**Senior ML Engineer**"
// stays a title. "aujourd'hui" and "à ce jour" spell the present with an
// apostrophe or a space, so neither is one word in PRESENT_WORDS.
function looksLikeDates(text) {
  const folded = foldAccents(String(text ?? '').toLowerCase());
  const years = folded.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  if (years.length === 0) return false;
  const spelled = folded
    .replace(/aujourd['’]hui/g, 'present')
    .replace(/\ba ce jour\b/g, 'present');
  // normalizeDates folds month names to m01..m12 and every dash spell to "-":
  // "January 2021 – December 2025" is "m01 2021-m12 2025" by then.
  const range = /(?:19|20)\d{2}\s*-\s*(?:(?:m\d\d|\d{1,2}[/.])\s*)?(?:(?:19|20)\d{2}\b|present\b)/;
  if (range.test(normalizeDates(spelled))) return true;
  if (years.length >= 2) return false;
  const words = spelled.split(/[^\p{L}]+/u).filter(Boolean);
  return words.some(word => PRESENT_WORDS.has(word) || MONTH_TOKENS.has(word));
}

// The dates part of that bold line: "Lyon | January 2021 – December 2025" →
// "January 2021 – December 2025". A bold line with no separator is the dates
// alone; one whose separator leaves two dated halves is ambiguous and is not
// guessed at.
function datesInBoldLine(text) {
  const segments = String(text ?? '').split(/\s*[|·]\s*/);
  if (segments.length === 1) return text.trim();
  const dated = segments.filter(segment => /\b(?:19|20)\d{2}\b/.test(foldAccents(segment.toLowerCase())));
  return dated.length === 1 ? dated[0].trim() : null;
}

// ── Tailored-CV payload parsing ──

/**
 * Parse `experience[]` out of the tailored-CV render payload.
 *
 * An entry missing `company`, `role`, or `dates` is a malformed payload, not
 * a job the check can skip: silently dropping it would compare only the
 * complete entries, exit 0, and report a clean bill of health for a CV that
 * was never fully checked. Same failure category as a payload that fails to
 * parse at all — throws so the CLI can exit non-zero and name exactly which
 * entry/field needs fixing, instead of quietly narrowing the comparison set.
 *
 * @throws {Error} if `experience` is absent/non-array, or if any entry is
 *   missing company/role/dates.
 */
export function parseTailoredExperience(payload) {
  const experience = payload?.experience;
  if (!Array.isArray(experience)) {
    throw new Error('tailored CV payload must contain an experience array');
  }
  const parsed = [];
  const incomplete = [];

  experience.forEach((e, index) => {
    const company = String(e?.company ?? '').trim();
    const title = String(e?.role ?? '').trim();
    const dates = String(e?.dates ?? '').trim();
    const missingFields = [];
    if (!company) missingFields.push('company');
    if (!title) missingFields.push('role');
    if (!dates) missingFields.push('dates');

    if (missingFields.length > 0) {
      incomplete.push(`experience[${index}] is missing ${missingFields.join(', ')}`);
    } else {
      parsed.push({ company, title, dates });
    }
  });

  if (incomplete.length > 0) {
    throw new Error(
      `tailored CV payload has ${incomplete.length} incomplete experience entr${incomplete.length === 1 ? 'y' : 'ies'} — ` +
      `title check cannot run on a partial comparison set: ${incomplete.join('; ')}`
    );
  }

  return parsed;
}

// ── Normalization / matching ────────────────────────────────────────

// Month names and "present" words, for the Latin-script output languages, each
// folded to one canonical token. A CV tailored into another language
// translates its dates ("Setembro 2024 - Presente") while cv.md keeps
// "September 2024 - Present". Both name the same dates, so they must give the
// same key. This is an exact lookup table, not fuzzy matching: a word that is
// not in it is left alone. Three-letter abbreviations ("Sep", "set.", "Dez")
// come from the full names, and a prefix two months share ("jui": juin,
// juillet) is dropped instead of guessed. Keys are accent-folded, like the
// text they are matched against.
const MONTH_NAMES = [
  ['january', 'janeiro', 'enero', 'janvier', 'januar', 'gennaio', 'januari', 'styczen', 'stycznia'],
  ['february', 'fevereiro', 'febrero', 'fevrier', 'februar', 'febbraio', 'februari', 'luty', 'lutego'],
  ['march', 'marco', 'marzo', 'mars', 'marz', 'maart', 'marzec', 'marca'],
  ['april', 'abril', 'avril', 'aprile', 'kwiecien', 'kwietnia'],
  ['may', 'maio', 'mayo', 'mai', 'maggio', 'mei', 'maj', 'maja'],
  ['june', 'junho', 'junio', 'juin', 'juni', 'giugno', 'czerwiec', 'czerwca'],
  ['july', 'julho', 'julio', 'juillet', 'juli', 'luglio', 'lipiec', 'lipca'],
  ['august', 'agosto', 'aout', 'augustus', 'sierpien', 'sierpnia'],
  ['september', 'setembro', 'septiembre', 'septembre', 'settembre', 'wrzesien', 'wrzesnia'],
  ['october', 'outubro', 'octubre', 'octobre', 'oktober', 'ottobre', 'pazdziernik', 'pazdziernika'],
  ['november', 'novembro', 'noviembre', 'novembre', 'listopad', 'listopada'],
  ['december', 'dezembro', 'diciembre', 'decembre', 'dezember', 'dicembre', 'grudzien', 'grudnia'],
];
const MONTH_TOKENS = (() => {
  const tokens = new Map();
  const prefixes = new Map();
  MONTH_NAMES.forEach((names, index) => {
    const token = `m${String(index + 1).padStart(2, '0')}`;
    for (const name of names) {
      tokens.set(name, token);
      const prefix = name.slice(0, 3);
      prefixes.set(prefix, prefixes.has(prefix) && prefixes.get(prefix) !== token ? null : token);
    }
  });
  for (const [prefix, token] of prefixes) {
    if (token && !tokens.has(prefix)) tokens.set(prefix, token);
  }
  // "sept" is a common English and French abbreviation.
  tokens.set('sept', 'm09');
  return tokens;
})();
const PRESENT_WORDS = new Set([
  'present', 'current', 'now', 'today',
  'presente', 'atual', 'atualmente', 'hoje',
  'actual', 'actualidad', 'actualmente', 'hoy',
  'heute', 'aktuell', 'oggi', 'attuale', 'nu', 'heden', 'obecnie',
]);

// A trailing duration such as "(3 years 3 months)" or "(5 meses)". It is
// derived from the dates, so it adds nothing to the key, and a translated CV
// translates it or drops it. It goes only when it follows the dates and reads
// as a duration: one- or two-digit counts, each followed by a unit word, with
// an optional connector between them ("3 anos e 3 meses", "1 year, 1 month").
// A parenthesized range such as "(2019 - 2021)" is the dates themselves and
// stays, so two such roles at one company keep different keys.
const DURATION_SUFFIX = /(?<=\S)\s*\(\s*\d{1,2}\s*\p{L}+\.?(?:[\s,]+(?:\p{L}+\s+)?\d{1,2}\s*\p{L}+\.?)*\s*\)\s*$/u;

function foldAccents(s) {
  return s.normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l');
}

// Case/whitespace/dash normalization plus the month and "present" tables
// above — no fuzzy similarity. Any run of hyphens, en dashes and em dashes is
// one separator, so Pandoc's "09/2021 -- Present" pairs with a payload's
// "09/2021 - Present", and "Setembro de 2024 - Presente" pairs with
// "September 2024 - Present". A date phrasing that differs in more than that
// (e.g. "2020-2024" on the cv.md side vs "June 2020 - Present" on the tailored
// side) will not match, and the pair is reported as unmatched rather than
// forced together.
export function normalizeDates(s) {
  return foldAccents(String(s ?? '').toLowerCase())
    .replace(DURATION_SUFFIX, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/aujourd['’]hui/g, 'present')
    .replace(/\p{L}+\.?/gu, word => {
      const bare = word.replace(/\.$/, '');
      if (PRESENT_WORDS.has(bare)) return 'present';
      return MONTH_TOKENS.get(bare) ?? word;
    })
    // "setembro de 2024", "marzo del 2019": the connector goes with the month.
    .replace(/\b(m\d\d)\s+(?:de|del)\s+(?=\d)/g, '$1 ')
    .replace(/\s*-+\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeTitle(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function matchKey(company, dates) {
  return `${normalizeCompany(company)}||${normalizeDates(dates)}`;
}

function groupByKey(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const key = matchKey(entry.company, entry.dates);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return groups;
}

/**
 * Compare a tailored-CV payload's experience entries against cv.md's.
 *
 * A {company, dates} key is only ever compared when it is unique on BOTH
 * sides — cv.md never legitimately carries two different jobs at the same
 * company over the exact same date range, but a malformed cv.md or a
 * tailored CV that merged two roles could produce that shape, and silently
 * picking one entry (first-entry-wins) would hide the rest of the group and
 * risk comparing the wrong role. A key with more than one entry on either
 * side is reported as `ambiguous` instead — never silently resolved into a
 * clean match/mismatch, and never dropped.
 *
 * @param {Array<{company,title,dates}>} cvEntries
 * @param {Array<{company,title,dates}>} tailoredEntries
 * @returns {{matched: Array, mismatches: Array, ambiguous: Array, unmatchedTailored: Array, unmatchedCv: Array}}
 */
export function checkTitles(cvEntries, tailoredEntries) {
  const cvGroups = groupByKey(cvEntries);
  const tailoredGroups = groupByKey(tailoredEntries);

  const matched = [];
  const mismatches = [];
  const ambiguous = [];
  const unmatchedTailored = [];
  const unmatchedCv = [];
  const seenKeys = new Set();

  for (const [key, tailoredGroup] of tailoredGroups) {
    seenKeys.add(key);
    const cvGroup = cvGroups.get(key);

    if (!cvGroup) {
      unmatchedTailored.push(...tailoredGroup);
      continue;
    }

    if (cvGroup.length > 1 || tailoredGroup.length > 1) {
      ambiguous.push({
        company: cvGroup[0].company,
        dates: cvGroup[0].dates,
        cvTitles: cvGroup.map(e => e.title),
        tailoredTitles: tailoredGroup.map(e => e.title),
      });
      continue;
    }

    const cvEntry = cvGroup[0];
    const t = tailoredGroup[0];
    const pair = {
      company: cvEntry.company,
      dates: cvEntry.dates,
      cvTitle: cvEntry.title,
      tailoredTitle: t.title,
    };
    if (normalizeTitle(cvEntry.title) === normalizeTitle(t.title)) {
      matched.push(pair);
    } else {
      mismatches.push(pair);
    }
  }

  for (const [key, cvGroup] of cvGroups) {
    if (!seenKeys.has(key)) unmatchedCv.push(...cvGroup);
  }

  return { matched, mismatches, ambiguous, unmatchedTailored, unmatchedCv };
}

/**
 * Say out loud when a run compared nothing it was given.
 *
 * "No mismatches" is only a clean result when something was compared. A
 * cv.md the parser cannot read yields zero entries, every tailored entry
 * lands in unmatchedTailored, and the summary used to print ✅ anyway — a
 * planted title inflation went out under a green check. Mirrors
 * verify-cv-structure.mjs's UNVERIFIED:
 * still warn-only (exit 0), but impossible to read as a pass.
 *
 * @param {Array} cvEntries parsed cv.md entries
 * @param {Array} tailoredEntries parsed payload entries
 * @param {ReturnType<typeof checkTitles>} result
 * @returns {{reason: string, message: string}|null} null when the run was conclusive
 */
export function diagnoseUnverified(cvEntries, tailoredEntries, result) {
  if (tailoredEntries.length === 0) return null;
  if (result.matched.length + result.mismatches.length + result.ambiguous.length > 0) return null;
  if (cvEntries.length === 0) {
    return {
      reason: 'cv-unparsed',
      message:
        'cv.md entries could not be parsed — title check did not run. ' +
        `Expected a "## ${EXPERIENCE_HEADING_NAMES.join('" / "## ')}" section whose entries are ` +
        '"### Company — Location", then a bold **Title** line, then a dates line (see templates/cv-example.md).',
    };
  }
  return {
    reason: 'no-pairs',
    message:
      `cv.md has ${cvEntries.length} parsed entr${cvEntries.length === 1 ? 'y' : 'ies'}, but no tailored entry ` +
      'matched one by {company, dates} — title check did not run. Compare the company names and date ' +
      'phrasing in the payload against cv.md.',
  };
}

// ── CLI ──────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const USAGE = `Usage:
  node engine/cv-title-check.mjs <tailored-cv-payload.json> [--summary]

Pairs each tailored-CV {company, dates} entry against cv.md's canonical entry
and flags an exact-string job-title mismatch (case and whitespace normalized,
never fuzzy). Warn-only: it edits neither file.

  --summary     human-readable table instead of JSON
  --help, -h    show this message
`;
const KNOWN_FLAGS = ['--summary', '--help', '-h'];

const summaryMode = args.includes('--summary');
const payloadPathArg = args.find(a => !a.startsWith('--'));

if (isMainModule(import.meta.url)) {
  // BEFORE any work: an unrecognized or mistyped flag (`--sumary`) was
  // silently ignored and the check ran in the wrong mode. validateFlags
  // rejects the unknown flag first, then handles --help/-h. No value-taking
  // flags here, so no valueFlags/requireOperand options apply.
  validateFlags(args, KNOWN_FLAGS, USAGE);
  if (!payloadPathArg || !existsSync(payloadPathArg)) {
    console.error('Usage: node engine/cv-title-check.mjs <tailored-cv-payload.json> [--summary]');
    process.exit(1);
  }
  if (!existsSync(CV_PATH)) {
    console.error(`Error: ${CV_PATH} not found — this is a user-layer file, create it first.`);
    process.exit(1);
  }

  let payload;
  try {
    payload = JSON.parse(readFileSync(payloadPathArg, 'utf-8'));
  } catch (err) {
    console.error(`Error: could not parse ${payloadPathArg} as JSON: ${err.message}`);
    process.exit(1);
  }

  let cvText;
  try {
    if (!statSync(CV_PATH).isFile()) throw new Error('expected a file');
    cvText = readFileSync(CV_PATH, 'utf-8');
  } catch (err) {
    console.error(`Error: could not read canonical CV at ${CV_PATH}: ${err.message}`);
    process.exit(1);
  }
  const cvEntries = parseCvExperience(cvText);
  let tailoredEntries;
  try {
    tailoredEntries = parseTailoredExperience(payload);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
  const result = checkTitles(cvEntries, tailoredEntries);
  const unverified = diagnoseUnverified(cvEntries, tailoredEntries, result);
  const compared = result.matched.length + result.mismatches.length;

  if (summaryMode) {
    console.log('\nCV Title Consistency Check');
    console.log('─'.repeat(40));
    console.log(`Entries compared: ${compared}`);
    if (unverified) {
      console.log(`⚠️  ${unverified.message}`);
    } else if (result.mismatches.length > 0) {
      console.log(`⚠️  ${result.mismatches.length} title mismatch(es) found:`);
      for (const m of result.mismatches) {
        console.log(`\n  ${m.company} (${m.dates})`);
        console.log(`    cv.md:        "${m.cvTitle}"`);
        console.log(`    tailored CV:  "${m.tailoredTitle}"`);
      }
    } else if (compared > 0 || tailoredEntries.length === 0) {
      // compared === 0 with only ambiguous groups is not a pass either:
      // the ambiguous block below is the whole result.
      console.log('✅ No title drift found — every matched entry uses cv.md\'s canonical title.');
    }
    if (result.ambiguous.length > 0) {
      console.log(`\n⚠️  ${result.ambiguous.length} ambiguous {company, dates} key(s) — multiple entries on one or both sides, not auto-resolved:`);
      for (const a of result.ambiguous) {
        console.log(`\n  ${a.company} (${a.dates})`);
        console.log(`    cv.md titles:        ${a.cvTitles.map(t => `"${t}"`).join(', ')}`);
        console.log(`    tailored CV titles:  ${a.tailoredTitles.map(t => `"${t}"`).join(', ')}`);
      }
    }
    if (result.unmatchedTailored.length > 0) {
      console.log(`\n  (${result.unmatchedTailored.length} tailored entr${result.unmatchedTailored.length === 1 ? 'y has' : 'ies have'} no matching {company, dates} in cv.md — not checked)`);
    }
  } else {
    // Additive key: null when the run was conclusive, {reason, message}
    // when nothing was compared.
    console.log(JSON.stringify({ ...result, unverified }, null, 2));
  }

  // Warn-only: a title mismatch is never a failing exit code.
  process.exit(0);
}
