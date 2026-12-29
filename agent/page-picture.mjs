/** The first page of a PDF as a picture. Drawn here once and kept in data/cache, so no screen has to load a PDF reader. */
import { mkdir, readFile, rename, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';

const WIDTH = 1400; // twice what the widest page shows, for sharp letters

const drawing = new Map(); // each version of a file is drawn once, however many ask

/** @param {Uint8Array} pdf @returns {Promise<Buffer>} its first page, a PNG */
export async function drawPage(pdf) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(pdf), verbosity: 0 });
  try {
    const document = await task.promise;
    const page = await document.getPage(1);
    const viewport = page.getViewport({ scale: WIDTH / page.getViewport({ scale: 1 }).width });
    const { canvas } = document.canvasFactory.create(Math.round(viewport.width), Math.round(viewport.height));
    await page.render({ canvas, viewport }).promise;
    return await canvas.encode('png');
  } finally {
    await task.destroy();
  }
}

async function draw(pdf, picture, at) {
  const image = await drawPage(await readFile(pdf));
  await mkdir(path.dirname(picture), { recursive: true });
  // It takes the PDF's own time, read before the drawing, so a CV saved while I draw gets a new picture.
  const draft = `${picture}.${process.pid}`;
  await writeFile(draft, image);
  await utimes(draft, new Date(at), new Date(at));
  await rename(draft, picture);
  return image;
}

const changedAt = async (file) => Math.round((await stat(file)).mtimeMs);

/** @param {string} pdf its full path @returns {Promise<Buffer>} a PNG */
export async function pagePicture(pdf, root = getCallbackRoot()) {
  const picture = path.join(root, 'data', 'cache', `${path.basename(pdf)}.${WIDTH}.png`);
  const at = await changedAt(pdf);
  if (at === await changedAt(picture).catch(() => null)) return readFile(picture);
  const key = `${pdf} ${at}`;
  if (!drawing.has(key)) drawing.set(key, draw(pdf, picture, at).finally(() => drawing.delete(key)));
  return drawing.get(key);
}
