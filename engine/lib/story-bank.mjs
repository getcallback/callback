/**
 * engine/lib/story-bank.mjs — the one definition of what a story-bank.md story is.
 *
 * interview-prep/story-bank.md has two readers: agent/interview.mjs and
 * negotiation-roi.mjs. A contract the readers can disagree on is a
 * contract no writer can satisfy, so splitting, field lookup and
 * validity live here, and both go through them.
 *
 * The entry shape, shown in full in templates/story-bank.template.md:
 *
 *   ### [Theme] Title
 *   **Source:** Report #NNN — Company — Role
 *   **S (Situation):** …
 *   **A (Action):** …            ← required: a block without it is not a story
 *   …
 *
 * Two ways the previous split went wrong, each fixed here:
 *
 *   - A `### ` line inside an HTML comment or a code fence was read as a real
 *     story. The template removed earlier kept its example inside `<!-- -->`,
 *     so every install from that period carries one phantom story titled
 *     "Story Title". Comments and fences are blanked before splitting.
 *   - A block ran to the next `### `, so table rows appended after a
 *     story became part of that story's body, figures included. A block now
 *     ends at the first table row or `#`/`##` heading.
 *
 * Imports nothing, like engine/lib/placeholder-cell.mjs and engine/lib/ascii-fold.mjs.
 */

/**
 * Field → accepted labels, first match wins. The long form is what the
 * template teaches; the short form is what earlier entries used.
 */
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
// CommonMark 0.31.2 §4.5. Opening: ≤3 spaces of indentation, then 3+
// backticks or 3+ tildes (never mixed); after a backtick run the info string
// may not contain a backtick, or the line is inline code, not a fence.
// Closing: ≤3 spaces, the SAME character, a run AT LEAST as long as the
// opening one, then only spaces or tabs. Anything looser lets a ``` line
// inside a ```` fence close it early and hide the rest of the file.
const OPEN_FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const CLOSE_FENCE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/**
 * Blank out HTML comments and fenced code blocks, keeping every newline so
 * line numbers still point into the original file.
 * @param {string} content
 * @returns {string[]} lines
 */
function contentLines(content) {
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
  // An unclosed fence runs to the end of the document, as in CommonMark.
  return lines;
}

/**
 * Split story-bank.md into `### ` blocks and the text a story was cut off from.
 *
 * A story ends at a table row or a `#`/`##` heading, so a table's figures are
 * never credited to the story above it. But the lines AFTER that point, up to
 * the next `### `, are still in the file: a marker line below a `## Notes`
 * heading, or below a table. They come back as `trailing`, one
 * entry per run of text between headings or tables, tied to the story they
 * follow (`story` is its index in `blocks`). Text before the first story
 * belongs to no story and is not returned.
 *
 * @param {string} content
 * @returns {{
 *   blocks: Array<{theme: string, title: string, body: string, line: number}>,
 *   trailing: Array<{story: number, text: string}>
 * }} `line` is 1-based.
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

/**
 * Value of the first non-empty `**Label:** value` line for any of `labels`.
 *
 * The label must START the line, optionally after indentation and one list or
 * quote marker (`-`, `*`, `+`, `>`). Unanchored, a label quoted inside another
 * field's value counted as that field: a Situation reading "…had a line
 * reading **A (Action):** TBD…" passed isValidStory() with no Action of its
 * own, and this function decides validity for every reader.
 *
 * `[ \t]*`, not `\s*`: an empty `**Action:**` must not borrow the next line as
 * its value.
 * @param {string} body
 * @param {readonly string[]} labels - plain text; escaped here
 * @returns {string} '' when absent
 */
export function getField(body, labels) {
  const text = String(body ?? '');
  for (const label of labels) {
    const re = new RegExp(`^[ \\t]*(?:[-*+>][ \\t]+)?\\*\\*${escapeRegExp(label)}:\\*\\*[ \\t]*(.+)$`, 'gm');
    for (const hit of text.matchAll(re)) {
      if (hit[1].trim()) return hit[1].trim();
    }
  }
  return '';
}

/**
 * THE validity rule every reader shares: a title and an Action. A block that
 * fails it is not read.
 * @param {{title: string, body: string}} block
 */
export function isValidStory(block) {
  return Boolean(block && block.title && getField(block.body, STORY_FIELDS.action));
}

/**
 * Parse story-bank.md into STAR stories. Only blocks passing isValidStory().
 * @param {string} content
 * `line` (1-based, the heading's line) lets callers and the contract test
 * tell same-titled stories apart.
 * @returns {Array<{title, theme, source, situation, task, action, result, reflection, tags, line}>}
 */
export function parseStories(content) {
  return splitStoryBlocks(content).blocks.filter(isValidStory).map((b) => {
    const tagsRaw = getField(b.body, STORY_FIELDS.tags);
    return {
      title:      b.title,
      theme:      b.theme,
      source:     getField(b.body, STORY_FIELDS.source),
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
