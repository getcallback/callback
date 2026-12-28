import fs from "node:fs";

import { resolveDataRoot } from "@/lib/core/data-root.mjs";
import { resolveCodeRoot, resolveRootScript } from "@/lib/core/code-root.mjs";

/** The DATA root: the directory with the user's files (cv.md, data/, reports/). For scripts, modes and templates use
 *  resolveCodeRoot(). */
export function callbackRoot(): string {
  // Relative values count from the checkout (see data-root.mjs). Not a fixed `..`, so that this and rootScript() start
  // from the same checkout when CALLBACK_CODE_ROOT is set.
  const coreRoot = resolveCodeRoot(process.cwd(), process.env);
  return resolveDataRoot(
    coreRoot,
    (p) => {
      try {
        return fs.readFileSync(p, "utf8");
      } catch {
        return null; // absent, unreadable or a directory: no marker
      }
    },
    process.env,
  );
}

/**
 * Absolute path to a script of the engine or the agent, by its path from the top folder without `.mjs`
 * (`engine/set-status`). The `.mjs` is added later, because Next's bundler takes such a literal in `execFile` or `spawn` for
 * an import and fails the build. Scripts live in the checkout, never in the data root.
 */
export function rootScript(nameNoExt: string): string {
  return resolveRootScript(resolveCodeRoot(process.cwd(), process.env), nameNoExt);
}
