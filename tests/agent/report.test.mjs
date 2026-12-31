import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { askClaude, awayIn, BEHIND, BUSY, ClaudeLimitError, MISSING, OLD, OUT, SIGNED_OUT } from '../../agent/claude.mjs';
import { NO_LINE, OFFLINE } from '../../agent/online.mjs';
import { placeIn, reportText } from '../../agent/report.mjs';
import { addWork, listWork, reasonFor, runQueue } from '../../agent/work.mjs';
import { loadYaml } from '../../engine/lib/yaml-document.mjs';
import { standIn } from './stand-in.mjs';

function scratch(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-report-'));
  mkdirSync(path.join(root, 'data', 'work'), { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const outside = { version: async () => '2.1.34 (Claude Code)\n', release: '6.8.0-45-generic' };
const CODE = fileURLToPath(new URL('../../', import.meta.url));
const errorsIn = (text) => text.split('\n').filter((line) => line.startsWith('- '));

test('nothing private gets into a report, wherever it stands in what the report is made from', async (t) => {
  const root = scratch(t);
  const PRIVATE = ['Mira Okonkwo', 'mira.okonkwo@example.com', path.join('/', 'Users', 'mira', 'callback', 'cv.md'), 'Lumen Labs', 'https://lumenlabs.example/roles/42', '₹48,00,000'];
  const all = PRIVATE.join(' ');
  const now = new Date().toISOString();
  // What an error says can look like a line of its stack, and name a file of theirs that lies in our folder, or one they put beside our code.
  const near = ['cv.md', 'output/mira-okonkwo/cv.html', 'engine/providers/lumen-labs.mjs', 'agent/../../mira/x.mjs', '.env'].flatMap((file) => [`    at read (${CODE}${file}:12:3)`, `    at async ${pathToFileURL(CODE)}${file}:12:3`]);
  const log = [`${now} cv--lumen-labs Error: ${all}`, ...near, `    at ${all}`, `  [cause]: '${all}'`, `${now} ${all} TypeError: ${all}`, `${now} lumen--labs Error: ${all}`, `${now} ${all}`, all, ''].join('\n');
  for (const file of ['work/worker.log', 'work/morning.log', 'first-meeting.log']) writeFileSync(path.join(root, 'data', file), log);
  const item = { kind: 'letter', subject: all, label: all, input: { note: all }, step: all, status: 'failed', error: all, addedAt: now, startedAt: now, endedAt: now, result: all, resets: all };
  const items = [item, { ...item, kind: all }, { ...item, endedAt: `${now} ${all}` }, { ...item, endedAt: all }, { ...item, status: 'waiting', error: `Your Claude plan is used up until ${all}.` }, { ...item, id: all, startedAt: all }];
  items.forEach((one, i) => writeFileSync(path.join(root, 'data', 'work', `letter--${i}.json`), JSON.stringify({ id: `letter--${i}`, ...one })));

  const text = await reportText(`${all} Chrome/143.0 ${all}`, root, { version: async () => `2.1.34 ${all}`, release: `6.8.0-${all}` });
  for (const word of [...PRIVATE, ...all.split(/[\s/@.,]+/).filter((part) => part.length > 3 && part !== 'callback')]) assert.ok(!text.toLowerCase().includes(word.toLowerCase()), `${word} is in:\n${text}`);
  assert.deepEqual(errorsIn(text).map((line) => line.split(/, (?:once|\d+ times)/)[0]).sort(), ['- First meeting: a mistake in the code', '- First meeting: other', '- Look for new jobs: a mistake in the code', '- Look for new jobs: other', '- Other work: other', '- Write the CV: other', '- Write the cover letter: other', '- Write the cover letter: the Claude plan is used up']);
  writeFileSync(path.join(root, 'data', 'work', 'app.log'), ['cv.md:12', 'engine/providers/lumen-labs.mjs:12', `${CODE}agent/kits.mjs:12`, 'mira:1'].map((place) => `${now} /jobs TypeError  ${place}\n`).join(''));
  assert.ok((await reportText(CHROME, root, outside)).includes('- The page /jobs: a mistake in the code, 4 times, the last on '));
  const bare = await reportText(all, root, { version: async () => all, release: all });
  assert.match(bare, /^Claude Code gave no version$/m);
  assert.match(bare, /^Browser: other$/m);
});

test('a report says the versions, the computer, the browser, and how often and when each error came', async (t) => {
  const root = scratch(t);
  const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const text = await reportText(CHROME, root, outside);
  assert.deepEqual(text.split('\n').slice(0, 3), [`Callback ${version}`, `Node ${process.versions.node}`, 'Claude Code 2.1.34']);
  assert.match(text, / 6\.8\.0\nBrowser: Chrome 143\n\nErrors in the last 30 days:\n- none$/);

  // As the queue leaves it: a failure is in the log and in the queue, and counts once. What waits is only in the queue.
  t.mock.method(console, 'error', () => {});
  addWork({ kind: 'cv', subject: '1', label: 'Lumen Labs' }, root);
  await runQueue(async () => { throw new Error('Claude took too long to answer. Try again.'); }, root, { idleMs: 1 });
  addWork({ kind: 'find', subject: 'all' }, root);
  await runQueue(async () => { throw awayIn(OUT); }, root, { idleMs: 1 });
  const cv = listWork(root).find(({ kind }) => kind === 'cv');
  const [old, yesterday] = [40, 1].map((days) => new Date(Date.now() - days * 86_400_000).toISOString());
  writeFileSync(path.join(root, 'data', 'work', 'worker.log'), [old, yesterday, cv.endedAt].map((at) => `${at} ${cv.id} Error: Claude took too long to answer. Try again.\n    at somewhere\n`).join(''));
  writeFileSync(path.join(root, 'data', 'work', 'letter--1.json'), JSON.stringify({ ...cv, id: 'letter--1', kind: 'letter', stopped: true }));
  const when = (at) => at.slice(0, 16).replace('T', ' ');
  assert.deepEqual(errorsIn(await reportText(CHROME, root, outside)).sort(), [
    `- Find new jobs: Claude is signed out, once on ${when(listWork(root).find(({ kind }) => kind === 'find').endedAt)} UTC`,
    `- Write the CV: Claude took too long, 2 times, the last on ${when(cv.endedAt)} UTC`,
  ]);
});

test('a page that failed is named by its route in the code, and by nothing that stood in its address', async (t) => {
  const root = scratch(t);
  const at = new Date().toISOString();
  writeFileSync(path.join(root, 'data', 'work', 'app.log.old'), `${at} /applications/[n] TypeError \n`); // it got too long
  writeFileSync(path.join(root, 'data', 'work', 'app.log'), `${at} /jobs/lumen labs?q=mira TypeError\n${at} /jobs Error ENOSPC\n`);
  assert.deepEqual(errorsIn(await reportText(CHROME, root, outside)).map((line) => line.split(', once')[0]).sort(), ['- The page /applications/[n]: a mistake in the code', '- The page /jobs: no room on the disk']);
});

test('an error that nobody foresaw says where in our code it was, and one with a kind of its own does not', async (t) => {
  const root = scratch(t);
  const now = new Date().toISOString();
  const [ours, inUrl] = [`${CODE}agent/kits.mjs`, `${pathToFileURL(CODE)}agent/work.mjs`];
  const stack = (first) => `    at Object.parse (node:internal/x:1:2)\n    at load (${CODE}node_modules/js-yaml/index.js:9:9)\n    at ${first}\n    at async main (${inUrl}:570:3)`;
  writeFileSync(path.join(root, 'data', 'work', 'worker.log'), [`${now} cv--1 TypeError: x is undefined\n${stack(`read (${ours}:12:3)`)}`, `${now} letter--1 Error: a new one\n${stack(`async ${inUrl}:34:5`)}`, `${now} plan--1 Error: ${BUSY}\n${stack(`read (${ours}:12:3)`)}`, `${now} test--1 Error: no stack\n`].join('\n'));
  writeFileSync(path.join(root, 'data', 'work', 'app.log'), `${now} /applications/[n] TypeError  web/src/app/page.tsx:7\n${now} /jobs Error ENOSPC agent/kits.mjs:12\n`);
  assert.deepEqual(errorsIn(await reportText(CHROME, root, outside)).map((line) => line.split(', once')[0]).sort(), [
    '- Plan the test: other', '- Plan your practice: Claude is busy', '- The page /applications/[n]: a mistake in the code at web/src/app/page.tsx:7', '- The page /jobs: no room on the disk', '- Write the CV: a mistake in the code at agent/kits.mjs:12', '- Write the cover letter: other at agent/work.mjs:34',
  ]);
  // A page runs from what the build made of it, with a map beside each file, in the shape that Next gives them.
  const chunk = 'web/.next/server/chunks/a.js';
  mkdirSync(path.dirname(path.join(root, chunk)), { recursive: true });
  const mapped = (source) => {
    writeFileSync(path.join(root, `${chunk}.map`), JSON.stringify({ version: 3, sources: [], sections: [{ offset: { line: 0, column: 0 }, map: { version: 3, names: [], sources: [source], mappings: 'AAEA' } }] }));
    return placeIn(`TypeError: x\n    at a.s (${root}/${chunk}:1:9)`, `${root}/`);
  };
  assert.deepEqual(['../../../src/app/applications/%5Bn%5D/apply/page.tsx', '../../../../cv.md', 'turbopack:///mira'].map(mapped), ['web/src/app/applications/[n]/apply/page.tsx:3', '', '']);
  assert.match(placeIn(new Error('x').stack), /^tests\/agent\/report\.test\.mjs:\d+$/, 'as Node writes a stack today');
});

test('a log that cannot be read does not stop the report', async (t) => {
  const root = scratch(t);
  mkdirSync(path.join(root, 'data', 'work', 'worker.log'));
  assert.deepEqual(errorsIn(await reportText(CHROME, root, outside)), ['- I could not read them']);
});

test('each error of mine has its kind, by the words I really say', async (t) => {
  const root = scratch(t);
  const kindOf = async (said) => {
    writeFileSync(path.join(root, 'data', 'work', 'worker.log'), `${new Date().toISOString()} cv--1 ${said}\n`);
    return errorsIn(await reportText('', root, outside))[0].match(/^- Write the CV: (.+), once/)[1];
  };
  const claude = standIn(t);
  const asked = async (does) => {
    claude.now(does, [{ said: 'x' }]);
    return askClaude({ task: 'first_answer', system: 's', prompt: 'p', schema: { type: 'object', properties: { said: { type: 'string' } } }, check: () => 'No.', retries: 0, log: false }).then(() => assert.fail(does), (err) => err);
  };
  const full = Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  const closed = Object.assign(new Error("EACCES: permission denied, open 'x'"), { code: 'EACCES' });
  for (const [said, kind] of [
    [OUT, 'Claude is signed out'], [SIGNED_OUT, 'Claude is signed out'], [BUSY, 'Claude is busy'], [MISSING, 'Claude Code is missing'], [OLD, 'Claude Code is too old'], [NO_LINE, 'no connection to Claude'], [OFFLINE, 'no connection to Claude'],
    [reasonFor(new ClaudeLimitError('resets 5pm')), 'the Claude plan is used up'], [await asked('limit'), 'the Claude plan is used up'], [await asked('refuses'), 'Claude refused'], [await asked('nothing'), 'Claude stopped early'],
    [await asked('answers'), 'the drafts failed my checks'], [full, 'no room on the disk'], [reasonFor(full), 'no room on the disk'], [closed, 'not allowed to write'], [reasonFor(closed), 'not allowed to write'],
    [new TypeError('x is undefined'), 'a mistake in the code'], [reasonFor(new TypeError('x is undefined')), 'other'], [BEHIND, 'Callback is too old for Claude'],
  ]) assert.equal(await kindOf(String(said)), kind, String(said));
  // These two need a slow program or an answer in prose, so the words are looked up where they are said.
  const source = ['claude', 'work'].map((name) => readFileSync(new URL(`../../agent/${name}.mjs`, import.meta.url), 'utf8')).join('\n');
  for (const [said, kind] of [['Claude did not answer in the way I asked', 'Claude answered in another form'], ['Claude took too long to answer', 'Claude took too long'], ['I was cut off in the middle of this', 'cut off again and again']]) {
    assert.ok(source.includes(said), said);
    assert.equal(await kindOf(said), kind);
  }
});

test('each browser is known by its own name', async (t) => {
  const root = scratch(t);
  const like = 'Mozilla/5.0 (X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  for (const [agent, name] of [[`${CHROME} Edg/143.0.0.0`, 'Edge 143'], [`${CHROME} OPR/125.0`, 'Opera 125'], ['Mozilla/5.0 (X; rv:146.0) Gecko/20100101 Firefox/146.0', 'Firefox 146'], [`${like} Version/26.1 Safari/605.1.15`, 'Safari 26'], [like, 'WebKit 605']]) {
    assert.match(await reportText(agent, root, outside), new RegExp(`^Browser: ${name}$`, 'm'));
  }
});

test('the form for a problem has a place for the report, and names the button as Settings does', () => {
  const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
  const { description } = loadYaml(read('.github/ISSUE_TEMPLATE/bug.yml')).body.find(({ id }) => id === 'details').attributes;
  assert.match(description, /no private text/);
  const [button] = description.match(/Copy details for a report/);
  assert.ok(read('web/src/components/settings/report.tsx').includes(`>${button}</Button>`));
});
