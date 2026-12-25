/**
 * upskill.mjs: count the skills that jobs ask for and the person does not show.
 *
 * Weighting: each job contributes (5.0 − score) per skill it names. A skill is
 * counted once per job (presence), not once per mention, so one long post
 * cannot dominate the map.
 *
 * Tiers are fixed, explainable thresholds over the share of low-fit
 * (score < 4.0) jobs naming the gap, not quantiles, which are noise at the
 * 5–20 jobs this sees.
 */

import { loadYaml } from './lib/yaml-document.mjs';
import { extractSkills } from './skill-extract.mjs';
import { collapseMarkdownLinks } from './verify-cv-facts.mjs';

// Reports below this global score count as "low fit" — the population whose
// gaps matter most.
const LOW_FIT_SCORE = 4.0;

// --- Known-skills text assembly ---
// The known-skills set is built by running extractSkills() over cv.md and
// config/profile.yml. Feeding those files in RAW means every skill named in a
// COMMENT registers as a skill the user has, and is then suppressed from the
// gap map — silently, permanently, and with no way to tell "suppressed because
// known" from "never appeared".
//
// The failure is inverted, which is what makes it nasty: a comment written to
// record that the user does NOT have something is the thing that makes this
// believe they do. Realistic triggers, all ordinary config hygiene:
//
//   # not using Kubernetes anymore, moved to ECS
//   # considering a Snowflake migration in 2027
//   # removed the CISSP line 2026-07-05, was never accurate
//
// Both helpers below are pure and exported for unit testing.

/**
 * Text of a YAML config with comments removed, for skill extraction.
 *
 * Parsing and re-serializing drops comments for free — no regex has to guess
 * whether a `#` is a comment or lives inside a quoted string. Keys are kept
 * alongside values: the reported bug is about comments, and dropping keys
 * would silently narrow what counts as known (`skills: {Python: expert}` puts
 * the skill in key position), which is a different behaviour change than the
 * one being fixed here.
 *
 * An unparseable file falls back to the raw text — the previous behaviour —
 * so a malformed profile degrades to "slightly over-eager" rather than
 * "no known skills at all", which would flood the gap map with false gaps.
 *
 * @param {string} raw
 * @returns {string}
 */
export function yamlValueText(raw) {
  if (!raw) return '';
  let doc;
  try {
    doc = loadYaml(raw);
  } catch {
    return raw;
  }
  const out = [];
  // YAML anchors/aliases can produce a genuinely cyclic object graph
  //   root: &a
  //     self: *a
  // which js-yaml resolves into a real JS cycle (doc.root.self === doc.root).
  // An unguarded walk chases that forever and dies with a RangeError, killing
  // the whole run — the parse try/catch above cannot help, because the throw
  // happens here, not in loadYaml(). The WeakSet also collapses a non-cyclic
  // alias reused in several places, which is harmless: the caller turns this
  // into a Set of skills, so emitting a value once is sufficient.
  const seen = new WeakSet();
  const walk = (node) => {
    if (node == null) return;
    const t = typeof node;
    if (t === 'string' || t === 'number' || t === 'boolean') { out.push(String(node)); return; }
    if (t !== 'object') return;
    if (seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) { node.forEach(walk); return; }
    for (const [k, v] of Object.entries(node)) { out.push(String(k)); walk(v); }
  };
  walk(doc);
  return out.join('\n');
}

/**
 * Markdown with HTML comments removed. `cv.md` ships from a template carrying
 * `<!-- ... -->` guidance, and users leave their own notes in the same form.
 *
 * @param {string} raw
 * @returns {string}
 */
export function stripMarkdownComments(raw) {
  return String(raw ?? '').replace(/<!--[\s\S]*?-->/g, '\n');
}

/**
 * The text the known-skills set is extracted from.
 *
 * A markdown link in cv.md counts by its text, not its target, as in
 * jd-skill-gap and keyword-match: a repo slug like `kafka-terraform-operator`
 * in a URL is not a skill the CV shows a reader.
 *
 * @param {string} cvRaw       raw cv.md (or cv-example.md)
 * @param {string} profileRaw  raw config/profile.yml
 * @returns {string}
 */
