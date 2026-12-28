/**
 * handoff-hosts.mjs: application sites the user signs in to themselves.
 *
 * Some forms sit behind the candidate's own login (every *.gupy.io tenant, LinkedIn Easy Apply). The Apply browser never
 * carries the user's session (apply-scope.mjs), and Google refuses sign-in from an automated browser, so there it would
 * always end at a login wall. The user lists such hosts in config/profile.yml:
 *
 *   apply:
 *     handoff_hosts: ["gupy.io", "linkedin.com", "apply.workable.com"]
 *
 * Apply then opens no browser and offers the link, the CV and the answers. A host matches itself and any subdomain.
 */
import fs from "node:fs";
import { loadYaml } from "../core/yaml-document.mjs";
import { resolveCodeRoot } from "../core/code-root.mjs";
import { resolveDataRoot } from "../core/data-root.mjs";
import { getProfilePath } from "../core/profile-path.mjs";

const MAX_HOSTS = 200;

/**
 * @param {string | null} profileText Raw config/profile.yml.
 * @returns {string[]} Lower-cased hosts, without a scheme, a path, or a leading or trailing dot.
 * @throws {Error} When the profile is not valid YAML: a typo must not silently switch every handoff rule off.
 */
export function handoffHostsFrom(profileText) {
  const doc = loadYaml(profileText);
  const apply = doc && typeof doc === "object" ? /** @type {Record<string, unknown>} */ (doc).apply : null;
  const list = apply && typeof apply === "object" ? /** @type {Record<string, unknown>} */ (apply).handoff_hosts : null;
  if (!Array.isArray(list)) return [];
  const hosts = [];
  for (const entry of list.slice(0, MAX_HOSTS)) {
    if (typeof entry !== "string") continue;
    const host = entry
      .trim()
      .toLowerCase()
      .replace(/^[a-z]+:\/\//, "")
      .replace(/\/.*$/, "")
      .replace(/^\.+|\.+$/g, "");
    if (host && /^[a-z0-9.-]+$/.test(host) && host.includes(".")) hosts.push(host);
  }
  return hosts;
}

/**
 * @param {unknown} url
 * @param {string[]} hosts
 * @returns {string | null} The configured host the URL falls under, or null.
 */
export function matchHandoffHost(url, hosts) {
  if (!hosts.length) return null;
  let host;
  try {
    host = new URL(String(url).trim()).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return null;
  }
  return hosts.find((h) => host === h || host.endsWith(`.${h}`)) ?? null;
}

/**
 * The hosts from the user's profile. No profile, no hosts. A broken or unreadable one throws with its path, so a typo cannot
 * turn the handoff off without a word.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string[]}
 */
export function readHandoffHosts(env = process.env) {
  const root = resolveDataRoot(
    resolveCodeRoot(process.cwd(), env),
    (p) => {
      try {
        return fs.readFileSync(p, "utf8");
      } catch {
        return null;
      }
    },
    env,
  );
  const file = getProfilePath(root, { env });
  try {
    return handoffHostsFrom(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err)?.code === "ENOENT") return [];
    const message = err instanceof Error ? err.message : "could not read the profile";
    throw new Error(`${file}: ${message}`);
  }
}
