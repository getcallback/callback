// Playwright's chromium for pages from the internet. All its traffic goes through egress-proxy.mjs, which
// checks every connection; page.route() alone never sees where a redirect goes. generate-pdf.mjs prints
// local files and uses the plain one. Without Playwright this import fails in the same way.

import { chromium as playwrightChromium } from 'playwright';
import { egressLaunchOptions } from './egress-proxy.mjs';

const GUARDED = {
  launch: (target) => async (options) => target.launch(await egressLaunchOptions(options)),
  launchPersistentContext: (target) => async (userDataDir, options) =>
    target.launchPersistentContext(userDataDir, await egressLaunchOptions(options)),
};

export const chromium = new Proxy(playwrightChromium, {
  get(target, prop) {
    if (Object.prototype.hasOwnProperty.call(GUARDED, prop)) return GUARDED[prop](target);
    const value = Reflect.get(target, prop, target);
    return typeof value === 'function' ? value.bind(target) : value;
  },
});
