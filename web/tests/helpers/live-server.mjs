// Whether to skip a *.browser.test.mjs suite, which needs the address of a running server in an env var.
// tests/browser-suites.mjs starts one and sets CALLBACK_REQUIRE_WEB_SERVER=1. A var that is missing then is a wrong name, so it
// fails: a skip would turn the run green without running the suite.

export const REQUIRE_WEB_SERVER_ENV = "CALLBACK_REQUIRE_WEB_SERVER";

/**
 * @param {...string} names - The env vars the suite reads.
 * @returns {string|false} A skip reason, or false when every var is set.
 * @throws {Error} When a var is missing and the run requires a live server.
 */
export function liveServerSkip(...names) {
  const missing = names.filter((name) => !process.env[name]);
  if (missing.length === 0) return false;
  if (process.env[REQUIRE_WEB_SERVER_ENV] === "1") {
    throw new Error(`${missing.join(", ")} not set, and ${REQUIRE_WEB_SERVER_ENV}=1 makes a skipped browser suite a failure`);
  }
  return `needs a running web server: set ${missing.join(" and ")} (or run npm run test:browser)`;
}

export const WEBKIT = process.env.BROWSER_TEST_ENGINE === "webkit";

/** The browser of the screen tests: Chrome, or with BROWSER_TEST_ENGINE=webkit the engine of Safari and of our own window on a Mac (`npx playwright install webkit` gets it). */
export async function openBrowser() {
  const { chromium, webkit } = await import("playwright-core");
  return WEBKIT ? webkit.launch() : chromium.launch({ channel: "chrome", headless: true });
}
