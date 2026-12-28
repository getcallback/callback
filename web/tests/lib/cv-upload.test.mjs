import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { docxFixture } from "../helpers/docx-fixture.mjs";
import { fileText } from "../../src/lib/cv/file-text.mjs";
import { CV_UPLOAD_ACCEPT, cvUploadError, MAX_CV_UPLOAD_BYTES, REFUSED, TOO_LARGE } from "../../src/lib/cv/upload.mjs";

// test-all runs this from the checkout, and the PDF reader is looked for next to the folder it runs in.
process.env.CALLBACK_CODE_ROOT ||= fileURLToPath(new URL("../../..", import.meta.url));

// Core CI runs these suites with only root dependencies installed. The web CI
// installs web dependencies and must run the real PDF extraction checks. Only
// skip when that install is absent; a broken web install must still fail.
let skipPdf = false;
try {
  import.meta.resolve("pdfjs-dist/legacy/build/pdf.mjs");
} catch (error) {
  if (error.code !== "ERR_MODULE_NOT_FOUND" || existsSync(new URL("../../node_modules", import.meta.url))) throw error;
  skipPdf = "web dependencies are not installed (PDF extraction runs in web CI)";
}

// A real, minimal PDF with deterministic fictional text and a valid xref table.
export function cvPdf(lines = ["Alex Example", "Engineer 2021-2026", "Improved delivery by 25%"] ) {
  const stream = "BT /F1 12 Tf 50 750 Td " + lines.map((line, i) => `${i ? "0 -18 Td " : ""}(${line}) Tj`).join("\n") + " ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

test("PDF text extraction preserves CV names, dates and metrics", { skip: skipPdf }, async () => {
  const text = await fileText(cvPdf(), "cv.pdf");
  for (const fact of ["Alex Example", "2021-2026", "25%"]) assert.ok(text.includes(fact), text);
});

test("a file with nothing to read says so, and what to do instead", { skip: skipPdf }, async () => {
  await assert.rejects(fileText(cvPdf([]), "scan.pdf"), /a picture.*or tell me what is on it\.$/, "a scan has no text to paste");
  await assert.rejects(fileText(new TextEncoder().encode("This is not one"), "broken.pdf"), /could not read that file. Paste the text instead/);
  await assert.rejects(fileText(cvPdf().slice(0, 300), "cut-short.pdf"), /Paste the text instead/);
});

test("a Word file that is damaged, locked or of an old kind says how Word itself can help", async () => {
  const good = docxFixture("Alex Example");
  // A cut at the start, a lost end, and the first bytes of the old format, which Word also uses for a file with a password.
  for (const bytes of [Buffer.concat([Buffer.alloc(30), good.subarray(30)]), good.subarray(0, -40), Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.alloc(600)])]) {
    await assert.rejects(fileText(bytes, "cv.docx"), /^Error: I could not read that file\. If Word opens it, save it there as a PDF and choose the PDF\. If not, paste the text instead\.$/);
  }
});

test("a PDF that never finishes is stopped, and the app goes on meanwhile", async (t) => {
  const script = join(mkdtempSync(join(tmpdir(), "cv-")), "spin.mjs");
  t.after(() => rmSync(dirname(script), { recursive: true }));
  writeFileSync(script, "for (;;) {}");
  let ran = false;
  const timer = setTimeout(() => { ran = true; }, 20);
  await assert.rejects(fileText(cvPdf(), "cv.pdf", { pdf: { script, timeoutMs: 400 } }), /took too long. Try it again/);
  clearTimeout(timer);
  assert.ok(ran);
});

test("upload validation accepts PDF and TeX and rejects empty, oversized and unsupported files", () => {
  for (const name of ["resume.PDF", "resume.tex", "resume.md", "resume.txt", "resume.docx"]) {
    assert.equal(cvUploadError({ name, size: 100 }), null);
    assert.ok(CV_UPLOAD_ACCEPT.includes(name.slice(name.lastIndexOf(".")).toLowerCase()));
  }
  assert.match(cvUploadError({ name: "resume.pdf", size: 0 }), /empty/);
  assert.equal(cvUploadError({ name: "resume.tex", size: MAX_CV_UPLOAD_BYTES + 1 }), TOO_LARGE);
  for (const name of ["cv.png", "IMG_1.HEIC", "scan.jpeg"]) assert.equal(cvUploadError({ name, size: 100 }), "That file is a picture. Choose a PDF or a Word file, or tell me what is on it.", name);
  assert.equal(cvUploadError({ name: "resume.exe", size: 100 }), "I cannot read that kind of file. Choose a PDF or a Word file, or paste the text.");
  // A format people do send gets its own way out.
  for (const name of ["resume.doc", "Resume.RTF", "resume.odt", "resume.pages"]) {
    assert.match(cvUploadError({ name, size: 100 }), /(?:Save it as \.docx or PDF|Export to PDF or Word), or paste the text\.$/, name);
  }
  // A picker that leaves them out shows them grey, and nobody reads that way out.
  for (const [ending, words] of Object.entries(REFUSED)) {
    assert.ok(CV_UPLOAD_ACCEPT.split(",").includes(ending), ending);
    assert.equal(cvUploadError({ name: `resume${ending}`, size: 100 }), words);
  }
});

test("a file that is let in is read, up to the last byte, and the form around it still fits what Next lets through", async () => {
  assert.equal(cvUploadError({ name: "resume.docx", size: MAX_CV_UPLOAD_BYTES }), null);
  assert.equal(await fileText(docxFixture("Alex Example", { size: MAX_CV_UPLOAD_BYTES }), "resume.docx"), "Alex Example");
  assert.equal(cvUploadError({ name: "resume.docx", size: 10_200_421 }), TOO_LARGE);
  assert.ok(MAX_CV_UPLOAD_BYTES + 64 * 1024 <= 10 * 1024 * 1024);
});
