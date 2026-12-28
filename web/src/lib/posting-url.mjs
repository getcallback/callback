/** Reads the Report cell of a tracker row, by the same rules as tracker-parse.mjs. */

/**
 * A backslash escapes `\`, `(`, `)`, `<`, `>` and a space. Before anything else it stays.
 * @param {string} text
 * @returns {string}
 */
function unescapeDestination(text) {
  return text.replace(/\\([\\()<> ])/g, "$1");
}

/**
 * As `markdownLinkDestination` in tracker-parse.mjs: balanced parentheses stay in the URL, a space outside them ends it, and
 * one in angle brackets runs to the closing `>`.
 * @param {string} raw
 * @returns {string|null}
 */
function linkDestination(raw) {
  const value = String(raw).trimStart();
  if (value.startsWith("<")) {
    for (let i = 1; i < value.length; i++) {
      if (value[i] === "\\") i++;
      else if (value[i] === ">") return unescapeDestination(value.slice(1, i));
    }
    return null;
  }

  let depth = 0;
  let end = value.length;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "\\") {
      i++;
      continue;
    }
    if (value[i] === "(") depth++;
    else if (value[i] === ")" && depth > 0) depth--;
    else if (/\s/.test(value[i]) && depth === 0) {
      end = i;
      break;
    }
  }
  const destination = value.slice(0, end).trim();
  return destination ? unescapeDestination(destination) : null;
}

/**
 * Every link in a cell, with its place in `value` (`end` exclusive), as `scanMarkdownLinks` in tracker-parse.mjs finds them.
 * @param {string} value
 * @returns {{target: string, start: number, end: number}[]}
 */
function markdownLinks(value) {
  const links = [];
  let cursor = 0;
  while (cursor < value.length) {
    const labelStart = value.indexOf("[", cursor);
    if (labelStart === -1) break;

    let labelEnd = -1;
    for (let i = labelStart + 1; i < value.length; i++) {
      if (value[i] === "\\") i++;
      else if (value[i] === "]") {
        labelEnd = i;
        break;
      }
    }
    if (labelEnd === -1 || value[labelEnd + 1] !== "(") {
      cursor = labelStart + 1;
      continue;
    }

    let depth = 1;
    let linkEnd = -1;
    for (let i = labelEnd + 2; i < value.length; i++) {
      if (value[i] === "\\") i++;
      else if (value[i] === "(") depth++;
      else if (value[i] === ")" && --depth === 0) {
        linkEnd = i;
        break;
      }
    }
    if (linkEnd === -1) {
      cursor = labelStart + 1;
      continue;
    }

    const target = linkDestination(value.slice(labelEnd + 2, linkEnd));
    if (target != null) links.push({ target, start: labelStart, end: linkEnd + 1 });
    cursor = linkEnd + 1;
  }
  return links;
}

/**
 * The target of a cell that is one link and nothing else, else null. As `soleMarkdownLink` in tracker-parse.mjs.
 * @param {string | null | undefined} cell
 * @returns {string|null}
 */
export function soleMarkdownLinkTarget(cell) {
  const value = String(cell ?? "").trim();
  const links = markdownLinks(value);
  if (links.length !== 1 || links[0].start !== 0 || links[0].end !== value.length) return null;
  return links[0].target;
}
