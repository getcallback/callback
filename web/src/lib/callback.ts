import { resolveDataRoot } from "@/lib/core/data-root.mjs";
import { resolveCodeRoot, resolveRootScript } from "@/lib/core/code-root.mjs";

/** The DATA root: the directory with the user's files (cv.md, data/, reports/). For scripts, modes and templates use
 *  resolveCodeRoot(). */
export function callbackRoot(): string {
  // Relative values count from the checkout (see data-root.mjs). Not a fixed `..`, so that this and rootScript() start
  // from the same checkout when CALLBACK_CODE_ROOT is set.
  return resolveDataRoot(resolveCodeRoot(process.cwd(), process.env), process.env);
}

/**
 * Absolute path to a script of the engine or the agent, by its path from the top folder without `.mjs`
 * (`engine/set-status`). The `.mjs` is added later, because Next's bundler takes such a literal in `execFile` or `spawn` for
 * an import and fails the build. Scripts live in the checkout, never in the data root.
 */
export function rootScript(nameNoExt: string): string {
  return resolveRootScript(resolveCodeRoot(process.cwd(), process.env), nameNoExt);
}
