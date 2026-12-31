// An update that a button started, as agent/update.mjs writes it down. It is read here too, because the app can load nothing of the agent any more once the update has begun.
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * `page`: where it says how far it is. `was`: where the app answered when they pressed. The rest is there once it has ended: `app` is where the app answers now, or null when it did not come back, and `leads` whether that version knows `wayBack`.
 * @typedef {{ pid: number, back: boolean, from: string, began: string, page: string, was: string, ended?: string, ok?: boolean, to?: string, said?: string | null, app?: string | null, leads?: boolean }} Run
 */

/** @param {string} codeRoot */
export const runFile = (codeRoot) => path.join(/* turbopackIgnore: true */ codeRoot, ".callback", "update.json");

/** @param {string} codeRoot @returns {Run | null} */
export function lastRun(codeRoot) {
  try { return JSON.parse(readFileSync(runFile(codeRoot), "utf8")); } catch { return null; } // no button was ever pressed
}

/** Where whoever opens a page during an update is sent, or null. The pages of an app that is being replaced lose the parts they are made of. One that started after the update began is what came of it. @param {string} codeRoot */
export function pageMeanwhile(codeRoot, startedAt = Date.now() - process.uptime() * 1000) {
  const run = lastRun(codeRoot);
  if (!run?.page || run.ended || Date.parse(run.began) < startedAt) return null;
  try { process.kill(run.pid, 0); } catch { return null; } // it was cut off
  return run.page;
}

/**
 * The way from that page back to the app. That page has another address, and the guard (origin-guard.mjs) lets no page of another address open one of ours. Only who pressed the button knows its name, so whoever
 * asks for that name here gets a page of ours, which holds nothing and goes on to `?to=`, or to Settings.
 * @param {string} codeRoot @param {string} pathname
 */
export function wayBack(codeRoot, pathname) {
  const page = pathname.startsWith("/update/") ? lastRun(codeRoot)?.page : null;
  return page && new URL(page).pathname === pathname
    ? `<!doctype html><title>Callback</title><script>const to = new URLSearchParams(location.search).get("to") ?? ""; location.replace(location.origin + (to[0] === "/" ? to : "/settings#update"));</script>` : null;
}
