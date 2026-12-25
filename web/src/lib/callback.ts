import fs from "node:fs";

import { resolveDataRoot } from "@/lib/core/data-root.mjs";
import { resolveCodeRoot, resolveRootScript } from "@/lib/core/code-root.mjs";

/**
 * Resolve the engine DATA root — the directory holding the user's files
 * (cv.md, data/, reports/). Same precedence as the core: CALLBACK_ROOT →
 * CALLBACK_DATA_DIR → `.callback-data` marker → the checkout itself. For
 * scripts, system modes and templates use resolveCodeRoot() (core/code-root.mjs).
 */
export function callbackRoot(): string {
  // `process.cwd()` is `<core>/web` for `next dev`/`next start`, so its parent is
  // the core checkout — the same directory `engine/path-resolver.mjs` calls `CODE_ROOT`.
  // resolveDataRoot() needs it explicitly because relative env values and marker
  // contents resolve against it; see data-root.mjs for why that base matters.
  //
  // Via resolveCodeRoot(), NOT a hardcoded `..`, so this agrees with rootScript()
  // just below — which already resolves the checkout that way. With
  // CALLBACK_CODE_ROOT set and a RELATIVE data root, the two were computing
  // from different bases: the script came from the configured checkout and the
  // data root from the process's parent. Identical when the variable is unset,
  // which is every default install.
  const coreRoot = resolveCodeRoot(process.cwd(), process.env);
  return resolveDataRoot(
    coreRoot,
    (p) => {
      try {
        return fs.readFileSync(p, "utf8");
      } catch {
        return null; // absent, unreadable, or a directory — all mean "no marker"
      }
    },
    process.env,
  );
}

/**
 * Absolute path to a script of the engine or the agent, by its path from the top
 * folder without `.mjs` (`engine/doctor`, `agent/work`). The `.mjs` is added here
 * so the literal never appears as a direct `execFile`/`spawn` argument — Next's
 * bundler statically traces such literals as module imports and fails the
 * production build otherwise.
 *
 * Scripts live in the checkout — never in the data root. Under the split layout
 * (CALLBACK_ROOT pointing at a data-only directory) the data root has no `.mjs`
 * files, so resolving here made every script-driven endpoint (Explore discovery,
 * doctor, portals verify, followups, run) report the checkout as missing.
 * CALLBACK_CODE_ROOT selects the checkout explicitly.
 */
export function rootScript(nameNoExt: string): string {
  // resolveRootScript() already returns the absolute `<checkout>/<name>.mjs`, and
  // its path.join carries the Turbopack ignore: the core checkout is selected at
  // runtime and must not be bundled into the web server output.
  return resolveRootScript(resolveCodeRoot(process.cwd(), process.env), nameNoExt);
}
