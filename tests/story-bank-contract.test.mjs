// Guards one story-bank.md contract: the readers agree on what a story is, the template
// shows the format, and nothing is misattributed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { splitStoryBlocks, isValidStory, parseStories, getField, STORY_FIELDS } from '../engine/lib/story-bank.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = readFileSync(join(ROOT, 'templates', 'story-bank.template.md'), 'utf-8');

const LONG_LABELS = `### [Evals] Eval harness rebuild
**Source:** Report #012 — Acme — AI Engineer
**S (Situation):** Evals were manual
**T (Task):** Automate them
**A (Action):** Built a pytest eval harness
**R (Result):** Triage went from days to hours
**Reflection:** Version the golden set early
**Best for questions about:** testing, evals; quality`;

const SHORT_LABELS = `### Plain title, no theme
**Situation:** Legacy pipeline
**Action:** Ran weekly demos
**Result:** Migration approved`;

const NO_ACTION = `### [Gap] Story with no action
**S (Situation):** Something happened
**R (Result):** It went fine`;

const EMPTY_ACTION = `### [Gap] Empty action line
**A (Action):**
**R (Result):** It went fine`;

const HEADING_ONLY = `### [Stub] Heading with nothing under it`;

// A label quoted inside another field's value is not that field.
const QUOTED_ACTION = `### [Ops] Runbook cleanup
**S (Situation):** The runbook had a line reading **A (Action):** TBD that nobody filled in.
**R (Result):** Fewer pages.`;

const BLOCK_F_TABLE = `| # | JD Requirement | STAR+R Story | S | T | A | R | Reflection |
|---|-----------------|-----------------|---|---|---|---|------------|
| 1 | LLM evals | Eval harness rebuild | Manual evals | Automate | Built a harness | Faster triage | Version early |
| 2 | Stakeholders | Migration buy-in | Legacy | Sign-off | Ran demos for 200 employees | Approved | Demo sooner |`;

// An older template: its example, inside an HTML comment, parsed as a story.
const OLD_944_TEMPLATE = `# Story Bank — Master STAR+R Stories

## Stories

<!-- Stories will be added here as you evaluate offers -->
<!-- Format:
### [Theme] Story Title
**Source:** Report #NNN — Company — Role
**S (Situation):** ...
**T (Task):** ...
**A (Action):** ...
**R (Result):** ...
**Reflection:** What I learned / what I'd do differently
**Best for questions about:** [list of question types this story answers]
-->`;

const IN_FENCE = '```markdown\n' + LONG_LABELS + '\n```';

// CommonMark fences close only on the same character, at least as long, with nothing after.
const FENCE_UNBALANCED_INNER = '````markdown\nTo open a code block, type:\n```js\n````\n\n' + SHORT_LABELS;
const FENCE_HIDDEN_HEADING = '````\n```\n' + NO_ACTION.replace('### [Gap] Story with no action', '### [Fake] Inside the fence') + '\n**A (Action):** hidden\n```\n````\n\n' + SHORT_LABELS;
const FENCE_TRAILING_TEXT = '```\n``` is not a closing fence\n' + LONG_LABELS + '\n```\n\n' + SHORT_LABELS;
const FENCE_INDENTED_FOUR = '    ```\n' + SHORT_LABELS;
// A backtick in the info string makes it inline code.
const FENCE_INLINE_CODE = '```a`b```\n' + SHORT_LABELS;

const FIXTURES = {
  'long labels': LONG_LABELS,
  'short labels': SHORT_LABELS,
  'no Action': NO_ACTION,
  'empty Action': EMPTY_ACTION,
  'heading only': HEADING_ONLY,
  'Action label quoted inside another field': QUOTED_ACTION,
  'table rows only': `# Story Bank\n\n${BLOCK_F_TABLE}\n`,
  'block then table': `# Story Bank\n\n${LONG_LABELS}\n\n${BLOCK_F_TABLE}\n`,
  'valid, invalid, valid': [LONG_LABELS, NO_ACTION, SHORT_LABELS].join('\n\n'),
  'duplicate titles': [LONG_LABELS, LONG_LABELS].join('\n\n'),
  'CRLF line endings': LONG_LABELS.replace(/\n/g, '\r\n'),
  'example in HTML comment': `<!--\n${LONG_LABELS}\n-->`,
  'example in code fence': IN_FENCE,
  '4-backtick fence with an unbalanced ``` inside': FENCE_UNBALANCED_INNER,
  '### inside a 4-backtick fence': FENCE_HIDDEN_HEADING,
  'fence line with trailing text does not close': FENCE_TRAILING_TEXT,
  'backticks indented 4 spaces are not a fence': FENCE_INDENTED_FOUR,
  'inline code at line start is not a fence': FENCE_INLINE_CODE,
  'older template': OLD_944_TEMPLATE,
  'current template': TEMPLATE,
};