export function knownSkillsText(cvRaw, profileRaw) {
  return [
    collapseMarkdownLinks(stripMarkdownComments(cvRaw)),
    yamlValueText(profileRaw),
  ].join('\n');
}

/**
 * Normalized lookup key for a company name. Lowercased and whitespace-collapsed
 * so a tracker cell (`  Snowflake `) matches an extracted skill token
 * (`Snowflake`).
 *
 * @param {string} name
 * @returns {string}
 */
export function companyKey(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Pure aggregation over parsed reports. Exported for the tests.
 *
 * @param {Array<{num:number|string, score:number|null, gapText:string}>} reports
 * @param {Set<string>} knownSkills — canonical names already in cv/profile
 * @param {Set<string>} [companyNames] — normalized names of companies the user
 *   has evaluated (see companyKey). A skill token that IS one of them is an
 *   employer being cited, not a skill being demanded.
 */
export function aggregateGaps(reports, knownSkills, companyNames = new Set()) {
  const scored = reports.filter(r => Number.isFinite(r.score));
  const lowFit = scored.filter(r => r.score < LOW_FIT_SCORE);
  const totalLowFit = lowFit.length;

  // Accept either an already-normalized set or raw tracker cells.
  const companyLookup = new Set([...companyNames].map(companyKey).filter(Boolean));

  const bySkill = new Map();
  const excludedCounts = new Map();
  const companyCounts = new Map();

  for (const report of reports) {
    const skills = extractSkills(report.gapText);
    for (const skill of skills) {
      if (knownSkills.has(skill)) {
        excludedCounts.set(skill, (excludedCounts.get(skill) || 0) + 1);
        continue;
      }
      // A company from the user's OWN pipeline appearing in gap prose is
      // almost always provenance, not demand — a report logging a recurring
      // gap names the sibling companies where it was logged before ("4th
      // occurrence: <company>, <company>, now here"), and the extractor cannot
      // tell that from a JD asking for the tool of the same name.
      //
      // Checked AFTER known-skills so a company that is also a genuine known
      // skill stays in the bucket that says "you already have this". Counted
      // and reported rather than dropped: this module's own history (see the
      // known-skills header above) is that a silent suppression is
      // indistinguishable from "never appeared", which is what made the
      // original bug expensive.
      if (companyLookup.has(companyKey(skill))) {
        companyCounts.set(skill, (companyCounts.get(skill) || 0) + 1);
        continue;
      }
      if (!bySkill.has(skill)) {
        bySkill.set(skill, { skill, reports: 0, lowFitReports: 0, weightedScore: 0, sources: [] });
      }
      const entry = bySkill.get(skill);
      entry.reports += 1;
      entry.sources.push(report.num);
      const weight = Number.isFinite(report.score) ? Math.max(0, 5.0 - report.score) : 1.0;
      entry.weightedScore += weight;
      if (Number.isFinite(report.score) && report.score < LOW_FIT_SCORE) entry.lowFitReports += 1;
    }
  }

  const gaps = [...bySkill.values()].map(g => {
    const share = totalLowFit > 0 ? g.lowFitReports / totalLowFit : 0;
    // Fixed thresholds — each tier is explainable in one sentence
    // ("named in 4/9 low-fit reports"), which quantiles at N=5–20 are not.
    let tier = 'Low';
    if (share >= 0.5 && g.lowFitReports >= 3) tier = 'Critical';
    else if (share >= 0.3 && g.lowFitReports >= 2) tier = 'High';
    else if (g.lowFitReports >= 2) tier = 'Medium';
    return {
      ...g,
      lowFitShare: Math.round(share * 100) / 100,
      weightedScore: Math.round(g.weightedScore * 100) / 100,
      tier,
    };
  }).sort((a, b) => b.weightedScore - a.weightedScore || b.reports - a.reports);

  const excludedAsKnown = [...excludedCounts.entries()]
    .map(([skill, reports]) => ({ skill, reports }))
    .sort((a, b) => b.reports - a.reports);

  const excludedAsCompanyName = [...companyCounts.entries()]
    .map(([skill, reports]) => ({ skill, reports }))
    .sort((a, b) => b.reports - a.reports);

  return { gaps, excludedAsKnown, excludedAsCompanyName, totalLowFit };
}
