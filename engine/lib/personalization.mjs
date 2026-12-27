/**
 * engine/lib/personalization.mjs — the sections of modes/_profile.md, and where each one starts and ends.
 */

/** The nine template sections, in template order. `id` is the API/JSON key. */
export const SECTIONS = [
  { id: "targetRoles", heading: "## Your Target Roles" },
  { id: "adaptiveFraming", heading: "## Your Adaptive Framing" },
  { id: "naturalLevel", heading: "## Your Natural Level & Company-Stage Calibration" },
  { id: "exitNarrative", heading: "## Your Exit Narrative" },
  { id: "crossCuttingAdvantage", heading: "## Your Cross-cutting Advantage" },
  { id: "portfolio", heading: "## Your Portfolio / Demo" },
  { id: "compTargets", heading: "## Your Comp Targets" },
  { id: "negotiationScripts", heading: "## Your Negotiation Scripts" },
  { id: "locationPolicy", heading: "## Your Location Policy" },
];

/**
 * Locate every `# ` / `## ` heading by SOURCE OFFSET — nothing is normalized,
 * so a caller can splice the original string and keep every other byte.
 * A `## ` line inside a code fence is not a heading. `unsure` names the first
 * thing that makes the boundaries ambiguous (a heading-looking line inside an
 * HTML comment, a comment or fence that never closes), or is null.
 */
export function scanHeadings(text) {
  const heads = [];
  let unsure = null;
  let fence = null;
  let inComment = false;
  for (let pos = 0; pos < text.length; ) {
    const nl = text.indexOf("\n", pos);
    const end = nl === -1 ? text.length : nl + 1;
    const line = text.slice(pos, end).replace(/\r?\n$/, "");
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !line.slice(mark[0].length).trim()) fence = null;
    } else {
      const heading = /^ {0,3}(#{1,2})(?:[ \t]|$)/.exec(line);
      if (heading && inComment) unsure ??= `a heading-looking line ("${line.trim().slice(0, 60)}") sits inside an HTML comment`;
      else if (heading) heads.push({ level: heading[1].length, heading: line.trim(), start: pos, bodyStart: end });
      else if (mark && !inComment) fence = mark[1];
      if (!fence) {
        for (let i = 0; i < line.length; ) {
          const j = line.indexOf(inComment ? "-->" : "<!--", i);
          if (j === -1) break;
          inComment = !inComment;
          i = j + (inComment ? 4 : 3);
        }
      }
    }
    pos = end;
  }
  if (fence) unsure ??= "a code fence is never closed";
  if (inComment) unsure ??= "an HTML comment is never closed";
  heads.forEach((h, i) => { h.end = i + 1 < heads.length ? heads[i + 1].start : text.length; });
  return { heads, unsure };
}
