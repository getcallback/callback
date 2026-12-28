// What /api/status decides around its set-status.mjs child.
import { statusName } from "./statuses.mjs";

const GENERIC_FAILURE = "That did not save. Try again.";

const MOVED_ON = "This changed after you opened the page.";
const NOTHING_BACK = "I cannot take that back. Pick where it stands from the list instead.";
/** What the CLI refuses that a person can cause by having two tabs open, in their words. @type {Record<string, string>} */
const SAID = {
  "status-changed": MOVED_ON, "undo-stale": MOVED_ON, "row-changed": MOVED_ON,
  "lock-timeout": "Something else is saving right now. Try again in a minute.",
  "write-failure": "This computer did not let me save that. Check that there is room on it, then try again.",
  "not-found": "This application is not in your list any more.",
  "nothing-to-undo": NOTHING_BACK, "undo-unknown-prior": NOTHING_BACK,
};

/**
 * The CLI's JSON document, or null when stdout carries none.
 *
 * Read from the end, because a warning can stand before it and hold a brace of its own. A failure is
 * printed on one line and a success on several, so each line that opens one is tried both ways.
 *
 * @param {string} stdout
 * @returns {Record<string, unknown> | null}
 */
export function parseCliJson(stdout) {
  const lines = String(stdout ?? "").split("\n");
  /** @param {string} candidate */
  const asObject = (candidate) => {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return /** @type {Record<string, unknown>} */ (parsed);
      }
    } catch {
      /* not the document */
    }
    return null;
  };
  for (let i = lines.length - 1; i >= 0; i--) {
    // The CLI prints its document at column zero. An indented brace is INSIDE one, and `"    {}"` would pass for it.
    if (!lines[i].startsWith("{")) continue;
    const single = asObject(lines[i].trim());
    if (single) return single;
    const multi = asObject(lines.slice(i).join("\n"));
    if (multi) return multi;
  }
  return null;
}

/**
 * The message that goes in the response body for a failed run. Only the CLI's own `error` string is passed through, never
 * its stderr: that can be a stack trace with paths of this computer.
 *
 * @param {Record<string, unknown> | null} parsed
 * @returns {string}
 */
export function clientErrorMessage(parsed) {
  const said = SAID[String(parsed?.code)];
  if (said) return typeof parsed?.currentStatus === "string" ? `${said} It now says “${statusName(parsed.currentStatus)}”.` : said;
  return typeof parsed?.error === "string" ? parsed.error : GENERIC_FAILURE;
}

/**
 * The `--row` argument for a request's row selector, or null when it names none. `n` comes from untrusted JSON, so it can
 * be anything. Checked here to answer about the field without starting a process and taking the tracker's lock.
 *
 * @param {unknown} n
 * @returns {string | null}
 */
export function trackerRowArg(n) {
  if (typeof n !== "string" && typeof n !== "number") return null;
  const row = String(n).trim();
  return /^\d+$/.test(row) ? row : null;
}
