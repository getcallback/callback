#!/usr/bin/env node

/**
 * Verify a tailored CV JSON payload preserves cv.md's structure — a
 * different class of bug than verify-cv-facts.mjs catches. That gate blocks
 * FABRICATION (a claim absent from the source); this one warns about silent
 * LOSS or REORDERING of what the source already has, which fabrication
 * checking has no way to see: an omitted company descriptor, a dropped
 * skills category, or an experience entry rendered out of chronological
 * order are all internally consistent with cv.md's own facts, just not
 * faithful to its structure.
 *
 * Non-blocking by design: the header shapes this understands
 * (`### Company {—|--|-} Location[ · descriptor]`) are common conventions,
 * not a system-wide cv.md spec, so a hard gate here would
 * enforce a habit nobody agreed to rather than a real contract. Findings
 * are surfaced as a warning the user reviews, not a failure that stops the
 * pipeline.
 *
 * Written 2026-08-24 after three same-day tailored CVs for different target
 * companies all silently dropped a company descriptor (a "· Series B
 * fintech"-style suffix), one also dropped the Languages skill category
 * and every education description, and all three swapped two experience
 * entries out of chronological order — none of which verify-cv-facts.mjs
 * is designed to catch, so all three PDFs passed that gate anyway.
 *
 * Understands the Experience section names in engine/lib/cv-markdown.mjs
 * (`## Experience`, `## Work Experience`, `## Professional Experience`,
 * `## Employment History`, `## Work History`) whose entry headers use an em
 * dash, en dash, double hyphen, or single hyphen between company and
 * location, read through Pandoc Markdown (`## **[Experience]{.smallcaps}**`,
 * `### **Co** --- City`) as well as plain. These are common
 * conventions, not a system-wide cv.md spec, so a cv.md written another way
 * parses to zero
 * entries — with nothing to compare against, this reports UNVERIFIED (exit 0)
 * rather than a false "passed", so a format mismatch warns instead of either
 * silently no-opping or blocking every user whose cv.md looks different.
 *
 * Usage:
 *   node engine/verify-cv-structure.mjs <payload.json> [--source cv.md]
 */

import { existsSync, readFileSync, realpathSync } from 'fs';
import { isAbsolute, join, resolve, relative, sep, basename } from 'path';
import { isMainModule } from './lib/is-main-module.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { findExperienceSections, headingText, parseCompanyHeading, EXPERIENCE_HEADING_NAMES } from './lib/cv-markdown.mjs';

const DEFAULT_SOURCE = 'cv.md';

/**
 * The entries of cv.md's Experience sections (any EXPERIENCE_HEADING_NAMES
 * heading), from their `### Company {—|–|--|-} Location[ · descriptor]` lines, in
 * file order: cv.md is written by the person, so that order is the true one. Every
 * recognized section counts, and only those: `### University — City, ST` under
 * `## Education` has the same shape and is not a job.
 *
 * Each entry carries the lines written under its heading (titles, dates, bullets)
 * up to the next level-3 heading. Someone who went back to an earlier employer has
 * two headings with the same name, and only the dates tell them apart.
 *
 * @param {string} cvMdText
 * @returns {{ company: string, location: string, text: string }[]}
 */
export function parseCvMdExperience(cvMdText) {
  const entries = [];
  for (const section of findExperienceSections(cvMdText)) {
    let current = null;
    for (const line of section) {
      const heading = parseCompanyHeading(line);
      if (heading) {
        current = { ...heading, text: '' };
        entries.push(current);
      } else if (headingText(line, 3) !== null) {
        current = null;
      } else if (current) {
        current.text += `${line}\n`;
      }
    }
  }
  return entries;
}

// "2015 – 2019", "2015 - 2019" and "**2015 -- 2019**" name one range: every
// dash reads as a hyphen, and spacing and case are dropped.
function datesKey(text) {
  return String(text ?? '').toLowerCase().replace(/[\u2010-\u2015\u2212]|-{1,3}/g, '-').replace(/\s+/g, '');
}

