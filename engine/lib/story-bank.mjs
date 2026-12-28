/**
 * What a story in interview-prep/story-bank.md is, for all who read it. The full form is in templates/story-bank.template.md:
 *
 *   ### [Theme] Title
 *   **Source:** Report #NNN — Company — Role
 *   **S (Situation):** …
 *   **A (Action):** …            ← required: a block without it is not a story
 *
 * A `### ` line in an HTML comment or a code fence is an example and no story. A story ends at the first table row or
 * `#`/`##` heading, so the numbers of a table do not become part of it.
 */

/** Field → its labels, the first match wins. The short ones stand in older files. */
export const STORY_FIELDS = Object.freeze({
  source:     Object.freeze(['Source']),
  situation:  Object.freeze(['S (Situation)', 'Situation']),
  task:       Object.freeze(['T (Task)', 'Task']),
  action:     Object.freeze(['A (Action)', 'Action']),
  result:     Object.freeze(['R (Result)', 'Result']),
  reflection: Object.freeze(['Reflection']),
  tags:       Object.freeze(['Best for questions about']),
});

const HEADING_RE = /^### (.*)$/;
const BLOCK_END_RE = /^#{1,2}\s/;
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
// CommonMark 0.31.2 §4.5: after backticks no other backtick on the line, and a fence closes only with the same character,
// at least as many times. Anything looser lets ``` close a ```` fence and hides the rest of the file.
const OPEN_FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const CLOSE_FENCE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/**
 * The lines without HTML comments and code fences. Line numbers stay the same.
 * @param {string} content
 * @returns {string[]} lines
 */
export function contentLines(content) {
  const noComments = String(content ?? '').replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ''));
  const lines = noComments.split(/\r?\n/);
  let fence = null; // the opening run, e.g. '````' — its character and length both matter
  for (let i = 0; i < lines.length; i++) {
    if (fence) {
      const close = lines[i].match(CLOSE_FENCE_RE);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
      lines[i] = '';
      continue;
    }
    const open = lines[i].match(OPEN_FENCE_RE);
    if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
      fence = open[1];
      lines[i] = '';
    }
  }
  // A fence that is never closed runs to the end, as in CommonMark.
  return lines;
}

/**
 * Split story-bank.md into its `### ` blocks, and the text below a table or a `##` heading, which belongs to no story.
 * That text comes back as `trailing` with the index of the story above it. Text before the first story is left out.
 *
 * @param {string} content
 * @returns {{
 *   blocks: Array<{theme: string, title: string, body: string, line: number, end: number}>,
 *   trailing: Array<{story: number, text: string}>
 * }} `line` is the heading and `end` the last line, both from 1.
 */
export function splitStoryBlocks(content) {
  const lines = contentLines(content);
  const blocks = [];
  const trailing = [];
  let current = null; // the block whose body is still open
  let segment = null; // the trailing run being collected

  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    const heading = text.match(HEADING_RE);

    if (heading) {
      const header = heading[1].trim();
      const themeMatch = header.match(/^\[([^\]]+)\]\s*(.+)/);
      current = {
        theme: themeMatch ? themeMatch[1].trim() : '',
        title: themeMatch ? themeMatch[2].trim() : header,
        bodyLines: [],
        line: i + 1,
        end: i + 1,
      };
      blocks.push(current);
      segment = null;
      continue;
    }

    if (TABLE_ROW_RE.test(text) || BLOCK_END_RE.test(text)) {
      current = null;
      segment = null;
      continue;
    }

    if (current) {
      current.bodyLines.push(text);
      current.end = i + 1;
    } else if (blocks.length && text.trim()) {
      if (!segment) {
        segment = { story: blocks.length - 1, lines: [] };
        trailing.push(segment);
      }
      segment.lines.push(text);
    }
  }

  return {
    blocks: blocks.map(({ bodyLines, ...b }) => ({ ...b, body: bodyLines.join('\n').trim() })),
    trailing: trailing.map(({ story, lines: segLines }) => ({ story, text: segLines.join('\n') })),
  };
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Where a field ends: the next label, whatever its name, or a line drawn between two stories. */
const FIELD_END_RE = /^[ \t]*(?:[-*+>][ \t]+)?\*\*[^*]+:\*\*|^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/;

/**
 * The first field with one of these labels that is not empty, or else the first empty one. It reaches to the next label.
 *
 * The label must start the line, after a list or quote mark at most: quoted inside another field it is not that field.
 * @param {string[]} lines - of one story
 * @param {readonly string[]} labels - plain text; escaped here
 * @returns {{at: number, end: number, label: string, text: string} | null} `label` as it stands there, with its mark
 */
export function findField(lines, labels) {
  let empty = null;
  for (const name of labels) {
    const re = new RegExp(`^[ \\t]*(?:[-*+>][ \\t]+)?\\*\\*${escapeRegExp(name)}:\\*\\*`);
    for (let at = 0; at < lines.length; at++) {
      const label = lines[at].match(re)?.[0];
      if (!label) continue;
      let end = at + 1;
      while (end < lines.length && !FIELD_END_RE.test(lines[end])) end++;
      while (end > at + 1 && !lines[end - 1].trim()) end--;
      const field = { at, end, label, text: [lines[at].slice(label.length), ...lines.slice(at + 1, end)].join('\n').trim() };
      if (field.text) return field;
      empty ??= field;
    }
  }
  return empty;
}

/** The text of a field, with all of its lines. '' when absent. */
export const getField = (body, labels) => findField(String(body ?? '').split(/\r?\n/), labels)?.text ?? '';

/**
 * A story has a title and an Action. Every reader uses this rule.
 * @param {{title: string, body: string}} block
 */
export function isValidStory(block) {
  return Boolean(block && block.title && getField(block.body, STORY_FIELDS.action));
}

/**
 * The stories of story-bank.md. `line` tells two stories with one title apart.
 * @param {string} content
 * @returns {Array<{title, theme, source, situation, task, action, result, reflection, tags, line}>}
 */
export function parseStories(content) {
  return splitStoryBlocks(content).blocks.filter(isValidStory).map((b) => {
    // These two are one line, so a note under the last of them is no part of it.
    const [source, tagsRaw] = [STORY_FIELDS.source, STORY_FIELDS.tags].map((labels) => getField(b.body, labels).split('\n', 1)[0].trim());
    return {
      title:      b.title,
      theme:      b.theme,
      source,
      situation:  getField(b.body, STORY_FIELDS.situation),
      task:       getField(b.body, STORY_FIELDS.task),
      action:     getField(b.body, STORY_FIELDS.action),
      result:     getField(b.body, STORY_FIELDS.result),
      reflection: getField(b.body, STORY_FIELDS.reflection),
      tags:       tagsRaw ? tagsRaw.split(/[,;]/).map((t) => t.trim().toLowerCase()).filter(Boolean) : [],
      line:       b.line,
    };
  });
}
