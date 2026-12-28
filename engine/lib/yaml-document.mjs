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
 * js-yaml quotes the lines around a mistake, and carries the whole file along. In a profile those are the name, the
 * contact details and the pay, and the error goes into a log. What is wrong stays, with its line and column. A screen
 * that shows them the place asks for String(err), which has the lines.
 *
 * @param {any} err
 */
function withoutTheirLines(err) {
  if (!err?.mark) return err;
  const [first] = err.message.split('\n');
  err.stack = err.stack.replace(err.message, () => first);
  err.message = first;
  Object.defineProperty(err, 'mark', { enumerable: false });
  return err;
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
  if (!hasYamlContent(source)) return null;
  try {
    return yaml.load(source, options);
  } catch (err) {
    throw withoutTheirLines(err);
  }
}
