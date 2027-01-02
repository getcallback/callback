// Every text colour in globals.css reaches WCAG AA (4.5:1) on every surface it is used on, in light and dark.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../../src/app/globals.css", import.meta.url), "utf8");
const tokens = (selector) => Object.fromEntries([...css.match(new RegExp(`^\\s*${selector} \\{([^}]*)\\}`, "m"))[1].matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map(([, name, hex]) => [name, hex]));

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const READ_ON = {
  ink: ["canvas", "page", "soft", "raised", "wash"], quiet: ["canvas", "page", "soft", "raised", "wash"], accent: ["canvas", "page", "soft", "raised", "wash"],
  careful: ["canvas", "page", "soft", "raised"], problem: ["canvas", "page", "soft", "raised"], "action-ink": ["action", "action-hover"],
  "code-word": ["page", "soft"], "code-value": ["page", "soft"],
};

test("the contrast sum matches known ratios", () => {
  assert.equal(contrast("#000000", "#ffffff").toFixed(2), "21.00");
  assert.equal(contrast("#767676", "#ffffff").toFixed(2), "4.54");
});

for (const [theme, selector] of [["light", ":root"], ["dark", "\\.dark"]]) {
  test(`text is readable on every surface in ${theme}`, () => {
    const color = tokens(selector);
    const low = Object.entries(READ_ON).flatMap(([text, surfaces]) => surfaces.map((surface) => [text, surface, contrast(color[text], color[surface])])).filter(([, , ratio]) => ratio < 4.5);
    assert.deepEqual(low, []);
    assert.ok(contrast(color.edge, color.page) >= 3, "a field's edge has to be visible");
  });
}

test("with more contrast asked for, quiet words reach 7:1 on every ground, in light and dark", () => {
  const more = css.slice(css.indexOf("@media (prefers-contrast: more)"));
  const asked = (selector) => Object.fromEntries([...more.match(new RegExp(`^\\s*${selector} \\{([^}]*)\\}`, "m"))[1].matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map(([, name, hex]) => [name, hex]));
  for (const selector of [":root", "\\.dark"]) {
    const color = { ...tokens(selector), ...asked(selector) };
    assert.deepEqual(["quiet", "ink"].flatMap((text) => READ_ON.quiet.map((ground) => [selector, text, ground, contrast(color[text], color[ground])])).filter(([, , , ratio]) => ratio < 7), []);
    assert.ok(contrast(color.edge, color.page) >= 4.5);
  }
});
