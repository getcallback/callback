import fs from "node:fs";
import path from "node:path";

/**
 * The engine's data root, EXACTLY as `getCallbackRoot()` in the core's path-resolver.mjs finds it: `CALLBACK_ROOT`, then
 * `CALLBACK_DATA_DIR`, then the `.callback-data` marker in the checkout, then the checkout itself.
 *
 * A relative value counts from the core checkout, not from the cwd: that is `<core>/web` here, and `../shared-data` would
 * be another folder than the one the CLI uses, without an error.
 *
 * Do not import path-resolver.mjs instead: it takes its `CODE_ROOT` from `import.meta.url`, which is inside
 * `.next/server/` once bundled. tests/lib/data-root.test.mjs holds the two together.
 *
 * @param {string} coreRoot Absolute path to the engine's checkout (path-resolver's `CODE_ROOT`).
 * @param {NodeJS.ProcessEnv} env
 * @returns {string} Absolute data root.
 */
export function resolveDataRoot(coreRoot, env) {
  const marker = path.join(/* turbopackIgnore: true */ coreRoot, ".callback-data");
  // An empty value is no root, as in the core.
  const chosen = env.CALLBACK_ROOT?.trim()
    || env.CALLBACK_DATA_DIR?.trim()
    || (fs.existsSync(marker) && fs.readFileSync(marker, "utf8").trim());
  return chosen ? path.resolve(coreRoot, chosen) : coreRoot;
}
