/** @typedef {import("./types").Cv} Cv */

/**
 * The edits this browser kept: the ones for the CV as it is saved now, and the ones made on an earlier version of it.
 * @param {{ version: string, cv?: Cv, older?: Cv[] } | null} kept @param {string} version @returns {{ cv: Cv | null, older: Cv[] }}
 */
export function openKept(kept, version) {
  const { cv = null, older = [] } = kept ?? {};
  return !cv || kept?.version === version ? { cv, older } : { cv: null, older: [cv, ...older] };
}
