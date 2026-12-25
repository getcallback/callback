import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveCodeRoot, resolveRootScript } from "../core/code-root.mjs";
import { matchHandoffHost, readHandoffHosts } from "./handoff-hosts.mjs";

// Server-only. The host table stays in ats-vendor.mjs, and the sites that keep
// software out in agent/refused.mjs. A static import of either is outside the
// web bundle root, so this loads them at runtime.

/** @type {Promise<{ atsVendorOf: (url: unknown) => string | null, refusesSoftware: (url: string) => string | false }> | null} */
let rules = null;

const LABELS = {
  workday: "Workday",
  icims: "iCIMS",
  ultipro: "UKG",
};

/** An engine script (`engine/apply-scope`) by its name from the top folder, without `.mjs`. @param {string} name */
export function rootFile(name) {
  const explicit = (process.env.CALLBACK_CODE_ROOT || "").trim();
  if (explicit) return resolveRootScript(resolveCodeRoot(process.cwd(), process.env), name);
  // resolveCodeRoot assumes cwd is <checkout>/web. The node test runner's cwd
  // is the checkout, so that walk lands on the parent directory and the import
  // misses ats-vendor.mjs. Prefer a candidate that exists.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolveRootScript(resolveCodeRoot(process.cwd(), process.env), name),
    resolveRootScript(path.resolve(process.cwd()), name),
    resolveRootScript(path.resolve(here, "../../../.."), name),
  ];
  return candidates.find((file) => existsSync(file)) || candidates[0];
}

function loadRules() {
  if (!rules) {
    const load = (/** @type {string} */ name) => import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(rootFile(name)).href);
    const pending = Promise.all([load("engine/ats-vendor"), load("agent/refused")]).then(
      ([{ atsVendorOf }, { refusesSoftware }]) => ({ atsVendorOf, refusesSoftware }),
      (err) => {
        if (rules === pending) rules = null;
        throw err;
      },
    );
    rules = pending;
  }
  return rules;
}

/**
 * @param {string | { vendor?: string, label: string }} hit The refused hit, or just its label.
 * @param {boolean} [opened] True when a window was opened and then closed.
 */
export function unsupportedAtsMessage(hit, opened = false) {
  const label = typeof hit === "string" ? hit : hit.label;
  if (typeof hit === "object" && hit.vendor === "handoff") {
    const lead = `This posting is on ${label}, which you listed in apply.handoff_hosts (config/profile.yml) as a site you sign in to yourself. Callback does not drive it in the app`;
    return opened ? `${lead}. The window was closed.` : `${lead}, so no browser was opened.`;
  }
  if (typeof hit === "object" && hit.vendor === "refused") {
    const lead = `This posting is on ${label}, which does not let software read its pages or fill in its forms`;
    return opened ? `${lead}. The window was closed.` : `${lead}, so no browser was opened.`;
  }
  const lead = `This posting is on ${label}. Callback cannot fill Workday, iCIMS, or UKG forms in the app`;
  return opened ? `${lead}. The window was closed.` : `${lead}, so no browser was opened.`;
}

/**
 * Workday, iCIMS and UKG, the sites whose rules keep software out
 * (agent/sources.yml), and any host the user listed in config/profile.yml →
 * apply.handoff_hosts (handoff-hosts.mjs).
 *
 * @param {unknown} url
 * @param {{ handoffHosts?: string[] }} [opts] Hosts to use instead of the profile's (tests).
 * @returns {Promise<{ vendor: "workday" | "icims" | "ultipro" | "refused" | "handoff", label: string, postingUrl: string } | null>}
 */
export async function unsupportedInAppAts(url, opts = {}) {
  const { atsVendorOf, refusesSoftware } = await loadRules();
  const vendor = atsVendorOf(url);
  if (typeof vendor === "string" && Object.hasOwn(LABELS, vendor)) {
    return {
      vendor: /** @type {"workday" | "icims" | "ultipro"} */ (vendor),
      label: LABELS[vendor],
      postingUrl: new URL(String(url).trim()).href,
    };
  }
  const site = refusesSoftware(String(url).trim());
  if (site) return { vendor: "refused", label: site, postingUrl: new URL(String(url).trim()).href };
  const host = matchHandoffHost(url, opts.handoffHosts ?? readHandoffHosts());
  if (!host) return null;
  return { vendor: "handoff", label: host, postingUrl: new URL(String(url).trim()).href };
}
