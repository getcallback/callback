// The results that back a person when they ask for more pay: only what the CV confirms,
// number and unit, because they say these words out loud.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmedResults } from '../engine/negotiation-roi.mjs';

const story = (action, more = '') => `### [Theme] A story\n**S (Situation):** It was slow.\n**T (Task):** Speed it up.\n**A (Action):** ${action}\n**R (Result):** It got faster.\n**Reflection:** N/A\n${more}\n`;
const HOURS = 'Cut the build from 8 hours to 2, every week.';

test('a result is given in the words of the story when the CV has the same numbers', () => {
  for (const [action, cv] of [
    [HOURS, '- Cut build time from 8h to 2h.'], [HOURS, 'Cut it from 8 hr to 2 hr.'], ['Cut the report from 3 hours to 20 minutes.', 'Cut the report from 3 hours to 20 minutes.'],
    ['Reduced failures by 40% with a checklist.', '- Fewer failures: 40%.'],
  ]) assert.deepEqual(confirmedResults(story(action), cv), [action], cv);
  assert.deepEqual(confirmedResults(story(`${HOURS} Then reduced failures by 40%.`), 'From 8 hours to 2 hours.\nFailures down 40%.'), [HOURS, 'Then reduced failures by 40%.']);
});

test('a number that only looks the same confirms nothing', () => {
  for (const cv of [
    '', 'The process took 18 hours and now takes 12 hours.', 'Cut annual compute from 1,208 hours to 1,102 hours.', 'Cut runtime from 8 hours to 2.5 hours.',
    'Built 8 high-availability services and 2 headless pipelines.', 'Managed 8 hospitals across 2 hubs.', 'Migrated v8h clusters to v2h nodes.',
    '- Gave 8 hours of on-call coverage each week.\n- Ran a 2 hours workshop.', 'Cut it from 8 hours to 2 minutes.',
  ]) assert.deepEqual(confirmedResults(story(HOURS), cv), [], cv);
  assert.deepEqual(confirmedResults(story('Reduced failures by 60%.'), 'Throughput up 160%, error rate down 0.60%.'), []);
});

test('a story that the person cannot confirm is left out, whatever the CV says', () => {
  const DENIED = '**Provenance:** user-cannot-confirm';
  const cv = 'Cut it from 8 hours to 2 hours.';
  // Below a table or a heading the marker still belongs to its story.
  for (const more of [DENIED, `- ${DENIED}`, DENIED.toUpperCase().replace('PROVENANCE', 'Provenance'), `## Notes\n${DENIED}`, `| a | b |\n${DENIED}`, `**Note:** I wrote **Provenance:** source: cv.md\n${DENIED}`]) assert.deepEqual(confirmedResults(story(HOURS, more), cv), [], more);
  for (const more of [`**Note:** I wrote ${DENIED}`, '**Provenance:** user-stated 2026-02-01', `### [Theme] Another story\n${DENIED}`]) assert.deepEqual(confirmedResults(story(HOURS, more), cv), [HOURS], more);
});
