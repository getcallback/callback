/**
 * Counts the skills that jobs ask for and the person does not show.
 *
 * Each job adds (5.0 − score) to a skill it names, once, however often it names it. The tiers are fixed shares of the jobs
 * with a low score: with so few jobs, quantiles would be noise.
 */

import { loadYaml } from './lib/yaml-document.mjs';
import { extractSkills } from './skill-extract.mjs';
import { collapseMarkdownLinks } from './verify-cv-facts.mjs';

const LOW_FIT_SCORE = 4.0;

// Comments must go before the skills are read: "# not using Kubernetes anymore" would count as a skill of the person.

/**
 * The text of a YAML file without its comments. Keys stay, because `skills: {Python: expert}` has the skill in one.
 *
 * A file that cannot be read as YAML counts as it is: with no known skills at all, everything would look missing.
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
  // An alias can make the data point at itself, which would never end.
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
 * Without HTML comments: the template of cv.md has notes in them, and so may the person.
 *
 * @param {string} raw
 * @returns {string}
 */
export function stripMarkdownComments(raw) {
  return String(raw ?? '').replace(/<!--[\s\S]*?-->/g, '\n');
}

/**
 * What the known skills are read from. A link counts by its text: `kafka-terraform-operator` in an address is no skill.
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
 * @param {string} name
 * @returns {string}
 */
function companyKey(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * @param {Array<{num:number|string, score:number|null, gapText:string}>} reports
 * @param {Set<string>} knownSkills — canonical names already in cv/profile
 * @param {Set<string>} [companyNames] - companies the person looked at. A word that is one of them names an employer, not a
 *   skill.
 */
export function aggregateGaps(reports, knownSkills, companyNames = new Set()) {
  const scored = reports.filter(r => Number.isFinite(r.score));
  const lowFit = scored.filter(r => r.score < LOW_FIT_SCORE);
  const totalLowFit = lowFit.length;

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
      // Reports name other companies where the same gap was seen. Counted and shown, so that nothing vanishes without a
      // word. After the known skills: a company can be one of those too.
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
    // Each tier can be said in one sentence: "named in 4 of 9 jobs with a low score".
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
