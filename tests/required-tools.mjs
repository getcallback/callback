// tests/required-tools.mjs: tools a plain checkout may lack, such as Chromium. Suites skip or warn without
// them, unless the variable below is "1": then their absence fails. Kept apart from tests/helpers.mjs,
// which sets up the pass/fail sandbox as it loads.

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
