import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { accentOn, contrast } from "../../src/lib/accent.mjs";

/** What macOS 26 gives for a chosen row, for each colour one can choose in System Settings, in light and in dark. */
const MAC = {
  graphite: ["#808080", "#696969"], red: ["#c4262b", "#d13539"], orange: ["#d96b0a", "#c96003"], yellow: ["#e1ac15", "#d19e00"],
  green: ["#4da033", "#43932a"], blue: ["#0064e1", "#0059d1"], purple: ["#7d2a7e", "#803482"], pink: ["#d93b86", "#c93379"],
};
const css = readFileSync(new URL("../../src/app/globals.css", import.meta.url), "utf8");
const ground = (selector, name) => css.match(new RegExp(`^\\s*${selector} \\{[^}]*--${name}: (#[0-9a-f]{6})`, "m"))[1];

test("with every colour of a Mac the chosen row can be read, and what the keyboard is on can be seen", () => {
  for (const [name, looks] of Object.entries(MAC)) for (const [at, color] of looks.entries()) {
    const { chosen, ink, focus } = accentOn(color, at === 1);
    assert.ok(contrast(chosen, ink) >= 4.5, `${name}: ${contrast(chosen, ink)}`);
    for (const on of ["canvas", "page", "soft", "raised"]) assert.ok(contrast(focus, ground(at ? "\\.dark" : ":root", on)) >= 3, `${name}: the ring on ${on}`);
  }
});

test("a colour that can be read already stays as it is", () => {
  assert.deepEqual(accentOn("#0064e1", false), { chosen: "#0064e1", ink: "#ffffff", focus: "#0064e1" });
});
