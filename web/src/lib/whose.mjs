// whose.mjs — whose Callback answers at an address. Another program, or another copy of
// Callback, can have taken the port. So the app says which folder it runs from (src/proxy.ts),
// and setup.mjs, desktop/open.mjs and desktop/Callback.swift accept no other answer.
//
// It says a mark and not the path, because the path has the person's name in it.

import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";

export const FOLDER_HEADER = "x-callback-folder";

/** The same for one folder however its path is written: through a link, or with other capitals where the disk does not mind. */
export function markOf(folder) {
  let real = folder;
  try {
    real = realpathSync.native(folder);
  } catch {
    // Some drives on Windows cannot tell. Both sides then use the path as it is.
  }
  return createHash("sha256").update(real).digest("hex").slice(0, 16);
}

/** "ours" when it is Callback from this folder, "other" when somebody else answers, null when nobody does, or not yet. */
export async function whoAnswers(address, folder) {
  try {
    const { status, headers } = await fetch(address, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(30_000) });
    if (status >= 500) return null;
    return headers.get(FOLDER_HEADER) === markOf(folder) ? "ours" : "other";
  } catch {
    return null;
  }
}
