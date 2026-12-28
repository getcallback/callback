import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The top folder of the code, which holds `engine/`, `agent/` and `templates/`. Never ask the data root for it: that can be a
 * folder with nothing but the person's files. Without `CALLBACK_CODE_ROOT` it is the folder above `cwd`.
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
 * Absolute path to one script of the engine or the agent. The `.mjs` is added here, because Next's bundler follows such a
 * literal in an execFile or spawn call and fails the build.
 *
 * @param {string} codeRoot absolute engine checkout directory
 * @param {string} nameNoExt its path from there, e.g. "engine/set-status", "agent/work"
 */
export function resolveRootScript(codeRoot, nameNoExt) {
  // Without the mark, `next build` traces the whole project into every server bundle that reaches this.
  return path.join(/* turbopackIgnore: true */ codeRoot, `${nameNoExt}.mjs`);
}

/** An engine script (`engine/apply-scope`) by its name from the top folder, without `.mjs`. @param {string} name */
export function rootFile(name) {
  const explicit = (process.env.CALLBACK_CODE_ROOT || "").trim();
  if (explicit) return resolveRootScript(resolveCodeRoot(process.cwd(), process.env), name);
  // The test runner starts in the checkout and not in web/, so take a candidate that exists.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolveRootScript(resolveCodeRoot(process.cwd(), process.env), name),
    resolveRootScript(path.resolve(/* turbopackIgnore: true */ process.cwd()), name),
    resolveRootScript(path.resolve(here, "../../../.."), name),
  ];
  return candidates.find((file) => existsSync(file)) || candidates[0];
}
