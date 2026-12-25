// tests/cover-letter-page-budget.test.mjs — a cover letter that is too long is
// called a cover letter, not a CV, in every message about its length.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { enforcePageBudget } from '../engine/generate-pdf.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('an overflowing cover letter is reported as a cover letter, not a CV', () => {
  assert.throws(
    () => enforcePageBudget(3, { maxPages: 1, strictPages: true, kind: 'cover' }),
    (err) => /^Cover letter is 3 pages; the allowed maximum is 1 page\./.test(err.message) && !/\bCV\b/.test(err.message),
  );
  // The CV wording is unchanged.
  assert.throws(() => enforcePageBudget(3, { maxPages: 2, strictPages: true }), (err) => err.message.startsWith('CV is 3 pages'));
});

test('strict cover-letter budget error never recommends CV-only settings', () => {
  assert.throws(
    () => enforcePageBudget(2, { kind: 'cover', maxPages: 1, strictPages: true }),
    (err) => err.message.includes('--strict-pages') && !err.message.includes('cv.strict_pages'),
  );
  assert.throws(
    () => enforcePageBudget(3, { maxPages: 2, strictPages: true }),
    /cv\.strict_pages/,
  );
});

// The unit test above calls enforcePageBudget directly. This one goes through
// the real renderHtmlToPdf, with a stub browser (no Chromium needed) whose PDF
// reports two pages, so it proves the cover kind reaches the budget message.
test('renderHtmlToPdf reports an overflowing cover letter as a cover letter', () => {
  const dataRoot = realpathSync(mkdtempSync(join(tmpdir(), 'callback-cover-budget-')));
  mkdirSync(join(dataRoot, 'data'), { recursive: true });
  mkdirSync(join(dataRoot, 'output'), { recursive: true });
  writeFileSync(join(dataRoot, 'data', 'applications.md'), '# Applications Tracker\n');
  const src = `
    import { join } from 'node:path';
    import { pathToFileURL } from 'node:url';
    const [root, dataRoot] = process.argv.slice(1);
    const { renderHtmlToPdf } = await import(pathToFileURL(join(root, 'engine/generate-pdf.mjs')).href);
    const stubBrowser = async () => ({
      async newPage() {
        return {
          async goto() {},
          async evaluate() {},
          async pdf() {
            return Buffer.from('%PDF-1.7\\n1 0 obj\\n<< /Type /Catalog /Pages 2 0 R >>\\nendobj\\n'
              + '2 0 obj\\n<< /Type /Pages /Count 2 >>\\nendobj\\n%%EOF');
          },
        };
      },
      async close() {},
    });
    try {
      await renderHtmlToPdf('<!doctype html><html><body><p>Dear team,</p></body></html>',
        join(dataRoot, 'output', 'letter-cover.pdf'),
        { kind: 'cover', maxPages: 1, strictPages: true, launchBrowser: stubBrowser });
      console.log('RESULT ' + JSON.stringify({ threw: false }));
    } catch (err) {
      console.log('RESULT ' + JSON.stringify({ threw: true, message: err.message }));
    }
  `;
  try {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', src, ROOT, dataRoot], {
      cwd: dataRoot,
      encoding: 'utf-8',
      timeout: 60_000,
      env: { ...process.env, CALLBACK_ROOT: dataRoot, CALLBACK_DATA_DIR: '', CALLBACK_TRACKER: '', CALLBACK_PDF_INDEX: '' },
    });
    const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('RESULT '));
    assert.ok(line, `no RESULT line:\n${r.stdout}${r.stderr}`);
    const got = JSON.parse(line.slice('RESULT '.length));
    assert.equal(got.threw, true, 'a strict 2-page cover letter over a 1-page budget must throw');
    assert.ok(got.message.startsWith('Cover letter is 2 pages; the allowed maximum is 1 page.'), got.message);
    assert.doesNotMatch(got.message, /\bCV\b/);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
