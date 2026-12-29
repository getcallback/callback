/** Pages printed one after another in one browser are the pages that the script prints alone, and a printer that dies loses none of them. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const root = mkdtempSync(path.join(tmpdir(), 'printer-'));
process.env.CALLBACK_ROOT = root;
mkdirSync(path.join(root, 'output'));
const { openPrinter, printPdf } = await import('../../agent/printer.mjs');
const { run } = await import('../../agent/run.mjs');
const SCRIPT = path.join(import.meta.dirname, '..', '..', 'engine', 'generate-pdf.mjs');

const page = (name, lines) => { const file = path.join(root, 'output', `${name}.html`); writeFileSync(file, `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>CV</title></head><body><h1>Mira Osei</h1><h2>Experience</h2>${'<p>Built the search that 200 people use every day.</p>'.repeat(lines)}</body></html>`); return file; };
const asked = (html, pdf) => [html, path.join(root, 'output', pdf), '--format=a4', '--max-pages=1', '--strict-pages', '--allow-reorder', '--skip-fact-check'];
const undated = (pdf) => readFileSync(path.join(root, 'output', pdf), 'latin1').replace(/\/(?:CreationDate|ModDate) \(D:[^)]*\)|\/ID \[[^\]]*\]/g, '');
const alone = (...args) => run(process.execPath, [SCRIPT, ...args], { cwd: root });

test('a printer prints what the script prints, says what it says, and refuses what it refuses', async () => {
  const [short, long] = [page('short', 3), page('long', 90)];
  const want = await alone(...asked(short, 'one.pdf'));
  const [first, second] = await Promise.all([printPdf(...asked(short, 'one.pdf')), printPdf(...asked(short, 'two.pdf'))]);
  assert.deepEqual([first.stdout, first.stderr], [want.stdout, want.stderr]);
  assert.match(second.stdout, /two\.pdf/);
  await alone(...asked(short, 'alone.pdf'));
  assert.deepEqual([undated('one.pdf') === undated('alone.pdf'), undated('two.pdf') === undated('alone.pdf')], [true, true]);
  const says = async (print) => { const err = await print().then(() => assert.fail('printed'), (why) => why); return [err.code, err.message, err.stderr.match(/❌.*maximum is 1 page/)?.[0]]; };
  const refused = await says(() => printPdf(...asked(long, 'long.pdf')));
  assert.deepEqual(refused, await says(() => alone(...asked(long, 'long.pdf'))));
  assert.match(refused[2], /CV is \d+ pages/);
  const { child } = openPrinter();
  await printPdf(...asked(short, 'one.pdf'));
  assert.equal(openPrinter().child, child, 'all of them in one program');
});

test('a page is printed too when the printer ends in the middle of it', async () => {
  const { child } = openPrinter();
  const printing = printPdf(...asked(page('left', 3), 'left.pdf'));
  child.kill('SIGKILL');
  assert.match((await printing).stdout, /PDF generated/);
  assert.notEqual(openPrinter().child, child);
});

test('a program with nothing else to do waits for its page when the printer ends', async () => {
  const code = `const { openPrinter, printPdf } = await import(${JSON.stringify(new URL('../../agent/printer.mjs', import.meta.url).href)});
    const printing = printPdf(...${JSON.stringify(asked(page('last', 3), 'last.pdf'))});
    openPrinter().child.kill('SIGKILL');
    console.log((await printing).stdout);`;
  assert.match((await run(process.execPath, ['--input-type=module', '-e', code], { cwd: root })).stdout, /PDF generated/);
});
