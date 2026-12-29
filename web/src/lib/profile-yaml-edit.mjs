import { isDeepStrictEqual } from "node:util";
import * as yaml from "js-yaml";

import { loadYaml } from "./core/yaml-document.mjs";

// Writes to config/profile.yml that keep its comments. js-yaml never emits comments, so parse, merge and dump would lose
// all of them. The routes only set known keys one level under a section, so those lines are edited as text.

/** @typedef {string | number | boolean | string[]} ProfileValue */

const q = (/** @type {string} */ s) => JSON.stringify(s);

/** @param {Exclude<ProfileValue, string[]>} value */
function scalar(value) {
  return typeof value === "string" ? q(value) : String(value);
}

/** @param {string} line */
function indentOf(line) {
  return /^[ ]*/.exec(line)?.[0] ?? "";
}

/** @param {string} line */
function isBlankOrComment(line) {
  const trimmed = line.trim();
  return trimmed === "" || trimmed.startsWith("#");
}

/**
 * The trailing `# comment` of a `key: value` line, with its leading space. A `#` inside a quoted scalar is no comment.
 * A quote opens a scalar only where a scalar starts: at the start of the value, or in a flow list or mapping after
 * `[ { ,` or a mapping `:`. The quotes in a plain `O'Brien`, `John "Jack` or flow `[a:"b]` open nothing.
 * @param {string} value
 */
