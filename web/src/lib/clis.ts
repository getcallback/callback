import fs from "node:fs";
import path from "node:path";

const ENDING = process.platform === "win32" ? ".exe" : "";

/** Server-only. Where a program is, in the folders of PATH and then in `more`. */
export function findBin(bin: string, more: string[] = []): string | null {
  for (const dir of [...(process.env.PATH || "").split(path.delimiter).filter(Boolean), ...more]) {
    const p = path.join(dir, bin + ENDING);
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {
      /* not here */
    }
  }
  return null;
}
