/**
 * yaml-document.mjs: the web's copy of engine/lib/yaml-document.mjs, because Turbopack refuses modules outside web/.
 *
 * js-yaml 5 throws on text that is empty or only comments. Such a profile.yml or portals.yml is an empty config and not
 * an error, so every YAML read under web/ goes through loadYaml(). tests/yaml-empty-document.test.mjs checks both.
 */
import * as yaml from "js-yaml";

/**
 * @param {string | null | undefined} text
 * @returns {boolean}
 */
function hasYamlContent(text) {
  return String(text ?? "").split(/\r\n?|\n/).some((line) => {
    const t = line.trim();
    return t !== "" && !t.startsWith("#");
  });
}

/**
 * js-yaml quotes the lines around a mistake, and carries the whole file along. In a profile those are the name, the
 * contact details and the pay, and the error goes into a log. What is wrong stays, with its line and column. A screen
 * that shows them the place asks for String(err), which has the lines.
 *
 * @param {any} err
 */
function withoutTheirLines(err) {
  if (!err?.mark) return err;
  const [first] = err.message.split("\n");
  err.stack = err.stack.replace(err.message, () => first);
  err.message = first;
  Object.defineProperty(err, "mark", { enumerable: false });
  return err;
}

/**
 * Parse one YAML document. Empty and comment-only text gives null; malformed YAML still throws.
 *
 * @param {string | null | undefined} text
 * @param {import("js-yaml").LoadOptions} [options]
 * @returns {unknown}
 */
export function loadYaml(text, options) {
  if (!hasYamlContent(text)) return null;
  try {
    return yaml.load(String(text), options);
  } catch (err) {
    throw withoutTheirLines(err);
  }
}
