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
 * Parse one YAML document. Empty and comment-only text gives null; malformed YAML still throws.
 *
 * @param {string | null | undefined} text
 * @param {import("js-yaml").LoadOptions} [options]
 * @returns {unknown}
 */
export function loadYaml(text, options) {
  return hasYamlContent(text) ? yaml.load(String(text), options) : null;
}
