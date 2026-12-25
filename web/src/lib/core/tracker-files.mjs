import fs from "node:fs";
import path from "node:path";
import { resolveCodeRoot } from "./code-root.mjs";

// The tracker path as given, before symlinks are resolved: path-resolver.mjs
// `rawTrackerPath`, made absolute.
function rawTrackerPath(root) {
  const override = process.env.CALLBACK_TRACKER?.trim();
  // Mirror the CLI's codebase-relative override even when the web process
  // runs from web/ or an external deployment with CALLBACK_CODE_ROOT.
  if (override) return path.resolve(resolveCodeRoot(process.cwd()), override);
  return path.resolve(
    fs.existsSync(path.join(root, "data/applications.md"))
      ? path.join(root, "data/applications.md")
      : path.join(root, "applications.md")
  );
}

// Synchronous mirror of path-resolver.mjs for the synchronous web readers.
// tracker-files.test.mjs checks parity against the core resolver, including
// overrides, legacy layouts, and symlinks.
export function resolveTrackerPath(root) {
  const candidate = rawTrackerPath(root);
  try {
    return fs.realpathSync(candidate);
  } catch {
    return candidate;
  }
}

export function readTrackerFile(root, sibling) {
  const tracker = resolveTrackerPath(root);
  const file = sibling ? path.join(path.dirname(tracker), sibling) : tracker;
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
