// The timeout of one board in portals.yml. Here and not in scan.mjs, because importing scan.mjs loads the person's .env.

// setTimeout turns a longer delay into 1 ms, which would stop every request.
const MAX_TIMER_MS = 2_147_483_647;

/**
 * A board that sends its whole list in one answer can need more time. `timeout_ms` is the person's setting, so it wins
 * over the one of the provider. A value that is not a whole number in range is ignored, with a warning.
 *
 * @param {object} ctx - The per-entry ctx; its fetchers are replaced in place.
 * @param {{ name?: string, timeout_ms?: unknown }} entry
 * @returns {object} The same ctx.
 */
export function applyEntryTimeout(ctx, entry) {
  const raw = entry?.timeout_ms;
  if (raw === undefined || raw === null) return ctx;
  if (!Number.isInteger(raw) || raw < 1 || raw > MAX_TIMER_MS) {
    console.error(
      `⚠️  ${entry?.name}: timeout_ms must be a whole number from 1 to ${MAX_TIMER_MS}, got ${JSON.stringify(raw)} — ignored`,
    );
    return ctx;
  }
  for (const method of ["fetchJson", "fetchText", "fetchResponse"]) {
    const original = ctx[method];
    if (typeof original !== "function") continue;
    ctx[method] = function (url, opts = {}) {
      return original.call(this, url, { ...opts, timeoutMs: raw });
    };
  }
  return ctx;
}
