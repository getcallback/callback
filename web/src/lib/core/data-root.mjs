// Plain .mjs so that tests/lib/data-root.test.mjs can import it directly under Node.
import path from "node:path";

/**
 * Resolve the engine's data root, matching the core's `path-resolver.mjs`
 * `getCallbackRoot()` EXACTLY:
 *
 *   1. `CALLBACK_ROOT`, then `CALLBACK_DATA_DIR`
 *   2. the `.callback-data` marker in the checkout
 *   3. the checkout itself
 *
 * THE SUBTLE HALF: the resolution BASE, not just the order.
 *
 * `path-resolver.mjs` resolves relative values against its `CODE_ROOT`, i.e.
 * the CORE CHECKOUT. `web/` runs with `process.cwd() === <core>/web`, so resolving
 * a relative value against the cwd points one directory too deep. A marker
 * containing `../shared-data` would mean `<core>/../shared-data` to the CLI and
 * `<core>/web/../shared-data`, i.e. `<core>/shared-data`, to the web app.
 * Same string, two directories, no error. `coreRoot` is therefore a required
 * argument here: it is the one value that must agree with the core's
 * `CODE_ROOT`, and making it explicit keeps it from being silently re-derived.
 *
 * NOT IMPLEMENTED BY IMPORTING THE CORE, deliberately: `path-resolver.mjs`
 * derives `CODE_ROOT` from `import.meta.url`. Bundled into the Next server
 * output, that URL becomes the bundle's location rather than the checkout's, so
 * importing it would resolve relative values against `.next/server/...`. The
 * import would look more DRY and be silently wrong. `tests/lib/data-root.test.mjs`
 * pins the two implementations together instead.
 *
 * @param {string} coreRoot Absolute path to the engine's checkout (path-resolver's `CODE_ROOT`).
 * @param {(p: string) => string | null} readMarker Reads a file, or null when absent/unreadable.
 * @param {NodeJS.ProcessEnv} env
 * @returns {string} Absolute data root.
 */
export function resolveDataRoot(coreRoot, readMarker, env) {
  // An empty or whitespace-only value is not a root: the core falls through to
  // its default rather than resolving to `coreRoot` by accident, and a
  // disagreement here would be invisible.
  const chosen = env.CALLBACK_ROOT?.trim()
    || env.CALLBACK_DATA_DIR?.trim()
    || readMarker(path.join(coreRoot, ".callback-data"))?.trim();
  return chosen ? path.resolve(coreRoot, chosen) : coreRoot;
}
