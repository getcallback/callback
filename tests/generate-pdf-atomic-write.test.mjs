// tests/generate-pdf-atomic-write.test.mjs: a PDF is replaced, not rewritten in place, so a failed write
// keeps the old one. A hard link shows it: Windows refuses to rename over an open file.

// helpers.mjs first: it moves the data root to a sandbox.
import './helpers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const { renderHtmlToPdf } = await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);

const NEW_PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'
  + '2 0 obj\n<< /Type /Pages /Count 1 >>\nendobj\n%%EOF');

const launchBrowser = async () => ({
  async newPage() {
    return { async goto() {}, async evaluate() {}, async pdf() { return NEW_PDF; } };
  },
  async close() {},
});

test('re-rendering replaces the previous PDF instead of rewriting it in place', async (t) => {
  // The renderer's emoji lines can crash the Node 22 test runner (nodejs/node#65934).
  t.mock.method(console, 'log', () => {});
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'callback-pdf-atomic-')));
  try {
    const outDir = join(workspace, 'output');
    mkdirSync(outDir);
    const outPath = join(outDir, 'cv.pdf');
    writeFileSync(outPath, 'previous good pdf');
    const previous = join(outDir, 'cv-previous.pdf');
    linkSync(outPath, previous);
    await renderHtmlToPdf('<!doctype html><html><body>cv</body></html>', outPath, {
      workspaceRoot: workspace,
      format: 'letter',
      launchBrowser,
    });
    assert.equal(readFileSync(previous, 'utf8'), 'previous good pdf');
    assert.deepEqual(readFileSync(outPath), NEW_PDF);
    assert.deepEqual(readdirSync(outDir).filter((name) => name.endsWith('.tmp')), []);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('a write that fails partway leaves the previous PDF in place', async () => {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'callback-pdf-atomic-')));
  try {
    const outDir = join(workspace, 'output');
    mkdirSync(outDir);
    const outPath = join(outDir, 'cv.pdf');
    writeFileSync(outPath, 'previous good pdf');
    const failingBrowser = async () => ({
      async newPage() {
        return {
          async goto() {},
          async evaluate() {},
          async pdf() {
            return (async function* () {
              yield Buffer.from('%PDF-1.7\n');
              throw new Error('disk full');
            })();
          },
        };
      },
      async close() {},
    });
    await assert.rejects(renderHtmlToPdf('<!doctype html><html><body>cv</body></html>', outPath, {
      workspaceRoot: workspace,
      format: 'letter',
      launchBrowser: failingBrowser,
    }));
    assert.equal(readFileSync(outPath, 'utf8'), 'previous good pdf');
    assert.deepEqual(readdirSync(outDir).filter((name) => name.endsWith('.tmp')), []);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