function sameCompanyHeadings(cvMdExperience, company) {
  const target = normalizeCompany(company);
  return cvMdExperience.flatMap((entry, index) => (normalizeCompany(entry.company) === target ? [index] : []));
}

// The cv.md headings a payload entry's company names: its own, or, for an
// expanded name ("Acme Corp" for cv.md's "Acme"), those of the company
// findCompanyIndex() resolves it to.
function companyHeadings(cvMdExperience, company, payloadExperience) {
  const exact = sameCompanyHeadings(cvMdExperience, company);
  if (exact.length) return exact;
  const index = findCompanyIndex(cvMdExperience, company, payloadExperience);
  return index === -1 ? [] : sameCompanyHeadings(cvMdExperience, cvMdExperience[index].company);
}

// build-cv-html.mjs renders `dates || period`, so either one dates a stint.
function entryDates(entry) {
  return entry.dates || entry.period;
}

/**
 * The cv.md entry each payload entry renders, as an index into cvMdExperience
 * (-1 when none matches), in payload order.
 *
 * A company under one cv.md heading pairs as findCompanyIndex() finds it,
 * however many payload entries name it: several roles under one heading are
 * several payload entries. A company under more than one heading pairs each
 * payload entry with the heading whose own lines carry its `dates` (or
 * `period`), and an expanded name ("Acme Corp") counts as the company it
 * resolves to. Those pairs are made first. A payload entry whose dates single
 * out no heading (cv.md written without them, or reformatted in the payload)
 * then pairs with the first of those headings still free, so it cannot take
 * the heading a later entry's dates name, and one past the last heading stays
 * with the last one. Pairing every one with the first heading compared each stint
 * with the first, which flagged a faithful payload as reordered and passed a
 * reordered one.
 *
 * @param {{company: string, dates?: string, period?: string}[]} payloadExperience
 * @param {{company: string, text?: string}[]} cvMdExperience
 * @returns {number[]}
 */
export function pairExperience(payloadExperience, cvMdExperience) {
  const taken = new Set();
  const pairing = [];
  const undated = [];
  payloadExperience.forEach((entry, p) => {
    const headings = companyHeadings(cvMdExperience, entry.company, payloadExperience);
    if (headings.length < 2) {
      pairing[p] = findCompanyIndex(cvMdExperience, entry.company, payloadExperience);
    } else {
      const key = datesKey(entryDates(entry));
      // Every heading is open to a date match: one heading can hold several
      // dated roles (a promotion). `taken` only steers the undated fallback.
      const dated = key ? headings.filter((i) => datesKey(cvMdExperience[i].text).includes(key)) : [];
      if (dated.length !== 1) {
        undated.push([p, headings]);
        return;
      }
      pairing[p] = dated[0];
    }
    if (pairing[p] !== -1) taken.add(pairing[p]);
  });
  for (const [p, headings] of undated) {
    pairing[p] = headings.find((i) => !taken.has(i)) ?? headings[headings.length - 1];
    taken.add(pairing[p]);
  }
  return pairing;
}

// A repeated employer is named with its dates: "Acme is rendered before
// Globex" says nothing when cv.md has Acme both before and after Globex.
function entryLabel(entry, cvMdExperience, payloadExperience) {
  return companyHeadings(cvMdExperience, entry.company, payloadExperience).length > 1 && entryDates(entry)
    ? `${entry.company} (${entryDates(entry)})`
    : entry.company;
}

/**
 * Match a payload experience entry's `company` field to a cv.md entry.
 * Payload company names are sometimes a superset (e.g. cv.md's "Early
 * Career" becomes "Early Career — Acme Systems, Globex Inc, Initech" when a
 * tailored CV flattens three sub-roles into one entry), so this checks
 * either direction, case-insensitively.
 *
 * @param {string} payloadCompany
 * @param {string} cvMdCompany
 * @returns {boolean}
 */
