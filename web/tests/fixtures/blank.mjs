// Prints a new temp folder that holds nothing but a made-up cv.md, for the suites that only need a server.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "callback-blank-"));
fs.mkdirSync(path.join(root, "data"));
fs.writeFileSync(path.join(root, "cv.md"), "# Fictional browser fixture\n\nNot a real candidate.\n");
console.log(root);