// Title and line, so two same-titled blocks are two stories.
const key = (b) => `${b.title}@${b.line}`;

function templateExample() {
  const m = TEMPLATE.match(/```markdown\n([\s\S]*?)\n```/);
  assert.ok(m, 'templates/story-bank.template.md has no ```markdown example');
  return m[1];
}

for (const [name, content] of Object.entries(FIXTURES)) {
  test(`readers agree on which stories exist: ${name}`, () => {
    const expected = splitStoryBlocks(content).blocks.filter(isValidStory).map(key);

    assert.deepEqual(parseStories(content).map(key), expected, 'parseStories ≠ isValidStory');

    for (const s of parseStories(content)) assert.ok(s.action, `"${s.title}" accepted with no Action`);
  });
}

test('a field label counts only at the start of a line', () => {
  assert.equal(parseStories(QUOTED_ACTION).length, 0, 'a quoted **A (Action):** made the story valid');

  const action = (line) => getField(line, STORY_FIELDS.action);
  for (const line of ['**A (Action):** x', '   **A (Action):** x', '- **A (Action):** x', '* **A (Action):** x',
    '+ **A (Action):** x', '> **A (Action):** x', '-\t**A (Action):** x', '**Action:** x']) {
    assert.equal(action(line), 'x', `rejected a real field line: ${JSON.stringify(line)}`);
  }
  for (const line of ['**S (Situation):** see **A (Action):** x', 'Note: **A (Action):** x', '-**A (Action):** x']) {
    assert.equal(action(line), '', `accepted a mid-line label: ${JSON.stringify(line)}`);
  }
  assert.equal(action('**A (Action):**\n**A (Action):** later'), 'later');
});

test('expected verdicts for the edge fixtures', () => {
  const count = (name) => parseStories(FIXTURES[name]).length;
  assert.equal(count('long labels'), 1);
  assert.equal(count('short labels'), 1);
  assert.equal(count('no Action'), 0);
  assert.equal(count('empty Action'), 0);
  assert.equal(count('heading only'), 0);
  assert.equal(count('table rows only'), 0);
  assert.equal(count('valid, invalid, valid'), 2);
  assert.equal(count('duplicate titles'), 2);
  assert.equal(count('CRLF line endings'), 1);
  assert.equal(count('example in HTML comment'), 0);
  assert.equal(count('example in code fence'), 0);
  assert.equal(count('older template'), 0, 'the example of the older template still parses as a phantom story');
});

test('a ``` line inside a ```` fence does not close it (CommonMark §4.5)', () => {
  const titles = (name) => parseStories(FIXTURES[name]).map((s) => s.title);
  assert.deepEqual(titles('4-backtick fence with an unbalanced ``` inside'), ['Plain title, no theme']);
  assert.deepEqual(titles('### inside a 4-backtick fence'), ['Plain title, no theme']);
  assert.deepEqual(titles('fence line with trailing text does not close'), ['Plain title, no theme']);
  assert.deepEqual(titles('backticks indented 4 spaces are not a fence'), ['Plain title, no theme']);
  assert.deepEqual(titles('inline code at line start is not a fence'), ['Plain title, no theme']);
});

test('the template contributes no stories', () => {
  assert.equal(splitStoryBlocks(TEMPLATE).blocks.length, 0);
});

test('the template example is exactly one valid story', () => {
  const example = templateExample();
  const [story, ...rest] = parseStories(example);
  assert.equal(rest.length, 0);
  assert.ok(story, 'template example does not parse as a story');

  assert.ok(!example.includes('Provenance'), 'the template must not teach a Provenance line');

  for (const [field, labels] of Object.entries(STORY_FIELDS)) {
    assert.ok(example.includes(`**${labels[0]}:**`), `template example lacks **${labels[0]}:** (${field})`);
    assert.notEqual(story[field].length, 0, `template example's ${field} is empty`);
  }
});

test('table rows are never absorbed into the block above', () => {
  const { blocks } = splitStoryBlocks(FIXTURES['block then table']);
  assert.equal(blocks.length, 1);
  assert.ok(!blocks[0].body.includes('Migration buy-in'), 'table rows leaked into the preceding block');
});

test('text below a table or a heading in a story is tied to that story', () => {
  for (const cut of ['## Notes', '| x | y |']) {
    assert.deepEqual(splitStoryBlocks(`### One\n### Two\n${cut}\nbelow\nthe cut`).trailing, [{ story: 1, text: 'below\nthe cut' }], cut);
  }
});

test('text before the first story belongs to no story and is not returned', () => {
  const { trailing } = splitStoryBlocks('# Story Bank\n\nAim for 5-10 stories, 100% honest.\n\n' + LONG_LABELS);
  assert.deepEqual(trailing, []);
});