function normalizeCompany(name) {
  return String(name || '').toLowerCase().trim();
}

function companiesMatch(payloadCompany, cvMdCompany) {
  const a = normalizeCompany(payloadCompany);
  const b = normalizeCompany(cvMdCompany);
  if (!a || !b) return false;
  return a === b || a.startsWith(b) || b.startsWith(a) || a.includes(b) || b.includes(a);
}

/**
 * Find the best-matching index for `company` in `entries`. Prefers an exact
 * (normalized) match; falls back to companiesMatch's fuzzy containment only
 * when no exact match exists. Without this, "Acme Labs" in the payload
 * would resolve to an earlier "Acme" entry in cv.md (a valid substring
 * match) instead of its own "Acme Labs" entry, letting a genuinely swapped
 * "Acme"/"Acme Labs" pair slip past the order check.
 *
 * A fuzzy candidate is rejected when its name has an exact match on the
 * source side. That prevents an omitted "Acme" from borrowing the retained
 * "Acme Labs" payload entry when cv.md contains both companies; "Acme Labs"
 * belongs to its own exact source entry. Expansion forms such as
 * "Early Career — Acme, Globex" still fall back because no source entry owns
 * that full expanded name.
 *
 * @param {{company: string}[]} entries entries on the side being searched
 * @param {string} company company name from the source side
 * @param {{company: string}[]} sourceEntries all entries on the source side
 * @returns {number} index in entries, or -1 if nothing matches
 */
function findCompanyIndex(entries, company, sourceEntries = []) {
  const target = normalizeCompany(company);
  const exactIndex = entries.findIndex((e) => normalizeCompany(e.company) === target);
  if (exactIndex !== -1) return exactIndex;
  const sourceExactNames = new Set(sourceEntries.map((e) => normalizeCompany(e.company)));
  return entries.findIndex((e) => {
    const candidate = normalizeCompany(e.company);
    return companiesMatch(company, e.company) && !sourceExactNames.has(candidate);
  });
}

/**
 * Check chronological order: for every pair of payload experience entries
 * that both match a cv.md entry, the payload must present them in the same
 * relative order cv.md does. Catches two swapped entries without needing to
 * parse date strings at all — cv.md's own file order is the ground truth.
 *
 * @param {{company: string}[]} payloadExperience
 * @param {{company: string}[]} cvMdExperience
 * @returns {string[]} human-readable violations, empty when order is fine
 */
export function checkExperienceOrder(payloadExperience, cvMdExperience) {
  const violations = [];
  const pairing = pairExperience(payloadExperience, cvMdExperience);
  const resolved = payloadExperience
    .map((e, payloadIndex) => ({ payloadIndex, company: entryLabel(e, cvMdExperience, payloadExperience), cvMdIndex: pairing[payloadIndex] }))
    .filter((e) => e.cvMdIndex !== -1);
  for (let i = 0; i < resolved.length; i++) {
    for (let j = i + 1; j < resolved.length; j++) {
      const a = resolved[i];
      const b = resolved[j];
      // a appears before b in the payload; cv.md must agree they are in the
      // same relative order, or the payload has reordered them.
      if (a.cvMdIndex > b.cvMdIndex) {
        violations.push(`"${a.company}" is rendered before "${b.company}", but cv.md has them in the opposite order`);
      }
    }
  }
  return violations;
}

/**
 * Check that every payload experience entry whose matching cv.md entry has
 * a "· descriptor" suffix (e.g. "Series B healthcare automation") carries
 * that same descriptor in its own `location` field. A payload entry may
 * legitimately drop other cv.md content or reword bullets, but silently
 * losing the descriptor is the specific failure this catches.
 *
 * @param {{company: string, location?: string}[]} payloadExperience
 * @param {{company: string, location: string}[]} cvMdExperience
 * @returns {string[]} human-readable violations, empty when all descriptors survive
 */
