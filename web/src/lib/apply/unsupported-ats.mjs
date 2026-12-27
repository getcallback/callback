import { pathToFileURL } from "node:url";
import { rootFile } from "../core/code-root.mjs";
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
