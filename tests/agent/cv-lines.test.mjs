import assert from 'node:assert/strict';
import test from 'node:test';
import { withFuller } from '../../agent/cv.mjs';
import { fuller, otherWays, printed, swapLine, worthMore } from '../../agent/cv-lines.mjs';
import { loose } from '../../web/src/lib/cv-page/edits.mjs';

const EARLY = 'Cut **invoice checks** from 9 days to 2 with a matching service in Go';
const page = { experience: [{ job: 'Engineer, Kitebird', bullets: [EARLY, 'Other'] }], projects: [{ name: 'Tern', description: 'A tide map', bullets: ['Read 41 harbours'] }], asks: [{ need: 'Go', line: EARLY }], left_out: [] };

test('a line that leaves half a row white is found by its printed row, bold words or not', () => {
  const rows = [{ text: 'Cut invoice checks from 9 days to 2 with a matching service in Go', rows: 2, last: 0.3 }, { text: 'Other', rows: 1, last: 0.7 }];
  assert.deepEqual([loose(printed(rows, EARLY)), loose(printed(rows, 'Other')), loose(printed(rows, 'Not printed'))], [true, false, false]);
  const rowOf = (line) => printed(rows, line);
  assert.deepEqual([worthMore([EARLY, 'Other'], rowOf, false), worthMore([EARLY, 'Other'], rowOf, true)], [[EARLY], [EARLY, 'Other']], 'on a page with room a short line may say more');
  assert.match(fuller('x'.repeat(156), { rows: 2, last: 0.2 }, false), /^It has 156 characters and ends early in its second row\. The page is full, so make it 91 to 123 characters, or 214 to 244 when/);
  assert.match(fuller('x'.repeat(104), { rows: 1, last: 0.8 }, true), /^It has 104 characters\. The page has room, so make it 214 to 244 characters.*give no version\.$/);
});

test('each version comes back to the line whose number it has, and a line nobody could better has none', async () => {
  const ask = async () => ({ lines: [{ n: 3, versions: [' Third ', 'c'] }, { n: 1, versions: ['One'] }] });
  assert.deepEqual(await otherWays(['a', 'b', 'c'].map((line) => ({ line, want: '' })), { page, post: '', known: '', rules: '', ask }), [['One'], [], ['Third']]);
});

test('a line changes in the job, the project and beside the need it proves', () => {
  assert.deepEqual(swapLine(page, EARLY, 'New'), { ...page, experience: [{ job: 'Engineer, Kitebird', bullets: ['New', 'Other'] }], asks: [{ need: 'Go', line: 'New' }] });
  assert.equal(swapLine(page, 'A tide map', 'A map').projects[0].description, 'A map');
  assert.deepEqual(swapLine(page, 'Read 41 harbours', 'Read them').projects[0].bullets, ['Read them']);
});

test('a fuller line stays only when the page is still true, brings no new doubt and has less white', async () => {
  const last = { [EARLY]: 0.3, Full: 0.9, Doubt: 0.9, White: 0.2, Lie: 0.9, Other: 0.3, Better: 0.8 };
  const judge = async (data) => {
    const lines = data.experience[0].bullets;
    return { data, wrong: lines.includes('Lie') ? 'a lie' : null, fresh: lines.includes('Doubt') ? ['Doubt'] : [], unsure: [], polish: null, rows: lines.map((text) => ({ text: text.replaceAll('**', ''), rows: 2, last: last[text] })) };
  };
  const start = await judge(page);
  const kept = async (...ways) => (await withFuller(start, ways, judge, new Set())).data.experience[0].bullets;
  assert.deepEqual(await kept({ line: EARLY, ways: ['Lie', 'Doubt', 'White', 'Full'] }), ['Full', 'Other']);
  assert.deepEqual(await kept({ line: EARLY, ways: ['Lie'] }, { line: 'Other', ways: ['Better'] }), [EARLY, 'Better'], 'one that is refused does not cost the other');
  assert.deepEqual(await kept({ line: EARLY, ways: ['Full'] }, { line: 'Other', ways: [] }), ['Full', 'Other']);
});