export function checkLocationDescriptors(payloadExperience, cvMdExperience) {
  const violations = [];
  const pairing = pairExperience(payloadExperience, cvMdExperience);
  for (const [cvMdIndex, cvMdEntry] of cvMdExperience.entries()) {
    const descriptorMatch = cvMdEntry.location.match(/·\s*(.+)$/);
    if (!descriptorMatch) continue; // cv.md itself has no descriptor for this entry — nothing to lose
    const descriptor = descriptorMatch[1].trim();
    // A repeated employer's heading is checked against the payload entry
    // paired with it, not the first entry that names the company.
    const payloadIndex = sameCompanyHeadings(cvMdExperience, cvMdEntry.company).length > 1
      ? pairing.indexOf(cvMdIndex)
      : findCompanyIndex(payloadExperience, cvMdEntry.company, cvMdExperience);
    const payloadEntry = payloadIndex === -1 ? undefined : payloadExperience[payloadIndex];
    if (!payloadEntry) continue; // entry omitted entirely from this tailored CV — a legitimate choice, not this check's concern
    const payloadLocation = String(payloadEntry.location || '');
    if (!payloadLocation.includes(descriptor)) {
      violations.push(`"${cvMdEntry.company}" is missing its cv.md descriptor "${descriptor}" (payload location: "${payloadLocation || '(empty)'}")`);
    }
  }
  return violations;
}

/**
 * Run both structural checks against a tailored CV JSON payload.
 *
 * This gate understands the EXPERIENCE_HEADING_NAMES sections whose
 * `### Company {—|–|--|-} Location[ · descriptor]` headers use an em dash, en
 * dash, double hyphen, or single hyphen. Those are common conventions, not a
 * system-wide cv.md spec — AGENTS.md only requires "clean markdown, standard sections."
 * A cv.md written any other way parses to zero entries, and with nothing to
 * compare the payload against, both checks trivially find no violations. A
 * bare 'pass' there would be a false "verified" — the gate ran, found
 * nothing wrong, and never actually looked at anything. 'unverified' names
 * that failure mode instead of hiding it: same non-blocking exit code as
 * 'pass' (a cv.md-format mismatch should not brick the pipeline for every
 * user who does not write cv.md exactly this way), but the CLI output cannot
 * be mistaken for a real check having run.
 *
 * @param {object} payload the parsed JSON payload build-cv-html.mjs consumes
 * @param {string} cvMdText raw cv.md content
 * @returns {{ verdict: 'pass'|'warn'|'unverified', reason?: 'no-match', orderViolations: string[], descriptorViolations: string[] }}
 *   `reason: 'no-match'` marks the unverified case where cv.md parsed but no
 *   payload experience entry matched one of its entries.
 */
export function verifyStructure(payload, cvMdText) {
  const cvMdExperience = parseCvMdExperience(cvMdText);
  if (cvMdExperience.length === 0) {
    return { verdict: 'unverified', orderViolations: [], descriptorViolations: [] };
  }
  // The CLI validates payload shape before ever calling verifyStructure(),
  // but this is an exported function any other caller can reach directly —
  // so it must be safe against malformed input on its own, not just when
  // reached through the CLI's pre-validated path.
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return { verdict: 'unverified', orderViolations: [], descriptorViolations: [] };
  }
  // A present, non-array `experience` (null, an object, a string, ...) is a
  // malformed payload, not "no experience" — silently coercing it to []
  // would let checkExperienceOrder/checkLocationDescriptors find nothing to
  // compare and report a false 'pass'.
  if (payload.experience !== undefined && !Array.isArray(payload.experience)) {
    return { verdict: 'unverified', orderViolations: [], descriptorViolations: [] };
  }
  // A null (or otherwise non-object) entry inside an array experience would
  // otherwise reach checkExperienceOrder/checkLocationDescriptors' `e.company`
  // access uncaught.
  if (Array.isArray(payload.experience) && payload.experience.some((e) => e === null || typeof e !== 'object' || Array.isArray(e))) {
    return { verdict: 'unverified', orderViolations: [], descriptorViolations: [] };
  }
  const payloadExperience = Array.isArray(payload.experience) ? payload.experience : [];
  // Nothing compared is not a pass either. Both checks look only at entries
  // they can match across the two sides (the order check from the payload,
  // the descriptor check from cv.md), so a payload that matches none of
  // cv.md's entries (an empty experience list, every company renamed) gave
  // them nothing to look at, and "no violations" printed as "passed".
  const compared = payloadExperience.some((e) => findCompanyIndex(cvMdExperience, e.company, payloadExperience) !== -1)
    || cvMdExperience.some((c) => findCompanyIndex(payloadExperience, c.company, cvMdExperience) !== -1);
  if (!compared) {
    return { verdict: 'unverified', reason: 'no-match', orderViolations: [], descriptorViolations: [] };
  }
  const orderViolations = checkExperienceOrder(payloadExperience, cvMdExperience);
  const descriptorViolations = checkLocationDescriptors(payloadExperience, cvMdExperience);
  return {
    verdict: orderViolations.length || descriptorViolations.length ? 'warn' : 'pass',
    orderViolations,
    descriptorViolations,
  };
}

