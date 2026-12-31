import { pathToFileURL } from "node:url";
import { rootFile } from "../core/code-root.mjs";
import { matchHandoffHost, readHandoffHosts } from "./handoff-hosts.mjs";

// Server-only. engine/ats-vendor.mjs and engine/lib/refused.mjs are outside the web bundle root, so they are loaded at run time.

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
    const pending = Promise.all([load("engine/ats-vendor"), load("engine/lib/refused")]).then(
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
 * Workday, iCIMS and UKG, the sites whose rules keep software out (agent/sources.yml), and the person's own
 * apply.handoff_hosts in config/profile.yml.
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

/** Whether this is the address of a job board I know, and not only of any site. @param {string} url */
export async function isJobBoard(url) {
  const { atsVendorOf } = await loadRules();
  return !(atsVendorOf(url) ?? ".").includes("."); // a site it does not know keeps its host for a name
}
