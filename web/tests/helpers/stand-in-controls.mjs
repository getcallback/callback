/** What Playwright gives for a list of controls, for a page that is none. `all`: `{ text, href, facts, click }` of each visible one. */
export function standInControls(all = []) {
  const elements = all.map(({ text = "", href = null }) => ({ innerText: text, getAttribute: (name) => (name === "href" ? href : null) }));
  const locator = {
    first: () => locator, or: () => locator, filter: () => locator,
    nth: (at) => standInControls([all[at]]),
    count: async () => all.length,
    isVisible: async () => all.length > 0,
    waitFor: async () => { if (!all.length) throw new Error("nothing to see"); },
    getAttribute: async (name) => elements[0]?.getAttribute(name) ?? null,
    innerText: async () => elements[0]?.innerText ?? "",
    evaluate: async () => all[0]?.facts,
    evaluateAll: async (read) => read(elements),
    click: async () => { await all[0]?.click?.(); },
  };
  return locator;
}