function resolveInputPath(path, cwd = process.cwd()) {
  return isAbsolute(path) ? path : join(cwd, path);
}

function resolveSourcePath(path) {
  if (isAbsolute(path)) {
    throw new Error('--source must be relative to CALLBACK_ROOT');
  }
  const root = resolve(getCallbackRoot());
  const candidate = resolve(root, path);
  const relativePath = relative(root, candidate);
  if (relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    throw new Error('--source must stay within CALLBACK_ROOT');
  }

  // Lexical containment blocks `..`; canonical containment also blocks an
  // in-root symlink from redirecting readFileSync() outside the data root.
  if (existsSync(candidate)) {
    const canonicalRoot = realpathSync(root);
    const canonicalCandidate = realpathSync(candidate);
    const canonicalRelativePath = relative(canonicalRoot, canonicalCandidate);
    if (canonicalRelativePath === '..' || canonicalRelativePath.startsWith(`..${sep}`) || isAbsolute(canonicalRelativePath)) {
      throw new Error('--source must stay within CALLBACK_ROOT');
    }
    return canonicalCandidate;
  }
  return candidate;
}

function usage() {
  return `Usage: node engine/verify-cv-structure.mjs <payload.json> [--source cv.md]

Checks a tailored CV JSON payload (the input to build-cv-html.mjs) against cv.md
for two structural regressions fabrication-checking cannot see: experience
entries rendered out of cv.md's chronological order, and a company descriptor
("· Series B healthcare automation") silently dropped from an entry's location.
Default source: cv.md
The --source path must be relative to CALLBACK_ROOT and cannot escape it.

This is a warning, not a hard gate: a structural pass, warn, or unverified
result always exits 0 — a finding means review the payload against cv.md and
decide whether the loss was intentional, but the check never stops the
pipeline over one. CLI usage errors, a missing/unreadable payload or source
file, invalid JSON, or a malformed payload shape (a non-object payload, or a
non-array/non-object payload.experience) exit 1 instead: those mean the
check itself could not run, not that it found something to review.

Understands ${EXPERIENCE_HEADING_NAMES.map((name) => `"## ${name}"`).join(', ')}
sections whose company headers use an em dash, en dash, double hyphen, or
single hyphen before the location, written plain or as Pandoc Markdown.
A cv.md written another way parses to zero entries; the check then reports
UNVERIFIED rather than a false "passed".`;
}

