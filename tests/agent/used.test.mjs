import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolsFor, withUsed } from '../../agent/used.mjs';

const cv = '# CV -- Ira Sample\n\n## Projects\n\n- **Canteen app** -- Made with React and Node\n\n## Education\n\n- BSc, Example College (2022 - 2026)';

test('what their CV names already comes first, and a kind of work without tools asks nothing', () => {
  const { all, theirs } = toolsFor(['frontend', 'fullstack'], cv);
  assert.deepEqual(theirs, ['React', 'Node.js']);
  assert.deepEqual([all.slice(0, 2), all.slice(-2), all.length <= 16, new Set(all).size === all.length], [theirs, ['Git', 'AI coding tools'], true, true]);
  assert.deepEqual(toolsFor(['leading'], cv), { all: [], theirs: [] });
});

test('what they tick stands under Skills once, a limit of theirs stays, and a tick they take away goes out again', () => {
  const first = { picked: ['React', 'Git'], said: 'postman, and a bit of docker.' };
  const made = withUsed(cv, first);
  assert.equal(made, `${cv}\n\n## Skills\n\n- React, Git, Postman, a bit of docker`);
  assert.equal(withUsed(made, first), made);
  assert.equal(withUsed(made, { picked: ['Git'], said: '' }, first), `${cv}\n\n## Skills\n\n- Git`);
  assert.equal(withUsed(made, { skipped: true }, first), cv);
  assert.equal(withUsed('## Skills\n\n- **Web:** React\n\n## Education\n\n- BSc', { picked: ['React', 'C'] }), '## Skills\n\n- **Web:** React\n- C\n\n## Education\n\n- BSc');
});
