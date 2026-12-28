// Not in scan.mjs, which loads the person's .env when it is imported: verify-portals.mjs needs this too.

/**
 * Lets a board of portals.yml send more than DEFAULT_MAX_BODY_BYTES (_http.mjs), by its `max_response_mb`. The person set
 * it, so it wins over the `maxBytes` of a provider. A value that is no positive number is ignored, with a warning.
 *
 * @param {object} ctx - The per-entry ctx; its fetchers are replaced in place.
 * @param {{ name?: string, max_response_mb?: unknown }} entry
 * @returns {object} The same ctx.
 */
const BASE_FETCH = Symbol('entryResponseCapBase');

export function applyEntryResponseCap(ctx, entry) {
  const raw = entry?.max_response_mb;
  const maxBytes = typeof raw === 'number' ? Math.floor(raw * 1024 * 1024) : NaN;
  const valid = raw !== undefined && raw !== null && Number.isFinite(maxBytes) && maxBytes >= 1;
  if ((raw !== undefined && raw !== null) && !valid) {
    console.error(`⚠️  ${entry?.name}: max_response_mb must be a positive number, got ${JSON.stringify(raw)} — ignored`);
  }
  for (const method of ['fetchJson', 'fetchText', 'fetchResponse']) {
    const current = ctx[method];
    const base = current?.[BASE_FETCH] ?? current;
    if (typeof base !== 'function') continue;
    if (!valid) {
      if (current?.[BASE_FETCH]) ctx[method] = base;
      continue;
    }
    const wrapped = function(url, opts = {}) { return base.call(this, url, { ...opts, maxBytes }); };
    wrapped[BASE_FETCH] = base;
    ctx[method] = wrapped;
  }
  return ctx;
}
