/**
 * engine/lib/jd-archive-section.mjs: where a report keeps the words of the job post.
 * check-jd-archive.mjs reads the section.
 */

// Matches "## Job Description", with or without a parenthetical/suffix (the
// app writes "(archived verbatim)" after it). Content is read up to the next
// KNOWN report-section heading or end of file — not any "## " line, because a
// JD pasted verbatim can itself contain markdown-style sub-headings (e.g.
// "## Responsibilities"), which would otherwise truncate the section and
// falsely report a real archive as missing. The
// allowlist below is every section name a report
// actually uses; a real JD's own text is vanishingly unlikely to collide with
// one verbatim.
export const JD_HEADING_RE = /^##\s+Job Description\b.*$/im;
export const NEXT_REPORT_SECTION_RE =
  /^##\s+(?:Machine Summary|Keywords extracted|[A-Z]\)|Block\s[A-Z]\b|Risk Summary|Cover Letter Draft|Post-evaluation|Liveness gate|Blacklist gate|Bounded Research Budget|Step 0\b)/im;
