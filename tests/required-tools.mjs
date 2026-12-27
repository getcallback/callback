// tests/required-tools.mjs — tools a suite can need that a plain checkout lacks.
//
// Some suites check something only a real Chromium can show, such as the text
// layer of a PDF. A contributor's machine may not have one, so those suites skip
// (node:test) or warn (pass/fail) when the tool is missing, and a green run then
// says nothing about them.
//
// With the variable below set to 1 the tool must be there, and its absence is a
// failure. A suite asks with toolRequired(tool) (node:test: in its `skip`
// condition) or toolUnavailable() from tests/helpers.mjs (pass/fail).
//
// Kept apart from tests/helpers.mjs on purpose: node:test suites import this,
// and helpers.mjs sets up the pass/fail suite sandbox as it loads.

/** Each tool, and the variable that turns its absence into a failure. */
export const REQUIRED_TOOL_ENV = Object.freeze({
  browser: 'CALLBACK_REQUIRE_BROWSER',
});

function envFor(tool) {
  // Object.hasOwn: a name such as "constructor" is not a tool.
  const name = Object.hasOwn(REQUIRED_TOOL_ENV, tool) ? REQUIRED_TOOL_ENV[tool] : null;
  if (!name) throw new Error(`unknown tool "${tool}" (known: ${Object.keys(REQUIRED_TOOL_ENV).join(', ')})`);
  return name;
}

/**
 * Whether this run must have `tool`: true when its variable is exactly "1".
 *
 * @param {'browser'} tool
 * @returns {boolean}
 */
export function toolRequired(tool) {
  return process.env[envFor(tool)] === '1';
}
