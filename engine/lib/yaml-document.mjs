import * as yaml from 'js-yaml';

/**
 * Is there more than empty lines and comments?
 *
 * @param {string} text
 * @returns {boolean}
 */
function hasYamlContent(text) {
  return String(text ?? '').split(/\r\n?|\n/).some((line) => {
    const t = line.trim();
    return t !== '' && !t.startsWith('#');
  });
}

/**
 * Reads one YAML document. An empty one gives null, because js-yaml 5 throws on it. Broken YAML still throws.
 *
 * @param {string} text
 * @param {import('js-yaml').LoadOptions} [options]
 * @returns {unknown}
 */
export function loadYaml(text, options) {
  // Notepad and PowerShell 5.1 put a byte-order mark first, and js-yaml 5.3.0 then fails on a comment in the first line.
  const source = String(text ?? '').replace(/^﻿/, '');
  return hasYamlContent(source) ? yaml.load(source, options) : null;
}