export function runCli(args = process.argv.slice(2)) {
  let targetArg = '';
  let sourcePath = DEFAULT_SOURCE;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--source') {
      if (!args[i + 1]) { console.error('ERROR: --source requires a path'); return 1; }
      sourcePath = args[++i];
    } else if (arg === '--help' || arg === '-h') {
      console.log(usage());
      return 0;
    } else if (!targetArg) {
      targetArg = arg;
    } else {
      console.error(`ERROR: unexpected extra positional argument: ${arg}`);
      return 1;
    }
  }
  if (!targetArg) {
    console.log(usage());
    return 1;
  }
  const targetPath = resolveInputPath(targetArg);
  if (!existsSync(targetPath)) {
    console.error(`ERROR: payload not found: ${targetArg}`);
    return 1;
  }
  let srcPath;
  try {
    srcPath = resolveSourcePath(sourcePath);
  } catch (err) {
    console.error(`ERROR: invalid source path: ${sourcePath}: ${err.message}`);
    return 1;
  }
  if (!existsSync(srcPath)) {
    console.error(`ERROR: source not found: ${sourcePath}`);
    return 1;
  }
  let payload;
  try {
    payload = JSON.parse(readFileSync(targetPath, 'utf-8'));
  } catch (err) {
    console.error(`ERROR: payload is not valid JSON: ${err.message}`);
    return 1;
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    console.error(`ERROR: payload must be a JSON object, got ${payload === null ? 'null' : Array.isArray(payload) ? 'an array' : typeof payload}: ${targetArg}`);
    return 1;
  }
  if ('experience' in payload && payload.experience !== undefined && !Array.isArray(payload.experience)) {
    const got = payload.experience === null ? 'null' : typeof payload.experience;
    console.error(`ERROR: payload.experience must be an array, got ${got}: ${targetArg}`);
    return 1;
  }
  if (Array.isArray(payload.experience)) {
    const badIndex = payload.experience.findIndex(
      (e) => e === null || typeof e !== 'object' || Array.isArray(e)
    );
    if (badIndex !== -1) {
      const bad = payload.experience[badIndex];
      const badType = bad === null ? 'null' : Array.isArray(bad) ? 'an array' : typeof bad;
      console.error(`ERROR: payload.experience[${badIndex}] must be an object, got ${badType}: ${targetArg}`);
      return 1;
    }
  }
  let cvMdText;
  try {
    cvMdText = readFileSync(srcPath, 'utf-8');
  } catch (err) {
    console.error(`ERROR: source is not readable: ${sourcePath}: ${err.message}`);
    return 1;
  }
  const result = verifyStructure(payload, cvMdText);
  if (result.verdict === 'unverified') {
    console.warn(`⚠️  CV structure check UNVERIFIED: ${basename(targetPath)}`);
    if (result.reason === 'no-match') {
      console.warn(`None of the tailored CV's experience entries matched a company in ${sourcePath} — nothing was compared.`);
      console.warn('An empty experience list, or companies renamed beyond recognition, leaves the order and descriptor checks nothing to look at; review the tailored CV structure manually.');
      return 0;
    }
    console.warn(`Could not find supported company/location headers in ${sourcePath} — nothing was checked.`);
    console.warn(`Expected a ${EXPERIENCE_HEADING_NAMES.map((name) => `"## ${name}"`).join(' / ')} section with "### Company — Location" headers (em dash, en dash, or hyphens); review the tailored CV structure manually.`);
    return 0;
  }
  if (result.verdict === 'pass') {
    console.log(`CV structure check passed: ${basename(targetPath)}`);
    return 0;
  }
  console.warn(`⚠️  CV structure check found possible regressions: ${basename(targetPath)}`);
  if (result.orderViolations.length) {
    console.warn('\nExperience entries out of cv.md order:');
    for (const v of result.orderViolations) console.warn(`  - ${v}`);
  }
  if (result.descriptorViolations.length) {
    console.warn('\nMissing company descriptors:');
    for (const v of result.descriptorViolations) console.warn(`  - ${v}`);
  }
  console.warn('\nThis is a warning, not a blocking gate — review against cv.md and fix the payload if the loss was unintentional, then rebuild the HTML and PDF.');
  return 0;
}

if (isMainModule(import.meta.url)) {
  process.exitCode = runCli();
}
