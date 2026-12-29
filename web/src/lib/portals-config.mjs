import fs from "node:fs";
import path from "node:path";

import { loadYaml } from "./core/yaml-document.mjs";

/** portals.yml is there and cannot be used, or it cannot be read at all. `line`: where the mistake was found, from 1, and `says`: what stands there. */
export class PortalsConfigError extends Error {
  /** @param {string} message @param {{ cause?: unknown, line?: number, says?: string }} [about] */
  constructor(message, { cause, line = 0, says = "" } = {}) {
    super(message, { cause });
    this.line = line;
    this.says = says;
  }
}

/** Where a mistake in the text of portals.yml was found. @param {any} error from loadYaml @param {string} source */
export function mistakeIn(error, source) {
  const lines = source.split(/\r\n?|\n/);
  let line = (error.mark?.line ?? -1) + 1;
  // A bracket that nobody closed is found at the end of the file, where there is nothing to read.
  while (line > 1 && /^ *$/.test(lines[line - 1] ?? "")) line--;
  return { line, says: lines[line - 1] ?? "" };
}

/** What is wrong, for the person whose file it is, so that they can mend it alone. @param {{ line: number, says: string }} mistake */
export function howToMend({ line, says }) {
  const tab = /^\s*\t/.test(says);
  const at = line ? ` I stop at line ${line}${says.trim() ? `, "${says.trim().slice(0, 60)}"` : ""}. ${tab ? "It begins with a tab, and only spaces may stand there." : "The mistake is there or a little above it."}` : "";
  return `I cannot read your search settings any more. They are in the file portals.yml in your Callback folder, and it was changed outside Callback.${at} Mend it there or undo that change, and they come back. I have left the file as it is.`;
}

/**
 * Absolute portals.yml path: CALLBACK_PORTALS when set, else <root>/portals.yml.
 *
 * @param {string} root Absolute data root (callbackRoot()).
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function portalsConfigPath(root, env = process.env) {
  const override = env.CALLBACK_PORTALS?.trim();
  return override ? path.resolve(override) : path.join(root, "portals.yml");
}

/** @param {unknown} value */
export function isMapping(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * @param {string} file
 * @returns {{ doc: Record<string, unknown>, source: string }}
 */
export function loadPortalsDocument(file) {
  let source;
  try {
    source = fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new PortalsConfigError("could not read portals.yml", { cause: error });
  }

  let doc;
  try {
    doc = loadYaml(source);
  } catch (error) {
    throw new PortalsConfigError("portals.yml contains invalid YAML", { cause: error, ...mistakeIn(error, source) });
  }
  if (!isMapping(doc)) throw new PortalsConfigError("portals.yml must contain a YAML mapping");
  return { doc, source };
}

/** @typedef {{ name: string, enabled: boolean, host: string }} WatchedCompany */

/**
 * The companies in tracked_companies, those that I scan first.
 *
 * @param {Record<string, unknown>} doc
 * @returns {WatchedCompany[]}
 */
export function watchedCompanies(doc) {
  const list = Array.isArray(doc.tracked_companies) ? doc.tracked_companies : [];
  const hostOf = (url) => {
    try {
      return new URL(String(url)).host;
    } catch {
      return "";
    }
  };
  return list
    .filter((c) => isMapping(c) && typeof c.name === "string" && c.name.trim())
    .map((c) => ({ name: c.name.trim(), enabled: c.enabled !== false, host: hostOf(c.careers_url ?? c.api) }))
    .sort((a, b) => Number(b.enabled) - Number(a.enabled));
}

