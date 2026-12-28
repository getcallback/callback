// Where a report keeps the words of the job post, for check-jd-archive.mjs. The section ends at the next heading that a report
// itself uses, not at any "## ": the post can hold headings of its own ("## Responsibilities").
export const JD_HEADING_RE = /^##\s+Job Description\b.*$/im;
export const NEXT_REPORT_SECTION_RE =
  /^##\s+(?:Machine Summary|Keywords extracted|[A-Z]\)|Block\s[A-Z]\b|Risk Summary|Cover Letter Draft|Post-evaluation|Liveness gate|Blacklist gate|Bounded Research Budget|Step 0\b)/im;