function trailingComment(value) {
  const flow = /^\s*[[{]/.test(value);
  let quote = "";
  let closedAt = -1;
  let scalarStart = true;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    const prev = i === 0 ? " " : value[i - 1];
    if (quote) {
      if (quote === '"' && c === "\\") i++;
      else if (c === quote && quote === "'" && value[i + 1] === "'") i++;
      else if (c === quote) [quote, closedAt] = ["", i];
    } else if (/\s/.test(c)) {
      continue;
    } else if ((c === '"' || c === "'") && scalarStart) {
      quote = c;
      scalarStart = false;
    } else if (c !== "#" || !/\s/.test(prev)) {
      const mappingColon = c === ":" && (closedAt === i - 1 || /^$|[\s,[\]{}]/.test(value[i + 1] ?? ""));
      scalarStart = flow && (/[[{,]/.test(c) || mappingColon);
    } else {
      let start = i;
      while (start > 0 && /\s/.test(value[start - 1])) start--;
      return value.slice(start);
    }
  }
  return "";
}

/** The line behind the last one of the section that starts here. @param {string[]} lines @param {number} start */
function endOf(lines, start) {
  let end = start + 1;
  while (end < lines.length && (isBlankOrComment(lines[end]) || /^\s/.test(lines[end]))) end++;
  // Comment lines at column 0 just before the next section belong to that one.
  while (end > start + 1 && (lines[end - 1].trim() === "" || /^#/.test(lines[end - 1]))) end--;
  return end;
}

/**
 * The lines of one top-level block mapping, `[start, end)`. -1 when the section is absent, null when its header is not
 * a plain `section:` line.
 * @param {string[]} lines
 * @param {string} section
 */
function findSection(lines, section) {
  const headers = lines.flatMap((line, i) => (line.startsWith(`${section}:`) ? [i] : []));
  if (headers.length === 0) return -1;
  if (headers.length > 1 || !/^\s*(#.*)?$/.test(lines[headers[0]].slice(section.length + 1))) return null;
  return { start: headers[0], end: endOf(lines, headers[0]) };
}

/**
 * Write one section anew, for a shape that setSection does not place. Its comments stand above its lines, and every other section stays as it is.
 * @param {string[]} lines @param {string} section @param {unknown} value
 */
function rewriteSection(lines, section, value) {
  const start = lines.findIndex((line) => line.startsWith(`${section}:`));
  if (start === -1) return;
  const end = endOf(lines, start);
  const comments = lines.slice(start, end).map((line) => (line.trim().startsWith("#") ? line : trailingComment(line.replace(/^[^\s"'#:]+:(?=\s|$)/, ""))).trim()).filter(Boolean);
  lines.splice(start, end - start, ...comments, ...yaml.dump({ [section]: value }, { lineWidth: 100, noRefs: true }).trimEnd().split("\n"));
}

/**
 * The block-list items under the key at `at`. The comments between and behind them have no new item to stay on, so they
 * come back as comment lines, to keep ahead of the new items.
 * @param {string[]} lines
 * @param {number} at
 * @param {number} end
 * @param {string} indent the key's own indent
 */
function listItems(lines, at, end, indent) {
  let last = at;
  let dash = -1;
  for (let i = at + 1; i < end; i++) {
    if (isBlankOrComment(lines[i])) continue;
    const width = indentOf(lines[i]).length;
    if (/^\s*- /.test(lines[i]) && width >= indent.length) {
      last = i;
      if (dash === -1) dash = width;
    } else if (dash !== -1 && width > dash) {
      // The rest of an item that is a mapping: `- name: x` then `  level: y`.
      last = i;
    } else break;
  }
  const firstItem = lines.slice(at + 1, last + 1).find((line) => /^\s*- /.test(line));
  const itemIndent = firstItem ? indentOf(firstItem) : `${indent}  `;
  const kept = lines.slice(at + 1, last + 1).flatMap((line) => {
    if (line.trim().startsWith("#")) return [line];
    // Take off the list marker and any key first: with it, `name: "Role #1"` would read as holding a comment.
    const value = line.replace(/^\s*(?:-\s+)?/, "").replace(/^[^\s"'#:]+:(?=\s|$)/, "");
    const comment = trailingComment(value).trim();
    return comment ? [`${itemIndent}${comment}`] : [];
  });
  return { last, kept, itemIndent };
}

/**
 * The last line of the value that starts on the line of its key: a folded or quoted text, or a list in brackets, can go on below it.
 * @param {string[]} lines
 * @param {number} at
 * @param {number} end
 * @param {string} indent the key's own indent
 */
function lastOfValue(lines, at, end, indent) {
  const value = lines[at].slice(lines[at].indexOf(":") + 1).trim();
  let last = at;
  if (value === "" || value.startsWith("#")) return last; // a mapping, or nothing yet
  for (let i = at + 1; i < end; i++) {
    if (lines[i].trim() === "") continue;
    // A # line belongs to a block text, and is a comment behind any other value.
    if (indentOf(lines[i]).length <= indent.length || (!/^[|>]/.test(value) && isBlankOrComment(lines[i]))) break;
    last = i;
  }
  return last;
}

/**
 * @param {string[]} lines
 * @param {string} section
 * @param {Record<string, ProfileValue>} values
 * @returns {boolean} false when the section has a shape this edit does not place
 */
function setSection(lines, section, values) {
  const found = findSection(lines, section);
  if (found === null) return false;
  if (found === -1) {
    if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    if (lines.length > 0 && lines[lines.length - 1].trim() !== "") lines.push("");
    lines.push(`${section}:`, "");
    return setSection(lines, section, values);
  }

  const { start } = found;
  let { end } = found;
  const firstChild = lines.slice(start + 1, end).find((line) => !isBlankOrComment(line));
  const indent = firstChild ? indentOf(firstChild) : "  ";
  for (const [key, value] of Object.entries(values)) {
    let at = -1;
    for (let i = start + 1; i < end && at === -1; i++) {
      if (lines[i].startsWith(`${indent}${key}:`)) at = i;
    }
    let block;
    if (Array.isArray(value)) {
      const items = value.map((item) => q(item));
      if (at === -1) {
        block = items.length ? [`${indent}${key}:`, ...items.map((item) => `${indent}  - ${item}`)] : [`${indent}${key}: []`];
      } else {
        const rest = lines[at].slice(indent.length + key.length + 1);
        const comment = trailingComment(rest);
        if (rest.slice(0, rest.length - comment.length).trim() === "") {
          const { last, kept, itemIndent } = listItems(lines, at, end, indent);
          const next = items.length
            ? [`${indent}${key}:${comment}`, ...kept, ...items.map((item) => `${itemIndent}- ${item}`)]
            : [`${indent}${key}: []${comment}`, ...kept];
          lines.splice(at, last - at + 1, ...next);
          end += next.length - (last - at + 1);
          continue;
        }
        const more = lastOfValue(lines, at, end, indent) - at;
        lines.splice(at, more + 1, `${indent}${key}: [${items.join(", ")}]${comment}`);
        end -= more;
        continue;
      }
    } else if (at !== -1) {
      const more = lastOfValue(lines, at, end, indent) - at;
      lines.splice(at, more + 1, `${indent}${key}: ${scalar(value)}${trailingComment(lines[at].slice(indent.length + key.length + 1))}`);
      end -= more;
      continue;
    } else {
      block = [`${indent}${key}: ${scalar(value)}`];
    }
    // A new key goes after the section's last indented line.
    let insert = start + 1;
    for (let i = start + 1; i < end; i++) if (/^\s+\S/.test(lines[i])) insert = i + 1;
    lines.splice(insert, 0, ...block);
    end += block.length;
  }
  return true;
}

/**
 * Set `section.key` values in profile.yml text, keeping every other line.
 *
 * The edited text must parse to exactly `expected`, what the route's own merge gave. When it does not, or a section has a
 * shape this edit does not place (a flow `section: { … }`, an anchor), only the changed sections are written anew. When
 * that does not give `expected` either (another section points at an anchor in this one), this returns null and the
 * caller writes `yaml.dump(expected)` instead.
 *
 * @param {string} source the profile text the route parsed
 * @param {Record<string, Record<string, ProfileValue>>} patch section → key → value
 * @param {unknown} expected
 * @returns {string | null}
 */
export function patchProfileText(source, patch, expected) {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const sections = Object.entries(patch);
  /** @param {(lines: string[]) => boolean} edit */
  const by = (edit) => {
    const lines = source.split(/\r?\n/);
    if (!edit(lines)) return null;
    if (lines[lines.length - 1] !== "") lines.push("");
    const text = lines.join(eol);
    try {
      return isDeepStrictEqual(loadYaml(text), expected) ? text : null;
    } catch {
      return null;
    }
  };
  return by((lines) => sections.every(([section, values]) => setSection(lines, section, values)))
    ?? by((lines) => { for (const [section] of sections) rewriteSection(lines, section, /** @type {Record<string, unknown>} */ (expected)[section]); return true; });
}

