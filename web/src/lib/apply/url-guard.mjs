import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Keeps the Apply window off private addresses, with the check of engine/liveness-browser.mjs and no second list.
// That file is loaded at run time (turbopackIgnore): it lies outside turbopack.root, and moving the root brings the loop of next.config.mjs.

export const APPLY_URL_BLOCKED_MESSAGE = "This application URL is not allowed";

export class UnsafeApplyUrlError extends Error {
  /** @type {number} */
  status = 400;
  constructor() {
    super(APPLY_URL_BLOCKED_MESSAGE);
    this.name = "UnsafeApplyUrlError";
  }
}

/** @param {unknown} err */
export function isUnsafeApplyUrlError(err) {
  return err instanceof UnsafeApplyUrlError || (err instanceof Error && err.name === "UnsafeApplyUrlError");
}

/** @param {unknown} err */
export function isBlockedNavigation(err) {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /blockedbyclient|ERR_BLOCKED_BY_CLIENT/i.test(msg);
}

/** @type {Promise<{ rejectPrivateOrInvalid: (url: string) => { code: string, reason: string } | null, validateUrlSecurity: (url: string) => Promise<void> }> | null} */
let coreGuard = null;

function coreGuardHref() {
  const script = "engine/liveness-browser";
  const candidates = [];
  try {
    candidates.push(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".."));
  } catch {
    /* bundled: import.meta.url may not be the source file */
  }
  let cwd = process.cwd();
  for (let i = 0; i < 5; i++) {
    candidates.push(cwd);
    const parent = join(cwd, "..");
    if (parent === cwd) break;
    cwd = parent;
  }
  for (const root of candidates) {
    const file = join(/* turbopackIgnore: true */ root, `${script}.mjs`);
    if (existsSync(/* turbopackIgnore: true */ file)) return pathToFileURL(file).href;
  }
  throw new Error("could not load URL guard");
}

function loadCoreGuard() {
  if (!coreGuard) {
    // Without the marks in this import, `next build` fails (Cannot resolve <dynamic>).
    coreGuard = import(/* webpackIgnore: true */ /* turbopackIgnore: true */ coreGuardHref());
  }
  return coreGuard;
}

/**
 * Throws UnsafeApplyUrlError and never the reason of the guard, which names the blocked host or IP.
 *
 * @param {string} url
 */
export async function assertSafeApplyUrl(url) {
  const { rejectPrivateOrInvalid, validateUrlSecurity } = await loadCoreGuard();
  if (rejectPrivateOrInvalid(url)) throw new UnsafeApplyUrlError();
  try {
    await validateUrlSecurity(url);
  } catch (err) {
    // A name that does not resolve is a dead public host. Playwright fails on it later.
    if (err && typeof err === "object" && "livenessCode" in err && err.livenessCode === "dns_no_addresses") {
      return;
    }
    throw new UnsafeApplyUrlError();
  }
}

/**
 * `rejectPrivateOrInvalid` allows only http(s), and a WebSocket has the same host under another scheme.
 *
 * @param {string} url
 */
function httpUrlForGuard(url) {
  if (/^wss:/i.test(url)) return url.replace(/^wss:/i, "https:");
  if (/^ws:/i.test(url)) return url.replace(/^ws:/i, "http:");
  return url;
}

/**
 * Checks every request and WebSocket of the window. It does not see redirects, because Playwright calls a route handler only
 * for the first URL: those are for the egress filter that session.ts starts the browser with (engine/lib/egress-proxy.mjs).
 *
 * WebSocket handshakes do not pass `context.route()`. An allowed socket keeps Playwright's own forwarding, which an
 * `onMessage` handler would turn off.
 *
 * @param {{
 *   route: (pattern: string, handler: (route: { request: () => { url: () => string }, abort: (code?: string) => unknown, continue: () => unknown }) => unknown) => Promise<unknown>,
 *   routeWebSocket: (pattern: RegExp, handler: (ws: { url: () => string, close: (opts?: { code?: number, reason?: string }) => unknown, connectToServer: () => unknown }) => unknown) => Promise<unknown>,
 * }} context
 */
export async function installApplyEgressGuard(context) {
  const { rejectPrivateOrInvalid, validateUrlSecurity } = await loadCoreGuard();
  const allowed = async (url) => {
    const httpUrl = httpUrlForGuard(url);
    if (rejectPrivateOrInvalid(httpUrl)) return false;
    try {
      await validateUrlSecurity(httpUrl);
      return true;
    } catch {
      return false;
    }
  };
  await context.route("**/*", async (route) => {
    const requestUrl = route.request().url();
    if (!(await allowed(requestUrl))) return route.abort("blockedbyclient");
    return route.continue();
  });
  await context.routeWebSocket(/.*/, async (ws) => {
    if (!(await allowed(ws.url()))) {
      await ws.close({ code: 1008, reason: "blocked" });
      return;
    }
    ws.connectToServer();
  });
}
