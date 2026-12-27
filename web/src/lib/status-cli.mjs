// The decisions /api/status makes around its set-status.mjs child, kept here so
// they are testable without spawning anything.
import { statusName } from "./statuses.mjs";

// What the caller is told when the CLI supplied no usable message of its own.
const GENERIC_FAILURE = "That did not save. Try again.";

const MOVED_ON = "This changed after you opened the page.";
const NOTHING_BACK = "I cannot take that back. Pick where it stands from the list instead.";
/** What the CLI refuses that a person can cause by having two tabs open, in their words. @type {Record<string, string>} */
const SAID = {
  "status-changed": MOVED_ON, "undo-stale": MOVED_ON, "row-changed": MOVED_ON,
  "lock-timeout": "Something else is saving right now. Try again in a minute.",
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
    // Column zero, not "starts with a brace once trimmed": the CLI prints its
    // document unindented, so an indented brace belongs to something INSIDE a
    // document — and `"    {}"` from an empty object in an array is a valid
    // single-line candidate that would be returned in place of the result.
    if (!lines[i].startsWith("{")) continue;
    const single = asObject(lines[i].trim());
    if (single) return single;
    const multi = asObject(lines.slice(i).join("\n"));
    if (multi) return multi;
  }
  return null;
}

/**
 * The message that goes in the response body for a failed run.
 *
 * What two open tabs cause is said in the user's words. Of anything else, only the
 * CLI's own `error` string is passed through. Child stderr never is:
 * on the exit-1 crash path it is a Node stack trace carrying absolute server
 * paths.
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
 * The `--row` argument for a request's row selector, or null when it names none.
 *
 * `n` arrives from untrusted JSON and is only typed as a string, so it can be an
 * array, an object, or a non-numeric string. `String(n)` turns those into
 * `"[object Object]"` and similar, which costs a process spawn and a tracker
 * lock acquisition to learn what a check here answers for free — and returns the
 * CLI's usage text rather than a message about the field.
 *
 * Not an injection concern: execFile takes an argv array and `--row` consumes
 * the next token as its value, so a flag-shaped value cannot introduce an
 * option. This is about cost and about answering the caller specifically.
 *
 * @param {unknown} n
 * @returns {string | null}
 */
export function trackerRowArg(n) {
  if (typeof n !== "string" && typeof n !== "number") return null;
  const row = String(n).trim();
  return /^\d+$/.test(row) ? row : null;
}
