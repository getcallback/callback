import fs from "node:fs";
import path from "node:path";

import { loadYaml } from "./core/yaml-document.mjs";

/** portals.yml is there and cannot be used, or it cannot be read at all. */
export class PortalsConfigError extends Error {}

/**
 * Absolute portals.yml path: CALLBACK_PORTALS when set, else <root>/portals.yml.
 * Plain .mjs so the .mjs readers share it with callback.ts.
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
 * Read portals.yml.
 *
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
    throw new PortalsConfigError("portals.yml contains invalid YAML", { cause: error });
  }
  if (!isMapping(doc)) throw new PortalsConfigError("portals.yml must contain a YAML mapping");
  return { doc, source };
}

/**
 * @typedef {{ name: string, enabled: boolean, host: string }} WatchedCompany
 */

/**
 * The companies in tracked_companies, scanned ones first, so the Portals page
 * can list them before any health check runs.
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

