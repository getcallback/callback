import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";

// Node strips types, but the session's imports use Next aliases and omit .ts.
const src = join(dirname(fileURLToPath(import.meta.url)), "../../src");
register(`data:text/javascript,${encodeURIComponent(`
  import { existsSync } from 'node:fs';
  import { pathToFileURL, fileURLToPath } from 'node:url';
  import path from 'node:path';
  export async function resolve(specifier, context, nextResolve) {
    const base = specifier.startsWith('@/')
      ? path.join(${JSON.stringify(src)}, specifier.slice(2))
      : specifier.startsWith('.') ? fileURLToPath(new URL(specifier, context.parentURL)) : null;
    if (base) {
      for (const ext of ['', '.ts', '.mjs', '.js']) {
        if (existsSync(base + ext)) return { url: pathToFileURL(base + ext).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  }
`)}`, pathToFileURL(src + "/"));

const { fillSession } = await import("../../src/lib/apply/session.ts");
const resume = { id: "resume", type: "file", label: "Resume", required: true };
const cover = { id: "cover", type: "file", label: "Cover letter", required: false };

/** A page that asks its server for nothing. */
const quiet = { on() { return this; }, off() { return this; } };

/** Its fields are where they were, and say what they should when they are read back: only the reading has something to compare them with. */
const read = { evaluateAll: async (_fn, asked) => (asked ? { mismatches: [], requiredEmpty: [], flagged: false } : ["resume", "cover", "other"]) };

async function withSession(frame, page, fn) {
  const id = `fixture-${crypto.randomUUID()}`;
  globalThis.__coApplySessions.set(id, { id, frame, page });
  try {
    return await fn(id);
  } finally {
    globalThis.__coApplySessions.delete(id);
  }
}

for (const exactFails of [false, true]) {
  test(`CV upload ${exactFails ? "failure never targets another file field" : "uses the tagged resume input"}`, async () => {
    const uploads = [];
    const frame = {
      url: () => "about:blank",
      evaluate: async () => 0,
      locator: (selector) => ({
        count: async () => 0,
        ...read,
        first: () => ({ setInputFiles: async (file) => {
          if (exactFails && selector === '[data-co-field="resume"]') throw new Error("tagged input replaced");
          uploads.push({ selector, file });
        } }),
      }),
    };
    const page = { ...quiet, frames: () => [frame], mainFrame: () => frame };
    const result = await withSession(frame, page, (id) => fillSession(id, {}, [cover, resume], "/fixture/cv.pdf"));
    assert.deepEqual(uploads, exactFails ? [] : [{ selector: '[data-co-field="resume"]', file: "/fixture/cv.pdf" }]);
    assert.equal(result.steps.length, 1);
    assert.equal(result.steps[0].fieldId, "resume");
    assert.equal(result.steps[0].ok, !exactFails);
  });
}

test("the letter goes to the field for the letter, and the CV to its own", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "apply-letter-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [cv, letter] = ["cv.pdf", "007-letter.pdf"].map((name) => { const file = join(root, name); writeFileSync(file, name); return file; });
  const uploads = {};
  const frame = {
    url: () => "about:blank",
    evaluate: async () => 0,
    locator: (selector) => ({ count: async () => 0, ...read, first: () => ({ setInputFiles: async ({ name, buffer }) => { uploads[selector.match(/"(.+)"/)[1]] = [name, String(buffer)]; } }) }),
  };
  const fields = [cover, resume, { id: "other", type: "file", label: "Letter of recommendation" }];
  await withSession(frame, { ...quiet, frames: () => [frame], mainFrame: () => frame }, (id) => fillSession(id, {}, fields, cv, "Jane-CV.pdf", { path: letter, name: "Jane-Letter-Acme.pdf" }));
  assert.deepEqual(uploads, { cover: ["Jane-Letter-Acme.pdf", "007-letter.pdf"], resume: ["Jane-CV.pdf", "cv.pdf"] });
});

// The employer sees the uploaded file's name, so the CV goes up as
// First-Last-Role-CV.pdf while the file on disk keeps the name the manifest
// and matchers depend on.
test("CV upload carries the display name and leaves the file on disk as it was", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "apply-upload-name-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const onDisk = join(root, "cv-jane-doe-002-acme-2026-11-01.pdf");
  const bytes = "%PDF-1.4\nfictional fixture\n";
  writeFileSync(onDisk, bytes);
  const uploads = [];
  const frame = {
    url: () => "about:blank",
    evaluate: async () => 0,
    locator: (selector) => ({
      count: async () => 0,
      ...read,
      first: () => ({ setInputFiles: async (file) => { uploads.push({ selector, file }); } }),
    }),
  };
  const page = { ...quiet, frames: () => [frame], mainFrame: () => frame };
  const result = await withSession(frame, page, (id) => fillSession(id, {}, [resume], onDisk, "Jane-Doe-Data-Engineer-CV.pdf"));
  assert.equal(result.steps[0].ok, true);
  assert.equal(uploads.length, 1);
  const { file } = uploads[0];
  assert.equal(file.name, "Jane-Doe-Data-Engineer-CV.pdf");
  assert.equal(file.mimeType, "application/pdf");
  assert.equal(file.buffer.toString(), bytes);
  assert.deepEqual(readdirSync(root), ["cv-jane-doe-002-acme-2026-11-01.pdf"]);
  assert.equal(readFileSync(onDisk, "utf8"), bytes);
});

test("CV upload without a display name still sends the path", async () => {
  const uploads = [];
  const frame = {
    url: () => "about:blank",
    evaluate: async () => 0,
    locator: (selector) => ({
      count: async () => 0,
      ...read,
      first: () => ({ setInputFiles: async (file) => { uploads.push(file); } }),
    }),
  };
  const page = { ...quiet, frames: () => [frame], mainFrame: () => frame };
  await withSession(frame, page, (id) => fillSession(id, {}, [resume], "/fixture/cv.pdf"));
  assert.deepEqual(uploads, ["/fixture/cv.pdf"]);
});

// Opt-in browser proof: only local DOM and disposable documents; no ATS or CLI.
test("a re-rendered resume field never receives its CV through the cover input", { skip: !process.env.APPLY_UPLOAD_BROWSER_TEST }, async (t) => {
  const { chromium } = await import("playwright-core");
  const { extractForm } = await import("../../src/lib/apply/extract.ts");
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(200);
  await page.setContent('<label for="cover">Cover letter</label><input id="cover" type="file"><label for="resume">Resume</label><input id="resume" type="file">');
  const form = await extractForm(page.mainFrame());
  assert.equal(form.fields.length, 2);
  const root = mkdtempSync(join(tmpdir(), "apply-upload-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pdf = join(root, "cv-fixture.pdf");
  writeFileSync(pdf, "%PDF-1.4\nfictional fixture\n");

  // Valid extracted controls still receive the CV only in the resume field.
  const good = await withSession(page.mainFrame(), page, (id) => fillSession(id, {}, form.fields, pdf));
  assert.equal(good.steps[0].ok, true);
  assert.equal(await page.locator("#resume").evaluate((el) => el.files.length), 1);
  const named = await withSession(page.mainFrame(), page, (id) => fillSession(id, {}, form.fields, pdf, "Jane-Doe-Analyst-CV.pdf"));
  assert.equal(named.steps[0].ok, true);
  assert.equal(await page.locator("#resume").evaluate((el) => el.files[0].name), "Jane-Doe-Analyst-CV.pdf");
  assert.equal(await page.locator("#cover").evaluate((el) => el.files.length), 0);

  // ATS hydration replaces an input after extraction, losing data-co-field.
  await page.locator("#resume").evaluate((el) => el.outerHTML = '<input id="resume" type="file">');
  const again = await withSession(page.mainFrame(), page, (id) => fillSession(id, {}, form.fields, pdf));
  assert.equal(await page.locator("#cover").evaluate((el) => el.files.length), 0, "the CV must not land in the cover-letter field");
  assert.equal(await page.locator("#resume").evaluate((el) => el.files.length), 1, "its words say which one it is");
  assert.equal(again.steps[0].ok, true);
  await page.locator("#resume").evaluate((el) => { el.labels[0].remove(); el.remove(); });
  const failed = await withSession(page.mainFrame(), page, (id) => fillSession(id, {}, form.fields, pdf));
  assert.equal(await page.locator("#cover").evaluate((el) => el.files.length), 0, "the CV must not land in the cover-letter field");
  assert.equal(failed.steps[0].ok, false);
});
