import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pagePicture } from '../../agent/page-picture.mjs';

const pdf = (words) => {
  const draw = `BT /F1 24 Tf 40 780 Td (${words}) Tj ET`;
  return `%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj
3 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources <</Font <</F1 <</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>>>>>>> endobj
4 0 obj <</Length ${draw.length}>> stream
${draw}
endstream endobj
trailer <</Root 1 0 R>>
%%EOF`;
};

test('the first page becomes a picture, drawn once and again when the PDF changes', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'page-picture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'cv.pdf');
  writeFileSync(file, pdf('Tara Quill'));
  const [first, together] = await Promise.all([pagePicture(file, dir), pagePicture(file, dir)]);
  assert.equal(first, together);
  assert.deepEqual([first.toString('latin1', 1, 4), first.readUInt32BE(16), first.readUInt32BE(20)], ['PNG', 1400, 1981]);
  assert.ok(existsSync(path.join(dir, 'data', 'cache', 'cv.pdf.1400.png')));
  assert.notEqual(await pagePicture(file, dir), first, 'read back, not drawn again');
  assert.ok((await pagePicture(file, dir)).equals(first));

  writeFileSync(file, pdf('Somebody Else'));
  utimesSync(file, new Date(), new Date(Date.now() - 5_000)); // a change is a change, even to an older file
  assert.ok(!(await pagePicture(file, dir)).equals(first));
  await assert.rejects(pagePicture(path.join(dir, 'none.pdf'), dir), { code: 'ENOENT' });
});
