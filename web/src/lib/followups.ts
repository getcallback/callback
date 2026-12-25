// Pure types + helpers for the follow-up tracker (shared by the /followups page,
// the home follow-up card, and the log API route). The cadence VERDICT itself is
// the core's — followup-cadence.mjs --json — never recomputed here; these are
// only the display-side contracts and formatters.

export const CHANNELS = ["Email", "LinkedIn", "Phone", "Other"] as const;

/* CADENCE_DEFAULTS used to live here as a hand-copy of DEFAULT_CADENCE in
   followup-cadence.mjs, kept in sync by a comment. It is gone: the
   pure defaults now come from the core itself via `followup-cadence.mjs
   --json` -> `cadenceDefaults`, read server-side in /api/followups/cadence.
   Do not reintroduce a local table here, not even as a fallback — a fallback
   copy drifts exactly like the original did (states.ts FALLBACK). */

/** Today as YYYY-MM-DD in the user's LOCAL timezone — what a human means by
 *  "today". (toISOString() is UTC: east of UTC it shows yesterday in the
 *  morning; west of UTC it flips early evening.) */
export function localISODate(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** True only for a real calendar date in YYYY-MM-DD form (rejects 2026-13-45,
 *  2026-02-31 — regex-valid strings that produce Invalid Date and can crash
 *  date math downstream). */
export function isRealISODate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

