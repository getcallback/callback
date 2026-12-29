/** @typedef {import("./types").Cv} Cv */

/**
 * The edits this browser kept: the newest ones for the CV as it is saved now, and all others, made on an earlier version of it or in another window.
 * @param {({ version: string, at?: number, cv?: Cv, older?: Cv[] } | null)[]} kept one for each window @param {string} version @param {(cv: Cv) => boolean} [isSaved] whether the CV says all of these already: they left the page while that save was on its way @returns {{ cv: Cv | null, older: Cv[] }}
 */
export function openKept(kept, version, isSaved = () => false) {
  const all = kept.flatMap((one) => one ?? []).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const cv = all.find((one) => one.cv && one.version === version)?.cv ?? null;
  // A window that was opened beside another one can have the same edits.
  const older = new Map(all.flatMap((one) => [...(one.cv ? [one.cv] : []), ...(one.older ?? [])]).map((one) => [JSON.stringify(one), one]));
  older.delete(JSON.stringify(cv));
  return { cv, older: [...older.values()].filter((one) => !isSaved(one)) };
}
