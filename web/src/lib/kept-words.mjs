/**
 * One rule for every text a person can type in: what they typed is saved, or it is still here and I say so,
 * and nothing that was changed somewhere else in the meantime is written over.
 */

/** Said when these words were changed after this window read them: in another window, on their phone, or by me. */
export const CHANGED = "This was changed somewhere else after you opened it, so I did not save over it.";

const asText = (/** @type {unknown} */ value) => (Array.isArray(value) ? value.join("\n") : String(value ?? ""));
/** The page shows curly quotes where a file has straight ones, and saving trims. Neither is another text. */
export const same = (/** @type {unknown[]} */ ...texts) => new Set(texts.map((text) => asText(text).replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim())).size === 1;

/**
 * What the server answers instead of saving, or null when saving loses nobody's words.
 * @param {unknown} from what this window started from, or undefined when they have seen the other words and want theirs
 * @param {unknown} now what is saved @param {unknown} next what they typed
 */
export const movedOn = (from, now, next) => (from === undefined || from === null || same(from, now) || same(next, now) ? null : { error: CHANGED, now: asText(now) });

/** The words in a field that stays on the page while what is saved changes: they follow it, unless this window has other words in it. @param {string} text @param {string} was @param {string} now @param {boolean} waits typed, and not saved yet */
export const followed = (text, was, now, waits) => (!waits && text === was ? now : text);

/** Unsaved words open their box again after a reload, unless they closed that box themselves. */
export const comesBack = (/** @type {{ closed?: boolean } | null} */ kept) => Boolean(kept && !kept.closed);

/**
 * What a save came back with. Null: it is saved. `now`: what the words are since somebody changed them. "waiting": nothing answered. `again`: it could not save now. Both are worth trying again.
 * @param {number | null} status @param {{ error?: string, now?: string } | null} body
 * @returns {null | "waiting" | { now: string } | { error: string, again?: true }}
 */
export function leftBy(status, body) {
  if (status !== null && status < 300) return null;
  if (typeof body?.now === "string") return { now: body.now };
  if (status !== null && status < 500) return { error: body?.error ?? "That did not save. Try again." };
  return body?.error ? { error: body.error, again: true } : "waiting"; // a full disk gets room again, and the words are saved then
}
