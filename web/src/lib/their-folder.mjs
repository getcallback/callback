// Where their files are, looked at before each request (src/proxy.ts): a folder on a disk that is not connected must not look like somebody who starts anew.
import { accessSync, constants, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

/** With less room than this, a save is tried first: a full disk can say that it has a little left. */
const LEAST_ROOM = 100 * 2 ** 20;

/** @param {string} root */
export const isThere = (root) => Boolean(statSync(root, { throwIfNoEntry: false })?.isDirectory());

/** @param {string} root */
const notThere = (root) => `Your files are in ${root}, and I cannot find that folder. If it is on another disk, connect that disk. If you moved it, move it back.`;

/** A whole page, because every page of the app reads that folder. As the one of desktop/open.mjs. @param {string} root */
export const notTherePage = (root) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Your files are not here</title><style>${[400, 600].map((weight) => `@font-face{font-family:"Barlow Screen";font-weight:${weight};src:url(/api/cv-page/fonts/barlow-screen-${weight}.woff2?1)}`).join("")}:root{color-scheme:light dark}body{font:17px/1.5 "Barlow Screen",system-ui;max-width:34rem;margin:20vh auto;padding:0 1rem;overflow-wrap:anywhere}h1{font-weight:600}</style><h1>Your files are not here</h1><p>${notThere(root).replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</p><p><a href="">Try again</a></p></html>`;

/** Why nothing can be saved there now, in a sentence for them, or null. @param {string} root */
export function whyNotSaved(root) {
  if (!isThere(root)) return notThere(root);
  const data = path.join(/* turbopackIgnore: true */ root, "data");
  const folder = isThere(data) ? data : root;
  const trial = path.join(/* turbopackIgnore: true */ folder, `.room-${process.pid}`);
  try {
    accessSync(folder, constants.W_OK);
    const { bavail, bsize } = statfsSync(folder);
    if (bavail * bsize < LEAST_ROOM) writeFileSync(trial, Buffer.alloc(2 ** 16)); // some network disks say that they are full, and are not
    return null;
  } catch (err) {
    const { code } = /** @type {NodeJS.ErrnoException} */ (err);
    if (/^E(?:NOSPC|DQUOT)$/.test(code ?? "")) return "The disk is full, so I did not save that. Make some room, such as by emptying the Trash, then try again.";
    return /^E(?:ACCES|PERM|ROFS)$/.test(code ?? "") ? `This computer does not let me write in ${folder}, so I did not save that. Make sure that the folder and its disk are not locked, then try again.` : null;
  } finally {
    try { rmSync(trial, { force: true }); } catch { /* nothing was written */ }
  }
}
