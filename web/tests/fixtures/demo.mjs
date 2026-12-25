// The made-up engineer from agent/demo.mjs, in a new temp folder. Prints the folder.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeDemo } from "../../../agent/demo.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "callback-demo-"));
await makeDemo(root);
// A stand-in `claude`, first on the server's PATH: Settings reads it, and no test asks the real one.
const usage = "Current session: 12% used · resets 6pm\nCurrent week (all models): 40% used · resets Monday 9am";
fs.mkdirSync(path.join(root, "bin"));
fs.writeFileSync(path.join(root, "bin", "claude"), `#!/bin/sh\ncase "$1" in\n  auth) echo '{"loggedIn":true,"email":"tara@example.com"}' ;;\n  *) echo '${JSON.stringify({ result: usage })}' ;;\nesac\n`, { mode: 0o755 });
console.log(root);
