import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Resolve the top folder of the code, which holds `engine/`, `agent/` and `templates/`.
 *
 * Scripts live in the **engine checkout** — never in the data root. Under the split layout (`CALLBACK_ROOT` pointing at a data-only directory, or a
 * `.callback-data` marker), the data root must NOT be consulted here, or
 * every script-driven Web UI endpoint reports the checkout as missing.
 *
 * `CALLBACK_CODE_ROOT` selects the checkout explicitly — needed when the web
 * runtime lives outside the engine checkout (isolated build/deploy dirs). The
 * fallback assumes the process cwd is `<checkout>/web`, the same base
 * `callbackRoot()` uses for its own parent walk, so standard installs keep
 * working unchanged. A relative override resolves against `cwd` too.
 *
 * Pure and dependency-injected (cwd + env passed in) so `node --test` can
 * exercise it, matching the data-root.mjs precedent.
 *
 * @param {string} cwd process working directory (expected: <checkout>/web)
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string} absolute path to the engine checkout
 */
export function resolveCodeRoot(cwd, env = process.env) {
  const explicit = (env.CALLBACK_CODE_ROOT || "").trim();
  if (explicit) return path.resolve(cwd, explicit);
  return path.resolve(cwd, "..");
}

/**
 * Absolute path to one script of the engine or the agent. The `.mjs` is added
 * here so the literal never appears as a direct execFile/spawn argument —
 * Next's bundler statically traces such literals and fails the build otherwise.
 *
 * @param {string} codeRoot absolute engine checkout directory
 * @param {string} nameNoExt its path from there, e.g. "engine/set-status", "agent/work"
 */
export function resolveRootScript(codeRoot, nameNoExt) {
  // The checkout is chosen at runtime, so this is the dynamic path Turbopack
  // must not trace: without the ignore, `next build` warns that it traces the
  // whole project into every server bundle that reaches rootScript().
  return path.join(/* turbopackIgnore: true */ codeRoot, `${nameNoExt}.mjs`);
}

/** An engine script (`engine/apply-scope`) by its name from the top folder, without `.mjs`. @param {string} name */
export function rootFile(name) {
  const explicit = (process.env.CALLBACK_CODE_ROOT || "").trim();
  if (explicit) return resolveRootScript(resolveCodeRoot(process.cwd(), process.env), name);
  // resolveCodeRoot assumes cwd is <checkout>/web. The node test runner's cwd
  // is the checkout, so that walk lands on the parent directory and the import
  // misses the script. Prefer a candidate that exists.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolveRootScript(resolveCodeRoot(process.cwd(), process.env), name),
    resolveRootScript(path.resolve(/* turbopackIgnore: true */ process.cwd()), name),
    resolveRootScript(path.resolve(here, "../../../.."), name),
  ];
  return candidates.find((file) => existsSync(file)) || candidates[0];
}
